#!/usr/bin/env python3
"""Cliente seguro de Gmail para bots de Antigravity.

Soporta:
- list-unread: lista correos sin leer.
- create-draft: crea borradores seguros sin enviarlos.
- send-draft / send: envían únicamente si se pasa --confirm explícitamente.
- --bot <slug>: reporta el estado en tiempo real a bots/<slug>/status.json.
"""

from __future__ import annotations

import argparse
import base64
from datetime import datetime
from email.message import EmailMessage
import json
import os
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parents[4]

DEFAULT_BOT_COLORS: Dict[str, str] = {
    "asistente-personal": "#38BDF8",
    "investigador-grokar": "#A855F7",
    "creador-contenido": "#F43F5E",
}

SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
]

SETUP_GUIDE = """
Falta el archivo 'credentials.json' para conectar con Gmail.
Seguí estos 3 pasos:
  1. Entrá a https://console.cloud.google.com/, creá un proyecto y habilitá 'Gmail API'.
  2. Configurá la Pantalla de consentimiento OAuth (Externo, agregá tu mail en Usuarios de prueba)
     y creá una credencial OAuth de tipo 'App de escritorio'.
  3. Descargá el JSON, renombralo a 'credentials.json' y guardalo en la raíz de este repositorio
     (ya está protegido por .gitignore).
""".strip()


