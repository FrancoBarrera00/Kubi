#!/usr/bin/env python3
"""Generador ejecutivo de Panel de Gastos Mensual (.xlsx) con openpyxl.

Crea:
- Pestaña 1 ("Dashboard Mensual"): tarjetas KPI con fórmulas reales (SUM/SUMIF),
  tabla resumen por categoría y gráfico de torta nativo de Excel.
- Pestaña 2 ("Detalle de Movimientos"): tabla estructurada con formato moneda y total.
- Resumen estructurado en bots/raul/workspace/ultimo_balance.json.
- Actualización en vivo de status.json y bots/pipeline_events.json para el Monitor 3D.
"""

from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parents[4]
PIPELINE_EVENTS_PATH = REPO_ROOT / "bots" / "pipeline_events.json"


def configure_stdout() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def write_bot_status(
    bot_slug: Optional[str],
    state: str,
    current_task: str,
    progress: int,
    default_color: str = "#10B981",
) -> None:
    if not bot_slug:
        return
    bot_dir = REPO_ROOT / "bots" / bot_slug
    if not bot_dir.exists():
        return

    status_path = bot_dir / "status.json"
    color = default_color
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
        "updatedAt": now_iso(),
    }
    try:
        status_path.write_text(
            json.dumps(payload, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    except OSError:
        pass


def append_pipeline_event(
    event_type: str,
    sender: str,
    receiver: str,
    text: str,
    file_name: Optional[str] = None,
    file_path: Optional[str] = None,
    summary: Optional[str] = None,
) -> None:
    events: List[Dict[str, Any]] = []
    if PIPELINE_EVENTS_PATH.exists():
        try:
            data = json.loads(PIPELINE_EVENTS_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("events"), list):
                events = data["events"]
        except (OSError, ValueError):
            events = []

    event: Dict[str, Any] = {
        "id": f"evt-{int(datetime.now().timestamp() * 1000)}",
        "type": event_type,
        "from": sender,
        "to": receiver,
        "text": text,
        "timestamp": now_iso(),
    }
    if file_name:
        event["fileName"] = file_name
    if file_path:
        event["filePath"] = file_path
    if summary:
        event["summary"] = summary

    events.append(event)
    events = events[-40:]
    try:
        PIPELINE_EVENTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        PIPELINE_EVENTS_PATH.write_text(
            json.dumps({"events": events}, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    except OSError:
        pass


def format_ars(value: float) -> str:
    return f"${value:,.0f}".replace(",", ".")


def load_gastos(gastos_json: Optional[str], gastos_file: Optional[str]) -> List[Dict[str, Any]]:
    raw_items: Any
    if gastos_file:
        raw_items = json.loads(Path(gastos_file).expanduser().read_text(encoding="utf-8-sig"))
    elif gastos_json:
        raw_items = json.loads(gastos_json)
    else:
        raise ValueError("Debés pasar --gastos-json o --gastos-file.")

    if not isinstance(raw_items, list) or len(raw_items) == 0:
        raise ValueError("La lista de gastos debe ser un array JSON con al menos 1 ítem.")

    normalized: List[Dict[str, Any]] = []
    today_str = datetime.now().strftime("%Y-%m-%d")
    for item in raw_items:
        tipo_raw = str(item.get("tipo", "Variable")).strip().lower()
        tipo = "Fijo" if tipo_raw.startswith("fij") else "Variable"
        estado_raw = str(item.get("estado", "Pagado")).strip().lower()
        estado = "Pendiente" if estado_raw.startswith("pend") else "Pagado"
        normalized.append(
            {
                "categoria": str(item.get("categoria", "Otros")).strip() or "Otros",
                "concepto": str(item.get("concepto", "Sin descripción")).strip() or "Sin descripción",
                "tipo": tipo,
                "monto": float(item.get("monto", 0)),
                "fecha": str(item.get("fecha", today_str)).strip() or today_str,
                "estado": estado,
            }
        )
    return normalized


def build_excel_panel(
    sueldo: float,
    mes: str,
    gastos: List[Dict[str, Any]],
    output_dir: Path,
    bot_slug: Optional[str],
    notify_to: Optional[str],
) -> Dict[str, Any]:
    try:
        import openpyxl  # type: ignore
        from openpyxl.chart import PieChart, Reference  # type: ignore
        from openpyxl.chart.label import DataLabelList  # type: ignore
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side  # type: ignore
        from openpyxl.utils import get_column_letter  # type: ignore
    except ImportError:
        print(
            "Error: falta 'openpyxl'. Instalalo con: pip install openpyxl",
            file=sys.stderr,
        )
        raise SystemExit(1)

    write_bot_status(bot_slug, "working", f"Construyendo Panel_Gastos_{mes}.xlsx...", 35)

    wb = openpyxl.Workbook()
    ws_dash = wb.active
    ws_dash.title = "Dashboard Mensual"
    ws_det = wb.create_sheet(title="Detalle de Movimientos")

    # Paleta oscura / esmeralda ejecutiva
    fill_dark = PatternFill("solid", fgColor="0B1220")
    fill_card = PatternFill("solid", fgColor="111827")
    fill_emerald = PatternFill("solid", fgColor="065F46")
    fill_emerald_soft = PatternFill("solid", fgColor="064E3B")
    fill_zebra = PatternFill("solid", fgColor="F0FDF4")
    fill_white = PatternFill("solid", fgColor="FFFFFF")
    fill_total = PatternFill("solid", fgColor="ECFDF5")
    fill_paid = PatternFill("solid", fgColor="D1FAE5")
    fill_pending = PatternFill("solid", fgColor="FEF3C7")

    font_title = Font(name="Calibri", size=16, bold=True, color="FFFFFF")
    font_subtitle = Font(name="Calibri", size=10, italic=True, color="A7F3D0")
    font_kpi_label = Font(name="Calibri", size=9, bold=True, color="94A3B8")
    font_kpi_label_hi = Font(name="Calibri", size=9, bold=True, color="6EE7B7")
    font_kpi_val = Font(name="Calibri", size=15, bold=True, color="FFFFFF")
    font_kpi_val_hi = Font(name="Calibri", size=15, bold=True, color="34D399")
    font_tbl_hdr = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    font_body = Font(name="Calibri", size=10, color="0F172A")
    font_bold = Font(name="Calibri", size=10, bold=True, color="0F172A")
    font_paid = Font(name="Calibri", size=10, bold=True, color="065F46")
    font_pending = Font(name="Calibri", size=10, bold=True, color="92400E")

    thin_gray = Side(style="thin", color="CBD5E1")
    med_emerald = Side(style="medium", color="10B981")
    border_cell = Border(left=thin_gray, right=thin_gray, top=thin_gray, bottom=thin_gray)
    border_kpi = Border(left=thin_gray, right=thin_gray, top=med_emerald, bottom=thin_gray)

    currency_fmt = "$ #,##0"
    percent_fmt = "0.0%"

    # ------------------------------------------------------------------
    # Pestaña 2: Detalle de Movimientos
    # ------------------------------------------------------------------
    headers = ["Categoría", "Concepto", "Tipo", "Monto", "Fecha", "Estado"]
    ws_det.append(headers)
    ws_det.row_dimensions[1].height = 28

    for col_idx in range(1, len(headers) + 1):
        cell = ws_det.cell(row=1, column=col_idx)
        cell.fill = fill_emerald
        cell.font = font_tbl_hdr
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border_cell

    for idx, g in enumerate(gastos, start=2):
        ws_det.append(
            [g["categoria"], g["concepto"], g["tipo"], g["monto"], g["fecha"], g["estado"]]
        )
        ws_det.row_dimensions[idx].height = 22
        row_fill = fill_zebra if idx % 2 == 0 else fill_white
        for col_idx in range(1, 7):
            c = ws_det.cell(row=idx, column=col_idx)
            c.font = font_body
            c.fill = row_fill
            c.border = border_cell
            if col_idx == 4:
                c.number_format = currency_fmt
                c.alignment = Alignment(horizontal="right", vertical="center")
            elif col_idx in (3, 5, 6):
                c.alignment = Alignment(horizontal="center", vertical="center")
            else:
                c.alignment = Alignment(horizontal="left", vertical="center")

        estado_cell = ws_det.cell(row=idx, column=6)
        if g["estado"] == "Pagado":
            estado_cell.fill = fill_paid
            estado_cell.font = font_paid
        else:
            estado_cell.fill = fill_pending
            estado_cell.font = font_pending

    last_data_row = len(gastos) + 1
    total_row = last_data_row + 1
    ws_det.row_dimensions[total_row].height = 26
    ws_det.cell(row=total_row, column=1, value="TOTAL").font = font_bold
    ws_det.cell(row=total_row, column=4, value=f"=SUM(D2:D{last_data_row})")
    for col_idx in range(1, 7):
        c = ws_det.cell(row=total_row, column=col_idx)
        c.fill = fill_total
        c.font = font_bold
        c.border = border_cell
    ws_det.cell(row=total_row, column=4).number_format = currency_fmt
    ws_det.cell(row=total_row, column=4).alignment = Alignment(horizontal="right", vertical="center")

    ws_det.freeze_panes = "A2"
    ws_det.auto_filter.ref = f"A1:F{last_data_row}"
    det_widths = [20, 34, 14, 18, 14, 14]
    for i, w in enumerate(det_widths, start=1):
        ws_det.column_dimensions[get_column_letter(i)].width = w

    write_bot_status(bot_slug, "working", "Armando Dashboard Mensual y gráfico nativo...", 70)

    # ------------------------------------------------------------------
    # Pestaña 1: Dashboard Mensual
    # ------------------------------------------------------------------
    ws_dash.views.sheetView[0].showGridLines = False
    ws_dash.column_dimensions["A"].width = 3
    dash_widths = {
        "B": 22, "C": 16, "D": 15, "E": 15, "F": 15,
        "G": 15, "H": 16, "I": 16, "J": 15, "K": 15,
    }
    for col_letter, width in dash_widths.items():
        ws_dash.column_dimensions[col_letter].width = width

    # Banner superior
    ws_dash.merge_cells("B2:K2")
    ws_dash.row_dimensions[2].height = 34
    title_cell = ws_dash["B2"]
    title_cell.value = f"PANEL EJECUTIVO DE GASTOS Y AHORRO — {mes}"
    title_cell.font = font_title
    title_cell.fill = fill_dark
    title_cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)

    ws_dash.merge_cells("B3:K3")
    ws_dash.row_dimensions[3].height = 20
    sub_cell = ws_dash["B3"]
    sub_cell.value = "Elaborado por Raúl · Fórmulas dinámicas conectadas a 'Detalle de Movimientos'"
    sub_cell.font = font_subtitle
    sub_cell.fill = fill_dark
    sub_cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)

    for col_idx in range(2, 12):
        ws_dash.cell(row=2, column=col_idx).fill = fill_dark
        ws_dash.cell(row=3, column=col_idx).fill = fill_dark

    # Tarjetas KPI (Fila 5 etiqueta, Fila 6 valor)
    ws_dash.row_dimensions[5].height = 22
    ws_dash.row_dimensions[6].height = 34
    kpi_defs = [
        ("B", "C", "SUELDO NETO", sueldo, currency_fmt, False),
        (
            "D",
            "E",
            "GASTOS FIJOS",
            f"=SUMIF('Detalle de Movimientos'!$C$2:$C${last_data_row},\"Fijo\",'Detalle de Movimientos'!$D$2:$D${last_data_row})",
            currency_fmt,
            False,
        ),
        (
            "F",
            "G",
            "GASTOS VARIABLES",
            f"=SUMIF('Detalle de Movimientos'!$C$2:$C${last_data_row},\"Variable\",'Detalle de Movimientos'!$D$2:$D${last_data_row})",
            currency_fmt,
            False,
        ),
        ("H", "I", "SOBRANTE INVERTIBLE", "=B6-D6-F6", currency_fmt, True),
        ("J", "K", "% DE AHORRO", "=IF(B6>0,H6/B6,0)", percent_fmt, True),
    ]

    for c_start, c_end, label, value, num_fmt, highlight in kpi_defs:
        ws_dash.merge_cells(f"{c_start}5:{c_end}5")
        ws_dash.merge_cells(f"{c_start}6:{c_end}6")
        lbl = ws_dash[f"{c_start}5"]
        val = ws_dash[f"{c_start}6"]
        lbl.value = label
        val.value = value
        val.number_format = num_fmt

        card_fill = fill_emerald_soft if highlight else fill_card
        lbl.font = font_kpi_label_hi if highlight else font_kpi_label
        val.font = font_kpi_val_hi if highlight else font_kpi_val
        lbl.alignment = Alignment(horizontal="center", vertical="center")
        val.alignment = Alignment(horizontal="center", vertical="center")

        for col_let in (c_start, c_end):
            ws_dash[f"{col_let}5"].fill = card_fill
            ws_dash[f"{col_let}6"].fill = card_fill
            ws_dash[f"{col_let}5"].border = border_kpi
            ws_dash[f"{col_let}6"].border = border_cell

    # Resumen por Categoría (B9:E...)
    ws_dash.merge_cells("B8:E8")
    ws_dash.row_dimensions[8].height = 24
    sec_hdr = ws_dash["B8"]
    sec_hdr.value = "DISTRIBUCIÓN POR CATEGORÍA"
    sec_hdr.font = Font(name="Calibri", size=11, bold=True, color="065F46")
    sec_hdr.alignment = Alignment(horizontal="left", vertical="center")

    cat_headers = ["Categoría", "Total Gastado", "% del Gasto", "% del Sueldo"]
    ws_dash.row_dimensions[9].height = 24
    for offset, text in enumerate(cat_headers):
        cell = ws_dash.cell(row=9, column=2 + offset, value=text)
        cell.fill = fill_emerald
        cell.font = font_tbl_hdr
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border_cell

    categories = sorted({g["categoria"] for g in gastos})
    cat_start_row = 10
    cat_end_row = cat_start_row + len(categories) - 1
    cat_total_row = cat_end_row + 1

    for idx, cat in enumerate(categories):
        r = cat_start_row + idx
        ws_dash.row_dimensions[r].height = 22
        r_fill = fill_zebra if idx % 2 == 0 else fill_white

        c_cat = ws_dash.cell(row=r, column=2, value=cat)
        c_tot = ws_dash.cell(
            row=r,
            column=3,
            value=f"=SUMIF('Detalle de Movimientos'!$A$2:$A${last_data_row},B{r},'Detalle de Movimientos'!$D$2:$D${last_data_row})",
        )
        c_pct_g = ws_dash.cell(
            row=r,
            column=4,
            value=f"=IF($C${cat_total_row}>0,C{r}/$C${cat_total_row},0)",
        )
        c_pct_s = ws_dash.cell(
            row=r,
            column=5,
            value=f"=IF($B$6>0,C{r}/$B$6,0)",
        )

        for col_idx, cell in enumerate((c_cat, c_tot, c_pct_g, c_pct_s)):
            cell.fill = r_fill
            cell.font = font_body
            cell.border = border_cell
            if col_idx == 0:
                cell.alignment = Alignment(horizontal="left", vertical="center")
            elif col_idx == 1:
                cell.number_format = currency_fmt
                cell.alignment = Alignment(horizontal="right", vertical="center")
            else:
                cell.number_format = percent_fmt
                cell.alignment = Alignment(horizontal="right", vertical="center")

    ws_dash.row_dimensions[cat_total_row].height = 24
    ws_dash.cell(row=cat_total_row, column=2, value="TOTAL GASTOS")
    ws_dash.cell(row=cat_total_row, column=3, value=f"=SUM(C{cat_start_row}:C{cat_end_row})")
    ws_dash.cell(row=cat_total_row, column=4, value=f"=SUM(D{cat_start_row}:D{cat_end_row})")
    ws_dash.cell(row=cat_total_row, column=5, value=f"=IF($B$6>0,C{cat_total_row}/$B$6,0)")
    for col_idx in range(2, 6):
        c = ws_dash.cell(row=cat_total_row, column=col_idx)
        c.fill = fill_total
        c.font = font_bold
        c.border = border_cell
        if col_idx == 3:
            c.number_format = currency_fmt
            c.alignment = Alignment(horizontal="right", vertical="center")
        elif col_idx in (4, 5):
            c.number_format = percent_fmt
            c.alignment = Alignment(horizontal="right", vertical="center")

    # Gráfico de torta nativo de Excel
    chart = PieChart()
    chart.title = f"Distribución de Gastos ({mes})"
    chart.style = 10
    chart.width = 16
    chart.height = 10.5
    labels = Reference(ws_dash, min_col=2, min_row=cat_start_row, max_row=cat_end_row)
    data = Reference(ws_dash, min_col=3, min_row=9, max_row=cat_end_row)
    chart.add_data(data, titles_from_data=True)
    chart.set_categories(labels)
    chart.dataLabels = DataLabelList()
    chart.dataLabels.showPercent = True
    chart.dataLabels.showCatName = True
    chart.dataLabels.showVal = False
    ws_dash.add_chart(chart, "G8")

    # Guardar archivo Excel
    output_dir.mkdir(parents=True, exist_ok=True)
    excel_name = f"Panel_Gastos_{mes}.xlsx"
    excel_path = output_dir / excel_name
    wb.save(excel_path)

    # Calcular resumen estructurado para ultimo_balance.json
    gastos_fijos = sum(g["monto"] for g in gastos if g["tipo"] == "Fijo")
    gastos_variables = sum(g["monto"] for g in gastos if g["tipo"] == "Variable")
    gastos_totales = gastos_fijos + gastos_variables
    sobrante_mensual = sueldo - gastos_totales
    porcentaje_ahorro = round((sobrante_mensual / sueldo) * 100, 1) if sueldo > 0 else 0.0

    try:
        rel_excel = str(excel_path.resolve().relative_to(REPO_ROOT)).replace("\\", "/")
    except ValueError:
        rel_excel = str(excel_path.resolve())

    balance = {
        "mes": mes,
        "sueldo": sueldo,
        "gastos_fijos": gastos_fijos,
        "gastos_variables": gastos_variables,
        "gastos_totales": gastos_totales,
        "sobrante_mensual": sobrante_mensual,
        "porcentaje_ahorro": porcentaje_ahorro,
        "ruta_excel": rel_excel,
        "nombre_excel": excel_name,
        "generado_en": now_iso(),
    }

    balance_path = output_dir / "ultimo_balance.json"
    balance_path.write_text(
        json.dumps(balance, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    summary_text = (
        f"Sueldo: {format_ars(sueldo)} · Gastos: {format_ars(gastos_totales)} · "
        f"Sobrante invertible: {format_ars(sobrante_mensual)} ({porcentaje_ahorro}%)"
    )

    write_bot_status(
        bot_slug,
        "done",
        f"Excel listo ({excel_name}) · Sobrante: {format_ars(sobrante_mensual)}",
        100,
    )

    if notify_to:
        append_pipeline_event(
            event_type="file_transfer",
            sender=bot_slug or "raul",
            receiver=notify_to,
            text=(
                f"Te paso {excel_name} listo; sobrante disponible: "
                f"{format_ars(sobrante_mensual)} ({porcentaje_ahorro}% de ahorro) "
                "para analizar inversiones rumbo a 2027."
            ),
            file_name=excel_name,
            file_path=rel_excel,
            summary=summary_text,
        )
    else:
        append_pipeline_event(
            event_type="file_ready",
            sender=bot_slug or "raul",
            receiver="usuario",
            text=f"Panel listo: {excel_name}. {summary_text}",
            file_name=excel_name,
            file_path=rel_excel,
            summary=summary_text,
        )

    return balance


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Genera un Panel de Gastos Mensual ejecutivo en Excel (.xlsx) y ultimo_balance.json."
    )
    parser.add_argument("--sueldo", type=float, required=True, help="Sueldo neto mensual en ARS.")
    parser.add_argument(
        "--mes",
        default=datetime.now().strftime("%Y-%m"),
        help="Mes del panel en formato AAAA-MM (por defecto: mes actual).",
    )
    parser.add_argument("--gastos-json", help="Lista JSON de gastos directamente por CLI.")
    parser.add_argument("--gastos-file", help="Ruta a un archivo JSON con la lista de gastos.")
    parser.add_argument(
        "--output-dir",
        default=str(REPO_ROOT / "bots" / "raul" / "workspace"),
        help="Carpeta de salida (por defecto: bots/raul/workspace).",
    )
    parser.add_argument(
        "--bot",
        default=os.getenv("ANTIGRAVITY_BOT_SLUG", "raul"),
        help="Slug del bot para actualizar status.json (por defecto: raul).",
    )
    parser.add_argument(
        "--notify-to",
        default=None,
        help="Slug del bot destino (ej. 'jose') para emitir evento de transferencia de archivo.",
    )
    return parser.parse_args()


def main() -> int:
    configure_stdout()
    args = parse_args()
    try:
        gastos = load_gastos(args.gastos_json, args.gastos_file)
    except (OSError, ValueError) as exc:
        print(f"Error en los datos de entrada: {exc}", file=sys.stderr)
        return 1

    balance = build_excel_panel(
        sueldo=args.sueldo,
        mes=args.mes,
        gastos=gastos,
        output_dir=Path(args.output_dir).expanduser().resolve(),
        bot_slug=args.bot,
        notify_to=args.notify_to,
    )
    print(json.dumps(balance, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
