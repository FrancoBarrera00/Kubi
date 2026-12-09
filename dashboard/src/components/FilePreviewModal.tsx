import { useEffect, useMemo, useState } from 'react';
import {
  X,
  FileText,
  FileSpreadsheet,
  FileCode2,
  Presentation,
  FolderOpen,
  Download,
  Copy,
  Check,
  Loader2,
  Eye,
  Code2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { MarkdownText } from './MarkdownText';
import { apiFetch, safeDownloadFile } from '../utils/apiClient';

const PREVIEWABLE_EXTENSIONS = new Set([
  'md',
  'csv',
  'txt',
  'json',
  'html',
  'xlsx',
  'docx',
  'pptx',
  'pdf',
]);

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx !== -1 ? fileName.slice(idx + 1).toLowerCase() : '';
}

export function isPreviewableFile(fileName: string): boolean {
  return PREVIEWABLE_EXTENSIONS.has(getFileExtension(fileName));
}

export interface PreviewFileTarget {
  fileName: string;
  relativePath: string;
  downloadUrl: string;
  summary?: string;
}

interface ExcelSheetData {
  name: string;
  headers: string[];
  rows: Array<Array<string | number>>;
}

interface PowerPointSlideData {
  index: number;
  title: string;
  items: string[];
}

interface FilePreviewApiResponse {
  type?: 'xlsx' | 'docx' | 'pptx';
  content?: string;
  sheets?: ExcelSheetData[];
  html?: string;
  slides?: PowerPointSlideData[];
  error?: string;
}

interface FilePreviewModalProps {
  file: PreviewFileTarget;
  onOpenFolder: (relativePath: string) => void;
  onClose: () => void;
}

function detectCsvDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  let tabs = 0;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  if (tabs > commas && tabs > semicolons) return '\t';
  if (semicolons > commas) return ';';
  return ',';
}

function parseCsv(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const delimiter = detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function formatExcelCellDisplay(value: string | number | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return Number.isInteger(value)
      ? value.toLocaleString('es-AR')
      : value.toLocaleString('es-AR', { maximumFractionDigits: 4 });
  }
  return String(value);
}

