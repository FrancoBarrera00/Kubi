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

function colLettersToIndex(letters: string): number {
  let n = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    n = n * 26 + (upper.charCodeAt(i) - 64);
  }
  return n;
}

function parseCellCoords(rawAddr: string): { col: number; row: number; norm: string } | null {
  const clean = rawAddr.replace(/\$/g, '').trim().toUpperCase();
  const match = clean.match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  const col = colLettersToIndex(match[1]);
  const row = parseInt(match[2], 10);
  if (!Number.isFinite(col) || !Number.isFinite(row) || col < 1 || row < 1) {
    return null;
  }
  return { col, row, norm: `${match[1]}${row}` };
}

type FormulaToken =
  | { type: 'num'; value: number }
  | { type: 'cell'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string };

function tokenizeFormula(formula: string): FormulaToken[] | null {
  const src = formula.trim().replace(/^=/, '');
  if (!src) return null;
  const tokens: FormulaToken[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ('+-*/():,;'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < src.length && /\d/.test(src[i + 1]))) {
      const rest = src.slice(i);
      const m = rest.match(/^(\d+(?:\.\d+)?|\.\d+)(%?)/);
      if (!m) return null;
      let num = parseFloat(m[1]);
      if (m[2] === '%') num /= 100;
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i += m[0].length;
      continue;
    }
    if (ch === '$' || /[A-Za-z_]/.test(ch)) {
      const rest = src.slice(i);
      const cellMatch = rest.match(/^\$?[A-Za-z]+\$?\d+(?![A-Za-z0-9_])/);
      if (cellMatch && !rest.slice(cellMatch[0].length).trimStart().startsWith('(')) {
        tokens.push({ type: 'cell', value: cellMatch[0] });
        i += cellMatch[0].length;
        continue;
      }
      const identMatch = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (identMatch) {
        tokens.push({ type: 'ident', value: identMatch[0].toUpperCase() });
        i += identMatch[0].length;
        continue;
      }
      return null;
    }
    return null;
  }

  return tokens;
}

