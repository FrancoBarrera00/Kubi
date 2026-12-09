import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
} from 'react';
import {
  ArrowUp,
  Trash2,
  FileSpreadsheet,
  FileText,
  FileCode2,
  Presentation,
  Download,
  FolderOpen,
  Brain,
  Wrench,
  KeyRound,
  Loader2,
  ChevronDown,
  ChevronRight,
  Paperclip,
  X,
  ImageIcon,
  UploadCloud,
  Sticker,
  Copy,
  Check,
  ArrowDownRight,
  Eye,
  EyeOff,
  Save,
  Sparkles,
  Mic,
  Square,
  Pause,
  Play,
  RotateCcw,
  Zap,
  Hand,
  Music,
  PartyPopper,
  Moon,
  Blocks,
  Globe,
  ShieldAlert,
  ExternalLink,
  History,
  MessageSquarePlus,
} from 'lucide-react';
import {
  STATE_META,
  type BotInfo,
  type ChatAttachment,
  type ChatMessage,
  type ChatThreadSummary,
  type PendingActionCardData,
  type ReadyFile,
  type TeamConfig,
  type UserUploadMeta,
} from '../types';
import {
  GEMINI_MODEL_OPTIONS,
  buildGeminiHeaders,
  formatModelBadgeLabel,
  formatModelDisplayName,
  getGeminiModelOption,
  getStoredGeminiKey,
  getStoredGeminiModel,
  getStoredQuotaSaver,
  saveStoredGeminiConfig,
  saveStoredQuotaSaver,
} from '../utils/geminiStorage';
import {
  apiFetch,
  copyImageUrlToClipboard,
  safeDownloadFile,
} from '../utils/apiClient';
import {
  contrastTextForHex,
  getReadableAccentColor,
  hexToRgb,
  type ThemeMode,
} from '../utils/colorContrast';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import type { KuboReactionKind } from '../three/BotCharacter3D';
import { BotAvatar } from './BotAvatar';
import { HeaderBotStage3D, type KuboReactionSignal } from './HeaderBotStage3D';
import {
  DEFAULT_COMPANION_STATE,
  FloatingKuboCompanion,
  defaultTeamMemberCompanionState,
  loadCompanionState,
  loadTeamCompanionsState,
  saveCompanionState,
  saveTeamCompanionsState,
  type CompanionState,
  type FloatingCompanionItem,
} from './FloatingKuboCompanion';
import {
  ChatStickersLayer,
  StickerPickerPopover,
  createCustomPlacedSticker,
  createPlacedPostIt,
  createPlacedSticker,
  loadNotesForChat,
  loadStickersForChat,
  saveNotesForChat,
  saveStickersForChat,
  type PlacedPostIt,
  type PlacedSticker,
  type PostItColor,
} from './ChatStickersLayer';
import { MarkdownText } from './MarkdownText';
import { isPreviewableFile, type PreviewFileTarget } from './FilePreviewModal';
import { getFileFormatMeta } from '../utils/fileFormatMeta';
import type { DrawerTab } from './WorkspaceDrawer';

interface ChatPanelProps {
  mode: 'direct' | 'team';
  bot: BotInfo | null;
  activeTeam?: TeamConfig | null;
  allBots: BotInfo[];
  readyFiles?: ReadyFile[];
  filesCount?: number;
  activeDrawerTab?: DrawerTab | null;
  sidebarOpen?: boolean;
  theme?: ThemeMode;
  apiKeyConfigured: boolean;
  currentModel?: string;
  onModelConfigChanged?: (nextModel: string) => void;
  onToggleSidebar?: () => void;
  onOpenFiles?: () => void;
  onOpenMemory?: () => void;
  onOpenApiKey: () => void;
  onOpenConnectors?: (connectorId?: string) => void;
  onOpenFolder: (relativePath: string) => void;
  onPreviewFile?: (file: PreviewFileTarget) => void;
}

export { hexToRgb, contrastTextForHex };

const MAX_UPLOADS = 3;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTS = [
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'xlsx',
  'xls',
  'csv',
  'txt',
  'md',
  'json',
];
const EXCEL_UPLOAD_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);
const UPLOAD_ACCEPT = [
  ...ALLOWED_UPLOAD_EXTS.map((e) => `.${e}`),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
].join(',');

interface PendingUpload {
  id: string;
  file: File;
  previewUrl?: string;
}

function fileExt(name: string): string {
  return name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
}

function isAllowedUploadFile(file: File): boolean {
  const ext = fileExt(file.name);
  if (ALLOWED_UPLOAD_EXTS.includes(ext)) return true;
  const mime = (file.type || '').toLowerCase().trim();
  return EXCEL_UPLOAD_MIMES.has(mime);
}

