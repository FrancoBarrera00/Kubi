#!/usr/bin/env python3
"""Organizador de carpetas seguro con vista previa (--dry-run), deshacer (--undo)
y reporte de estado en tiempo real a bots/<slug>/status.json.

Solo utiliza la biblioteca estándar de Python.
"""

from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import shutil
import sys
from typing import Dict, List, Optional, Tuple

MANIFEST_NAME = ".organizador_undo.json"
REPO_ROOT = Path(__file__).resolve().parents[4]

DEFAULT_BOT_COLORS: Dict[str, str] = {
    "asistente-personal": "#38BDF8",
    "investigador-grokar": "#A855F7",
    "creador-contenido": "#F43F5E",
}

EXTENSION_CATEGORIES: Dict[str, Tuple[str, ...]] = {
    "Documentos": (
        ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
        ".txt", ".md", ".csv", ".tsv", ".rtf", ".odt", ".ods", ".epub",
    ),
    "Imagenes": (
        ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp",
        ".ico", ".tif", ".tiff", ".heic", ".avif",
    ),
    "Videos": (
        ".mp4", ".mkv", ".mov", ".avi", ".wmv", ".flv", ".webm", ".m4v",
    ),
    "Audio": (
        ".mp3", ".wav", ".flac", ".aac", ".ogg", ".m4a", ".wma",
    ),
    "Comprimidos": (
        ".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".tgz",
    ),
    "Codigo": (
        ".py", ".js", ".ts", ".tsx", ".jsx", ".html", ".css", ".scss",
        ".json", ".yaml", ".yml", ".toml", ".xml", ".sql", ".sh",
        ".ps1", ".bat", ".go", ".rs", ".java", ".c", ".cpp", ".h",
    ),
    "Instaladores": (
        ".exe", ".msi", ".dmg", ".pkg", ".deb", ".rpm", ".apk", ".iso",
    ),
}

EXT_TO_CATEGORY: Dict[str, str] = {
    ext: category
    for category, extensions in EXTENSION_CATEGORIES.items()
    for ext in extensions
}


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


def classify_by_type(file_path: Path) -> str:
    return EXT_TO_CATEGORY.get(file_path.suffix.lower(), "Otros")


def classify_by_date(file_path: Path) -> str:
    mtime = datetime.fromtimestamp(file_path.stat().st_mtime)
    return mtime.strftime("%Y-%m")


def resolve_collision(dest_path: Path, reserved: set[Path]) -> Path:
    """Evita sobrescribir archivos existentes o destinos ya planificados."""
    candidate = dest_path
    counter = 1
    while candidate.exists() or candidate in reserved:
        candidate = dest_path.with_name(
            f"{dest_path.stem}_{counter}{dest_path.suffix}"
        )
        counter += 1
    reserved.add(candidate)
    return candidate


def collect_files(root: Path, recursive: bool) -> List[Path]:
    files: List[Path] = []
    iterator = root.rglob("*") if recursive else root.iterdir()
    for item in iterator:
        if not item.is_file():
            continue
        if item.name == MANIFEST_NAME or item.name.startswith("."):
            continue
        if any(part.startswith(".") for part in item.relative_to(root).parts[:-1]):
            continue
        files.append(item)
    return sorted(files)


def build_plan(root: Path, mode: str, recursive: bool) -> List[Tuple[Path, Path]]:
    files = collect_files(root, recursive=recursive)
    reserved: set[Path] = set()
    plan: List[Tuple[Path, Path]] = []

    for src in files:
        if mode == "tipo":
            rel_folder = Path(classify_by_type(src))
        elif mode == "fecha":
            rel_folder = Path(classify_by_date(src))
        elif mode == "tipo-fecha":
            rel_folder = Path(classify_by_type(src)) / classify_by_date(src)
        else:
            raise ValueError(f"Modo no soportado: {mode}")

        target_dir = root / rel_folder
        if src.parent.resolve() == target_dir.resolve():
            continue

        dest = resolve_collision(target_dir / src.name, reserved)
        plan.append((src, dest))

    return plan


def print_plan(root: Path, plan: List[Tuple[Path, Path]], mode: str) -> None:
    if not plan:
        print(f"No hay archivos para mover en: {root}")
        return

    print(f"Vista previa ({mode}) en: {root}")
    print(f"Total de archivos a mover: {len(plan)}\n")
    for src, dest in plan:
        print(f"  {src.relative_to(root)}  ->  {dest.relative_to(root)}")