function createWorksheetFormulaEvaluator(ws: ExcelJS.Worksheet): (cell: ExcelJS.Cell) => number | null {
  const memo = new Map<string, number | null>();
  const visiting = new Set<string>();

  const getRawFormulaString = (cell: ExcelJS.Cell): string => {
    const raw = cell.value;
    if (raw && typeof raw === 'object') {
      const rec = raw as unknown as Record<string, unknown>;
      if (typeof cell.formula === 'string' && cell.formula.trim()) {
        return cell.formula.trim();
      }
      if (typeof rec.formula === 'string' && rec.formula.trim()) {
        return rec.formula.trim();
      }
    }
    return '';
  };

  const evaluateCellObject = (cell: ExcelJS.Cell, normKey: string): number | null => {
    if (memo.has(normKey)) return memo.get(normKey) ?? null;
    if (visiting.has(normKey)) return null;

    visiting.add(normKey);
    let result: number | null = null;

    try {
      const raw = cell.value;
      if (typeof raw === 'number') {
        result = Number.isFinite(raw) ? raw : null;
      } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed !== '') {
          const parsed = Number(trimmed);
          result = Number.isFinite(parsed) ? parsed : null;
        }
      } else if (raw && typeof raw === 'object') {
        const rec = raw as unknown as Record<string, unknown>;
        if ('formula' in rec || 'sharedFormula' in rec) {
          const precomputed = cell.result ?? rec.result;
          if (typeof precomputed === 'number' && Number.isFinite(precomputed)) {
            result = precomputed;
          } else {
            const formulaStr = getRawFormulaString(cell);
            result = formulaStr ? evaluateFormulaString(formulaStr) : null;
          }
        }
      }
    } finally {
      visiting.delete(normKey);
    }

    memo.set(normKey, result);
    return result;
  };

  const getCellNumericByAddress = (addr: string): number | null => {
    const coords = parseCellCoords(addr);
    if (!coords) return null;
    const targetCell = ws.getCell(coords.row, coords.col);
    return evaluateCellObject(targetCell, coords.norm);
  };

  const getRangeNumericValues = (startAddr: string, endAddr: string): number[] | null => {
    const start = parseCellCoords(startAddr);
    const end = parseCellCoords(endAddr);
    if (!start || !end) return null;

    const minCol = Math.min(start.col, end.col);
    const maxCol = Math.max(start.col, end.col);
    const minRow = Math.min(start.row, end.row);
    const maxRow = Math.max(start.row, end.row);

    if ((maxCol - minCol + 1) * (maxRow - minRow + 1) > 50000) {
      return null;
    }

    const values: number[] = [];
    for (let r = minRow; r <= maxRow; r += 1) {
      const rowObj = ws.getRow(r);
      for (let c = minCol; c <= maxCol; c += 1) {
        const cell = rowObj.getCell(c);
        const val = evaluateCellObject(cell, `R${r}C${c}`);
        if (typeof val === 'number' && Number.isFinite(val)) {
          values.push(val);
        }
      }
    }
    return values;
  };

  const evaluateFormulaString = (formula: string): number | null => {
    const tokens = tokenizeFormula(formula);
    if (!tokens || tokens.length === 0) return null;

    let pos = 0;
    const peek = (): FormulaToken | undefined => tokens[pos];
    const consume = (): FormulaToken | undefined => {
      const tok = tokens[pos];
      pos += 1;
      return tok;
    };

    const parseExpr = (): number | null => {
      let left = parseTerm();
      if (left === null) return null;
      while (true) {
        const tok = peek();
        if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
          consume();
          const right = parseTerm();
          if (right === null) return null;
          left = tok.value === '+' ? left + right : left - right;
        } else {
          break;
        }
      }
      return Number.isFinite(left) ? left : null;
    };

    const parseTerm = (): number | null => {
      let left = parseUnary();
      if (left === null) return null;
      while (true) {
        const tok = peek();
        if (tok?.type === 'op' && (tok.value === '*' || tok.value === '/')) {
          consume();
          const right = parseUnary();
          if (right === null) return null;
          if (tok.value === '/') {
            if (right === 0) return null;
            left /= right;
          } else {
            left *= right;
          }
        } else {
          break;
        }
      }
      return Number.isFinite(left) ? left : null;
    };

    const parseUnary = (): number | null => {
      const tok = peek();
      if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const val = parseUnary();
        if (val === null) return null;
        return tok.value === '-' ? -val : val;
      }
      return parsePrimary();
    };

    const parseFunctionCall = (fnName: string): number | null => {
      const openParen = consume();
      if (openParen?.type !== 'op' || openParen.value !== '(') return null;

      const argsValues: number[] = [];
      const firstTok = peek();
      if (!(firstTok?.type === 'op' && firstTok.value === ')')) {
        while (true) {
          const cur = peek();
          const next = tokens[pos + 1];
          const third = tokens[pos + 2];

          if (
            cur?.type === 'cell' &&
            next?.type === 'op' &&
            next.value === ':' &&
            third?.type === 'cell'
          ) {
            consume();
            consume();
            consume();
            const rangeVals = getRangeNumericValues(cur.value, third.value);
            if (rangeVals === null) return null;
            argsValues.push(...rangeVals);
          } else {
            const val = parseExpr();
            if (val === null) return null;
            argsValues.push(val);
          }

          const sep = peek();
          if (sep?.type === 'op' && (sep.value === ',' || sep.value === ';')) {
            consume();
            continue;
          }
          break;
        }
      }

      const closeParen = consume();
      if (closeParen?.type !== 'op' || closeParen.value !== ')') return null;

      switch (fnName) {
        case 'SUM':
        case 'SUMA':
          return argsValues.reduce((acc, n) => acc + n, 0);
        case 'AVERAGE':
        case 'PROMEDIO':
          return argsValues.length > 0
            ? argsValues.reduce((acc, n) => acc + n, 0) / argsValues.length
            : null;
        case 'MIN':
          return argsValues.length > 0 ? Math.min(...argsValues) : 0;
        case 'MAX':
          return argsValues.length > 0 ? Math.max(...argsValues) : 0;
        default:
          return null;
      }
    };

    const parsePrimary = (): number | null => {
      const tok = peek();
      if (!tok) return null;

      if (tok.type === 'num') {
        consume();
        return tok.value;
      }

      if (tok.type === 'op' && tok.value === '(') {
        consume();
        const inner = parseExpr();
        const close = consume();
        if (close?.type !== 'op' || close.value !== ')') return null;
        return inner;
      }

      if (tok.type === 'ident') {
        consume();
        if (peek()?.type === 'op' && peek()?.value === '(') {
          return parseFunctionCall(tok.value);
        }
        return null;
      }

      if (tok.type === 'cell') {
        consume();
        const val = getCellNumericByAddress(tok.value);
        return val ?? 0;
      }

      return null;
    };

    const evaluated = parseExpr();
    if (evaluated === null || pos !== tokens.length) return null;
    return Number.isFinite(evaluated) ? evaluated : null;
  };

  return (cell: ExcelJS.Cell): number | null => {
    const formulaStr = getRawFormulaString(cell);
    if (!formulaStr) return null;
    const addr = cell.address ? cell.address.replace(/\$/g, '').toUpperCase() : '';
    if (addr && memo.has(addr)) return memo.get(addr) ?? null;
    const res = evaluateFormulaString(formulaStr);
    if (addr) memo.set(addr, res);
    return res;
  };
}

function extractExcelCellValue(
  cell: ExcelJS.Cell,
  evalFormula?: (cell: ExcelJS.Cell) => number | null
): string | number {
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

      const computed = evalFormula?.(cell);
      if (typeof computed === 'number' && Number.isFinite(computed)) {
        return computed;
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
    const evalFormula = createWorksheetFormulaEvaluator(ws);
    const colCount = Math.min(MAX_COLS, Math.max(ws.columnCount, ws.actualColumnCount));
    const rowLimit = Math.min(MAX_ROWS, ws.rowCount);
    const rawRows: Array<Array<string | number>> = [];

    for (let r = 1; r <= rowLimit; r += 1) {
      const row = ws.getRow(r);
      const effectiveCols = Math.min(MAX_COLS, Math.max(colCount, row.cellCount));
      const cells: Array<string | number> = [];
      let hasContent = false;

      for (let c = 1; c <= effectiveCols; c += 1) {
        const val = extractExcelCellValue(row.getCell(c), evalFormula);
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