function buildPastedImageFile(blob: File, index: number): File {
  const rawType = (blob.type || 'image/png').toLowerCase();
  let ext = 'png';
  let mime = 'image/png';
  if (rawType.includes('jpeg') || rawType.includes('jpg')) {
    ext = 'jpg';
    mime = 'image/jpeg';
  } else if (rawType.includes('webp')) {
    ext = 'webp';
    mime = 'image/webp';
  }
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const suffix = index > 0 ? `-${index + 1}` : '';
  const cleanName = `captura-${stamp}${suffix}.${ext}`;
  return new File([blob], cleanName, { type: mime, lastModified: Date.now() });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatVoiceDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result);
    };
    reader.onerror = () => reject(new Error(`No se pudo leer ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function UploadChip({
  meta,
  previewUrl,
  onRemove,
}: {
  meta: UserUploadMeta;
  previewUrl?: string;
  onRemove?: () => void;
}) {
  const ext = fileExt(meta.fileName);
  const isImage = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
  const isExcel =
    ext === 'xlsx' ||
    ext === 'xls' ||
    EXCEL_UPLOAD_MIMES.has((meta.mimeType || '').toLowerCase().trim());
  const isSheet = ext === 'csv' || isExcel;
  return (
    <span className={`fb-upload-chip ${isExcel ? 'is-excel' : ''}`} title={meta.fileName}>
      {isImage && previewUrl ? (
        <img src={previewUrl} alt="" className="fb-upload-chip-thumb" />
      ) : isImage ? (
        <ImageIcon size={12} />
      ) : isSheet ? (
        <FileSpreadsheet size={12} className={isExcel ? 'fb-upload-chip-excel-icon' : undefined} />
      ) : (
        <FileText size={12} />
      )}
      <span className="fb-upload-chip-name">{meta.fileName}</span>
      <span className="fb-upload-chip-ext">{ext.toUpperCase() || (isExcel ? 'XLSX' : 'FILE')}</span>
      <span className="fb-upload-chip-size">{formatBytes(meta.size)}</span>
      {onRemove && (
        <button
          type="button"
          className="fb-upload-chip-remove"
          onClick={onRemove}
          aria-label={`Quitar ${meta.fileName}`}
        >
          <X size={11} />
        </button>
      )}
    </span>
  );
}

const CONCISE_ROLE_BY_SLUG: Record<string, string> = {
  raul: 'Presupuesto y Planillas Excel',
  jose: 'Estrategia de Inversiones',
  'asistente-personal': 'Proactivo, ordenado y claro',
  'creador-contenido': 'Guiones y Contenido Digital',
  'investigador-grokar': 'Investigación Directa sin Humo',
  'organizador-descargas': 'Orden Digital de Descargas',
  'sofia-encuestadora': 'Encuestas y Análisis sin Sesgo',
};

const EMPTY_GREETING_BY_SLUG: Record<string, string> = {
  raul: 'Pasame los números del mes y armamos tu tablero.',
  jose: 'Contame qué objetivo tenés y diseñamos tu estrategia.',
  'asistente-personal': '¿Qué organizamos o resolvemos hoy?',
  'creador-contenido': 'Tirame el tema y armamos el guion o la estructura.',
  'investigador-grokar': '¿Qué tema querés que investiguemos a fondo?',
  'organizador-descargas': 'Decime qué carpeta o archivos querés ordenar.',
};

function getEmptyGreeting(
  mode: 'direct' | 'team',
  bot: BotInfo | null,
  roleShort: string,
  teamId: string
): string {
  if (mode === 'team') {
    return teamId === 'raul-jose'
      ? 'Pasame los números del mes y coordinamos tablero e inversión.'
      : 'Contanos qué querés resolver y lo coordinamos en equipo.';
  }
  const defaultRoleForSlug = bot?.slug ? CONCISE_ROLE_BY_SLUG[bot.slug] : undefined;
  const explicitShortRole = bot?.shortRole?.trim();
  const hasCustomRole =
    Boolean(explicitShortRole) &&
    (!defaultRoleForSlug ||
      explicitShortRole!.toLowerCase() !== defaultRoleForSlug.toLowerCase());
  if (bot?.slug && !hasCustomRole && EMPTY_GREETING_BY_SLUG[bot.slug]) {
    return EMPTY_GREETING_BY_SLUG[bot.slug];
  }
  const cleanRole = roleShort.trim();
  if (
    cleanRole &&
    cleanRole.toLowerCase() !== 'especialista' &&
    cleanRole.toLowerCase() !== 'especialista personal'
  ) {
    return `¿Con qué arrancamos hoy sobre ${cleanRole}?`;
  }
  return '¿Con qué arrancamos hoy?';
}

const TRAILING_STOPWORDS = new Set([
  'a', 'al', 'con', 'de', 'del', 'e', 'el', 'en', 'la', 'las',
  'los', 'o', 'para', 'por', 'sin', 'su', 'sus', 'un', 'una', 'y', '&',
]);

function cleanRoleSummary(
  role: string,
  slug?: string,
  explicitShortRole?: string
): {
  full: string;
  short: string;
  hasMore: boolean;
} {
  let clean = (role || '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:Sos|Soy|Eres)\s+[^,.—–:\-]{1,42}[,.—–:\-]\s*/i, '')
    .replace(/^(?:Sos|Soy|Eres)\s+(?:un|una)?\s*/i, '')
    .replace(
      /^(?:especialista|asistente|experto|experta|bot)\s+(?:personal\s+)?(?:dedicado|dedicada|enfocado|enfocada|especializado|especializada|en)\s*(?:a|en)?\s*[:;\-—–]?\s*/i,
      ''
    )
    .replace(/^dedicado\s+a\s*[:;\-—–]?\s*/i, '')
    .replace(/^tu\s+(?:rol|misión|objetivo)\s+es\s*/i, '')
    .replace(/^[:;\-—–,\s]+/, '')
    .trim();

  // Quedarnos con la primera oración limpia si el texto trae múltiples párrafos de prompt
  const firstSentence =
    clean.split(/(?<=[.!?])\s+/)[0]?.replace(/[.;:]+$/, '').trim() ?? '';
  clean = firstSentence || clean;

  const full = clean
    ? clean.charAt(0).toUpperCase() + clean.slice(1)
    : 'Especialista';

  const trimmedShortRole = explicitShortRole?.trim();
  if (trimmedShortRole) {
    return {
      full: clean ? full : trimmedShortRole,
      short: trimmedShortRole,
      hasMore: Boolean(clean) && full.toLowerCase() !== trimmedShortRole.toLowerCase(),
    };
  }

  const mapped = slug ? CONCISE_ROLE_BY_SLUG[slug] : undefined;
  if (mapped) {
    return {
      full,
      short: mapped,
      hasMore: Boolean(clean) && full.toLowerCase() !== mapped.toLowerCase(),
    };
  }

  // Bots nuevos: extraer 3 a 5 palabras limpias sin puntos suspensivos
  const firstClause =
    full
      .split(/\s*[—–;:|]\s*|,\s+(?:con|para|que|donde|priorizando|evitando)\b/i)[0]
      ?.replace(/[,.;:]+$/, '')
      .trim() || full;

  const words = firstClause.split(/\s+/).filter(Boolean);
  let picked = words.slice(0, 5);
  while (
    picked.length > 2 &&
    TRAILING_STOPWORDS.has(
      picked[picked.length - 1].toLowerCase().replace(/[,.;:]+$/, '')
    )
  ) {
    picked = picked.slice(0, -1);
  }

  const short =
    picked
      .join(' ')
      .replace(/[,.;:]+$/, '')
      .trim() || full;

  return {
    full,
    short,
    hasMore: full.toLowerCase() !== short.toLowerCase(),
  };
}

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function resolveMessageDownloads(
  msg: ChatMessage,
  allBots: BotInfo[],
  readyFiles: ReadyFile[]
): ChatAttachment[] {
  const merged = new Map<string, ChatAttachment>();

  if (msg.attachments) {
    for (const att of msg.attachments) {
      merged.set(att.downloadUrl, att);
    }
  }

  if (msg.role !== 'assistant' || !msg.text) {
    return Array.from(merged.values());
  }

  const fileMatches = msg.text.match(
    /[A-Za-z0-9_ÁÉÍÓÚáéíóúñÑ.-]+\.(?:xlsx|docx|pptx|md|csv|pdf|txt|json|html|png|jpg|jpeg|webp)\b/gi
  );
  if (!fileMatches) return Array.from(merged.values());

  for (const rawName of fileMatches) {
    const cleanName = rawName.replace(/^[`"'(]+|[`"'),.;:]+$/g, '');
    if (
      cleanName.toLowerCase() === 'memoria.md' ||
      cleanName.toLowerCase() === 'agents.md' ||
      cleanName.toLowerCase() === 'ultimo_balance.json' ||
      cleanName.toLowerCase() === 'chat_history.json'
    ) {
      continue;
    }

    const readyHit = readyFiles.find(
      (rf) =>
        rf.fileName.toLowerCase() === cleanName.toLowerCase() &&
        (!msg.botSlug || rf.botSlug === msg.botSlug || rf.botSlug === 'raul' || rf.botSlug === 'jose')
    );

    if (readyHit) {
      const url = `/api/files/${encodeURIComponent(readyHit.botSlug)}/${encodeURIComponent(
        readyHit.fileName
      )}`;
      if (!merged.has(url)) {
        merged.set(url, {
          botSlug: readyHit.botSlug,
          fileName: readyHit.fileName,
          downloadUrl: url,
          relativePath: readyHit.relativePath,
          summary: readyHit.summary,
        });
      }
      continue;
    }

    for (const b of allBots) {
      const wfHit = b.workspaceFiles.find(
        (wf) => wf.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (wfHit) {
        const url = `/api/files/${encodeURIComponent(b.slug)}/${encodeURIComponent(wfHit.name)}`;
        if (!merged.has(url)) {
          merged.set(url, {
            botSlug: b.slug,
            fileName: wfHit.name,
            downloadUrl: url,
            relativePath: `bots/${b.slug}/workspace/${wfHit.name}`,
          });
        }
        break;
      }
    }
  }

  return Array.from(merged.values());
}

function formatToolHumanLabel(rawTool: string): string {
  const t = (rawTool ?? '').trim().toLowerCase();
  if (!t) return 'Herramienta';
  if (t.startsWith('gws_calendar')) return 'Google Calendar';
  if (t.startsWith('gws_gmail')) return 'Gmail';
  if (t.startsWith('gws_drive')) return 'Google Drive';
  if (t === 'create_excel_file' || t === 'generar_excel_gastos' || t === 'leer_balance_raul') {
    return 'Excel';
  }
  if (t === 'create_word_file') return 'Word';
  if (t === 'create_powerpoint_file') return 'PowerPoint';
  if (t === 'create_pdf_file') return 'PDF';
  if (t.startsWith('notion_')) return 'Notion';
  if (t.startsWith('obsidian_')) return 'Obsidian';
  if (t.startsWith('notebooklm_')) return 'NotebookLM';
  if (t.startsWith('todoist_')) return 'Todoist';
  if (t.startsWith('github_')) return 'GitHub';
  if (t === 'edit_or_generate_image') return 'Imágenes';
  if (t === 'google_search' || t === 'google_web_search') return 'Búsqueda Web';
  if (t === 'web_fetch') return 'Lectura Web';
  if (t === 'youtube_research') return 'YouTube';
  if (t === 'get_pc_specs' || t === 'inspect_folder' || t === 'organize_or_move_files') {
    return 'Archivos PC';
  }
  if (t === 'guardar_memoria') return 'Memoria';
  if (
    t === 'guardar_archivo_workspace' ||
    t === 'listar_archivos_workspace' ||
    t === 'guardar_plan_inversion'
  ) {
    return 'Workspace';
  }
  if (t === 'suggest_open_connector') return 'Conectores';
  if (t.startsWith('mcp_')) {
    const parts = rawTool.split('_').slice(1);
    const conn = parts[0] || 'Conector';
    return conn.charAt(0).toUpperCase() + conn.slice(1);
  }
  return rawTool
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const ISO_TIMESTAMP_REGEX =
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;

function formatSingleIsoEs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'short' })
    .format(d)
    .replace(/\.$/, '');
  const capWeekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  const month = new Intl.DateTimeFormat('es-AR', { month: 'short' })
    .format(d)
    .replace(/\.$/, '');
  const time = new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${capWeekday} ${d.getDate()} ${month} ${d.getFullYear()} · ${time} hs`;
}

function formatSummaryLinesEs(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i] ?? '';
    const next = lines[i + 1] ?? '';

    const startMatch = cur.match(/^Inicio:\s*(\d{4}-\d{2}-\d{2}T\S+)$/i);
    const endMatch = next.match(/^Fin:\s*(\d{4}-\d{2}-\d{2}T\S+)$/i);
    if (startMatch && endMatch) {
      const sd = new Date(startMatch[1]);
      const ed = new Date(endMatch[1]);
      if (!Number.isNaN(sd.getTime()) && !Number.isNaN(ed.getTime())) {
        const sameDay =
          sd.getFullYear() === ed.getFullYear() &&
          sd.getMonth() === ed.getMonth() &&
          sd.getDate() === ed.getDate();
        if (sameDay) {
          const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'short' })
            .format(sd)
            .replace(/\.$/, '');
          const capWeekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
          const month = new Intl.DateTimeFormat('es-AR', { month: 'short' })
            .format(sd)
            .replace(/\.$/, '');
          const st = new Intl.DateTimeFormat('es-AR', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).format(sd);
          const et = new Intl.DateTimeFormat('es-AR', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).format(ed);
          out.push(
            `Horario: ${capWeekday} ${sd.getDate()} ${month} ${sd.getFullYear()} · ${st} a ${et} hs`
          );
          i += 1;
          continue;
        }
      }
    }

    out.push(cur.replace(ISO_TIMESTAMP_REGEX, (iso) => formatSingleIsoEs(iso)));
  }
  return out;
}

function ToolChipsCollapsible({ tools }: { tools: string[] }) {
  const [open, setOpen] = useState(false);
  const labels = useMemo(
    () => Array.from(new Set(tools.map((t) => formatToolHumanLabel(t)))),
    [tools]
  );

  if (labels.length === 0) return null;

  if (labels.length === 1) {
    return (
      <div className="fb-tools-row">
        <span className="fb-tool-chip">
          <Wrench size={10} />
          <span>{labels[0]}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="fb-tools-collapsible">
      <button
        type="button"
        className="fb-tools-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        <Wrench size={11} />
        <span>
          {labels.length} herramientas usadas
          {!open ? ` · ${labels[0]}` : ''}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {open && (
        <div className="fb-tools-row">
          {labels.map((label, i) => (
            <span key={`${label}-${i}`} className="fb-tool-chip">
              <Wrench size={10} />
              <span>{label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

type LiveProgressKind = 'attachment' | 'memory' | 'excel' | 'save' | 'tool' | 'write';

function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function detectActiveMention(
  text: string,
  cursorPos: number
): { start: number; end: number; query: string } | null {
  const before = text.slice(0, cursorPos);
  const match = before.match(/(^|\s)@([^\s@]*)$/);
  if (!match) return null;
  const start = cursorPos - match[2].length - 1;
  return { start, end: cursorPos, query: match[2] };
}

function classifyLiveProgress(
  rawTask: string | undefined,
  hadUploads: boolean
): { label: string; kind: LiveProgressKind } {
  const task = (rawTask ?? '').trim();
  const isIdleText =
    !task ||
    /^en espera de instrucciones$/i.test(task) ||
    /^listo\b/i.test(task) ||
    /^respuesta enviada$/i.test(task) ||
    /^pensando\.{0,3}$/i.test(task);

  if (isIdleText) {
    return hadUploads
      ? { label: 'Analizando adjunto...', kind: 'attachment' }
      : { label: 'Consultando memoria...', kind: 'memory' };
  }

  const lower = task.toLowerCase();
  if (/adjunto/.test(lower)) return { label: task, kind: 'attachment' };
  if (/excel|\.xlsx|planilla|balance/.test(lower)) return { label: task, kind: 'excel' };
  if (/guardando/.test(lower)) return { label: task, kind: 'save' };
  if (/memoria/.test(lower)) return { label: task, kind: 'memory' };
  if (/redactando/.test(lower)) return { label: task, kind: 'write' };
  if (/archivo|herramienta|ejecutando|revisando/.test(lower)) {
    return { label: task, kind: 'tool' };
  }
  return { label: task, kind: 'tool' };
}

function LiveProgressIcon({ kind }: { kind: LiveProgressKind }) {
  switch (kind) {
    case 'attachment':
      return <Paperclip size={12} className="kubo-progress-icon-pulse" />;
    case 'memory':
      return <Brain size={12} className="kubo-progress-icon-pulse" />;
    case 'excel':
      return <FileSpreadsheet size={12} className="kubo-progress-icon-pulse" />;
    case 'save':
      return <Save size={12} className="kubo-progress-icon-pulse" />;
    case 'write':
      return <Sparkles size={12} className="kubo-progress-icon-pulse" />;
    default:
      return <Wrench size={12} className="kubo-progress-icon-pulse" />;
  }
}

export function ChatPanel({
  mode,
  bot,
  activeTeam,
  allBots,
  readyFiles = [],
  filesCount = 0,
  activeDrawerTab = null,
  sidebarOpen = false,
  theme = 'dark',
  apiKeyConfigured,
  currentModel,
  onModelConfigChanged,
  onOpenFiles,
  onOpenMemory,
  onOpenApiKey,
  onOpenConnectors,
  onOpenFolder,
  onPreviewFile,
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [savedThreads, setSavedThreads] = useState<ChatThreadSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busyThreadId, setBusyThreadId] = useState<string | null>(null);
  const [confirmDeleteThreadId, setConfirmDeleteThreadId] = useState<string | null>(null);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [quickModel, setQuickModel] = useState<string>(
    () => currentModel || getStoredGeminiModel()
  );
  const [quickQuotaSaver, setQuickQuotaSaver] = useState<boolean>(() => getStoredQuotaSaver());
  const [savingQuickModel, setSavingQuickModel] = useState(false);
  const [copiedImageUrl, setCopiedImageUrl] = useState<string | null>(null);
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamingStarted, setStreamingStarted] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const [stickers, setStickers] = useState<PlacedSticker[]>([]);
  const [notes, setNotes] = useState<PlacedPostIt[]>([]);
  const [decorHidden, setDecorHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('kubo_decor_hidden') === '1';
    } catch {
      return false;
    }
  });
  const [companionState, setCompanionState] = useState<CompanionState>(DEFAULT_COMPANION_STATE);
  const [teamCompanions, setTeamCompanions] = useState<Record<string, CompanionState>>({});
  const [perBotReactions, setPerBotReactions] = useState<Record<string, KuboReactionSignal>>({});
  const [hasSideMargins, setHasSideMargins] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1180 : true
  );
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [reactionSignal, setReactionSignal] = useState<KuboReactionSignal | null>(null);
  const [headerDancing, setHeaderDancing] = useState(false);
  const [headerStageDragging, setHeaderStageDragging] = useState(false);
  const [headerMoveActive, setHeaderMoveActive] = useState(false);
  const headerMoveTimerRef = useRef<number | null>(null);
  const [manualRelax, setManualRelax] = useState(false);
  const [idleRelax, setIdleRelax] = useState(false);
  const [headerActionsOpen, setHeaderActionsOpen] = useState(false);
  const [processingActionIds, setProcessingActionIds] = useState<Record<string, boolean>>({});
  const [voiceAutoSend, setVoiceAutoSend] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('kubo_voice_auto_send') === '1';
    } catch {
      return false;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const clearWrapRef = useRef<HTMLDivElement | null>(null);
  const historyWrapRef = useRef<HTMLDivElement | null>(null);
  const modelPopoverWrapRef = useRef<HTMLDivElement | null>(null);
  const stickerWrapRef = useRef<HTMLDivElement | null>(null);
  const headerActionsWrapRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const micHoldStartRef = useRef<number>(0);
  const handleSendRef = useRef<(overrideText?: string) => Promise<void>>(async () => undefined);
  const dragDepthRef = useRef(0);
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [lastSentHadUploads, setLastSentHadUploads] = useState(false);
  const [mentionState, setMentionState] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  const revokeUploadPreview = (item?: PendingUpload) => {
    if (item?.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
    }
  };

  const clearPendingUploads = useCallback(() => {
    setPendingUploads((prev) => {
      prev.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      return [];
    });
  }, []);

  const pendingUploadsRef = useRef<PendingUpload[]>([]);
  pendingUploadsRef.current = pendingUploads;
  useEffect(() => {
    return () => {
      pendingUploadsRef.current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, []);

  const addFiles = (incoming: FileList | File[]) => {
    const list = Array.from(incoming);
    if (list.length === 0) return;
    const errors: string[] = [];
    let addedCount = 0;
    setPendingUploads((prev) => {
      const next = [...prev];
      for (const file of list) {
        if (!isAllowedUploadFile(file)) {
          errors.push(`${file.name}: formato no permitido`);
          continue;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          errors.push(`${file.name}: supera 10 MB`);
          continue;
        }
        if (next.length >= MAX_UPLOADS) {
          errors.push(`Máximo ${MAX_UPLOADS} archivos por mensaje`);
          break;
        }
        if (next.some((p) => p.file.name === file.name && p.file.size === file.size)) continue;
        const ext = fileExt(file.name);
        const isImg = ['png', 'jpg', 'jpeg', 'webp'].includes(ext) || file.type.startsWith('image/');
        const previewUrl = isImg ? URL.createObjectURL(file) : undefined;
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewUrl,
        });
        addedCount += 1;
      }
      return next;
    });
    if (addedCount > 0) {
      setManualRelax(false);
      setIdleRelax(false);
      setReactionSignal({ kind: 'surprise', nonce: Date.now() });
    }
    setUploadError(errors.length > 0 ? Array.from(new Set(errors)).join(' · ') : null);
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          imageFiles.push(buildPastedImageFile(blob, imageFiles.length));
        }
      }
    }
    if (imageFiles.length === 0) return;
    e.preventDefault();
    if (!sending) {
      addFiles(imageFiles);
    }
  };

  const teamMembers = useMemo<BotInfo[]>(() => {
    const slugs = activeTeam?.memberSlugs?.length ? activeTeam.memberSlugs : [];
    return slugs
      .map((s) => allBots.find((b) => b.slug === s))
      .filter((b): b is BotInfo => Boolean(b));
  }, [activeTeam, allBots]);

  const effectiveTeamId = activeTeam?.id ?? '';
  const effectiveTeamName =
    activeTeam?.name ?? (teamMembers.map((m) => m.name).join(' + ') || 'Equipo');

  const historyQuery =
    mode === 'team'
      ? `teamId=${encodeURIComponent(effectiveTeamId)}`
      : bot
        ? `bot=${encodeURIComponent(bot.slug)}`
        : '';

  const themeAccent =
    mode === 'team'
      ? teamMembers[0]?.status.color ?? '#10B981'
      : bot?.status.color ?? '#38BDF8';

  const readableAccent = useMemo(
    () => getReadableAccentColor(themeAccent, theme),
    [themeAccent, theme]
  );

  const stickerChatKey =
    mode === 'team' ? `team-${effectiveTeamId}` : bot?.slug ?? '';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1180px)');
    const sync = () => setHasSideMargins(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const teamMemberSlugsKey = useMemo(
    () => teamMembers.map((m) => m.slug).join(','),
    [teamMembers]
  );

  useEffect(() => {
    setStickerPickerOpen(false);
    setHeaderActionsOpen(false);
    setHeaderDancing(false);
    setManualRelax(false);
    setIdleRelax(false);
    setStickers(loadStickersForChat(stickerChatKey));
    setNotes(loadNotesForChat(stickerChatKey));
    setPerBotReactions({});
    if (stickerChatKey) {
      setReactionSignal({ kind: 'wave', nonce: Date.now() });
    }
    if (mode === 'team') {
      const slugs = teamMemberSlugsKey ? teamMemberSlugsKey.split(',') : [];
      setTeamCompanions(loadTeamCompanionsState(effectiveTeamId, slugs));
    } else {
      setCompanionState(loadCompanionState(stickerChatKey));
    }
  }, [stickerChatKey, mode, effectiveTeamId, teamMemberSlugsKey]);

  const handleToggleVoiceAutoSend = useCallback(() => {
    setVoiceAutoSend((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('kubo_voice_auto_send', next ? '1' : '0');
      } catch {
        // Ignorar
      }
      return next;
    });
  }, []);

  const voiceContextHint = useMemo(() => {
    if (mode === 'team') {
      return `Equipo ${effectiveTeamName}: ${teamMembers.map((m) => m.name).join(', ')}`;
    }
    return bot ? `${bot.name} (${bot.role})` : 'Kubi';
  }, [mode, effectiveTeamName, teamMembers, bot]);

  const handleVoiceTranscript = useCallback((transcribedText: string, autoSendRequested: boolean) => {
    const clean = transcribedText.trim();
    if (!clean) return;
    setManualRelax(false);
    setIdleRelax(false);

    if (autoSendRequested) {
      void handleSendRef.current(clean);
      return;
    }

    setInput((prev) => {
      const base = prev.trimEnd();
      return base ? `${base} ${clean}` : clean;
    });
    setReactionSignal({ kind: 'nod', nonce: Date.now() });
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  }, []);

  const voice = useVoiceRecorder({
    autoSend: voiceAutoSend,
    contextHint: voiceContextHint,
    disabled: sending || (mode === 'direct' && !bot),
    onTranscript: handleVoiceTranscript,
  });

  // Inactividad prolongada (~45s sin actividad) -> siesta / relax automático hasta que el usuario vuelva
  useEffect(() => {
    if (sending || voice.isRecording || voice.isPaused || voice.isTranscribing) {
      setIdleRelax(false);
      return;
    }
    let timerId = window.setTimeout(() => setIdleRelax(true), 45_000);
    const resetIdle = () => {
      setIdleRelax((prev) => (prev ? false : prev));
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => setIdleRelax(true), 45_000);
    };
    window.addEventListener('pointermove', resetIdle, { passive: true });
    window.addEventListener('pointerdown', resetIdle, { passive: true });
    window.addEventListener('keydown', resetIdle, { passive: true });
    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('pointermove', resetIdle);
      window.removeEventListener('pointerdown', resetIdle);
      window.removeEventListener('keydown', resetIdle);
    };
  }, [sending, voice.isRecording, voice.isPaused, voice.isTranscribing, stickerChatKey]);

  const effectiveRelax =
    (manualRelax || idleRelax) && !voice.isRecording && !voice.isPaused && !sending && !headerDancing;

  // Soporte dual: mantener presionado (>= 320ms) detiene al soltar; toque rápido queda grabando
  useEffect(() => {
    if (!voice.isRecording) return;
    const handlePointerRelease = () => {
      const started = micHoldStartRef.current;
      if (!started) return;
      micHoldStartRef.current = 0;
      if (performance.now() - started >= 320) {
        voice.stopRecording();
      }
    };
    window.addEventListener('pointerup', handlePointerRelease);
    window.addEventListener('pointercancel', handlePointerRelease);
    return () => {
      window.removeEventListener('pointerup', handlePointerRelease);
      window.removeEventListener('pointercancel', handlePointerRelease);
    };
  }, [voice.isRecording, voice.stopRecording]);

  const totalDecorCount = stickers.length + notes.length;

  const handleToggleDecorHidden = useCallback(() => {
    setDecorHidden((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('kubo_decor_hidden', next ? '1' : '0');
      } catch {
        // Ignorar
      }
      return next;
    });
  }, []);

  const handleUndockCompanion = useCallback(() => {
    if (mode === 'team') {
      setTeamCompanions((prev) => {
        const next: Record<string, CompanionState> = { ...prev };
        teamMembers.forEach((member, idx) => {
          const base = next[member.slug] ?? defaultTeamMemberCompanionState(idx);
          next[member.slug] = { ...base, floating: true };
        });
        saveTeamCompanionsState(effectiveTeamId, next);
        return next;
      });
      return;
    }
    setCompanionState((prev) => {
      const next: CompanionState = { ...prev, floating: true };
      saveCompanionState(stickerChatKey, next);
      return next;
    });
  }, [mode, teamMembers, effectiveTeamId, stickerChatKey]);

  const handleDockCompanion = useCallback(
    (id: string) => {
      if (mode === 'team') {
        setTeamCompanions((prev) => {
          const idx = Math.max(
            0,
            teamMembers.findIndex((m) => m.slug === id)
          );
          const base = prev[id] ?? defaultTeamMemberCompanionState(idx);
          const next: Record<string, CompanionState> = {
            ...prev,
            [id]: { ...base, floating: false, dancing: false },
          };
          saveTeamCompanionsState(effectiveTeamId, next);
          return next;
        });
        return;
      }
      setCompanionState((prev) => {
        const next: CompanionState = { ...prev, floating: false, dancing: false };
        saveCompanionState(stickerChatKey, next);
        return next;
      });
    },
    [mode, teamMembers, effectiveTeamId, stickerChatKey]
  );

  const handleMoveCompanion = useCallback(
    (id: string, xPct: number, yPct: number, side: 'left' | 'right') => {
      if (mode === 'team') {
        setTeamCompanions((prev) => {
          const idx = Math.max(
            0,
            teamMembers.findIndex((m) => m.slug === id)
          );
          const base = prev[id] ?? defaultTeamMemberCompanionState(idx);
          const next: Record<string, CompanionState> = {
            ...prev,
            [id]: { ...base, xPct, yPct, side },
          };
          saveTeamCompanionsState(effectiveTeamId, next);
          return next;
        });
        return;
      }
      setCompanionState((prev) => {
        const next: CompanionState = { ...prev, xPct, yPct, side };
        saveCompanionState(stickerChatKey, next);
        return next;
      });
    },
    [mode, teamMembers, effectiveTeamId, stickerChatKey]
  );

  const handleToggleCompanionDance = useCallback(
    (id: string) => {
      if (mode === 'team') {
        setTeamCompanions((prev) => {
          const idx = Math.max(
            0,
            teamMembers.findIndex((m) => m.slug === id)
          );
          const base = prev[id] ?? defaultTeamMemberCompanionState(idx);
          const next: Record<string, CompanionState> = {
            ...prev,
            [id]: { ...base, dancing: !base.dancing },
          };
          saveTeamCompanionsState(effectiveTeamId, next);
          return next;
        });
        return;
      }
      setCompanionState((prev) => {
        const next: CompanionState = { ...prev, dancing: !prev.dancing };
        saveCompanionState(stickerChatKey, next);
        return next;
      });
    },
    [mode, teamMembers, effectiveTeamId, stickerChatKey]
  );

  const handleCelebrateCompanion = useCallback(
    (id: string) => {
      setManualRelax(false);
      const sig: KuboReactionSignal = { kind: 'celebrate', nonce: Date.now() };
      if (mode === 'team') {
        setPerBotReactions((prev) => ({ ...prev, [id]: sig }));
      } else {
        setReactionSignal(sig);
      }
    },
    [mode]
  );

  const handleTriggerCompanionReaction = useCallback(
    (id: string, kind: KuboReactionKind) => {
      setManualRelax(false);
      setIdleRelax(false);
      const sig: KuboReactionSignal = { kind, nonce: Date.now() };
      if (mode === 'team') {
        setPerBotReactions((prev) => ({ ...prev, [id]: sig }));
      } else {
        setReactionSignal(sig);
      }
    },
    [mode]
  );

  const handleToggleRelax = useCallback(() => {
    setHeaderActionsOpen(false);
    setHeaderDancing(false);
    setManualRelax((prev) => !prev);
  }, []);

  const triggerHeaderMove = useCallback((kind: KuboReactionKind) => {
    setHeaderActionsOpen(false);
    setManualRelax(false);
    setIdleRelax(false);
    setReactionSignal({ kind, nonce: Date.now() });
    setHeaderMoveActive(true);
    if (headerMoveTimerRef.current !== null) {
      window.clearTimeout(headerMoveTimerRef.current);
    }
    const durationMs = kind === 'think' ? 2800 : kind === 'celebrate' ? 2200 : 1650;
    headerMoveTimerRef.current = window.setTimeout(() => {
      setHeaderMoveActive(false);
      headerMoveTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (headerMoveTimerRef.current !== null) {
        window.clearTimeout(headerMoveTimerRef.current);
      }
    };
  }, []);

  const handleDecisionPendingAction = useCallback(
    async (action: PendingActionCardData, decision: 'confirm' | 'cancel') => {
      setProcessingActionIds((prev) => ({ ...prev, [action.actionId]: true }));
      setError(null);
      try {
        const res = await apiFetch('/api/chat/confirm-action', {
          method: 'POST',
          headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            botSlug: action.botSlug,
            actionId: action.actionId,
            decision,
            ...(mode === 'team' && effectiveTeamId ? { teamId: effectiveTeamId } : {}),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          pendingAction?: PendingActionCardData;
          attachments?: ChatAttachment[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'No se pudo procesar la confirmación.');
        }
        setMessages((prev) =>
          prev.map((m) => {
            if (m.pendingAction?.actionId !== action.actionId || !data.pendingAction) {
              return m;
            }
            const nextAttachments =
              data.attachments && data.attachments.length > 0
                ? [...(m.attachments ?? []), ...data.attachments]
                : m.attachments;
            return {
              ...m,
              pendingAction: data.pendingAction,
              ...(nextAttachments ? { attachments: nextAttachments } : {}),
            };
          })
        );
        if (decision === 'confirm') {
          setReactionSignal({ kind: 'celebrate', nonce: Date.now() });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error confirmando la acción.');
      } finally {
        setProcessingActionIds((prev) => {
          const copy = { ...prev };
          delete copy[action.actionId];
          return copy;
        });
      }
    },
    [mode, effectiveTeamId]
  );

  const getDecorViewport = useCallback(() => {
    const root = chatRootRef.current;
    if (!root) return undefined;
    const rect = root.getBoundingClientRect();
    const header = root.querySelector('.kubo-glass-header') as HTMLElement | null;
    const headerH = header ? header.getBoundingClientRect().height : 0;
    return {
      width: rect.width,
      height: rect.height,
      minTopPx: Math.max(104, Math.ceil(headerH) + 10),
    };
  }, []);

  const handleAddSticker = useCallback(
    (presetId: string) => {
      setDecorHidden(false);
      const viewport = getDecorViewport();
      setStickers((prev) => {
        const next = [...prev, createPlacedSticker(presetId, prev, notes, viewport)];
        saveStickersForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey, notes, getDecorViewport]
  );

  const handleUploadCustomSticker = useCallback(
    (dataUrl: string, label: string) => {
      setDecorHidden(false);
      const viewport = getDecorViewport();
      setStickers((prev) => {
        const next = [
          ...prev,
          createCustomPlacedSticker(dataUrl, label, prev, notes, viewport),
        ];
        saveStickersForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey, notes, getDecorViewport]
  );

  const handleMoveSticker = useCallback(
    (uid: string, xPct: number, yPct: number) => {
      setStickers((prev) => {
        const next = prev.map((s) => (s.uid === uid ? { ...s, xPct, yPct } : s));
        saveStickersForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey]
  );

  const handleRemoveSticker = useCallback(
    (uid: string) => {
      setStickers((prev) => {
        const next = prev.filter((s) => s.uid !== uid);
        saveStickersForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey]
  );

  const handleAddPostIt = useCallback(
    (color: PostItColor) => {
      setDecorHidden(false);
      const viewport = getDecorViewport();
      setNotes((prev) => {
        const next = [...prev, createPlacedPostIt(color, prev, stickers, viewport)];
        saveNotesForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey, stickers, getDecorViewport]
  );

  const handleMoveNote = useCallback(
    (uid: string, xPct: number, yPct: number) => {
      setNotes((prev) => {
        const next = prev.map((n) => (n.uid === uid ? { ...n, xPct, yPct } : n));
        saveNotesForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey]
  );

  const handleUpdateNoteText = useCallback(
    (uid: string, text: string) => {
      setNotes((prev) => {
        const next = prev.map((n) => (n.uid === uid ? { ...n, text } : n));
        saveNotesForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey]
  );

  const handleChangeNoteColor = useCallback(
    (uid: string, color: PostItColor) => {
      setNotes((prev) => {
        const next = prev.map((n) => (n.uid === uid ? { ...n, color } : n));
        saveNotesForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey]
  );

  const handleRemoveNote = useCallback(
    (uid: string) => {
      setNotes((prev) => {
        const next = prev.filter((n) => n.uid !== uid);
        saveNotesForChat(stickerChatKey, next);
        return next;
      });
    },
    [stickerChatKey]
  );

  const handleClearAllDecor = useCallback(() => {
    setStickers([]);
    setNotes([]);
    saveStickersForChat(stickerChatKey, []);
    saveNotesForChat(stickerChatKey, []);
    setStickerPickerOpen(false);
  }, [stickerChatKey]);

  const handleCopyMessage = useCallback(async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedMsgId(msgId);
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 2000);
  }, []);

  const themeStyle = useMemo<CSSProperties>(() => {
    const { r, g, b } = readableAccent.rgb;
    const { r: gr, g: gg, b: gb } = readableAccent.glowRgb ?? readableAccent.rgb;
    return {
      '--bot-accent': readableAccent.accent,
      '--bot-accent-rgb': `${r}, ${g}, ${b}`,
      '--bot-glow-rgb': `${gr}, ${gg}, ${gb}`,
      '--bot-accent-ambient': readableAccent.ambient,
      '--bot-accent-soft': readableAccent.soft,
      '--bot-accent-mid': readableAccent.mid,
      '--bot-accent-border': readableAccent.border,
      '--bot-accent-glow': readableAccent.glow,
      '--bot-surface-border': readableAccent.surfaceBorder,
      '--bot-user-bg': readableAccent.bubbleBg,
      '--bot-user-text': readableAccent.bubbleText,
      '--bot-user-border': readableAccent.bubbleBorder,
      '--bot-user-shadow': readableAccent.bubbleShadow,
    } as CSSProperties;
  }, [readableAccent]);

  useEffect(() => {
    clearPendingUploads();
    setUploadError(null);
    setMentionState(null);
    setMentionIndex(0);
  }, [historyQuery, mode, clearPendingUploads]);

  const filteredMentionMembers = useMemo(() => {
    if (mode !== 'team' || !mentionState) return [];
    const q = normalizeSearchText(mentionState.query);
    if (!q) return teamMembers;
    return teamMembers.filter((m) => {
      const roleShort = cleanRoleSummary(m.role, m.slug, m.shortRole).short;
      return (
        normalizeSearchText(m.name).includes(q) ||
        normalizeSearchText(m.slug).includes(q) ||
        normalizeSearchText(roleShort).includes(q)
      );
    });
  }, [mode, mentionState, teamMembers]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionState?.query, filteredMentionMembers.length]);

  const syncMentionFromInput = useCallback(
    (value: string, cursorPos: number | null) => {
      if (mode !== 'team' || cursorPos === null) {
        setMentionState(null);
        return;
      }
      setMentionState(detectActiveMention(value, cursorPos));
    },
    [mode]
  );

  const insertMention = useCallback(
    (member: BotInfo) => {
      if (!mentionState) return;
      const inserted = `@${member.name} `;
      const nextValue =
        input.slice(0, mentionState.start) + inserted + input.slice(mentionState.end);
      const nextCaret = mentionState.start + inserted.length;
      setInput(nextValue);
      setMentionState(null);
      setMentionIndex(0);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [input, mentionState]
  );

  useEffect(() => {
    setConfirmClearOpen(false);
    setHistoryOpen(false);
    setConfirmDeleteThreadId(null);
    if (!historyQuery) {
      setMessages([]);
      setSavedThreads([]);
      return;
    }
    let cancelled = false;
    setError(null);
    apiFetch(`/api/chat/history?${historyQuery}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { messages?: ChatMessage[] }) => {
        if (!cancelled) setMessages(Array.isArray(data.messages) ? data.messages : []);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      });
    apiFetch(`/api/chat/threads?${historyQuery}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { threads?: ChatThreadSummary[] }) => {
        if (!cancelled) setSavedThreads(Array.isArray(data.threads) ? data.threads : []);
      })
      .catch(() => {
        if (!cancelled) setSavedThreads([]);
      });
    return () => {
      cancelled = true;
    };
  }, [historyQuery]);

  useEffect(() => {
    if (currentModel) {
      setQuickModel(currentModel);
    }
    setQuickQuotaSaver(getStoredQuotaSaver());
  }, [currentModel]);

  useEffect(() => {
    if (
      !confirmClearOpen &&
      !stickerPickerOpen &&
      !headerActionsOpen &&
      !historyOpen &&
      !modelPopoverOpen
    ) {
      return;
    }
    const handleOutside = (ev: MouseEvent) => {
      if (
        confirmClearOpen &&
        clearWrapRef.current &&
        !clearWrapRef.current.contains(ev.target as Node)
      ) {
        setConfirmClearOpen(false);
      }
      if (
        historyOpen &&
        historyWrapRef.current &&
        !historyWrapRef.current.contains(ev.target as Node)
      ) {
        setHistoryOpen(false);
        setConfirmDeleteThreadId(null);
      }
      if (
        modelPopoverOpen &&
        modelPopoverWrapRef.current &&
        !modelPopoverWrapRef.current.contains(ev.target as Node)
      ) {
        setModelPopoverOpen(false);
      }
      if (
        stickerPickerOpen &&
        stickerWrapRef.current &&
        !stickerWrapRef.current.contains(ev.target as Node)
      ) {
        setStickerPickerOpen(false);
      }
      if (
        headerActionsOpen &&
        headerActionsWrapRef.current &&
        !headerActionsWrapRef.current.contains(ev.target as Node)
      ) {
        setHeaderActionsOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setConfirmClearOpen(false);
        setHistoryOpen(false);
        setConfirmDeleteThreadId(null);
        setModelPopoverOpen(false);
        setStickerPickerOpen(false);
        setHeaderActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [confirmClearOpen, stickerPickerOpen, headerActionsOpen, historyOpen, modelPopoverOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 26), 156)}px`;
  }, [input]);

  const handleNewThread = async () => {
    if (clearing || sending) return;
    if (messages.length === 0) return;
    const payload =
      mode === 'team'
        ? { teamId: effectiveTeamId }
        : bot
          ? { bot: bot.slug }
          : null;
    if (!payload) return;

    setClearing(true);
    setError(null);
    try {
      const res = await apiFetch('/api/chat/threads/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        threads?: ChatThreadSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo archivar la charla actual.');
      }
      setMessages([]);
      if (Array.isArray(data.threads)) {
        setSavedThreads(data.threads);
      }
      setHistoryOpen(false);
      setConfirmClearOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar una nueva charla.');
    } finally {
      setClearing(false);
    }
  };

  const handleLoadThread = async (threadId: string) => {
    if (busyThreadId || sending) return;
    const payload =
      mode === 'team'
        ? { teamId: effectiveTeamId, threadId }
        : bot
          ? { bot: bot.slug, threadId }
          : null;
    if (!payload) return;

    setBusyThreadId(threadId);
    setError(null);
    try {
      const res = await apiFetch('/api/chat/threads/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        messages?: ChatMessage[];
        threads?: ChatThreadSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo recuperar el hilo.');
      }
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      if (Array.isArray(data.threads)) {
        setSavedThreads(data.threads);
      }
      setHistoryOpen(false);
      setConfirmDeleteThreadId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al recuperar el hilo.');
    } finally {
      setBusyThreadId(null);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    if (busyThreadId || !historyQuery) return;
    setBusyThreadId(threadId);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/chat/threads/${encodeURIComponent(threadId)}?${historyQuery}`,
        { method: 'DELETE', cache: 'no-store' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        threads?: ChatThreadSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo eliminar el hilo guardado.');
      }
      if (Array.isArray(data.threads)) {
        setSavedThreads(data.threads);
      } else {
        setSavedThreads((prev) => prev.filter((t) => t.id !== threadId));
      }
      setConfirmDeleteThreadId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al eliminar el hilo.');
    } finally {
      setBusyThreadId(null);
    }
  };

  const handleClear = async () => {
    if (clearing) return;
    const endpoint =
      mode === 'team'
        ? `/api/team-chat/${encodeURIComponent(effectiveTeamId)}`
        : bot
          ? `/api/chat/${encodeURIComponent(bot.slug)}`
          : '';
    if (!endpoint) return;

    setClearing(true);
    setError(null);
    try {
      const res = await apiFetch(endpoint, { method: 'DELETE', cache: 'no-store' });
      if (!res.ok) {
        throw new Error('No se pudo borrar el historial de conversación.');
      }
      setMessages([]);
      setConfirmClearOpen(false);
      setHistoryOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al borrar el chat.');
    } finally {
      setClearing(false);
    }
  };

  const persistQuickModelConfig = async (nextModel: string, nextQuotaSaver: boolean) => {
    setQuickModel(nextModel);
    setQuickQuotaSaver(nextQuotaSaver);
    saveStoredGeminiConfig(getStoredGeminiKey(), nextModel, nextQuotaSaver);
    saveStoredQuotaSaver(nextQuotaSaver);
    onModelConfigChanged?.(nextModel);
    setSavingQuickModel(true);
    try {
      await apiFetch('/api/config/key', {
        method: 'POST',
        headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: nextModel,
          quotaSaver: nextQuotaSaver,
        }),
      });
    } catch {
      // Ya quedó persistido en localStorage y los headers x-gemini-* se envían en cada turno
    } finally {
      setSavingQuickModel(false);
    }
  };

  const handleSafeDownload = async (downloadUrl: string, fileName: string) => {
    if (downloadingUrl === downloadUrl) return;
    setDownloadingUrl(downloadUrl);
    setError(null);
    try {
      await safeDownloadFile(downloadUrl, fileName);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `No se pudo descargar "${fileName}".`
      );
    } finally {
      setDownloadingUrl(null);
    }
  };

  const handleCopyImage = async (downloadUrl: string) => {
    setError(null);
    try {
      await copyImageUrlToClipboard(`${downloadUrl}?inline=1`);
      setCopiedImageUrl(downloadUrl);
      window.setTimeout(() => {
        setCopiedImageUrl((cur) => (cur === downloadUrl ? null : cur));
      }, 2600);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo copiar la imagen al portapapeles.'
      );
    }
  };

  const handleSend = async (overrideText?: string) => {
    const filesToSend = overrideText ? [] : pendingUploads;
    const typed = (overrideText ?? input).trim();
    if ((!typed && filesToSend.length === 0) || sending) return;
    if (mode === 'direct' && !bot) return;
    const text =
      typed || (mode === 'team' ? 'Analicen el archivo adjunto.' : 'Analizá el archivo adjunto.');

    setError(null);
    setUploadError(null);
    setMentionState(null);
    setManualRelax(false);
    setIdleRelax(false);
    setLastSentHadUploads(filesToSend.length > 0);
    setSending(true);
    setReactionSignal({ kind: 'nod', nonce: Date.now() });
    if (!overrideText) {
      setInput('');
      clearPendingUploads();
    }

    const uploadMeta: UserUploadMeta[] = filesToSend.map((p) => ({
      fileName: p.file.name,
      mimeType: p.file.type || 'application/octet-stream',
      size: p.file.size,
    }));
    const optimisticUser: ChatMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      text,
      ...(uploadMeta.length > 0 ? { uploads: uploadMeta } : {}),
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const uploads = await Promise.all(
        filesToSend.map(async (p) => ({
          name: p.file.name,
          mimeType: p.file.type,
          size: p.file.size,
          dataBase64: await readFileAsBase64(p.file),
        }))
      );
      const applySuperseded = (list: ChatMessage[], supersededIds?: string[]): ChatMessage[] => {
        if (!Array.isArray(supersededIds) || supersededIds.length === 0) return list;
        const supSet = new Set(supersededIds);
        return list.map((m) =>
          m.pendingAction && supSet.has(m.pendingAction.actionId)
            ? {
                ...m,
                pendingAction: {
                  ...m.pendingAction,
                  status: 'superseded',
                  resultSummary: 'Reemplazada por una nueva acción.',
                },
              }
            : m
        );
      };

      if (mode === 'team') {
        const res = await apiFetch('/api/team-chat', {
          method: 'POST',
          headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            teamId: effectiveTeamId,
            message: text,
            ...(uploads.length > 0 ? { uploads } : {}),
          }),
        });
        const data = (await res.json()) as {
          messages?: ChatMessage[];
          supersededActionIds?: string[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Error en el chat de equipo.');
        if (Array.isArray(data.messages)) {
          setMessages((prev) => [
            ...applySuperseded(prev, data.supersededActionIds),
            ...data.messages!,
          ]);
          const hasDeliverable = data.messages.some(
            (m) =>
              (m.attachments && m.attachments.length > 0) ||
              m.toolsUsed?.some((t) => /guardar_archivo_workspace|excel|xlsx|csv|md/i.test(t)) ||
              resolveMessageDownloads(m, allBots, readyFiles).length > 0
          );
          setReactionSignal({ kind: hasDeliverable ? 'celebrate' : 'wave', nonce: Date.now() });
        }
      } else if (bot) {
        const streamMsgId = `stream-${Date.now()}`;
        let streamBubbleCreated = false;
        let receivedDone = false;

        const res = await apiFetch('/api/chat', {
          method: 'POST',
          headers: buildGeminiHeaders({
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          }),
          body: JSON.stringify({
            botSlug: bot.slug,
            message: text,
            history: messages.slice(-10),
            stream: true,
            ...(uploads.length > 0 ? { uploads } : {}),
          }),
        });

        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

        if (!res.ok) {
          let errMsg = 'Error enviando mensaje.';
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) errMsg = errJson.error;
          } catch {
            // Ignorar
          }
          throw new Error(errMsg);
        }

        if (contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let sseBuffer = '';

          const handleSseEvent = (eventName: string, rawData: string) => {
            if (!rawData) return;
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(rawData) as Record<string, unknown>;
            } catch {
              return;
            }

            if (eventName === 'delta') {
              const chunk = typeof parsed.text === 'string' ? parsed.text : '';
              if (!chunk) return;
              if (!streamBubbleCreated) {
                streamBubbleCreated = true;
                setStreamingStarted(true);
                const initialStreamMsg: ChatMessage = {
                  id: streamMsgId,
                  role: 'assistant',
                  botSlug: bot.slug,
                  botName: bot.name,
                  text: chunk,
                  timestamp: new Date().toISOString(),
                };
                setMessages((prev) => [...prev, initialStreamMsg]);
              } else {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === streamMsgId ? { ...m, text: `${m.text}${chunk}` } : m
                  )
                );
              }
            } else if (eventName === 'done') {
              receivedDone = true;
              const finalMsg = parsed.message as ChatMessage | undefined;
              const supIds = Array.isArray(parsed.supersededActionIds)
                ? (parsed.supersededActionIds as string[])
                : undefined;
              if (finalMsg) {
                setMessages((prev) => {
                  const updatedPrev = applySuperseded(prev, supIds);
                  return streamBubbleCreated
                    ? updatedPrev.map((m) => (m.id === streamMsgId ? finalMsg : m))
                    : [...updatedPrev, finalMsg];
                });
                const hasDeliverable =
                  (finalMsg.attachments && finalMsg.attachments.length > 0) ||
                  finalMsg.toolsUsed?.some((t) =>
                    /guardar_archivo_workspace|excel|xlsx|csv|md/i.test(t)
                  ) ||
                  resolveMessageDownloads(finalMsg, allBots, readyFiles).length > 0;
                setReactionSignal({
                  kind: hasDeliverable ? 'celebrate' : 'nod',
                  nonce: Date.now(),
                });
              }
            } else if (eventName === 'error') {
              const msg =
                typeof parsed.error === 'string' && parsed.error
                  ? parsed.error
                  : 'Error en la respuesta en vivo.';
              throw new Error(msg);
            }
          };

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              sseBuffer += decoder.decode(value, { stream: true });
              const frames = sseBuffer.split('\n\n');
              sseBuffer = frames.pop() ?? '';

              for (const frame of frames) {
                const lines = frame.split(/\r?\n/);
                let evName = 'message';
                const dataLines: string[] = [];
                for (const line of lines) {
                  if (line.startsWith('event:')) {
                    evName = line.slice(6).trim();
                  } else if (line.startsWith('data:')) {
                    dataLines.push(line.slice(5).trim());
                  }
                }
                if (dataLines.length > 0) {
                  handleSseEvent(evName, dataLines.join('\n'));
                }
              }
            }
          } catch (streamErr) {
            if (streamBubbleCreated && !receivedDone) {
              setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
            }
            throw streamErr;
          }

          if (!receivedDone && streamBubbleCreated) {
            setReactionSignal({ kind: 'nod', nonce: Date.now() });
          }
        } else {
          const data = (await res.json()) as {
            message?: ChatMessage;
            supersededActionIds?: string[];
            error?: string;
          };
          if (data.message) {
            setMessages((prev) => [
              ...applySuperseded(prev, data.supersededActionIds),
              data.message!,
            ]);
            const hasDeliverable =
              (data.message.attachments && data.message.attachments.length > 0) ||
              data.message.toolsUsed?.some((t) =>
                /guardar_archivo_workspace|excel|xlsx|csv|md/i.test(t)
              ) ||
              resolveMessageDownloads(data.message, allBots, readyFiles).length > 0;
            setReactionSignal({
              kind: hasDeliverable ? 'celebrate' : 'nod',
              nonce: Date.now(),
            });
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado en el chat.');
    } finally {
      setStreamingStarted(false);
      setSending(false);
    }
  };
  handleSendRef.current = handleSend;

  const activeBusyMember = useMemo(
    () =>
      teamMembers.find(
        (m) => m.status.state === 'working' || m.status.state === 'thinking'
      ) ?? null,
    [teamMembers]
  );

  const headerBotForState = useMemo<BotInfo | null>(
    () =>
      bot && sending
        ? {
            ...bot,
            status: {
              ...bot.status,
              state: bot.status.state === 'idle' ? 'thinking' : bot.status.state,
            },
          }
        : bot,
    [bot, sending]
  );

  const floatingCompanionItems = useMemo<FloatingCompanionItem[]>(() => {
    if (!hasSideMargins) return [];
    if (mode === 'team') {
      const items: FloatingCompanionItem[] = [];
      teamMembers.forEach((member, idx) => {
        const st = teamCompanions[member.slug] ?? defaultTeamMemberCompanionState(idx);
        if (!st.floating) return;
        const memberBusy =
          member.status.state === 'thinking' ||
          member.status.state === 'working' ||
          (sending && activeBusyMember?.slug === member.slug);
        const ownSig = perBotReactions[member.slug] ?? null;
        const effectiveSig =
          ownSig && (!reactionSignal || ownSig.nonce >= reactionSignal.nonce)
            ? ownSig
            : reactionSignal;
        items.push({
          id: member.slug,
          bot: member,
          isBusy: memberBusy,
          isListening: voice.isRecording,
          voiceLevelRef: voice.voiceLevelRef,
          isRelaxing: effectiveRelax && !st.dancing,
          busyLabel: memberBusy
            ? classifyLiveProgress(member.status.currentTask, lastSentHadUploads).label
            : undefined,
          state: st,
          reactionSignal: effectiveSig,
        });
      });
      return items;
    }
    if (!companionState.floating || !headerBotForState) return [];
    const directBusy =
      sending ||
      headerBotForState.status.state === 'thinking' ||
      headerBotForState.status.state === 'working';
    return [
      {
        id: headerBotForState.slug,
        bot: headerBotForState,
        isBusy: directBusy,
        isListening: voice.isRecording,
        voiceLevelRef: voice.voiceLevelRef,
        isRelaxing: effectiveRelax && !companionState.dancing,
        busyLabel: directBusy
          ? classifyLiveProgress(headerBotForState.status.currentTask, lastSentHadUploads).label
          : undefined,
        state: companionState,
        reactionSignal,
      },
    ];
  }, [
    hasSideMargins,
    mode,
    teamMembers,
    teamCompanions,
    sending,
    activeBusyMember,
    perBotReactions,
    reactionSignal,
    companionState,
    headerBotForState,
    lastSentHadUploads,
    voice.isRecording,
    voice.voiceLevelRef,
    effectiveRelax,
  ]);

  const dockedHeaderBots = useMemo<BotInfo[]>(() => {
    if (mode === 'team') {
      if (!hasSideMargins) return teamMembers;
      return teamMembers.filter((m, idx) => {
        const st = teamCompanions[m.slug] ?? defaultTeamMemberCompanionState(idx);
        return !st.floating;
      });
    }
    if (hasSideMargins && companionState.floating) return [];
    return headerBotForState ? [headerBotForState] : [];
  }, [mode, hasSideMargins, teamMembers, teamCompanions, companionState.floating, headerBotForState]);

  const anyCompanionFloating = floatingCompanionItems.length > 0;
  const allCompanionsFloating = dockedHeaderBots.length === 0;

  const liveToolProgress = useMemo(() => {
    if (mode === 'team') {
      if (activeBusyMember) {
        const info = classifyLiveProgress(activeBusyMember.status.currentTask, lastSentHadUploads);
        return {
          ...info,
          speakerName: activeBusyMember.name,
          fullLabel: `${activeBusyMember.name} · ${info.label}`,
        };
      }
      const fallback = classifyLiveProgress(undefined, lastSentHadUploads);
      return {
        ...fallback,
        speakerName: effectiveTeamName,
        fullLabel: fallback.label,
      };
    }
    const info = classifyLiveProgress(bot?.status.currentTask, lastSentHadUploads);
    return {
      ...info,
      speakerName: bot?.name ?? 'Kubi',
      fullLabel: info.label,
    };
  }, [mode, activeBusyMember, lastSentHadUploads, effectiveTeamName, bot?.status.currentTask, bot?.name]);

  const lastAssistantModelMeta = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role === 'assistant' && m.modelUsed) {
        const badge = formatModelBadgeLabel(m.modelUsed, m.routingMode);
        const modeDesc =
          m.routingMode === 'saver'
            ? 'Modo Ahorro inteligente activo'
            : m.routingMode === 'escalated'
              ? 'Escalado automático para tarea compleja'
              : 'Modelo seleccionado manualmente';
        return {
          badge,
          title: `Última respuesta: ${formatModelDisplayName(m.modelUsed)} · ${modeDesc}`,
          routingMode: m.routingMode,
        };
      }
    }
    return null;
  }, [messages]);

  if (mode === 'direct' && !bot) {
    return (
      <div className="chat-empty-panel">
        <p>Seleccioná un especialista en la barra lateral izquierda para conversar.</p>
      </div>
    );
  }

  const directStateMeta = bot ? STATE_META[bot.status.state] : STATE_META.idle;
  const isBusyNow =
    sending ||
    (mode === 'direct'
      ? bot?.status.state === 'thinking' || bot?.status.state === 'working'
      : Boolean(activeBusyMember));

  const statusDotColor =
    mode === 'team'
      ? isBusyNow
        ? '#38BDF8'
        : '#10B981'
      : isBusyNow
        ? readableAccent.activeBar
        : directStateMeta.dot;

  const roleInfo =
    mode === 'team'
      ? effectiveTeamId === 'raul-jose'
        ? {
            full: 'Excel de gastos → Estrategia de inversión 2027',
            short: 'Excel → Inversión 2027',
            hasMore: true,
          }
        : activeTeam?.routingRule
          ? cleanRoleSummary(activeTeam.routingRule)
          : {
              full: `${teamMembers.length} bots colaborando`,
              short: `${teamMembers.length} bots colaborando`,
              hasMore: false,
            }
      : cleanRoleSummary(bot?.role ?? '', bot?.slug, bot?.shortRole);

  return (
    <div
      ref={chatRootRef}
      className={`fb-chat-protagonist ${allCompanionsFloating ? 'is-companion-floating' : ''} ${
        sidebarOpen ? 'is-sidebar-open' : ''
      }`}
      style={themeStyle}
      onDragEnter={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setDragActive(true);
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragActive(false);
      }}
      onDrop={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragActive(false);
        if (!sending) addFiles(e.dataTransfer.files);
      }}
    >
      {dragActive && (
        <div className="fb-drop-overlay">
          <UploadCloud size={28} />
          <span>Soltá para adjuntar</span>
          <small>PDF, imágenes, Excel (.xlsx/.xls), CSV, TXT, MD o JSON · hasta 3 archivos de 10 MB</small>
        </div>
      )}
      {/* Resplandor ambiental sutil teñido con el color del Kubo activo */}
      <div
        className={`kubo-header-ambient-glow ${isBusyNow ? 'is-busy' : ''}`}
        aria-hidden="true"
      />

      {/* Stickers vinilo die-cut y Post-its editables en las franjas laterales */}
      <ChatStickersLayer
        stickers={stickers}
        notes={notes}
        hidden={decorHidden}
        onMoveSticker={handleMoveSticker}
        onRemoveSticker={handleRemoveSticker}
        onMoveNote={handleMoveNote}
        onUpdateNoteText={handleUpdateNoteText}
        onChangeNoteColor={handleChangeNoteColor}
        onRemoveNote={handleRemoveNote}
      />

      {/* Compañero(s) 3D Libres al costado (independientes en modo equipo) */}
      {anyCompanionFloating && (
        <FloatingKuboCompanion
          items={floatingCompanionItems}
          theme={theme}
          onMove={handleMoveCompanion}
          onToggleDance={handleToggleCompanionDance}
          onCelebrate={handleCelebrateCompanion}
          onTriggerReaction={handleTriggerCompanionReaction}
          onToggleRelax={handleToggleRelax}
          onDock={handleDockCompanion}
        />
      )}

      {/* Cabecera Cristalizada Translúcida (3 columnas: Balance | Kubo 3D 360° + rol | Acciones) */}
      <header className="fb-chat-header kubo-glass-header">
        <div className="kubo-header-grid">
          <div className="kubo-header-left" />

          {/* Centro: Muñeco(s) 3D de cuerpo entero girable 360° (solo los acoplados) + burbujita de rol limpia */}
          <div className="kubo-header-center">
            {dockedHeaderBots.length > 0 && (
              <div
                className={`kubo-header-stage-shell ${
                  headerDancing || headerMoveActive || headerStageDragging
                    ? 'is-performing-or-moving'
                    : ''
                }`}
                ref={headerActionsWrapRef}
              >
                <HeaderBotStage3D
                  bots={dockedHeaderBots}
                  isTeam={dockedHeaderBots.length > 1}
                  isBusy={isBusyNow}
                  isDancing={headerDancing}
                  isListening={voice.isRecording}
                  voiceLevelRef={voice.voiceLevelRef}
                  isRelaxing={effectiveRelax}
                  theme={theme}
                  reactionSignal={reactionSignal}
                  onDragStateChange={(dragging) => {
                    setHeaderStageDragging(dragging);
                    if (dragging) setHeaderActionsOpen(false);
                  }}
                  onQuickTap={() => {
                    if (headerDancing) {
                      setHeaderDancing(false);
                    } else if (manualRelax) {
                      setManualRelax(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className={`kubo-header-anim-btn ${headerActionsOpen ? 'is-active' : ''}`}
                  onClick={() => setHeaderActionsOpen((v) => !v)}
                  title="Movimientos y baile"
                  aria-label="Movimientos y baile"
                  aria-expanded={headerActionsOpen}
                >
                  <Music size={11} />
                </button>
                {hasSideMargins && (
                  <button
                    type="button"
                    className="kubo-undock-btn"
                    onClick={() => {
                      setHeaderActionsOpen(false);
                      handleUndockCompanion();
                    }}
                    title={
                      mode === 'team'
                        ? 'Sacar integrantes a ambos costados'
                        : 'Sacar al costado'
                    }
                    aria-label={
                      mode === 'team'
                        ? 'Sacar integrantes a ambos costados'
                        : 'Sacar al costado'
                    }
                  >
                    <ArrowDownRight size={13} />
                  </button>
                )}

                {headerActionsOpen &&
                  !headerDancing &&
                  !headerMoveActive &&
                  !headerStageDragging && (
                    <div
                      className="kubo-header-anim-popover"
                      role="toolbar"
                      aria-label="Movimientos del Kubi"
                    >
                      <button
                        type="button"
                        className="kubo-anim-pill"
                        onClick={() => triggerHeaderMove('wave')}
                      >
                        <Hand size={12} />
                        <span>Saludar</span>
                      </button>
                      <button
                        type="button"
                        className="kubo-anim-pill"
                        onClick={() => triggerHeaderMove('nod')}
                      >
                        <Check size={12} />
                        <span>Asentir</span>
                      </button>
                      <button
                        type="button"
                        className="kubo-anim-pill"
                        onClick={() => triggerHeaderMove('think')}
                      >
                        <Brain size={12} />
                        <span>Pensar</span>
                      </button>
                      <button
                        type="button"
                        className="kubo-anim-pill"
                        onClick={() => triggerHeaderMove('surprise')}
                      >
                        <Zap size={12} />
                        <span>Sorpresa</span>
                      </button>
                      <button
                        type="button"
                        className="kubo-anim-pill"
                        onClick={() => triggerHeaderMove('celebrate')}
                      >
                        <PartyPopper size={12} />
                        <span>Festejo</span>
                      </button>
                      <button
                        type="button"
                        className={`kubo-anim-pill ${headerDancing ? 'is-active' : ''}`}
                        onClick={() => {
                          setHeaderActionsOpen(false);
                          setManualRelax(false);
                          setHeaderDancing((v) => !v);
                        }}
                        aria-pressed={headerDancing}
                      >
                        <Music size={12} />
                        <span>Baile</span>
                      </button>
                      <button
                        type="button"
                        className={`kubo-anim-pill ${effectiveRelax ? 'is-active' : ''}`}
                        onClick={handleToggleRelax}
                        aria-pressed={effectiveRelax}
                      >
                        <Moon size={12} />
                        <span>{effectiveRelax ? 'Despertar' : 'Relax'}</span>
                      </button>
                    </div>
                  )}
              </div>
            )}
            <div className="kubo-role-pill-wrap">
              {voice.isRecording ? (
                <span
                  className="kubo-live-progress-pill is-listening"
                  role="status"
                  aria-live="polite"
                >
                  <span
                    className="state-dot pulse-live"
                    style={{ background: readableAccent.activeBar }}
                  />
                  <Mic size={12} className="kubo-progress-icon-pulse" />
                  <span>Escuchando atento...</span>
                </span>
              ) : voice.isTranscribing ? (
                <span
                  className="kubo-live-progress-pill"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2 size={12} className="spin" />
                  <span>Transcribiendo audio...</span>
                </span>
              ) : isBusyNow ? (
                <span
                  className="kubo-live-progress-pill"
                  role="status"
                  aria-live="polite"
                >
                  <span
                    className="state-dot pulse-live"
                    style={{ background: statusDotColor }}
                  />
                  <LiveProgressIcon kind={liveToolProgress.kind} />
                  <span>{liveToolProgress.fullLabel}</span>
                </span>
              ) : (
                <>
                  <span
                    className="kubo-role-pill"
                    tabIndex={roleInfo.hasMore ? 0 : undefined}
                  >
                    <span>{roleInfo.short}</span>
                  </span>
                  {roleInfo.hasMore && (
                    <span className="kubo-role-tooltip" role="tooltip">
                      {roleInfo.full}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Derecha: 2 bloques separados por divisor sutil (Espacio del Kubi | Conversación) */}
          <div className="fb-chat-header-actions kubo-header-right">
            <div className="kubo-header-group" aria-label="Espacio del Kubi">
              <div className="kubo-sticker-wrap" ref={stickerWrapRef}>
                <button
                  type="button"
                  className={`fb-header-btn kubo-compact-btn kubo-sticker-icon-btn ${
                    stickerPickerOpen ? 'active' : ''
                  }`}
                  onClick={() => {
                    setConfirmClearOpen(false);
                    setStickerPickerOpen((prev) => !prev);
                  }}
                  title="Stickers"
                  aria-label="Stickers"
                  aria-expanded={stickerPickerOpen}
                >
                  {decorHidden && totalDecorCount > 0 ? (
                    <EyeOff size={15} />
                  ) : (
                    <Sticker size={15} />
                  )}
                  {totalDecorCount > 0 && (
                    <span
                      className={`kubo-sticker-badge ${decorHidden ? 'is-dimmed' : ''}`}
                      aria-hidden="true"
                    >
                      {totalDecorCount}
                    </span>
                  )}
                </button>

                {stickerPickerOpen && (
                  <StickerPickerPopover
                    onPick={handleAddSticker}
                    onUploadCustom={handleUploadCustomSticker}
                    onAddPostIt={handleAddPostIt}
                    placedCount={totalDecorCount}
                    decorHidden={decorHidden}
                    onToggleDecorHidden={handleToggleDecorHidden}
                    onClearAll={handleClearAllDecor}
                  />
                )}
              </div>

              {onOpenFiles && (
                <button
                  type="button"
                  className={`fb-header-btn kubo-compact-btn ${
                    activeDrawerTab === 'files' ? 'active' : ''
                  }`}
                  onClick={onOpenFiles}
                  title="Ver y descargar archivos generados"
                >
                  <FolderOpen size={14} />
                  <span>Archivos</span>
                  {filesCount > 0 && <span className="kubo-btn-count">{filesCount}</span>}
                </button>
              )}

              {onOpenMemory && (
                <button
                  type="button"
                  className={`fb-header-btn kubo-compact-btn ${
                    activeDrawerTab === 'memory' ? 'active' : ''
                  }`}
                  onClick={onOpenMemory}
                  title="Inspeccionar o editar memoria.md"
                >
                  <Brain size={14} />
                  <span>Memoria</span>
                </button>
              )}
            </div>

            <span className="kubo-header-divider" aria-hidden="true" />

            <div className="kubo-header-group" aria-label="Conversación">
              <button
                type="button"
                className="fb-header-btn kubo-compact-btn kubo-new-chat-btn"
                onClick={() => void handleNewThread()}
                disabled={messages.length === 0 || sending || clearing}
                title="Archiva la charla actual en el historial y abre un hilo nuevo"
                aria-label="Nueva charla"
              >
                <MessageSquarePlus size={14} />
                <span>Nueva charla</span>
              </button>

              <div className="kubo-history-wrap" ref={historyWrapRef}>
                <button
                  type="button"
                  className={`fb-header-btn kubo-compact-btn ${historyOpen ? 'active' : ''}`}
                  onClick={() => {
                    setHistoryOpen((prev) => !prev);
                    setConfirmDeleteThreadId(null);
                    setConfirmClearOpen(false);
                  }}
                  disabled={sending}
                  title="Ver historial de charlas guardadas"
                  aria-label="Historial de charlas"
                  aria-expanded={historyOpen}
                >
                  <History size={14} />
                  <span>Historial</span>
                  {savedThreads.length > 0 && (
                    <span className="kubo-history-count">{savedThreads.length}</span>
                  )}
                </button>

                {historyOpen && (
                  <div
                    className="kubo-history-popover"
                    role="dialog"
                    aria-label="Historial de charlas guardadas"
                  >
                    <div className="kubo-history-popover-head">
                      <strong>Historial de charlas</strong>
                      <span>
                        {savedThreads.length}{' '}
                        {savedThreads.length === 1 ? 'guardada' : 'guardadas'}
                      </span>
                    </div>

                    {savedThreads.length === 0 ? (
                      <p className="kubo-history-empty">
                        Todavía no hay hilos archivados. Al tocar <strong>Nueva charla</strong>, tu conversación actual se guarda acá.
                      </p>
                    ) : (
                      <div className="kubo-history-list">
                        {savedThreads.map((thr) => {
                          const isConfirming = confirmDeleteThreadId === thr.id;
                          const isBusy = busyThreadId === thr.id;
                          return (
                            <div key={thr.id} className="kubo-history-item">
                              <button
                                type="button"
                                className="kubo-history-item-main"
                                onClick={() => void handleLoadThread(thr.id)}
                                disabled={Boolean(busyThreadId)}
                                title="Retomar esta charla"
                              >
                                <span className="kubo-history-item-title">{thr.title}</span>
                                <span className="kubo-history-item-meta">
                                  {thr.messageCount} msgs ·{' '}
                                  {new Date(thr.updatedAt).toLocaleDateString('es-AR', {
                                    day: '2-digit',
                                    month: 'short',
                                  })}
                                </span>
                              </button>

                              {isConfirming ? (
                                <div className="kubo-history-confirm-inline">
                                  <button
                                    type="button"
                                    className="kubo-clear-confirm-btn"
                                    onClick={() => void handleDeleteThread(thr.id)}
                                    disabled={isBusy}
                                  >
                                    {isBusy ? '...' : 'Borrar'}
                                  </button>
                                  <button
                                    type="button"
                                    className="kubo-clear-cancel-btn"
                                    onClick={() => setConfirmDeleteThreadId(null)}
                                    disabled={isBusy}
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="kubo-history-del-btn"
                                  onClick={() => setConfirmDeleteThreadId(thr.id)}
                                  disabled={Boolean(busyThreadId)}
                                  title="Eliminar hilo guardado"
                                  aria-label={`Eliminar hilo ${thr.title}`}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {messages.length > 0 && (
                      <div className="kubo-history-footer" ref={clearWrapRef}>
                        {confirmClearOpen ? (
                          <div className="kubo-history-clear-confirm">
                            <span>¿Vaciar hilo actual sin guardar?</span>
                            <div className="kubo-clear-popover-actions">
                              <button
                                type="button"
                                className="kubo-clear-cancel-btn"
                                onClick={() => setConfirmClearOpen(false)}
                                disabled={clearing}
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                className="kubo-clear-confirm-btn"
                                onClick={() => void handleClear()}
                                disabled={clearing}
                              >
                                {clearing ? 'Borrando...' : 'Vaciar'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="kubo-history-clear-trigger"
                            onClick={() => setConfirmClearOpen(true)}
                            disabled={clearing}
                          >
                            <Trash2 size={11} />
                            <span>Vaciar hilo actual sin archivar</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Área de mensajes con scroll que pasa por detrás de la cabecera cristalizada */}
      <div className="fb-messages-viewport kubo-messages-viewport">
        {!apiKeyConfigured && (
          <div className="fb-api-banner kubo-api-banner">
            <div className="fb-api-banner-inner">
              <span>Configurá tu `GEMINI_API_KEY` para conversar en vivo.</span>
              <button type="button" className="mini-cta" onClick={onOpenApiKey}>
                <KeyRound size={12} />
                Configurar API Key
              </button>
            </div>
          </div>
        )}

        <div className="fb-messages-container">
          {messages.length === 0 ? (
            <div className="kubo-empty-canvas">
              <p className="kubo-empty-whisper">
                {getEmptyGreeting(mode, bot, roleInfo.short, effectiveTeamId)}
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const speakerBot = msg.botSlug
                ? allBots.find((b) => b.slug === msg.botSlug) ?? null
                : mode === 'direct'
                  ? bot
                  : null;
              const downloads = resolveMessageDownloads(msg, allBots, readyFiles);

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="fb-msg-row user">
                    <div className="fb-user-bubble">
                      {msg.uploads && msg.uploads.length > 0 && (
                        <div className="fb-msg-uploads">
                          {msg.uploads.map((u, i) => (
                            <UploadChip key={`${u.fileName}-${i}`} meta={u} />
                          ))}
                        </div>
                      )}
                      <div className="bubble-text">{msg.text}</div>
                    </div>
                  </div>
                );
              }

              const isTeamAssistant = mode === 'team';
              const speakerAccent = isTeamAssistant
                ? getReadableAccentColor(
                    speakerBot?.status.color ?? themeAccent,
                    theme
                  ).activeBar
                : undefined;

              return (
                <article key={msg.id} className="fb-msg-row assistant">
                  <div
                    className={`fb-assistant-card ${isTeamAssistant ? 'is-team-member' : ''}`}
                    style={
                      speakerAccent
                        ? ({ '--speaker-accent': speakerAccent } as CSSProperties)
                        : undefined
                    }
                  >
                    <header className="fb-assistant-meta">
                      <BotAvatar
                        bot={speakerBot}
                        slug={msg.botSlug ?? bot?.slug ?? 'bot'}
                        name={msg.botName ?? speakerBot?.name ?? 'Bot'}
                        color={speakerBot?.status.color ?? themeAccent}
                        size={28}
                      />
                      <strong className="fb-assistant-name">
                        {msg.botName ?? speakerBot?.name ?? 'Bot'}
                      </strong>
                      {msg.modelUsed && (
                        <span
                          className={`fb-model-pill ${msg.routingMode === 'saver' ? 'is-saver' : ''}`}
                          title={`Modelo utilizado: ${formatModelDisplayName(msg.modelUsed)}${
                            msg.routingMode === 'saver'
                              ? ' · Modo Ahorro'
                              : msg.routingMode === 'escalated'
                                ? ' · Escalado automático'
                                : ''
                          }`}
                        >
                          {formatModelBadgeLabel(msg.modelUsed, msg.routingMode)}
                        </span>
                      )}
                      <span className="fb-msg-time">{formatMsgTime(msg.timestamp)}</span>
                      <button
                        type="button"
                        className={`fb-copy-btn ${copiedMsgId === msg.id ? 'copied' : ''}`}
                        onClick={() => void handleCopyMessage(msg.id, msg.text)}
                        aria-label="Copiar respuesta"
                      >
                        {copiedMsgId === msg.id ? (
                          <>
                            <Check size={11} />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy size={11} />
                            <span>Copiar</span>
                          </>
                        )}
                      </button>
                    </header>

                    <div className="fb-assistant-body">
                      <MarkdownText
                        text={msg.text}
                        suppressFileLinks={downloads.length > 0}
                      />

                      {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                        <ToolChipsCollapsible tools={msg.toolsUsed} />
                      )}

                      {/* Fuentes citadas de Google Search Grounding */}
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="kubo-citations-row" aria-label="Fuentes verificadas en Google">
                          <span className="kubo-citations-label">
                            <Globe size={11} />
                            <span>Fuentes:</span>
                          </span>
                          {msg.citations.map((cit, cIdx) => (
                            <a
                              key={`${cit.url}-${cIdx}`}
                              href={cit.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="kubo-citation-chip"
                              title={cit.url}
                            >
                              <span>{cit.title || 'Fuente'}</span>
                              <ExternalLink size={10} />
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Guía amigable con botón rápido cuando falta conectar una app */}
                      {msg.suggestedConnector && onOpenConnectors && (
                        <div className="kubo-connector-cta-row">
                          <button
                            type="button"
                            className="kubo-open-connectors-btn"
                            onClick={() => onOpenConnectors(msg.suggestedConnector?.id)}
                          >
                            <Blocks size={13} />
                            <span>Abrir Conectores · {msg.suggestedConnector.name}</span>
                          </button>
                        </div>
                      )}

                      {/* Tarjeta de Confirmación Visual para acciones de escritura o impacto */}
                      {msg.pendingAction && (
                        <div
                          className={`kubo-confirm-action-card status-${msg.pendingAction.status}`}
                          role="region"
                          aria-label={`Confirmación requerida: ${msg.pendingAction.title}`}
                        >
                          <div className="kubo-confirm-card-head">
                            <span className="kubo-confirm-card-badge">
                              <ShieldAlert size={13} />
                              <span>{msg.pendingAction.connectorName}</span>
                            </span>
                            <span className={`kubo-confirm-state-tag ${msg.pendingAction.status}`}>
                              {msg.pendingAction.status === 'pending'
                                ? 'Requiere tu confirmación'
                                : msg.pendingAction.status === 'executed'
                                  ? 'Confirmado y ejecutado'
                                  : msg.pendingAction.status === 'superseded'
                                    ? 'Reemplazada'
                                    : msg.pendingAction.status === 'cancelled'
                                      ? 'Cancelado'
                                      : 'No ejecutado'}
                            </span>
                          </div>

                          <strong className="kubo-confirm-card-title">
                            {msg.pendingAction.title}
                          </strong>

                          {msg.pendingAction.summaryLines.length > 0 && (
                            <ul className="kubo-confirm-card-list">
                              {formatSummaryLinesEs(msg.pendingAction.summaryLines).map((line, lIdx) => (
                                <li key={lIdx}>{line}</li>
                              ))}
                            </ul>
                          )}

                          {msg.pendingAction.safetyNote && (
                            <p className="kubo-confirm-safety-note">
                              {msg.pendingAction.safetyNote}
                            </p>
                          )}

                          {msg.pendingAction.status === 'pending' ? (
                            <div className="kubo-confirm-card-actions">
                              <button
                                type="button"
                                className="kubo-confirm-cancel-btn"
                                disabled={Boolean(processingActionIds[msg.pendingAction.actionId])}
                                onClick={() =>
                                  void handleDecisionPendingAction(msg.pendingAction!, 'cancel')
                                }
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                className="kubo-confirm-approve-btn"
                                disabled={Boolean(processingActionIds[msg.pendingAction.actionId])}
                                onClick={() =>
                                  void handleDecisionPendingAction(msg.pendingAction!, 'confirm')
                                }
                              >
                                {processingActionIds[msg.pendingAction.actionId] ? (
                                  <>
                                    <Loader2 size={13} className="spin" />
                                    <span>Ejecutando...</span>
                                  </>
                                ) : (
                                  <>
                                    <Check size={13} />
                                    <span>Confirmar y ejecutar</span>
                                  </>
                                )}
                              </button>
                            </div>
                          ) : (
                            (msg.pendingAction.resultSummary || msg.pendingAction.resultUrl) && (
                              <div className="kubo-confirm-result-note">
                                {msg.pendingAction.resultSummary && (
                                  <span>{msg.pendingAction.resultSummary}</span>
                                )}
                                {msg.pendingAction.resultUrl && (
                                  <>
                                    {' '}
                                    <a
                                      href={msg.pendingAction.resultUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{ textDecoration: 'underline' }}
                                    >
                                      Abrir en {msg.pendingAction.connectorName}
                                    </a>
                                  </>
                                )}
                              </div>
                            )
                          )}
                        </div>
                      )}

                      {downloads.length > 0 && (
                        <div className="fb-attachments-list">
                          {downloads.map((att) => {
                            const ext = att.fileName.includes('.')
                              ? att.fileName.split('.').pop()!.toUpperCase()
                              : 'FILE';
                            const isImageFile = ['PNG', 'JPG', 'JPEG', 'WEBP'].includes(ext);

                            if (isImageFile) {
                              const engineLabel =
                                att.imageEngineLabel ||
                                (att.imageEngine === 'fallback' ||
                                /motor visual respaldo|respaldo/i.test(att.summary ?? '')
                                  ? 'Motor Visual Respaldo'
                                  : 'Nano Banana');
                              const isFallbackEngine =
                                att.imageEngine === 'fallback' ||
                                engineLabel === 'Motor Visual Respaldo';
                              const isCopiedImg = copiedImageUrl === att.downloadUrl;
                              const isDownloadingImg = downloadingUrl === att.downloadUrl;

                              return (
                                <div key={att.downloadUrl} className="kubo-image-deliverable-card">
                                  <div className="kubo-image-deliverable-frame">
                                    <img
                                      src={`${att.downloadUrl}?inline=1`}
                                      alt={att.summary || att.fileName}
                                      loading="lazy"
                                    />
                                  </div>
                                  <div className="kubo-image-deliverable-bar">
                                    <div className="fb-attachment-texts">
                                      <div className="fb-attachment-name-row">
                                        <strong>{att.fileName}</strong>
                                        <span
                                          className={`kubo-image-engine-badge ${
                                            isFallbackEngine ? 'is-fallback' : 'is-primary'
                                          }`}
                                          title={`Motor de generación: ${engineLabel}`}
                                        >
                                          {engineLabel}
                                        </span>
                                      </div>
                                      <span>{att.summary || `Imagen generada con ${engineLabel}`}</span>
                                    </div>
                                    <div className="fb-attachment-actions">
                                      <button
                                        type="button"
                                        className={`fb-copy-img-btn ${isCopiedImg ? 'is-copied' : ''}`}
                                        onClick={() => void handleCopyImage(att.downloadUrl)}
                                        title="Copiar imagen al portapapeles (Ctrl + V)"
                                      >
                                        {isCopiedImg ? <Check size={13} /> : <Copy size={13} />}
                                        <span>
                                          {isCopiedImg
                                            ? '¡Copiada! Pegala con Ctrl + V'
                                            : 'Copiar imagen'}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        className="fb-download-btn"
                                        onClick={() =>
                                          void handleSafeDownload(att.downloadUrl, att.fileName)
                                        }
                                        disabled={isDownloadingImg}
                                      >
                                        {isDownloadingImg ? (
                                          <Loader2 size={13} className="spin" />
                                        ) : (
                                          <Download size={13} />
                                        )}
                                        <span>{isDownloadingImg ? 'Bajando...' : 'Descargar'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        className="fb-folder-btn"
                                        onClick={() => onOpenFolder(att.relativePath)}
                                        title="Mostrar en el Explorador de archivos"
                                        aria-label="Abrir carpeta contenedora"
                                      >
                                        <FolderOpen size={14} />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            const fmt = getFileFormatMeta(att.fileName);
                            const isDownloadingDoc = downloadingUrl === att.downloadUrl;

                            return (
                              <div
                                key={att.downloadUrl}
                                className={`fb-attachment-card fmt-${fmt.variant}`}
                              >
                                <div className="fb-attachment-left">
                                  <span className={`fb-attachment-badge ${fmt.variant}`}>
                                    {fmt.iconKind === 'spreadsheet' ? (
                                      <FileSpreadsheet size={16} />
                                    ) : fmt.iconKind === 'presentation' ? (
                                      <Presentation size={16} />
                                    ) : fmt.iconKind === 'code' ? (
                                      <FileCode2 size={16} />
                                    ) : (
                                      <FileText size={16} />
                                    )}
                                  </span>
                                  <div className="fb-attachment-texts">
                                    <div className="fb-attachment-name-row">
                                      <strong>{att.fileName}</strong>
                                      <span className={`fb-format-tag ${fmt.variant}`}>
                                        {fmt.label}
                                      </span>
                                    </div>
                                    <span>
                                      {att.summary
                                        ? att.summary
                                        : `Entregable ${ext} listo para descargar`}
                                    </span>
                                  </div>
                                </div>

                                <div className="fb-attachment-actions">
                                  {onPreviewFile && isPreviewableFile(att.fileName) && (
                                    <button
                                      type="button"
                                      className="fb-preview-btn"
                                      onClick={() =>
                                        onPreviewFile({
                                          fileName: att.fileName,
                                          relativePath: att.relativePath,
                                          downloadUrl: att.downloadUrl,
                                          summary: att.summary,
                                        })
                                      }
                                      title="Vista previa rápida"
                                      aria-label={`Vista previa de ${att.fileName}`}
                                    >
                                      <Eye size={14} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="fb-download-btn"
                                    onClick={() =>
                                      void handleSafeDownload(att.downloadUrl, att.fileName)
                                    }
                                    disabled={isDownloadingDoc}
                                  >
                                    {isDownloadingDoc ? (
                                      <Loader2 size={13} className="spin" />
                                    ) : (
                                      <Download size={13} />
                                    )}
                                    <span>{isDownloadingDoc ? 'Bajando...' : 'Descargar'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="fb-folder-btn"
                                    onClick={() => onOpenFolder(att.relativePath)}
                                    title="Mostrar en el Explorador de archivos"
                                    aria-label="Abrir carpeta contenedora"
                                  >
                                    <FolderOpen size={14} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}

          {sending && !streamingStarted && (
            <div className="fb-typing-row">
              <BotAvatar
                bot={
                  mode === 'direct'
                    ? headerBotForState
                    : activeBusyMember ?? teamMembers[0] ?? null
                }
                size={26}
              />
              <div className="fb-typing-pill kubo-typing-live" role="status" aria-live="polite">
                <Loader2 size={13} className="spin" />
                <LiveProgressIcon kind={liveToolProgress.kind} />
                <span>{liveToolProgress.fullLabel}</span>
              </div>
            </div>
          )}

          {error && <div className="chat-error-box">{error}</div>}
          <div ref={endRef} />
        </div>
      </div>

      {/* Composer flotante elegante */}
      <div className="fb-composer-dock">
        {uploadError && <div className="fb-upload-error">{uploadError}</div>}
        {voice.error && (
          <div className="kubo-voice-error" role="status" aria-live="polite">
            <Mic size={13} />
            <span>{voice.error}</span>
            {voice.hasRetryableAudio && (
              <button
                type="button"
                className="kubo-voice-retry-btn"
                onClick={() => void voice.retryTranscription()}
                disabled={voice.isTranscribing}
                title="Volver a enviar el audio ya grabado sin hablar de nuevo"
              >
                <RotateCcw size={12} />
                <span>
                  Reintentar
                  {voice.retryAudioDurationSec > 0
                    ? ` (${formatVoiceDuration(voice.retryAudioDurationSec)})`
                    : ''}
                </span>
              </button>
            )}
            <button
              type="button"
              className="kubo-voice-error-close"
              onClick={voice.hasRetryableAudio ? voice.discardRetryAudio : voice.clearError}
              aria-label={voice.hasRetryableAudio ? 'Descartar audio y cerrar' : 'Cerrar aviso de micrófono'}
            >
              <X size={12} />
            </button>
          </div>
        )}
        {pendingUploads.length > 0 && (
          <div className="fb-composer-stack">
            <div className="fb-composer-chips">
              {pendingUploads.map((p) => (
                <UploadChip
                  key={p.id}
                  meta={{ fileName: p.file.name, mimeType: p.file.type, size: p.file.size }}
                  previewUrl={p.previewUrl}
                  onRemove={() => {
                    revokeUploadPreview(p);
                    setPendingUploads((prev) => prev.filter((x) => x.id !== p.id));
                  }}
                />
              ))}
            </div>
          </div>
        )}
        <div className="fb-composer-anchor">
          {mode === 'team' && mentionState && filteredMentionMembers.length > 0 && (
            <div
              className="kubo-mention-popover"
              role="listbox"
              aria-label="Mencionar integrante del equipo"
            >
              <div className="kubo-mention-header">
                <span>Mencionar integrante</span>
                <span className="kubo-mention-kbd">↑↓ · Enter</span>
              </div>
              {filteredMentionMembers.map((member, idx) => {
                const isHighlighted = idx === mentionIndex;
                const roleShort = cleanRoleSummary(member.role, member.slug, member.shortRole).short;
                return (
                  <button
                    key={member.slug}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    className={`kubo-mention-item ${isHighlighted ? 'is-active' : ''}`}
                    onMouseEnter={() => setMentionIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertMention(member);
                    }}
                  >
                    <BotAvatar bot={member} size={24} />
                    <span className="kubo-mention-meta">
                      <strong>{member.name}</strong>
                      <span>{roleShort}</span>
                    </span>
                    <span className="kubo-mention-handle">@{member.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          <form
            className={`fb-composer-box ${voice.isRecording || voice.isPaused ? 'is-voice-recording' : ''} ${
              voice.isPaused ? 'is-voice-paused' : ''
            } ${voice.isTranscribing ? 'is-voice-transcribing' : ''}`}
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={UPLOAD_ACCEPT}
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {voice.isRecording || voice.isPaused ? (
              <div className="kubo-voice-live-bar" role="status" aria-live="polite">
                <span
                  className={`kubo-voice-live-dot ${voice.isPaused ? 'is-paused' : ''}`}
                  aria-hidden="true"
                />
                <div className="kubo-voice-wave" aria-hidden="true">
                  {voice.waveBars.map((level, idx) => (
                    <span
                      key={idx}
                      className="kubo-voice-wave-bar"
                      style={{ transform: `scaleY(${Math.max(0.22, level).toFixed(2)})` }}
                    />
                  ))}
                </div>
                <span className="kubo-voice-timer">{formatVoiceDuration(voice.elapsedSec)}</span>
                <span className="kubo-voice-mode-hint">
                  {voice.isPaused
                    ? 'Pausado · reanudá o tocá Detener'
                    : voiceAutoSend
                      ? 'Auto · envía al terminar'
                      : 'Manual · revisás antes de enviar'}
                </span>
                <div className="kubo-voice-live-actions">
                  <button
                    type="button"
                    className="kubo-voice-pause-btn"
                    onClick={voice.isPaused ? voice.resumeRecording : voice.pauseRecording}
                    title={voice.isPaused ? 'Reanudar grabación' : 'Pausar grabación'}
                    aria-label={voice.isPaused ? 'Reanudar grabación' : 'Pausar grabación'}
                  >
                    {voice.isPaused ? <Play size={13} fill="currentColor" /> : <Pause size={13} />}
                  </button>
                  <button
                    type="button"
                    className="kubo-voice-cancel-btn"
                    onClick={voice.cancelRecording}
                    title="Cancelar grabación"
                    aria-label="Cancelar grabación"
                  >
                    <X size={15} />
                  </button>
                  <button
                    type="button"
                    className="kubo-voice-stop-btn"
                    onClick={voice.stopRecording}
                    title={voiceAutoSend ? 'Detener y enviar ahora' : 'Detener y transcribir'}
                    aria-label={voiceAutoSend ? 'Detener y enviar' : 'Detener grabación'}
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="fb-attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending || voice.isTranscribing || pendingUploads.length >= MAX_UPLOADS}
                  aria-label="Adjuntar archivos"
                  title="Adjuntar archivos (PDF, imágenes, Excel .xlsx/.xls, CSV, TXT, MD, JSON · máx. 3)"
                >
                  <Paperclip size={16} />
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onPaste={handlePaste}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setInput(nextVal);
                    syncMentionFromInput(nextVal, e.target.selectionStart);
                  }}
                  onClick={(e) => {
                    syncMentionFromInput(e.currentTarget.value, e.currentTarget.selectionStart);
                  }}
                  onKeyUp={(e) => {
                    if (['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
                    syncMentionFromInput(e.currentTarget.value, e.currentTarget.selectionStart);
                  }}
                  onKeyDown={(e) => {
                    const mentionOpen =
                      mode === 'team' &&
                      Boolean(mentionState) &&
                      filteredMentionMembers.length > 0;
                    if (mentionOpen) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setMentionIndex((i) => (i + 1) % filteredMentionMembers.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setMentionIndex(
                          (i) => (i - 1 + filteredMentionMembers.length) % filteredMentionMembers.length
                        );
                        return;
                      }
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        e.preventDefault();
                        const picked = filteredMentionMembers[mentionIndex] ?? filteredMentionMembers[0];
                        if (picked) insertMention(picked);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setMentionState(null);
                        return;
                      }
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    voice.isTranscribing
                      ? 'Transcribiendo tu audio con Gemini...'
                      : mode === 'team'
                        ? `Escribile a ${effectiveTeamName}... (usá @ para mencionar)`
                        : `Escribile a ${bot?.name ?? 'tu bot'}...`
                  }
                  disabled={sending || voice.isTranscribing}
                />

                {voice.isTranscribing ? (
                  <span
                    className="kubo-voice-transcribing-pill"
                    role="status"
                    aria-live="polite"
                  >
                    <Loader2 size={13} className="spin" />
                    <span>Transcribiendo</span>
                  </span>
                ) : (
                  <div className="kubo-voice-controls">
                    <button
                      type="button"
                      className={`kubo-voice-auto-btn ${voiceAutoSend ? 'is-active' : ''}`}
                      onClick={handleToggleVoiceAutoSend}
                      disabled={sending}
                      aria-pressed={voiceAutoSend}
                      aria-label="Envío automático al terminar de hablar"
                      title={
                        voiceAutoSend
                          ? 'Modo Automático activo: envía directo al terminar de hablar'
                          : 'Envío automático al terminar de hablar'
                      }
                    >
                      <Zap size={13} />
                      <span>Auto</span>
                    </button>
                    <button
                      type="button"
                      className={`kubo-voice-mic-btn ${voiceAutoSend ? 'is-auto' : ''}`}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || sending) return;
                        e.preventDefault();
                        micHoldStartRef.current = performance.now();
                        void voice.startRecording();
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !sending) {
                          e.preventDefault();
                          micHoldStartRef.current = 0;
                          void voice.startRecording();
                        }
                      }}
                      disabled={sending}
                      aria-label={
                        voiceAutoSend
                          ? 'Hablar y enviar directo'
                          : 'Hablar y revisar antes de enviar'
                      }
                      title={
                        voiceAutoSend
                          ? 'Mantener presionado o tocar para hablar (envío automático)'
                          : 'Mantener presionado o tocar para hablar (revisás antes de enviar)'
                      }
                    >
                      <Mic size={16} />
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  className="fb-send-btn"
                  disabled={
                    sending ||
                    voice.isTranscribing ||
                    (!input.trim() && pendingUploads.length === 0)
                  }
                  aria-label="Enviar mensaje"
                  title="Enviar (Enter)"
                >
                  <ArrowUp size={17} strokeWidth={2.4} />
                </button>
              </>
            )}
          </form>
        </div>
        <div className="fb-composer-hint kubo-composer-footer">
          {messages.length === 0 ? (
            <span>
              Enter para enviar · Shift+Enter nueva línea · Ctrl+K comandos
              {mode === 'team' ? ' · @ mencionar' : ''}
            </span>
          ) : (
            <span />
          )}

          <div className="kubo-model-quick-wrap" ref={modelPopoverWrapRef}>
            <button
              type="button"
              className={`kubo-chat-model-whisper kubo-model-quick-trigger ${
                quickQuotaSaver ? 'is-saver' : ''
              } ${modelPopoverOpen ? 'is-open' : ''}`}
              onClick={() => setModelPopoverOpen((v) => !v)}
              aria-haspopup="dialog"
              aria-expanded={modelPopoverOpen}
              title={
                lastAssistantModelMeta
                  ? `${lastAssistantModelMeta.title} · Clic para cambiar modelo o Modo Ahorro`
                  : `Modelo activo: ${formatModelDisplayName(quickModel)} · Clic para cambiar en 1 clic`
              }
            >
              <span>
                {formatModelBadgeLabel(
                  quickModel,
                  quickQuotaSaver ? 'saver' : 'fixed'
                )}
              </span>
              <ChevronDown
                size={11}
                className={`kubo-model-quick-chevron ${modelPopoverOpen ? 'is-open' : ''}`}
              />
            </button>

            {modelPopoverOpen && (
              <div
                className="kubo-model-quick-popover"
                role="dialog"
                aria-label="Selector rápido de modelo y Modo Ahorro"
              >
                <div className="kubo-model-quick-head">
                  <strong>Motor Gemini</strong>
                  {savingQuickModel && <Loader2 size={11} className="spin" />}
                </div>

                <label className="kubo-model-quick-saver-row">
                  <span className="kubo-model-quick-saver-texts">
                    <strong>⚡ Modo Ahorro</strong>
                    <span>Respeta tu modelo techo y ahorra cuota</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={quickQuotaSaver}
                    onChange={(e) =>
                      void persistQuickModelConfig(quickModel, e.target.checked)
                    }
                  />
                </label>

                <div className="kubo-model-quick-list" role="listbox" aria-label="Elegir modelo">
                  {GEMINI_MODEL_OPTIONS.map((opt) => {
                    const isSelected = getGeminiModelOption(quickModel).id === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`kubo-model-quick-option ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => {
                          void persistQuickModelConfig(opt.id, quickQuotaSaver);
                          setModelPopoverOpen(false);
                        }}
                      >
                        <span
                          className="kubo-model-dot"
                          style={{ backgroundColor: opt.color }}
                          aria-hidden="true"
                        />
                        <span className="kubo-model-quick-opt-name">{opt.shortName}</span>
                        <span className={`kubo-model-badge tone-${opt.badgeTone}`}>
                          {opt.badge}
                        </span>
                        <span className="kubo-model-quick-opt-check" aria-hidden="true">
                          {isSelected ? <Check size={12} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