def configure_stdout() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def write_bot_status(
    bot_slug: Optional[str],
    state: str,
    current_task: str,
    progress: int,
) -> None:
    """Actualiza bots/<slug>/status.json si se indicó un bot."""
    if not bot_slug:
        return
    bot_dir = REPO_ROOT / "bots" / bot_slug
    if not bot_dir.exists():
        return

    status_path = bot_dir / "status.json"
    color = DEFAULT_BOT_COLORS.get(bot_slug, "#38BDF8")
    if status_path.exists():
        try:
            existing = json.loads(status_path.read_text(encoding="utf-8"))
            if isinstance(existing.get("color"), str) and existing["color"].startswith("#"):
                color = existing["color"]
        except (OSError, ValueError):
            pass

    payload = {
        "state": state,
        "currentTask": current_task,
        "progress": max(0, min(100, int(progress))),
        "color": color,
        "updatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
    }
    try:
        status_path.write_text(
            json.dumps(payload, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    except OSError:
        pass


def load_dotenv_if_available() -> None:
    try:
        from dotenv import load_dotenv  # type: ignore

        load_dotenv()
    except ImportError:
        pass


def get_gmail_service(credentials_path: Path, token_path: Path) -> Any:
    try:
        from google.auth.transport.requests import Request  # type: ignore
        from google.oauth2.credentials import Credentials  # type: ignore
        from google_auth_oauthlib.flow import InstalledAppFlow  # type: ignore
        from googleapiclient.discovery import build  # type: ignore
    except ImportError:
        print(
            "Error: faltan las dependencias de Google API.\n"
            "Instalá el entorno con: pip install -r requirements.txt",
            file=sys.stderr,
        )
        raise SystemExit(1)

    creds: Optional[Any] = None
    if token_path.exists():
        creds = Credentials.from_authorized_user_file(str(token_path), SCOPES)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            if not credentials_path.exists():
                print(SETUP_GUIDE, file=sys.stderr)
                raise SystemExit(1)
            flow = InstalledAppFlow.from_client_secrets_file(
                str(credentials_path), SCOPES
            )
            creds = flow.run_local_server(port=0)

        token_path.write_text(creds.to_json(), encoding="utf-8")

    return build("gmail", "v1", credentials=creds)


def read_body(body: Optional[str], body_file: Optional[str]) -> str:
    if body_file:
        return Path(body_file).expanduser().read_text(encoding="utf-8")
    return body or ""


def build_raw_message(to_addr: str, subject: str, body_text: str) -> str:
    msg = EmailMessage()
    msg["To"] = to_addr
    msg["Subject"] = subject
    msg.set_content(body_text)
    return base64.urlsafe_b64encode(msg.as_bytes()).decode("utf-8")


def cmd_list_unread(service: Any, max_results: int, bot_slug: Optional[str]) -> int:
    write_bot_status(bot_slug, "working", "Consultando correos no leídos en Gmail...", 30)
    result = (
        service.users()
        .messages()
        .list(userId="me", q="is:unread", maxResults=max_results)
        .execute()
    )
    messages: List[dict] = result.get("messages", [])
    if not messages:
        print("No tenés correos sin leer.")
        write_bot_status(bot_slug, "done", "Bandeja revisada: 0 correos sin leer", 100)
        return 0

    print(f"Correos sin leer ({len(messages)}):\n")
    for idx, item in enumerate(messages, start=1):
        detail = (
            service.users()
            .messages()
            .get(
                userId="me",
                id=item["id"],
                format="metadata",
                metadataHeaders=["From", "Subject", "Date"],
            )
            .execute()
        )
        headers = {
            h["name"].lower(): h["value"]
            for h in detail.get("payload", {}).get("headers", [])
        }
        snippet = detail.get("snippet", "").strip()
        print(f"{idx}. [{item['id']}]")
        print(f"   De:     {headers.get('from', '(sin remitente)')}")
        print(f"   Asunto: {headers.get('subject', '(sin asunto)')}")
        print(f"   Fecha:  {headers.get('date', '')}")
        if snippet:
            print(f"   Resumen: {snippet}")
        print()
    write_bot_status(
        bot_slug,
        "done",
        f"Se revisaron {len(messages)} correos no leídos",
        100,
    )
    return 0


def cmd_create_draft(
    service: Any,
    to_addr: str,
    subject: str,
    body_text: str,
    bot_slug: Optional[str],
) -> int:
    write_bot_status(bot_slug, "working", f"Creando borrador para {to_addr}...", 50)
    raw = build_raw_message(to_addr, subject, body_text)
    draft = (
        service.users()
        .drafts()
        .create(userId="me", body={"message": {"raw": raw}})
        .execute()
    )
    write_bot_status(bot_slug, "done", f"Borrador creado para {to_addr}", 100)
    print("Borrador creado correctamente (NO enviado).")
    print(f"  Draft ID: {draft.get('id')}")
    print(f"  Para:     {to_addr}")
    print(f"  Asunto:   {subject}")
    return 0


def cmd_send_draft(
    service: Any,
    draft_id: str,
    confirm: bool,
    bot_slug: Optional[str],
) -> int:
    if not confirm:
        write_bot_status(
            bot_slug,
            "waiting_approval",
            f"Esperando confirmación para enviar borrador {draft_id}",
            50,
        )
        print(
            "Bloqueado por seguridad: para enviar un borrador debés pasar --confirm "
            "luego de mostrar vista previa y recibir aprobación del usuario.",
            file=sys.stderr,
        )
        return 2

    write_bot_status(bot_slug, "working", f"Enviando borrador {draft_id}...", 75)
    sent = (
        service.users()
        .drafts()
        .send(userId="me", body={"id": draft_id})
        .execute()
    )
    write_bot_status(bot_slug, "done", "Borrador enviado correctamente", 100)
    print(f"Borrador enviado. Message ID: {sent.get('id')}")
    return 0


def cmd_send(
    service: Any,
    to_addr: str,
    subject: str,
    body_text: str,
    confirm: bool,
    bot_slug: Optional[str],
) -> int:
    if not confirm:
        write_bot_status(
            bot_slug,
            "waiting_approval",
            f"Esperando confirmación para enviar correo a {to_addr}",
            50,
        )
        print("Vista previa (NO enviado — falta --confirm):\n")
        print(f"  Para:   {to_addr}")
        print(f"  Asunto: {subject}")
        print(f"  Cuerpo:\n{body_text}\n")
        print(
            "Bloqueado por seguridad: pedí confirmación explícita ('dale' / 'confirmar') "
            "y volvé a ejecutar con --confirm.",
            file=sys.stderr,
        )
        return 2

    write_bot_status(bot_slug, "working", f"Enviando correo a {to_addr}...", 75)
    raw = build_raw_message(to_addr, subject, body_text)
    sent = (
        service.users()
        .messages()
        .send(userId="me", body={"raw": raw})
        .execute()
    )
    write_bot_status(bot_slug, "done", f"Correo enviado a {to_addr}", 100)
    print(f"Correo enviado correctamente. Message ID: {sent.get('id')}")
    return 0


def parse_args() -> argparse.Namespace:
    default_creds = os.getenv("GMAIL_CREDENTIALS_PATH", "credentials.json")
    default_token = os.getenv("GMAIL_TOKEN_PATH", "token.json")

    parser = argparse.ArgumentParser(
        description="Cliente seguro de Gmail (lectura, borradores y envío confirmado)."
    )
    parser.add_argument(
        "--credentials",
        default=default_creds,
        help=f"Ruta a credentials.json (por defecto: {default_creds}).",
    )
    parser.add_argument(
        "--token",
        default=default_token,
        help=f"Ruta a token.json (por defecto: {default_token}).",
    )
    parser.add_argument(
        "--bot",
        default=os.getenv("ANTIGRAVITY_BOT_SLUG"),
        help="Slug del bot para reportar estado en bots/<slug>/status.json.",
    )

    subparsers = parser.add_subparsers(dest="command", required=True)

    p_list = subparsers.add_parser("list-unread", help="Lista correos no leídos.")
    p_list.add_argument(
        "--max-results",
        type=int,
        default=10,
        help="Cantidad máxima de correos a listar (por defecto: 10).",
    )

    p_draft = subparsers.add_parser("create-draft", help="Crea un borrador seguro.")
    p_draft.add_argument("--to", required=True, help="Correo del destinatario.")
    p_draft.add_argument("--subject", required=True, help="Asunto del correo.")
    p_draft.add_argument("--body", default="", help="Texto del mensaje.")
    p_draft.add_argument("--body-file", help="Archivo UTF-8 con el cuerpo del mensaje.")

    p_send_draft = subparsers.add_parser(
        "send-draft", help="Envía un borrador existente (requiere --confirm)."
    )
    p_send_draft.add_argument("--draft-id", required=True, help="ID del borrador.")
    p_send_draft.add_argument(
        "--confirm",
        action="store_true",
        help="Confirma explícitamente el envío tras aprobación del usuario.",
    )

    p_send = subparsers.add_parser(
        "send", help="Envía un correo directo (requiere --confirm)."
    )
    p_send.add_argument("--to", required=True, help="Correo del destinatario.")
    p_send.add_argument("--subject", required=True, help="Asunto del correo.")
    p_send.add_argument("--body", default="", help="Texto del mensaje.")
    p_send.add_argument("--body-file", help="Archivo UTF-8 con el cuerpo del mensaje.")
    p_send.add_argument(
        "--confirm",
        action="store_true",
        help="Confirma explícitamente el envío tras aprobación del usuario.",
    )

    return parser.parse_args()


def main() -> int:
    configure_stdout()
    load_dotenv_if_available()
    args = parse_args()

    # Si falta --confirm en comandos de envío, fallamos antes de pedir OAuth.
    if args.command == "send-draft" and not args.confirm:
        return cmd_send_draft(None, args.draft_id, confirm=False, bot_slug=args.bot)
    if args.command == "send" and not args.confirm:
        body_text = read_body(args.body, args.body_file)
        return cmd_send(
            None, args.to, args.subject, body_text, confirm=False, bot_slug=args.bot
        )

    service = get_gmail_service(
        Path(args.credentials).expanduser(),
        Path(args.token).expanduser(),
    )

    if args.command == "list-unread":
        return cmd_list_unread(service, max_results=args.max_results, bot_slug=args.bot)
    if args.command == "create-draft":
        body_text = read_body(args.body, args.body_file)
        return cmd_create_draft(
            service, args.to, args.subject, body_text, bot_slug=args.bot
        )
    if args.command == "send-draft":
        return cmd_send_draft(
            service, args.draft_id, confirm=args.confirm, bot_slug=args.bot
        )
    if args.command == "send":
        body_text = read_body(args.body, args.body_file)
        return cmd_send(
            service,
            args.to,
            args.subject,
            body_text,
            confirm=args.confirm,
            bot_slug=args.bot,
        )

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