def apply_plan(
    root: Path,
    plan: List[Tuple[Path, Path]],
    mode: str,
    bot_slug: Optional[str],
) -> int:
    if not plan:
        print(f"No hay archivos para mover en: {root}")
        write_bot_status(bot_slug, "done", f"{root.name} ya estaba ordenado", 100)
        return 0

    created_dirs: List[str] = []
    moves: List[Dict[str, str]] = []
    total = len(plan)

    for idx, (src, dest) in enumerate(plan, start=1):
        for parent in reversed(dest.parent.relative_to(root).parents):
            candidate = root / parent
            if candidate != root and not candidate.exists():
                candidate.mkdir(parents=True, exist_ok=True)
                created_dirs.append(str(candidate.relative_to(root)))

        if not dest.parent.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            created_dirs.append(str(dest.parent.relative_to(root)))

        shutil.move(str(src), str(dest))
        moves.append(
            {
                "from": str(src.relative_to(root)),
                "to": str(dest.relative_to(root)),
            }
        )
        progress = 20 + int((idx / total) * 75)
        write_bot_status(
            bot_slug,
            "working",
            f"Clasificando archivos en {root.name} ({idx}/{total})...",
            progress,
        )

    manifest = {
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "mode": mode,
        "moves": moves,
        "created_dirs": sorted(set(created_dirs), key=len, reverse=True),
    }
    manifest_path = root / MANIFEST_NAME
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    write_bot_status(
        bot_slug,
        "done",
        f"Se ordenaron {len(moves)} archivos en {root.name}",
        100,
    )
    print(f"Listo: se movieron {len(moves)} archivos en {root}.")
    print(f"Manifiesto guardado en {manifest_path} (podés revertir con --undo).")
    return 0


def undo_last_run(root: Path, bot_slug: Optional[str]) -> int:
    manifest_path = root / MANIFEST_NAME
    if not manifest_path.exists():
        print(
            f"No se encontró {MANIFEST_NAME} en {root}. No hay nada para deshacer.",
            file=sys.stderr,
        )
        write_bot_status(bot_slug, "idle", "Sin manifiesto para deshacer", 0)
        return 1

    write_bot_status(bot_slug, "working", f"Revirtiendo cambios en {root.name}...", 40)
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    moves = data.get("moves", [])
    created_dirs = data.get("created_dirs", [])

    restored = 0
    skipped = 0
    for entry in reversed(moves):
        original = root / entry["from"]
        current = root / entry["to"]
        if not current.exists():
            print(f"[AVISO] No se encontró {entry['to']}, se omite.")
            skipped += 1
            continue
        original.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(current), str(original))
        restored += 1

    for rel_dir in created_dirs:
        dir_path = root / rel_dir
        if dir_path.exists() and dir_path.is_dir():
            try:
                dir_path.rmdir()
            except OSError:
                pass

    manifest_path.unlink(missing_ok=True)
    write_bot_status(
        bot_slug,
        "done",
        f"Deshacer completo: {restored} archivos restaurados",
        100,
    )
    print(f"Deshacer completo: {restored} archivos restaurados, {skipped} omitidos.")
    return 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Organiza archivos por tipo o fecha con vista previa y soporte de deshacer."
    )
    parser.add_argument(
        "--path",
        required=True,
        help="Ruta de la carpeta a organizar.",
    )
    parser.add_argument(
        "--mode",
        choices=("tipo", "fecha", "tipo-fecha"),
        default="tipo",
        help="Criterio de ordenamiento (por defecto: tipo).",
    )
    parser.add_argument(
        "--recursive",
        action="store_true",
        help="Incluye subcarpetas al escanear (desactivado por defecto).",
    )
    parser.add_argument(
        "--bot",
        default=os.getenv("ANTIGRAVITY_BOT_SLUG"),
        help="Slug del bot para reportar estado en bots/<slug>/status.json.",
    )
    action_group = parser.add_mutually_exclusive_group()
    action_group.add_argument(
        "--dry-run",
        action="store_true",
        help="Muestra la vista previa sin mover archivos (comportamiento por defecto).",
    )
    action_group.add_argument(
        "--apply",
        action="store_true",
        help="Ejecuta los movimientos y guarda el manifiesto para --undo.",
    )
    action_group.add_argument(
        "--undo",
        action="store_true",
        help="Revierte el último ordenamiento registrado en la carpeta.",
    )
    return parser.parse_args()


def main() -> int:
    configure_stdout()
    args = parse_args()
    root = Path(args.path).expanduser().resolve()

    if not root.exists() or not root.is_dir():
        print(f"Error: la carpeta no existe o no es un directorio: {root}", file=sys.stderr)
        return 1

    if args.undo:
        return undo_last_run(root, bot_slug=args.bot)

    write_bot_status(args.bot, "working", f"Escaneando {root.name}...", 15)
    plan = build_plan(root, mode=args.mode, recursive=args.recursive)

    if args.apply:
        return apply_plan(root, plan, mode=args.mode, bot_slug=args.bot)

    print_plan(root, plan, mode=args.mode)
    if plan:
        write_bot_status(
            args.bot,
            "waiting_approval",
            f"Esperando confirmación para mover {len(plan)} archivos en {root.name}",
            50,
        )
        print("\nModo vista previa (--dry-run): no se movió ningún archivo.")
        print("Para aplicar los cambios, volvé a ejecutar con --apply tras confirmación.")
    else:
        write_bot_status(args.bot, "done", f"{root.name} ya está ordenado", 100)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
