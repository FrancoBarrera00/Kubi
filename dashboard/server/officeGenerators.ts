import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import PptxGenJS from 'pptxgenjs';
import PDFDocument from 'pdfkit';

export interface OfficeGenerationResult {
  ok: boolean;
  fileName?: string;
  relativePath?: string;
  downloadUrl?: string;
  mimeType?: string;
  summary?: string;
  sizeBytes?: number;
  error?: string;
}

export const OFFICE_MIME_TYPES: Record<string, string> = {
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.pdf': 'application/pdf',
};

function isInsideDir(baseDir: string, candidate: string): boolean {
  const rel = path.relative(baseDir, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function sanitizeOfficeFileName(raw: string, forcedExt: string): string {
  const base = path.basename(String(raw ?? '').replace(/\\/g, '/'));
  let clean = base
    .normalize('NFC')
    .replace(/[\u2012\u2013\u2014\u2015]/g, '-')
    .replace(/[\u2018\u2019\u201C\u201D\u00AB\u00BB]/g, '')
    .replace(/[^\u0020-\u00FF]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, '_')
    .replace(/^[.\-_]+/, '')
    .trim();

  const extLower = forcedExt.toLowerCase();
  if (!clean) {
    clean = `documento_${Date.now()}${extLower}`;
  }

  const currentExt = path.extname(clean).toLowerCase();
  let stem = currentExt ? clean.slice(0, -currentExt.length) : clean;
  stem = stem.replace(/\.+$/, '').slice(0, 80) || `documento_${Date.now()}`;
  return `${stem}${extLower}`;
}

async function resolveOfficeOutputPath(
  botsDir: string,
  botSlug: string,
  rawFilename: string,
  forcedExt: string
): Promise<{
  targetPath: string;
  fileName: string;
  relativePath: string;
  downloadUrl: string;
}> {
  const wsDir = path.resolve(botsDir, botSlug, 'workspace');
  if (!isInsideDir(botsDir, wsDir)) {
    throw new Error('Ruta de workspace inválida.');
  }
  await fs.mkdir(wsDir, { recursive: true });

  const safeName = sanitizeOfficeFileName(rawFilename, forcedExt);
  const ext = path.extname(safeName);
  const stem = safeName.slice(0, -ext.length);

  let fileName = safeName;
  for (let n = 2; n < 200; n += 1) {
    try {
      await fs.access(path.join(wsDir, fileName));
      fileName = `${stem}-${n}${ext}`;
    } catch {
      break;
    }
  }

  const targetPath = path.resolve(wsDir, fileName);
  if (!isInsideDir(wsDir, targetPath)) {
    throw new Error('Nombre de archivo inválido.');
  }

  return {
    targetPath,
    fileName,
    relativePath: `bots/${botSlug}/workspace/${fileName}`,
    downloadUrl: `/api/files/${encodeURIComponent(botSlug)}/${encodeURIComponent(fileName)}`,
  };
}

function normalizeHex6(raw: unknown, fallback = '1E293B'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{6}$/.test(cleaned)) return cleaned;
  return fallback;
}

function sanitizeSheetName(raw: unknown, index: number, used: Set<string>): string {
  let name = String(raw ?? '')
    .replace(/[*?:\\/[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  if (!name) name = `Hoja ${index + 1}`;
  let candidate = name;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tail = ` ${suffix}`;
    candidate = `${name.slice(0, 31 - tail.length)}${tail}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function resolveColumnIndices(
  rawSpec: unknown,
  columns: string[]
): Set<number> {
  const indices = new Set<number>();
  if (!Array.isArray(rawSpec)) return indices;
  const lowerCols = columns.map((c) => c.trim().toLowerCase());
  for (const item of rawSpec) {
    if (typeof item === 'number' && Number.isInteger(item)) {
      if (item >= 0 && item < columns.length) {
        indices.add(item);
      }
    } else if (typeof item === 'string') {
      const trimmed = item.trim();
      const asNum = Number(trimmed);
      if (trimmed !== '' && Number.isInteger(asNum) && asNum >= 0 && asNum < columns.length) {
        indices.add(asNum);
        continue;
      }
      const idx = lowerCols.indexOf(trimmed.toLowerCase());
      if (idx !== -1) indices.add(idx);
    }
  }
  return indices;
}

function isTotalRowLabel(firstCell: unknown): boolean {
  if (typeof firstCell !== 'string') return false;
  return /^(?:total(?:es)?|subtotal(?:es)?|resumen|saldo|sobrante|neto|general|resultado|balance|ahorro|anual)\b/i.test(
    firstCell.trim()
  );
}

/**
 * Normaliza fórmulas de Excel a sintaxis universal en inglés (compatible con Excel y Google Sheets).
 */
function sanitizeExcelFormula(rawWithEq: string): string {
  let f = rawWithEq.trim();
  if (f.startsWith('=')) f = f.slice(1).trim();
  // Reemplazar nombres de funciones en español si el modelo se deslizó
  const replacements: Array<[RegExp, string]> = [
    [/\bSUMAR\.SI\.CONJUNTO\s*\(/gi, 'SUMIFS('],
    [/\bSUMAR\.SI\s*\(/gi, 'SUMIF('],
    [/\bSUMA\s*\(/gi, 'SUM('],
    [/\bPROMEDIO\.SI\s*\(/gi, 'AVERAGEIF('],
    [/\bPROMEDIO\s*\(/gi, 'AVERAGE('],
    [/\bCONTAR\.SI\s*\(/gi, 'COUNTIF('],
    [/\bCONTARA\s*\(/gi, 'COUNTA('],
    [/\bCONTAR\s*\(/gi, 'COUNT('],
    [/\bSI\.ERROR\s*\(/gi, 'IFERROR('],
    [/\bREDONDEAR\s*\(/gi, 'ROUND('],
    [/\bSI\s*\(/gi, 'IF('],
  ];
  for (const [rx, target] of replacements) {
    f = f.replace(rx, target);
  }
  // Separador de argumentos en inglés (coma en lugar de punto y coma fuera de comillas)
  let inQuotes = false;
  let normalized = '';
  for (let i = 0; i < f.length; i += 1) {
    const ch = f[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      normalized += ch;
    } else if (ch === ';' && !inQuotes) {
      normalized += ',';
    } else {
      normalized += ch;
    }
  }
  return normalized;
}

function inferAutoFormatColumns(
  columns: string[],
  rawRows: unknown[],
  explicitCurrency: Set<number>,
  explicitPercent: Set<number>
): { currencyCols: Set<number>; percentCols: Set<number> } {
  const currencyCols = new Set<number>(explicitCurrency);
  const percentCols = new Set<number>(explicitPercent);

  const monthHeaderRx =
    /^(?:ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|may(?:o)?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sep(?:t(?:iembre)?)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?)$/i;
  const currencyHeaderRx =
    /(?:\$|ars|usd|monto|importe|sueldo|ingreso|gasto|egreso|total|subtotal|ahorro|sobrante|balance|saldo|presupuesto|costo|precio|anual|neto|inversion|inversi[oó]n)/i;
  const percentHeaderRx = /(?:%|porcentaje|tasa|margen|participaci[oó]n|peso|var\.?)/i;

  for (let cIdx = 0; cIdx < columns.length; cIdx += 1) {
    if (currencyCols.has(cIdx) || percentCols.has(cIdx)) continue;
    const header = columns[cIdx].trim();
    let numericCount = 0;
    let formulaCount = 0;
    let maxAbs = 0;

    for (const r of rawRows) {
      if (!Array.isArray(r)) continue;
      const v = r[cIdx];
      if (typeof v === 'number' && Number.isFinite(v)) {
        numericCount += 1;
        maxAbs = Math.max(maxAbs, Math.abs(v));
      } else if (typeof v === 'string' && v.trim().startsWith('=')) {
        formulaCount += 1;
      }
    }

    if (numericCount + formulaCount === 0) continue;

    if (percentHeaderRx.test(header)) {
      percentCols.add(cIdx);
    } else if (
      currencyHeaderRx.test(header) ||
      (monthHeaderRx.test(header) && (maxAbs >= 10 || formulaCount > 0))
    ) {
      currencyCols.add(cIdx);
    }
  }

  return { currencyCols, percentCols };
}

// ============================================================================
// 1. EXCEL (.xlsx) — exceljs
// ============================================================================

export async function createExcelFile(
  botsDir: string,
  botSlug: string,
  rawArgs: Record<string, unknown>
): Promise<OfficeGenerationResult> {
  try {
    const rawFilename =
      typeof rawArgs.filename === 'string' && rawArgs.filename.trim()
        ? rawArgs.filename.trim()
        : `Planilla_${new Date().toISOString().slice(0, 10)}.xlsx`;

    const rawSheets = Array.isArray(rawArgs.sheets) ? rawArgs.sheets : [];
    if (rawSheets.length === 0) {
      return { ok: false, error: 'Indicá al menos una hoja en `sheets` con columnas y filas.' };
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Kubi';
    workbook.created = new Date();
    workbook.calcProperties.fullCalcOnLoad = true;

    const usedNames = new Set<string>();
    const sheetSummaries: string[] = [];

    for (let sIdx = 0; sIdx < rawSheets.length; sIdx += 1) {
      const sheetInput = (rawSheets[sIdx] ?? {}) as Record<string, unknown>;
      const sheetName = sanitizeSheetName(sheetInput.name, sIdx, usedNames);
      const rawColumns = Array.isArray(sheetInput.columns) ? sheetInput.columns : [];
      const columns = rawColumns
        .map((c) => {
          if (typeof c === 'string') return c.trim();
          if (c && typeof c === 'object' && 'header' in c) {
            return String((c as { header?: unknown }).header ?? '').trim();
          }
          return String(c ?? '').trim();
        })
        .filter(Boolean);

      const rawRows = Array.isArray(sheetInput.rows) ? sheetInput.rows : [];
      const effectiveColumns =
        columns.length > 0
          ? columns
          : rawRows.length > 0 && Array.isArray(rawRows[0])
            ? (rawRows[0] as unknown[]).map((_, i) => `Columna ${i + 1}`)
            : ['Detalle'];

      const headerColor = normalizeHex6(sheetInput.themeColor, '1E293B');
      const explicitCurrency = resolveColumnIndices(sheetInput.currencyColumns, effectiveColumns);
      const explicitPercent = resolveColumnIndices(sheetInput.percentColumns, effectiveColumns);
      const { currencyCols, percentCols } = inferAutoFormatColumns(
        effectiveColumns,
        rawRows,
        explicitCurrency,
        explicitPercent
      );

      const ws = workbook.addWorksheet(sheetName, {
        views: [{ state: 'frozen', ySplit: 1 }],
        pageSetup: {
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
        },
      });

      // Encabezado fila 1
      const headerRow = ws.addRow(effectiveColumns);
      headerRow.height = 26;
      headerRow.eachCell((cell) => {
        cell.font = {
          name: 'Calibri',
          size: 11,
          bold: true,
          color: { argb: 'FFFFFFFF' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: `FF${headerColor}` },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: 'center',
          wrapText: true,
        };
        cell.border = {
          top: { style: 'thin', color: { argb: `FF${headerColor}` } },
          bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
          left: { style: 'thin', color: { argb: 'FF334155' } },
          right: { style: 'thin', color: { argb: 'FF334155' } },
        };
      });

      const colWidths = effectiveColumns.map((col, cIdx) =>
        Math.max(currencyCols.has(cIdx) ? 16 : 13, col.length + 5)
      );

      // Filas de datos
      for (let rIdx = 0; rIdx < rawRows.length; rIdx += 1) {
        const rawRow = Array.isArray(rawRows[rIdx]) ? (rawRows[rIdx] as unknown[]) : [rawRows[rIdx]];
        const rowValues = effectiveColumns.map((_, cIdx) => {
          const val = rawRow[cIdx];
          if (val === undefined || val === null) return '';
          if (typeof val === 'string') {
            const trimmed = val.trim();
            if (trimmed.startsWith('=') && trimmed.length > 1) {
              return { formula: sanitizeExcelFormula(trimmed) };
            }
            return val;
          }
          return val;
        });

        const row = ws.addRow(rowValues);
        const isTotal = isTotalRowLabel(rawRow[0]);
        const isAlt = rIdx % 2 === 1;
        row.height = isTotal ? 24 : 21;

        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const cIdx = colNumber - 1;
          const isCurrency = currencyCols.has(cIdx);
          const isPercent = percentCols.has(cIdx);
          const rawVal = rawRow[cIdx];
          const isFormula = typeof rawVal === 'string' && rawVal.trim().startsWith('=');
          const isNumericOrFormula = typeof rawVal === 'number' || isFormula;

          cell.font = {
            name: 'Calibri',
            size: 10.5,
            bold: isTotal,
            color: { argb: isTotal ? 'FF0F172A' : 'FF1E293B' },
          };

          if (isTotal) {
            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: 'FFE2E8F0' },
            };
          } else if (isAlt) {
            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: 'FFF8FAFC' },
            };
          }

          if (isCurrency) {
            cell.numFmt = '"$ "#,##0';
          } else if (isPercent) {
            cell.numFmt = '0.0%';
          }

          cell.alignment = {
            vertical: 'middle',
            horizontal: isCurrency || isPercent || isNumericOrFormula ? 'right' : 'left',
            wrapText: !isNumericOrFormula && String(rawVal ?? '').length > 38,
          };

          cell.border = {
            top: isTotal
              ? { style: 'medium', color: { argb: 'FF475569' } }
              : { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: isTotal
              ? { style: 'double', color: { argb: 'FF0F172A' } }
              : { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          };

          const displayLen = isFormula
            ? isCurrency
              ? 18
              : 16
            : isCurrency
              ? Math.max(16, String(rawVal ?? '').length + 8)
              : isPercent
                ? 12
                : String(rawVal ?? '').length + 4;
          if (displayLen > colWidths[cIdx]) {
            colWidths[cIdx] = Math.min(52, displayLen);
          }
        });
      }

      if (effectiveColumns.length >= 2 && rawRows.length >= 2) {
        ws.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: 1, column: effectiveColumns.length },
        };
      }

      ws.columns = effectiveColumns.map((_, cIdx) => ({
        width: Math.max(13, Math.min(52, colWidths[cIdx] ?? 16)),
      }));

      sheetSummaries.push(`${sheetName} (${rawRows.length} filas)`);
    }

    const out = await resolveOfficeOutputPath(botsDir, botSlug, rawFilename, '.xlsx');
    const arrayBuffer = await workbook.xlsx.writeBuffer();
    const buffer = Buffer.from(arrayBuffer);
    await fs.writeFile(out.targetPath, buffer);

    const summary = `Excel · ${rawSheets.length} ${
      rawSheets.length === 1 ? 'hoja' : 'hojas'
    } (${sheetSummaries.slice(0, 3).join(', ')})`;

    return {
      ok: true,
      fileName: out.fileName,
      relativePath: out.relativePath,
      downloadUrl: out.downloadUrl,
      mimeType: OFFICE_MIME_TYPES['.xlsx'],
      summary,
      sizeBytes: buffer.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error generando el archivo Excel.',
    };
  }
}

export async function inspectExcelSummary(filePath: string): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const stat = await fs.stat(filePath);
  const sizeKb = Math.max(1, Math.round(stat.size / 1024));

  const lines: string[] = [
    `Planilla Excel: ${path.basename(filePath)} (${sizeKb} KB)`,
    `Hojas (${wb.worksheets.length}):`,
  ];

  for (const ws of wb.worksheets) {
    const cols = ws.columnCount;
    const rows = Math.max(0, ws.rowCount - 1);
    const headerCells: string[] = [];
    const firstRow = ws.getRow(1);
    firstRow.eachCell((cell) => {
      const txt = String(cell.text ?? cell.value ?? '').trim();
      if (txt) headerCells.push(txt);
    });
    const previewCols =
      headerCells.length > 0
        ? ` · Columnas: ${headerCells.slice(0, 6).join(', ')}${headerCells.length > 6 ? '…' : ''}`
        : '';
    lines.push(`  • ${ws.name}: ${rows} filas × ${cols} cols${previewCols}`);
  }

  lines.push('');
  lines.push('Usá "Descargar" para abrirlo en Microsoft Excel o Google Sheets.');
  return lines.join('\n');
}

// ============================================================================
// 2. WORD (.docx) — docx
// ============================================================================

export async function createWordFile(
  botsDir: string,
  botSlug: string,
  rawArgs: Record<string, unknown>
): Promise<OfficeGenerationResult> {
  try {
    const rawFilename =
      typeof rawArgs.filename === 'string' && rawArgs.filename.trim()
        ? rawArgs.filename.trim()
        : `Documento_${new Date().toISOString().slice(0, 10)}.docx`;
    const title = String(rawArgs.title ?? 'Documento').trim() || 'Documento';
    const subtitle = typeof rawArgs.subtitle === 'string' ? rawArgs.subtitle.trim() : '';
    const rawSections = Array.isArray(rawArgs.sections) ? rawArgs.sections : [];

    const children: Array<Paragraph | Table> = [];

    // Título principal H1
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 0, after: subtitle ? 100 : 240 },
        border: {
          bottom: {
            color: '1E293B',
            space: 6,
            style: BorderStyle.SINGLE,
            size: 12,
          },
        },
        children: [
          new TextRun({
            text: title,
            bold: true,
            size: 36, // 18pt
            color: '1E293B',
            font: 'Calibri',
          }),
        ],
      })
    );

    if (subtitle) {
      children.push(
        new Paragraph({
          spacing: { before: 40, after: 280 },
          children: [
            new TextRun({
              text: subtitle,
              size: 22, // 11pt
              color: '64748B',
              italics: true,
              font: 'Calibri',
            }),
          ],
        })
      );
    }

    for (const sec of rawSections) {
      const rec = (sec ?? {}) as Record<string, unknown>;
      const heading = typeof rec.heading === 'string' ? rec.heading.trim() : '';
      const paragraphs = Array.isArray(rec.paragraphs)
        ? rec.paragraphs.map((p) => String(p ?? '').trim()).filter(Boolean)
        : [];
      const bullets = Array.isArray(rec.bullets)
        ? rec.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
        : [];

      if (heading) {
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 280, after: 120 },
            children: [
              new TextRun({
                text: heading,
                bold: true,
                size: 27, // 13.5pt
                color: '1E3A5F',
                font: 'Calibri',
              }),
            ],
          })
        );
      }

      for (const pText of paragraphs) {
        children.push(
          new Paragraph({
            spacing: { before: 0, after: 140, line: 276 },
            children: [
              new TextRun({
                text: pText,
                size: 22, // 11pt
                color: '1E293B',
                font: 'Calibri',
              }),
            ],
          })
        );
      }

      for (const bText of bullets) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { before: 40, after: 80, line: 260 },
            children: [
              new TextRun({
                text: bText,
                size: 22,
                color: '1E293B',
                font: 'Calibri',
              }),
            ],
          })
        );
      }

      // Tabla opcional
      if (rec.table && typeof rec.table === 'object') {
        const tbl = rec.table as { headers?: unknown[]; rows?: unknown[][] };
        const headers = Array.isArray(tbl.headers)
          ? tbl.headers.map((h) => String(h ?? '').trim())
          : [];
        const rows = Array.isArray(tbl.rows) ? tbl.rows : [];

        if (headers.length > 0 || rows.length > 0) {
          const colCount = Math.max(
            headers.length,
            ...rows.map((r) => (Array.isArray(r) ? r.length : 0))
          );
          const tableRows: TableRow[] = [];

          if (headers.length > 0) {
            tableRows.push(
              new TableRow({
                tableHeader: true,
                children: Array.from({ length: colCount }).map(
                  (_, cIdx) =>
                    new TableCell({
                      shading: {
                        type: ShadingType.CLEAR,
                        color: 'auto',
                        fill: '1E293B',
                      },
                      margins: { top: 100, bottom: 100, left: 130, right: 130 },
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: headers[cIdx] ?? '',
                              bold: true,
                              size: 20,
                              color: 'FFFFFF',
                              font: 'Calibri',
                            }),
                          ],
                        }),
                      ],
                    })
                ),
              })
            );
          }

          rows.forEach((rowArr, rIdx) => {
            const safeArr = Array.isArray(rowArr) ? rowArr : [rowArr];
            const isAlt = rIdx % 2 === 1;
            const isTotal = isTotalRowLabel(safeArr[0]);
            tableRows.push(
              new TableRow({
                children: Array.from({ length: colCount }).map(
                  (_, cIdx) =>
                    new TableCell({
                      shading: isTotal
                        ? { type: ShadingType.CLEAR, color: 'auto', fill: 'E2E8F0' }
                        : isAlt
                          ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' }
                          : undefined,
                      margins: { top: 85, bottom: 85, left: 130, right: 130 },
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: String(safeArr[cIdx] ?? ''),
                              bold: isTotal,
                              size: 20,
                              color: '1E293B',
                              font: 'Calibri',
                            }),
                          ],
                        }),
                      ],
                    })
                ),
              })
            );
          });

          children.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
                insideVertical: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
              },
              rows: tableRows,
            })
          );

          children.push(new Paragraph({ spacing: { before: 0, after: 140 }, children: [] }));
        }
      }

      // Callout opcional
      if (rec.callout) {
        const calloutTitle =
          typeof rec.callout === 'object' && rec.callout !== null && 'title' in rec.callout
            ? String((rec.callout as { title?: unknown }).title ?? '').trim()
            : '';
        const calloutText =
          typeof rec.callout === 'string'
            ? rec.callout.trim()
            : typeof rec.callout === 'object' && rec.callout !== null && 'text' in rec.callout
              ? String((rec.callout as { text?: unknown }).text ?? '').trim()
              : '';

        if (calloutText) {
          const runs: TextRun[] = [];
          if (calloutTitle) {
            runs.push(
              new TextRun({
                text: `${calloutTitle}: `,
                bold: true,
                size: 21,
                color: '1E40AF',
                font: 'Calibri',
              })
            );
          }
          runs.push(
            new TextRun({
              text: calloutText,
              size: 21,
              color: '1E293B',
              font: 'Calibri',
            })
          );

          children.push(
            new Paragraph({
              spacing: { before: 120, after: 180, line: 264 },
              indent: { left: 180, right: 120 },
              shading: {
                type: ShadingType.CLEAR,
                color: 'auto',
                fill: 'EFF6FF',
              },
              border: {
                left: { style: BorderStyle.SINGLE, size: 24, color: '2563EB', space: 10 },
                top: { style: BorderStyle.SINGLE, size: 4, color: 'DBEAFE', space: 6 },
                bottom: { style: BorderStyle.SINGLE, size: 4, color: 'DBEAFE', space: 6 },
                right: { style: BorderStyle.SINGLE, size: 4, color: 'DBEAFE', space: 6 },
              },
              children: runs,
            })
          );
        }
      }
    }

    const doc = new Document({
      creator: 'Kubi',
      title,
      description: subtitle || title,
      sections: [
        {
          properties: {
            page: {
              margin: {
                top: 1440,
                right: 1440,
                bottom: 1440,
                left: 1440,
              },
            },
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    new TextRun({
                      text: `${title} · Página `,
                      size: 18,
                      color: '94A3B8',
                      font: 'Calibri',
                    }),
                    new TextRun({
                      children: [PageNumber.CURRENT],
                      size: 18,
                      color: '64748B',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
          },
          children,
        },
      ],
    });

    const out = await resolveOfficeOutputPath(botsDir, botSlug, rawFilename, '.docx');
    const buffer = await Packer.toBuffer(doc);
    await fs.writeFile(out.targetPath, buffer);

    const summary = `Word · ${rawSections.length} ${
      rawSections.length === 1 ? 'sección' : 'secciones'
    }`;

    return {
      ok: true,
      fileName: out.fileName,
      relativePath: out.relativePath,
      downloadUrl: out.downloadUrl,
      mimeType: OFFICE_MIME_TYPES['.docx'],
      summary,
      sizeBytes: buffer.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error generando el documento Word.',
    };
  }
}

// ============================================================================
// 3. POWERPOINT (.pptx) — pptxgenjs
// ============================================================================

interface PptThemePalette {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  border: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  tableAltBg: string;
}

const PPT_THEMES: Record<'dark' | 'light' | 'corporate', PptThemePalette> = {
  dark: {
    bg: '0F172A',
    surface: '1E293B',
    text: 'F8FAFC',
    muted: '94A3B8',
    accent: '38BDF8',
    accentSoft: '1E3A5F',
    border: '334155',
    tableHeaderBg: '1E3A5F',
    tableHeaderText: 'FFFFFF',
    tableAltBg: '172033',
  },
  light: {
    bg: 'FFFFFF',
    surface: 'F8FAFC',
    text: '0F172A',
    muted: '475569',
    accent: '2563EB',
    accentSoft: 'EFF6FF',
    border: 'E2E8F0',
    tableHeaderBg: '1E293B',
    tableHeaderText: 'FFFFFF',
    tableAltBg: 'F8FAFC',
  },
  corporate: {
    bg: 'F8FAFC',
    surface: 'FFFFFF',
    text: '1E293B',
    muted: '475569',
    accent: '0284C7',
    accentSoft: 'E0F2FE',
    border: 'CBD5E1',
    tableHeaderBg: '1E293B',
    tableHeaderText: 'FFFFFF',
    tableAltBg: 'F1F5F9',
  },
};

export async function createPowerPointFile(
  botsDir: string,
  botSlug: string,
  rawArgs: Record<string, unknown>
): Promise<OfficeGenerationResult> {
  try {
    const rawFilename =
      typeof rawArgs.filename === 'string' && rawArgs.filename.trim()
        ? rawArgs.filename.trim()
        : `Presentacion_${new Date().toISOString().slice(0, 10)}.pptx`;
    const presTitle = String(rawArgs.title ?? 'Presentación').trim() || 'Presentación';
    const presSubtitle = typeof rawArgs.subtitle === 'string' ? rawArgs.subtitle.trim() : '';
    const rawTheme = String(rawArgs.theme ?? 'corporate').toLowerCase();
    const themeKey: 'dark' | 'light' | 'corporate' =
      rawTheme === 'dark' || rawTheme === 'light' || rawTheme === 'corporate'
        ? rawTheme
        : 'corporate';
    const palette = PPT_THEMES[themeKey];

    const rawSlides = Array.isArray(rawArgs.slides) ? rawArgs.slides : [];
    const PptxCtor =
      (PptxGenJS as unknown as { default?: typeof PptxGenJS }).default ?? PptxGenJS;
    const pptx = new PptxCtor();
    pptx.layout = 'LAYOUT_16x9';
    pptx.title = presTitle;
    pptx.author = 'Kubi';

    const slidesToBuild: Array<Record<string, unknown>> = [];
    const firstSlide = rawSlides[0] as Record<string, unknown> | undefined;
    if (!firstSlide || String(firstSlide.layout ?? '').toLowerCase() !== 'title') {
      slidesToBuild.push({
        layout: 'title',
        heading: presTitle,
        subheading: presSubtitle,
      });
    }
    for (const s of rawSlides) {
      if (s && typeof s === 'object') {
        slidesToBuild.push(s as Record<string, unknown>);
      }
    }

    const totalSlides = slidesToBuild.length;

    const addHeaderAndFooter = (
      slide: PptxGenJS.Slide,
      heading: string,
      subheading: string,
      slideNum: number
    ) => {
      slide.background = { color: palette.bg };
      // Barra superior fina de acento
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 13.33,
        h: 0.1,
        fill: { color: palette.accent },
        line: { type: 'none' },
      });
      // Título del slide
      slide.addText(heading, {
        x: 0.65,
        y: 0.35,
        w: 12.0,
        h: 0.65,
        fontFace: 'Calibri',
        fontSize: 26,
        bold: true,
        color: palette.text,
        valign: 'middle',
      });
      if (subheading) {
        slide.addText(subheading, {
          x: 0.65,
          y: 0.96,
          w: 12.0,
          h: 0.38,
          fontFace: 'Calibri',
          fontSize: 13,
          color: palette.muted,
          valign: 'top',
        });
      }
      // Línea divisoria sutil
      slide.addShape(pptx.ShapeType.line, {
        x: 0.65,
        y: subheading ? 1.4 : 1.08,
        w: 12.0,
        h: 0,
        line: { color: palette.border, width: 1 },
      });
      // Pie de página discreto
      slide.addText(`${presTitle}  ·  ${slideNum} / ${totalSlides}`, {
        x: 0.65,
        y: 7.02,
        w: 12.0,
        h: 0.3,
        fontFace: 'Calibri',
        fontSize: 10,
        color: palette.muted,
        align: 'right',
      });
    };

    slidesToBuild.forEach((s, idx) => {
      const slide = pptx.addSlide();
      const slideNum = idx + 1;
      const layout = String(s.layout ?? 'bullets').toLowerCase();
      const heading = String(s.heading ?? presTitle).trim() || presTitle;
      const subheading = typeof s.subheading === 'string' ? s.subheading.trim() : '';
      const bullets = Array.isArray(s.bullets)
        ? s.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
        : [];
      const speakerNotes =
        typeof s.speakerNotes === 'string' ? s.speakerNotes.trim() : '';

      if (speakerNotes) {
        slide.addNotes(speakerNotes);
      }

      if (layout === 'title') {
        slide.background = { color: themeKey === 'dark' ? '0F172A' : '1E293B' };
        slide.addShape(pptx.ShapeType.rect, {
          x: 0,
          y: 0,
          w: 0.28,
          h: 7.5,
          fill: { color: palette.accent },
          line: { type: 'none' },
        });
        slide.addText(heading, {
          x: 1.0,
          y: 2.15,
          w: 11.4,
          h: 1.8,
          fontFace: 'Calibri',
          fontSize: 40,
          bold: true,
          color: 'FFFFFF',
          valign: 'bottom',
        });
        const coverSub = subheading || presSubtitle;
        if (coverSub) {
          slide.addText(coverSub, {
            x: 1.0,
            y: 4.15,
            w: 10.8,
            h: 1.0,
            fontFace: 'Calibri',
            fontSize: 20,
            color: 'CBD5E1',
            valign: 'top',
          });
        }
        slide.addShape(pptx.ShapeType.rect, {
          x: 1.0,
          y: 3.98,
          w: 2.2,
          h: 0.07,
          fill: { color: palette.accent },
          line: { type: 'none' },
        });
        return;
      }

      addHeaderAndFooter(slide, heading, subheading, slideNum);
      const contentTop = subheading ? 1.62 : 1.32;
      const contentHeight = 5.2;

      if (layout === 'kpi') {
        const rawKpis = Array.isArray(s.kpis) ? s.kpis : [];
        const kpis = rawKpis.slice(0, 6).map((k) => {
          const kr = (k ?? {}) as Record<string, unknown>;
          return {
            label: String(kr.label ?? 'Indicador').trim(),
            value: String(kr.value ?? '—').trim(),
            detail: typeof kr.detail === 'string' ? kr.detail.trim() : '',
          };
        });

        const count = Math.max(1, kpis.length);
        const colsPerRow = count <= 4 ? count : 3;
        const rowsCount = Math.ceil(count / colsPerRow);
        const gapX = 0.3;
        const gapY = 0.3;
        const cardW = (12.0 - gapX * (colsPerRow - 1)) / colsPerRow;
        const cardH = rowsCount === 1 ? 3.1 : (contentHeight - gapY - 0.3) / 2;
        const startY = rowsCount === 1 ? contentTop + 0.5 : contentTop;

        kpis.forEach((kpi, kIdx) => {
          const row = Math.floor(kIdx / colsPerRow);
          const col = kIdx % colsPerRow;
          const x = 0.65 + col * (cardW + gapX);
          const y = startY + row * (cardH + gapY);

          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y,
            w: cardW,
            h: cardH,
            rectRadius: 0.14,
            fill: { color: palette.surface },
            line: { color: palette.border, width: 1.2 },
          });

          slide.addShape(pptx.ShapeType.rect, {
            x,
            y,
            w: cardW,
            h: 0.1,
            fill: { color: palette.accent },
            line: { type: 'none' },
          });

          slide.addText(kpi.label.toUpperCase(), {
            x: x + 0.25,
            y: y + 0.28,
            w: cardW - 0.5,
            h: 0.45,
            fontFace: 'Calibri',
            fontSize: 11,
            bold: true,
            color: palette.muted,
          });

          slide.addText(kpi.value, {
            x: x + 0.25,
            y: y + 0.78,
            w: cardW - 0.5,
            h: 0.95,
            fontFace: 'Calibri',
            fontSize: kpi.value.length > 10 ? 24 : 32,
            bold: true,
            color: palette.accent,
            valign: 'middle',
          });

          if (kpi.detail) {
            slide.addText(kpi.detail, {
              x: x + 0.25,
              y: y + cardH - 0.75,
              w: cardW - 0.5,
              h: 0.6,
              fontFace: 'Calibri',
              fontSize: 11.5,
              color: palette.muted,
              valign: 'top',
            });
          }
        });

        if (bullets.length > 0 && rowsCount === 1) {
          slide.addText(
            bullets.slice(0, 3).map((b) => ({
              text: b,
              options: { bullet: true, breakLine: true, paraSpaceAfter: 6 },
            })),
            {
              x: 0.65,
              y: startY + cardH + 0.35,
              w: 12.0,
              h: 1.35,
              fontFace: 'Calibri',
              fontSize: 13.5,
              color: palette.text,
            }
          );
        }
        return;
      }

      if (layout === 'table' && s.table && typeof s.table === 'object') {
        const tbl = s.table as { headers?: unknown[]; rows?: unknown[][] };
        const headers = Array.isArray(tbl.headers)
          ? tbl.headers.map((h) => String(h ?? '').trim())
          : [];
        const rows = Array.isArray(tbl.rows) ? tbl.rows : [];
        const tableData: PptxGenJS.TableRow[] = [];

        if (headers.length > 0) {
          tableData.push(
            headers.map((h) => ({
              text: h,
              options: {
                bold: true,
                color: palette.tableHeaderText,
                fill: { color: palette.tableHeaderBg },
                fontFace: 'Calibri',
                fontSize: 12.5,
                align: 'left',
                valign: 'middle',
              },
            }))
          );
        }

        rows.slice(0, 15).forEach((rowArr, rIdx) => {
          const cells = Array.isArray(rowArr) ? rowArr : [rowArr];
          const isAlt = rIdx % 2 === 1;
          tableData.push(
            cells.map((c) => ({
              text: String(c ?? ''),
              options: {
                color: palette.text,
                fill: { color: isAlt ? palette.tableAltBg : palette.surface },
                fontFace: 'Calibri',
                fontSize: 11.5,
                valign: 'middle',
              },
            }))
          );
        });

        if (tableData.length > 0) {
          slide.addTable(tableData, {
            x: 0.65,
            y: contentTop + 0.08,
            w: 12.0,
            border: { type: 'solid', pt: 0.75, color: palette.border },
            margin: [6, 10, 6, 10],
            autoPage: false,
          });
        }
        return;
      }

      if (layout === 'two_column') {
        const leftObj =
          s.leftColumn && typeof s.leftColumn === 'object'
            ? (s.leftColumn as { title?: string; bullets?: unknown[] })
            : null;
        const rightObj =
          s.rightColumn && typeof s.rightColumn === 'object'
            ? (s.rightColumn as { title?: string; bullets?: unknown[] })
            : null;

        const mid = Math.ceil(bullets.length / 2);
        const leftBullets = leftObj?.bullets
          ? leftObj.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
          : bullets.slice(0, mid);
        const rightBullets = rightObj?.bullets
          ? rightObj.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
          : bullets.slice(mid);

        const colW = 5.75;
        const columnsSpec = [
          { x: 0.65, title: leftObj?.title?.trim() || '', items: leftBullets },
          { x: 6.9, title: rightObj?.title?.trim() || '', items: rightBullets },
        ];

        for (const col of columnsSpec) {
          slide.addShape(pptx.ShapeType.roundRect, {
            x: col.x,
            y: contentTop,
            w: colW,
            h: contentHeight,
            rectRadius: 0.12,
            fill: { color: palette.surface },
            line: { color: palette.border, width: 1 },
          });

          let textTop = contentTop + 0.25;
          if (col.title) {
            slide.addText(col.title, {
              x: col.x + 0.28,
              y: textTop,
              w: colW - 0.56,
              h: 0.45,
              fontFace: 'Calibri',
              fontSize: 17,
              bold: true,
              color: palette.accent,
            });
            textTop += 0.52;
          }

          if (col.items.length > 0) {
            const fontSize = col.items.length > 6 ? 13 : 15;
            slide.addText(
              col.items.map((item) => ({
                text: item,
                options: { bullet: true, breakLine: true, paraSpaceAfter: 10 },
              })),
              {
                x: col.x + 0.28,
                y: textTop,
                w: colW - 0.56,
                h: contentTop + contentHeight - textTop - 0.2,
                fontFace: 'Calibri',
                fontSize,
                color: palette.text,
                valign: 'top',
              }
            );
          }
        }
        return;
      }

      // Layout por defecto: bullets
      const fontSize = bullets.length > 7 ? 14 : bullets.length > 5 ? 16 : 18;
      if (bullets.length > 0) {
        slide.addText(
          bullets.map((b) => ({
            text: b,
            options: { bullet: true, breakLine: true, paraSpaceAfter: 12 },
          })),
          {
            x: 0.85,
            y: contentTop + 0.12,
            w: 11.6,
            h: contentHeight - 0.2,
            fontFace: 'Calibri',
            fontSize,
            color: palette.text,
            valign: 'top',
          }
        );
      }
    });

    const out = await resolveOfficeOutputPath(botsDir, botSlug, rawFilename, '.pptx');
    const rawOut = await pptx.write({ outputType: 'nodebuffer' });
    const buffer = Buffer.isBuffer(rawOut) ? rawOut : Buffer.from(rawOut as ArrayBuffer);
    await fs.writeFile(out.targetPath, buffer);

    const summary = `PowerPoint · ${totalSlides} ${
      totalSlides === 1 ? 'diapositiva' : 'diapositivas'
    } (${themeKey})`;

    return {
      ok: true,
      fileName: out.fileName,
      relativePath: out.relativePath,
      downloadUrl: out.downloadUrl,
      mimeType: OFFICE_MIME_TYPES['.pptx'],
      summary,
      sizeBytes: buffer.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error generando la presentación PowerPoint.',
    };
  }
}

// ============================================================================
// 4. PDF (.pdf) — pdfkit
// ============================================================================

export async function createPdfFile(
  botsDir: string,
  botSlug: string,
  rawArgs: Record<string, unknown>
): Promise<OfficeGenerationResult> {
  try {
    const rawFilename =
      typeof rawArgs.filename === 'string' && rawArgs.filename.trim()
        ? rawArgs.filename.trim()
        : `Informe_${new Date().toISOString().slice(0, 10)}.pdf`;
    const title = String(rawArgs.title ?? 'Informe').trim() || 'Informe';
    const subtitle = typeof rawArgs.subtitle === 'string' ? rawArgs.subtitle.trim() : '';
    const meta =
      rawArgs.metadata && typeof rawArgs.metadata === 'object'
        ? (rawArgs.metadata as { author?: string; date?: string; subject?: string })
        : {};
    const rawSections = Array.isArray(rawArgs.sections) ? rawArgs.sections : [];

    const PdfCtor =
      (PDFDocument as unknown as { default?: typeof PDFDocument }).default ?? PDFDocument;

    const MARGIN = 50;
    const FOOTER_SPACE = 44;

    const doc = new PdfCtor({
      size: 'A4',
      margin: MARGIN,
      bufferPages: true,
      info: {
        Title: title,
        Author: meta.author || 'Kubi',
        Subject: meta.subject || subtitle || title,
      },
    });

    const chunks: Buffer[] = [];
    const donePromise = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const contentWidth = doc.page.width - MARGIN * 2;
    const maxY = () => doc.page.height - MARGIN - FOOTER_SPACE;

    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > maxY()) {
        doc.addPage();
      }
    };

    // Cabecera con barra de acento
    doc.rect(MARGIN, MARGIN, contentWidth, 4).fill('#1E293B');
    doc.y = MARGIN + 16;

    doc
      .font('Helvetica-Bold')
      .fontSize(20)
      .fillColor('#0F172A')
      .text(title, MARGIN, doc.y, { width: contentWidth });

    if (subtitle) {
      doc.moveDown(0.25);
      doc
        .font('Helvetica')
        .fontSize(11.5)
        .fillColor('#475569')
        .text(subtitle, MARGIN, doc.y, { width: contentWidth });
    }

    const metaParts = [
      meta.date ? `Fecha: ${meta.date}` : `Fecha: ${new Date().toLocaleDateString('es-AR')}`,
      meta.author ? `Autor: ${meta.author}` : '',
      meta.subject ? meta.subject : '',
    ].filter(Boolean);

    if (metaParts.length > 0) {
      doc.moveDown(0.35);
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor('#64748B')
        .text(metaParts.join('   ·   '), MARGIN, doc.y, { width: contentWidth });
    }

    doc.moveDown(0.6);
    doc
      .moveTo(MARGIN, doc.y)
      .lineTo(MARGIN + contentWidth, doc.y)
      .strokeColor('#CBD5E1')
      .lineWidth(0.8)
      .stroke();
    doc.moveDown(0.8);

    // Renderizado de secciones
    for (const sec of rawSections) {
      const rec = (sec ?? {}) as Record<string, unknown>;
      const heading = typeof rec.heading === 'string' ? rec.heading.trim() : '';
      const paragraphs = Array.isArray(rec.paragraphs)
        ? rec.paragraphs.map((p) => String(p ?? '').trim()).filter(Boolean)
        : [];
      const bullets = Array.isArray(rec.bullets)
        ? rec.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
        : [];

      if (heading) {
        // Evitar títulos huérfanos al final de la página
        ensureSpace(70);
        doc
          .font('Helvetica-Bold')
          .fontSize(13.5)
          .fillColor('#1E293B')
          .text(heading, MARGIN, doc.y, { width: contentWidth });
        doc.moveDown(0.35);
      }

      for (const pText of paragraphs) {
        const estH = doc.heightOfString(pText, { width: contentWidth }) + 8;
        ensureSpace(Math.min(estH, 80));
        doc
          .font('Helvetica')
          .fontSize(10.5)
          .fillColor('#1E293B')
          .text(pText, MARGIN, doc.y, { width: contentWidth, lineGap: 3 });
        doc.moveDown(0.45);
      }

      for (const bText of bullets) {
        const bWidth = contentWidth - 18;
        const estH = doc.heightOfString(bText, { width: bWidth }) + 6;
        ensureSpace(Math.min(estH, 60));
        const bulletY = doc.y;
        doc.circle(MARGIN + 6, bulletY + 5.5, 2.2).fill('#2563EB');
        doc
          .font('Helvetica')
          .fontSize(10.5)
          .fillColor('#1E293B')
          .text(bText, MARGIN + 18, bulletY, { width: bWidth, lineGap: 2.5 });
        doc.moveDown(0.3);
      }

      if (bullets.length > 0) {
        doc.moveDown(0.25);
      }

      // Tabla con salto de página limpio fila por fila
      if (rec.table && typeof rec.table === 'object') {
        const tbl = rec.table as { headers?: unknown[]; rows?: unknown[][] };
        const headers = Array.isArray(tbl.headers)
          ? tbl.headers.map((h) => String(h ?? '').trim())
          : [];
        const rows = Array.isArray(tbl.rows) ? tbl.rows : [];
        const colCount = Math.max(
          headers.length,
          ...rows.map((r) => (Array.isArray(r) ? r.length : 0))
        );

        if (colCount > 0) {
          const colW = contentWidth / colCount;
          const cellPadX = 6;
          const cellPadY = 6;

          const drawTableHeader = () => {
            if (headers.length === 0) return;
            let headerH = 22;
            doc.font('Helvetica-Bold').fontSize(9.5);
            for (let c = 0; c < colCount; c += 1) {
              const h = doc.heightOfString(headers[c] ?? '', { width: colW - cellPadX * 2 });
              headerH = Math.max(headerH, h + cellPadY * 2);
            }
            ensureSpace(headerH + 24);
            const y = doc.y;
            doc.rect(MARGIN, y, contentWidth, headerH).fill('#1E293B');
            for (let c = 0; c < colCount; c += 1) {
              doc
                .font('Helvetica-Bold')
                .fontSize(9.5)
                .fillColor('#FFFFFF')
                .text(headers[c] ?? '', MARGIN + c * colW + cellPadX, y + cellPadY, {
                  width: colW - cellPadX * 2,
                });
            }
            doc.y = y + headerH;
          };

          drawTableHeader();

          rows.forEach((rawRow, rIdx) => {
            const cells = Array.isArray(rawRow) ? rawRow : [rawRow];
            const isTotal = isTotalRowLabel(cells[0]);
            doc.font(isTotal ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
            let rowH = 20;
            for (let c = 0; c < colCount; c += 1) {
              const h = doc.heightOfString(String(cells[c] ?? ''), {
                width: colW - cellPadX * 2,
              });
              rowH = Math.max(rowH, h + cellPadY * 2);
            }

            if (doc.y + rowH > maxY()) {
              doc.addPage();
              drawTableHeader();
            }

            const y = doc.y;
            if (isTotal) {
              doc.rect(MARGIN, y, contentWidth, rowH).fill('#E2E8F0');
            } else if (rIdx % 2 === 1) {
              doc.rect(MARGIN, y, contentWidth, rowH).fill('#F8FAFC');
            }

            doc
              .rect(MARGIN, y, contentWidth, rowH)
              .strokeColor('#E2E8F0')
              .lineWidth(0.5)
              .stroke();

            for (let c = 0; c < colCount; c += 1) {
              doc
                .font(isTotal ? 'Helvetica-Bold' : 'Helvetica')
                .fontSize(9.5)
                .fillColor('#0F172A')
                .text(String(cells[c] ?? ''), MARGIN + c * colW + cellPadX, y + cellPadY, {
                  width: colW - cellPadX * 2,
                });
            }
            doc.y = y + rowH;
          });

          doc.moveDown(0.7);
        }
      }

      // Bloque de totales / resumen
      if (rec.summaryBlock && typeof rec.summaryBlock === 'object') {
        const sb = rec.summaryBlock as {
          title?: string;
          items?: Array<{ label?: string; value?: string; highlight?: boolean }>;
        };
        const items = Array.isArray(sb.items) ? sb.items : [];
        if (items.length > 0) {
          const boxH = 26 + items.length * 22 + (sb.title ? 20 : 0);
          ensureSpace(boxH + 10);
          const startY = doc.y;
          doc
            .roundedRect(MARGIN, startY, contentWidth, boxH, 6)
            .fillAndStroke('#F1F5F9', '#CBD5E1');
          doc.rect(MARGIN, startY, 4, boxH).fill('#2563EB');

          let curY = startY + 12;
          if (sb.title) {
            doc
              .font('Helvetica-Bold')
              .fontSize(11)
              .fillColor('#0F172A')
              .text(sb.title, MARGIN + 16, curY, { width: contentWidth - 32 });
            curY += 20;
          }

          for (const it of items) {
            const bold = Boolean(it.highlight);
            doc
              .font(bold ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(bold ? 11 : 10)
              .fillColor(bold ? '#0F172A' : '#334155')
              .text(String(it.label ?? ''), MARGIN + 16, curY, {
                width: contentWidth * 0.62,
              });
            doc
              .font('Helvetica-Bold')
              .fontSize(bold ? 11.5 : 10)
              .fillColor(bold ? '#1D4ED8' : '#0F172A')
              .text(String(it.value ?? ''), MARGIN + contentWidth * 0.62, curY, {
                width: contentWidth * 0.38 - 16,
                align: 'right',
              });
            curY += 22;
          }

          doc.y = startY + boxH + 14;
        }
      }
    }

    // Numeración automática en todas las páginas
    const pageRange = doc.bufferedPageRange();
    const totalPages = pageRange.count;
    for (let i = 0; i < totalPages; i += 1) {
      doc.switchToPage(pageRange.start + i);
      const footerY = doc.page.height - MARGIN + 8;
      doc
        .moveTo(MARGIN, footerY - 8)
        .lineTo(MARGIN + contentWidth, footerY - 8)
        .strokeColor('#E2E8F0')
        .lineWidth(0.5)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#94A3B8')
        .text(
          `Página ${i + 1} de ${totalPages}`,
          MARGIN,
          footerY,
          { width: contentWidth, align: 'right', lineBreak: false }
        );
    }

    doc.end();
    const buffer = await donePromise;

    const out = await resolveOfficeOutputPath(botsDir, botSlug, rawFilename, '.pdf');
    await fs.writeFile(out.targetPath, buffer);

    const summary = `PDF · ${totalPages} ${totalPages === 1 ? 'página' : 'páginas'} · ${
      rawSections.length
    } ${rawSections.length === 1 ? 'sección' : 'secciones'}`;

    return {
      ok: true,
      fileName: out.fileName,
      relativePath: out.relativePath,
      downloadUrl: out.downloadUrl,
      mimeType: OFFICE_MIME_TYPES['.pdf'],
      summary,
      sizeBytes: buffer.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error generando el archivo PDF.',
    };
  }
}
