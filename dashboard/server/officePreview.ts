import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import JSZip from 'jszip';

export interface ExcelPreviewSheet {
  name: string;
  headers: string[];
  rows: Array<Array<string | number>>;
}

export interface ExcelPreviewResult {
  type: 'xlsx';
  sheets: ExcelPreviewSheet[];
}

export interface WordPreviewResult {
  type: 'docx';
  html: string;
}

export interface PowerPointPreviewSlide {
  index: number;
  title: string;
  items: string[];
}

export interface PowerPointPreviewResult {
  type: 'pptx';
  slides: PowerPointPreviewSlide[];
}

function formatDateIso(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function extractExcelCellValue(cell: ExcelJS.Cell): string | number {
  const raw = cell.value;
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : '';
  }
  if (typeof raw === 'string') {
    return raw;
  }
  if (typeof raw === 'boolean') {
    return raw ? 'TRUE' : 'FALSE';
  }
  if (raw instanceof Date) {
    return formatDateIso(raw);
  }

  if (typeof raw === 'object') {
    const rec = raw as unknown as Record<string, unknown>;

    // Formula or sharedFormula cell
    if ('formula' in rec || 'sharedFormula' in rec) {
      const res = cell.result ?? rec.result;
      if (typeof res === 'number' && Number.isFinite(res)) return res;
      if (typeof res === 'string' && res.trim() !== '') return res;
      if (typeof res === 'boolean') return res ? 'TRUE' : 'FALSE';
      if (res instanceof Date) return formatDateIso(res);
      if (res && typeof res === 'object' && 'error' in res) {
        return String((res as { error?: unknown }).error ?? '');
      }

      const cellText = typeof cell.text === 'string' ? cell.text.trim() : '';
      if (cellText && cellText !== '[object Object]') {
        return cellText;
      }

      const formula = typeof rec.formula === 'string' ? rec.formula.trim() : '';
      if (formula) {
        return formula.startsWith('=') ? formula : `=${formula}`;
      }
      return '';
    }

    // Rich text cell
    if ('richText' in rec && Array.isArray(rec.richText)) {
      return rec.richText
        .map((part) => {
          if (part && typeof part === 'object' && 'text' in part) {
            return String((part as { text?: unknown }).text ?? '');
          }
          return '';
        })
        .join('');
    }

    // Hyperlink cell
    if ('hyperlink' in rec) {
      const label = typeof rec.text === 'string' && rec.text.trim() ? rec.text : rec.hyperlink;
      return typeof label === 'string' ? label : '';
    }

    // Error cell
    if ('error' in rec) {
      return String(rec.error ?? '');
    }

    const fallbackText = typeof cell.text === 'string' ? cell.text.trim() : '';
    if (fallbackText && fallbackText !== '[object Object]') {
      return fallbackText;
    }
  }

  return '';
}

export async function parseExcelPreview(filePath: string): Promise<ExcelPreviewResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);

  const MAX_ROWS = 500;
  const MAX_COLS = 50;
  const sheets: ExcelPreviewSheet[] = [];

  for (const ws of wb.worksheets) {
    const colCount = Math.min(MAX_COLS, Math.max(ws.columnCount, ws.actualColumnCount));
    const rowLimit = Math.min(MAX_ROWS, ws.rowCount);
    const rawRows: Array<Array<string | number>> = [];

    for (let r = 1; r <= rowLimit; r += 1) {
      const row = ws.getRow(r);
      const effectiveCols = Math.min(MAX_COLS, Math.max(colCount, row.cellCount));
      const cells: Array<string | number> = [];
      let hasContent = false;

      for (let c = 1; c <= effectiveCols; c += 1) {
        const val = extractExcelCellValue(row.getCell(c));
        if (val !== '') hasContent = true;
        cells.push(val);
      }

      if (hasContent) {
        rawRows.push(cells);
      }
    }

    if (rawRows.length === 0) {
      sheets.push({ name: ws.name, headers: [], rows: [] });
      continue;
    }

    const maxWidth = rawRows.reduce((acc, r) => Math.max(acc, r.length), 0);
    const firstRow = rawRows[0];
    const headers = Array.from({ length: maxWidth }, (_, idx) => {
      const v = firstRow[idx];
      const text = v !== undefined && v !== null ? String(v).trim() : '';
      return text || `Col ${idx + 1}`;
    });

    const rows = rawRows.slice(1).map((r) =>
      Array.from({ length: maxWidth }, (_, idx) => {
        const v = r[idx];
        return v !== undefined && v !== null ? v : '';
      })
    );

    sheets.push({ name: ws.name, headers, rows });
  }

  return { type: 'xlsx', sheets };
}

function sanitizeDocxHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

export async function parseWordPreview(filePath: string): Promise<WordPreviewResult> {
  const result = await mammoth.convertToHtml({ path: filePath });
  return {
    type: 'docx',
    html: sanitizeDocxHtml(result.value ?? ''),
  };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractParagraphsFromXml(xmlFragment: string): string[] {
  const paragraphs: string[] = [];
  const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
  let pMatch: RegExpExecArray | null;

  while ((pMatch = pRegex.exec(xmlFragment)) !== null) {
    const pBody = pMatch[1];
    const parts: string[] = [];
    let tMatch: RegExpExecArray | null;
    tRegex.lastIndex = 0;
    while ((tMatch = tRegex.exec(pBody)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    const joined = parts.join('').replace(/\s+/g, ' ').trim();
    if (joined) {
      paragraphs.push(joined);
    }
  }

  return paragraphs;
}

export async function parsePowerPointPreview(filePath: string): Promise<PowerPointPreviewResult> {
  const buffer = await fs.readFile(filePath);
  const zip = await JSZip.loadAsync(buffer);

  const slideEntries = Object.keys(zip.files)
    .map((entryName) => {
      const match = entryName.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
      if (!match) return null;
      return { entryName, num: parseInt(match[1], 10) };
    })
    .filter((item): item is { entryName: string; num: number } => item !== null)
    .sort((a, b) => a.num - b.num);

  const slides: PowerPointPreviewSlide[] = [];

  for (let i = 0; i < slideEntries.length; i += 1) {
    const entry = slideEntries[i];
    const xml = await zip.files[entry.entryName].async('text');

    let explicitTitle = '';
    const bodyItems: string[] = [];

    const spRegex = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g;
    let spMatch: RegExpExecArray | null;
    let foundAnyShape = false;

    while ((spMatch = spRegex.exec(xml)) !== null) {
      foundAnyShape = true;
      const spXml = spMatch[1];

      // Ignorar pie de número de diapositiva
      if (/<p:ph\b[^>]*type="sldNum"/i.test(spXml)) {
        continue;
      }

      const paras = extractParagraphsFromXml(spXml);
      if (paras.length === 0) continue;

      const isTitlePlaceholder = /<p:ph\b[^>]*type="(?:title|ctrTitle)"/i.test(spXml);
      if (isTitlePlaceholder && !explicitTitle) {
        explicitTitle = paras.join(' ');
      } else {
        bodyItems.push(...paras);
      }
    }

    // También capturar texto de tablas si existen
    const tblRegex = /<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g;
    let tblMatch: RegExpExecArray | null;
    while ((tblMatch = tblRegex.exec(xml)) !== null) {
      const rowRegex = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(tblMatch[1])) !== null) {
        const cellRegex = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
        const cells: string[] = [];
        let cellMatch: RegExpExecArray | null;
        while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
          const cellText = extractParagraphsFromXml(cellMatch[1]).join(' ');
          if (cellText) cells.push(cellText);
        }
        if (cells.length > 0) {
          bodyItems.push(cells.join(' · '));
        }
      }
    }

    if (!foundAnyShape && bodyItems.length === 0) {
      bodyItems.push(...extractParagraphsFromXml(xml));
    }

    let title = explicitTitle;
    let items = bodyItems;
    if (!title && items.length > 0) {
      title = items[0];
      items = items.slice(1);
    }

    slides.push({
      index: i + 1,
      title: title || `Diapositiva ${i + 1}`,
      items,
    });
  }

  return { type: 'pptx', slides };
}