export function FilePreviewModal({
  file,
  onOpenFolder,
  onClose,
}: FilePreviewModalProps) {
  const [content, setContent] = useState<string>('');
  const [xlsxSheets, setXlsxSheets] = useState<ExcelSheetData[] | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [docxHtml, setDocxHtml] = useState<string | null>(null);
  const [pptxSlides, setPptxSlides] = useState<PowerPointSlideData[] | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [htmlViewMode, setHtmlViewMode] = useState<'code' | 'render'>('render');

  const ext = useMemo(() => getFileExtension(file.fileName), [file.fileName]);
  const isPdf = ext === 'pdf';
  const pdfInlineUrl = useMemo(
    () => `${file.downloadUrl}${file.downloadUrl.includes('?') ? '&' : '?'}inline=1`,
    [file.downloadUrl]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDownloadError(null);
    setContent('');
    setXlsxSheets(null);
    setActiveSheetIdx(0);
    setDocxHtml(null);
    setPptxSlides(null);
    setActiveSlideIdx(0);
    setCopied(false);

    if (isPdf) {
      apiFetch(pdfInlineUrl, { method: 'GET', cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(data.error || 'No se pudo cargar la vista previa del PDF.');
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : 'Error cargando el PDF.');
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }

    apiFetch(`/api/file-preview?path=${encodeURIComponent(file.relativePath)}`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as FilePreviewApiResponse;
        if (!res.ok) {
          throw new Error(data.error || 'No se pudo cargar la vista previa del archivo.');
        }
        if (cancelled) return;

        if (data.type === 'xlsx' && Array.isArray(data.sheets)) {
          setXlsxSheets(data.sheets);
          setActiveSheetIdx(0);
        } else if (data.type === 'docx' && typeof data.html === 'string') {
          setDocxHtml(data.html);
        } else if (data.type === 'pptx' && Array.isArray(data.slides)) {
          setPptxSlides(data.slides);
          setActiveSlideIdx(0);
        } else {
          setContent(typeof data.content === 'string' ? data.content : '');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Error leyendo el archivo.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file.relativePath, isPdf, pdfInlineUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
        return;
      }
      if (pptxSlides && pptxSlides.length > 1) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setActiveSlideIdx((prev) => Math.min(pptxSlides.length - 1, prev + 1));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setActiveSlideIdx((prev) => Math.max(0, prev - 1));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, pptxSlides]);

  const formattedJson = useMemo(() => {
    if (ext !== 'json' || !content) return content;
    try {
      return JSON.stringify(JSON.parse(content), null, 2);
    } catch {
      return content;
    }
  }, [ext, content]);

  const csvData = useMemo(() => {
    if (ext !== 'csv' || !content) return null;
    const rows = parseCsv(content);
    if (rows.length === 0) return null;
    const headers = rows[0];
    const body = rows.slice(1);
    const colCount = Math.max(headers.length, ...body.map((r) => r.length));
    return { headers, body, colCount };
  }, [ext, content]);

  const activeXlsxSheet = useMemo(() => {
    if (!xlsxSheets || xlsxSheets.length === 0) return null;
    const safeIdx = Math.min(activeSheetIdx, xlsxSheets.length - 1);
    const sheet = xlsxSheets[safeIdx];
    const colCount = Math.max(
      sheet.headers.length,
      ...sheet.rows.map((r) => r.length)
    );
    return { ...sheet, colCount };
  }, [xlsxSheets, activeSheetIdx]);

  const activePptxSlide = useMemo(() => {
    if (!pptxSlides || pptxSlides.length === 0) return null;
    const safeIdx = Math.min(activeSlideIdx, pptxSlides.length - 1);
    return pptxSlides[safeIdx];
  }, [pptxSlides, activeSlideIdx]);

  const copyableText = useMemo(() => {
    if (ext === 'json') return formattedJson;
    if (xlsxSheets && activeXlsxSheet) {
      const headerLine = activeXlsxSheet.headers.join('\t');
      const bodyLines = activeXlsxSheet.rows.map((r) =>
        r.map((c) => (c === undefined || c === null ? '' : String(c))).join('\t')
      );
      return [headerLine, ...bodyLines].join('\n').trim();
    }
    if (docxHtml !== null) {
      return docxHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
    if (pptxSlides && activePptxSlide) {
      return [activePptxSlide.title, ...activePptxSlide.items].filter(Boolean).join('\n');
    }
    return content;
  }, [ext, formattedJson, xlsxSheets, activeXlsxSheet, docxHtml, pptxSlides, activePptxSlide, content]);

  const handleCopy = async () => {
    if (!copyableText) return;
    try {
      await navigator.clipboard.writeText(copyableText);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = copyableText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await safeDownloadFile(file.downloadUrl, file.fileName);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'No se pudo descargar el archivo.'
      );
    } finally {
      setDownloading(false);
    }
  };

  const renderIcon = () => {
    if (ext === 'csv' || ext === 'xlsx') return <FileSpreadsheet size={18} />;
    if (ext === 'pptx') return <Presentation size={18} />;
    if (ext === 'json' || ext === 'html') return <FileCode2 size={18} />;
    return <FileText size={18} />;
  };

  const headerStatsLabel = useMemo(() => {
    if (csvData) return `${csvData.body.length} filas · ${csvData.colCount} cols`;
    if (activeXlsxSheet && xlsxSheets) {
      const sheetsTag = xlsxSheets.length > 1 ? `${xlsxSheets.length} hojas · ` : '';
      return `${sheetsTag}${activeXlsxSheet.rows.length} filas · ${activeXlsxSheet.colCount} cols`;
    }
    if (pptxSlides && pptxSlides.length > 0) {
      return `${pptxSlides.length} ${pptxSlides.length === 1 ? 'diapositiva' : 'diapositivas'}`;
    }
    return null;
  }, [csvData, activeXlsxSheet, xlsxSheets, pptxSlides]);

  return (
    <div
      className="modal-backdrop kubo-preview-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de ${file.fileName}`}
    >
      <div
        className="kubo-preview-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="kubo-preview-header">
          <div className="kubo-preview-title-group">
            <span className={`kubo-preview-badge ext-${ext || 'txt'}`}>
              {renderIcon()}
            </span>
            <div className="kubo-preview-meta">
              <div className="kubo-preview-name-row">
                <h2 title={file.fileName}>{file.fileName}</h2>
                <span className="kubo-preview-ext-pill">
                  {(ext || 'FILE').toUpperCase()}
                </span>
                {headerStatsLabel && (
                  <span className="kubo-preview-stats-pill">
                    {headerStatsLabel}
                  </span>
                )}
              </div>
              <p className="kubo-preview-path" title={file.relativePath}>
                {file.relativePath}
              </p>
            </div>
          </div>

          <div className="kubo-preview-actions">
            {ext === 'html' && !loading && !error && (
              <div className="kubo-preview-segmented" role="tablist" aria-label="Modo de vista HTML">
                <button
                  type="button"
                  role="tab"
                  aria-selected={htmlViewMode === 'render'}
                  className={htmlViewMode === 'render' ? 'active' : ''}
                  onClick={() => setHtmlViewMode('render')}
                >
                  <Eye size={12} />
                  <span>Vista</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={htmlViewMode === 'code'}
                  className={htmlViewMode === 'code' ? 'active' : ''}
                  onClick={() => setHtmlViewMode('code')}
                >
                  <Code2 size={12} />
                  <span>Código</span>
                </button>
              </div>
            )}

            {!isPdf && (
              <button
                type="button"
                className={`kubo-preview-btn ${copied ? 'is-copied' : ''}`}
                onClick={() => void handleCopy()}
                disabled={loading || !copyableText}
                title="Copiar contenido al portapapeles"
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? 'Copiado' : 'Copiar contenido'}</span>
              </button>
            )}

            <button
              type="button"
              className="kubo-preview-btn primary"
              onClick={() => void handleDownload()}
              disabled={downloading}
              title="Descargar archivo"
            >
              {downloading ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
              <span>{downloading ? 'Descargando...' : 'Descargar'}</span>
            </button>

            <button
              type="button"
              className="kubo-preview-icon-btn"
              onClick={() => onOpenFolder(file.relativePath)}
              title="Mostrar en el Explorador"
              aria-label="Mostrar en el Explorador"
            >
              <FolderOpen size={15} />
            </button>

            <button
              type="button"
              className="kubo-preview-icon-btn"
              onClick={onClose}
              title="Cerrar (Esc)"
              aria-label="Cerrar vista previa"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="kubo-preview-body">
          {downloadError && (
            <div className="kubo-preview-download-error" role="alert">
              {downloadError}
            </div>
          )}
          {loading ? (
            <div className="kubo-preview-state">
              <Loader2 size={20} className="spin" />
              <span>Cargando vista previa...</span>
            </div>
          ) : error ? (
            <div className="kubo-preview-state is-error">
              <p>{error}</p>
            </div>
          ) : isPdf ? (
            <iframe
              className="kubo-preview-pdf-frame"
              title={`Vista previa PDF: ${file.fileName}`}
              src={pdfInlineUrl}
            />
          ) : xlsxSheets !== null ? (
            xlsxSheets.length === 0 ? (
              <div className="kubo-preview-state">
                <span>El libro Excel no contiene hojas visibles.</span>
              </div>
            ) : (
              <div className="kubo-xlsx-viewer">
                <div
                  className="kubo-xlsx-tabs"
                  role="tablist"
                  aria-label="Hojas del libro Excel"
                >
                  {xlsxSheets.map((sheet, idx) => (
                    <button
                      key={`${sheet.name}-${idx}`}
                      type="button"
                      role="tab"
                      aria-selected={idx === activeSheetIdx}
                      className={`kubo-xlsx-tab ${idx === activeSheetIdx ? 'active' : ''}`}
                      onClick={() => setActiveSheetIdx(idx)}
                    >
                      <span>{sheet.name}</span>
                      <span className="kubo-xlsx-tab-count">{sheet.rows.length}</span>
                    </button>
                  ))}
                </div>

                {activeXlsxSheet && activeXlsxSheet.colCount > 0 ? (
                  <div className="kubo-csv-wrap kubo-xlsx-table-wrap">
                    <table className="kubo-csv-table">
                      <thead>
                        <tr>
                          <th className="kubo-csv-row-num">#</th>
                          {Array.from({ length: activeXlsxSheet.colCount }).map((_, cIdx) => (
                            <th key={cIdx} className="pr-4">
                              {activeXlsxSheet.headers[cIdx] ?? `Col ${cIdx + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {activeXlsxSheet.rows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            <td className="kubo-csv-row-num">{rIdx + 1}</td>
                            {Array.from({ length: activeXlsxSheet.colCount }).map((_, cIdx) => {
                              const rawVal = row[cIdx];
                              const text = formatExcelCellDisplay(rawVal);
                              const isNum = typeof rawVal === 'number';
                              return (
                                <td
                                  key={cIdx}
                                  className={isNum ? 'is-numeric pr-4' : 'pr-4'}
                                  title={text}
                                >
                                  {text}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="kubo-preview-state">
                    <span>Esta hoja está vacía.</span>
                  </div>
                )}
              </div>
            )
          ) : docxHtml !== null ? (
            !docxHtml.trim() ? (
              <div className="kubo-preview-state">
                <span>El documento Word está vacío.</span>
              </div>
            ) : (
              <div className="kubo-docx-canvas">
                <article
                  className="kubo-docx-page"
                  dangerouslySetInnerHTML={{ __html: docxHtml }}
                />
              </div>
            )
          ) : pptxSlides !== null ? (
            pptxSlides.length === 0 || !activePptxSlide ? (
              <div className="kubo-preview-state">
                <span>La presentación no contiene diapositivas legibles.</span>
              </div>
            ) : (
              <div className="kubo-pptx-viewer">
                <div className="kubo-pptx-stage">
                  <div className="kubo-pptx-slide">
                    <div className="kubo-pptx-slide-top">
                      <span className="kubo-pptx-slide-kicker">
                        DIAPOSITIVA {activePptxSlide.index} DE {pptxSlides.length}
                      </span>
                    </div>
                    <h3 className="kubo-pptx-slide-title">{activePptxSlide.title}</h3>
                    {activePptxSlide.items.length > 0 ? (
                      <ul className="kubo-pptx-slide-list">
                        {activePptxSlide.items.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="kubo-pptx-slide-empty">
                        Diapositiva de portada o contenido visual.
                      </p>
                    )}
                  </div>
                </div>

                <div className="kubo-pptx-nav">
                  <button
                    type="button"
                    className="kubo-pptx-nav-btn"
                    onClick={() => setActiveSlideIdx((prev) => Math.max(0, prev - 1))}
                    disabled={activeSlideIdx === 0}
                  >
                    <ChevronLeft size={15} />
                    <span>Anterior</span>
                  </button>

                  <span className="kubo-pptx-counter" aria-live="polite">
                    Slide {activeSlideIdx + 1} / {pptxSlides.length}
                  </span>

                  <button
                    type="button"
                    className="kubo-pptx-nav-btn"
                    onClick={() =>
                      setActiveSlideIdx((prev) => Math.min(pptxSlides.length - 1, prev + 1))
                    }
                    disabled={activeSlideIdx >= pptxSlides.length - 1}
                  >
                    <span>Siguiente</span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )
          ) : !content.trim() ? (
            <div className="kubo-preview-state">
              <span>El archivo está vacío.</span>
            </div>
          ) : ext === 'md' ? (
            <div className="kubo-preview-markdown">
              <MarkdownText text={content} />
            </div>
          ) : ext === 'csv' && csvData ? (
            <div className="kubo-csv-wrap">
              <table className="kubo-csv-table">
                <thead>
                  <tr>
                    <th className="kubo-csv-row-num">#</th>
                    {Array.from({ length: csvData.colCount }).map((_, cIdx) => (
                      <th key={cIdx}>{csvData.headers[cIdx] ?? `Col ${cIdx + 1}`}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {csvData.body.map((row, rIdx) => (
                    <tr key={rIdx}>
                      <td className="kubo-csv-row-num">{rIdx + 1}</td>
                      {Array.from({ length: csvData.colCount }).map((_, cIdx) => (
                        <td key={cIdx}>{row[cIdx] ?? ''}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : ext === 'html' && htmlViewMode === 'render' ? (
            <iframe
              className="kubo-preview-html-frame"
              title={`Vista previa HTML: ${file.fileName}`}
              sandbox=""
              srcDoc={content}
            />
          ) : (
            <pre className={`kubo-preview-code ext-${ext}`}>
              <code>{ext === 'json' ? formattedJson : content}</code>
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
