---
name: generar-excel-gastos
description: Genera un panel Excel ejecutivo (.xlsx) con Dashboard Mensual (KPIs, fórmulas SUM/SUMIF y gráfico nativo), Detalle de Movimientos y exporta ultimo_balance.json para coordinación con otros bots.
---

# Skill: Generar Excel de Gastos

Usá esta skill cuando **Raúl** (u otro bot financiero) necesite generar un panel de gastos mensuales profesional en Excel (`.xlsx`) y compartir el resumen numérico con **José**.

## Herramienta

Script Python (requiere `openpyxl`, incluido en `requirements.txt`):
`.agents/skills/generar-excel-gastos/tools/generador_excel_gastos.py`

## Uso

```bash
python .agents/skills/generar-excel-gastos/tools/generador_excel_gastos.py \
  --sueldo 2500000 \
  --mes 2026-12 \
  --gastos-file "bots/raul/workspace/gastos_input.json" \
  --bot raul \
  --notify-to jose
```

También podés pasar los gastos directo con `--gastos-json '[...]'`.

### Formato de cada gasto en JSON
```json
[
  {
    "categoria": "Vivienda",
    "concepto": "Alquiler + expensas",
    "tipo": "Fijo",
    "monto": 650000,
    "fecha": "2026-12-05",
    "estado": "Pagado"
  }
]
```

## Salidas generadas
1. `bots/raul/workspace/Panel_Gastos_YYYY-MM.xlsx`:
   - **Dashboard Mensual:** 5 tarjetas KPI con fórmulas dinámicas, resumen por categoría (`SUMIF`) y gráfico de torta nativo de Excel.
   - **Detalle de Movimientos:** tabla completa con formato `$ #,##0`, filtro automático y fila total (`SUM`).
2. `bots/raul/workspace/ultimo_balance.json`: resumen estructurado (`sueldo`, `gastos_totales`, `sobrante_mensual`, `ruta_excel`) listo para que **José** lo lea.
3. Actualiza `bots/raul/status.json` y registra eventos en `bots/pipeline_events.json` para que el Monitor 3D anime la transferencia del archivo `.xlsx`.
