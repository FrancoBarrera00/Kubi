import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ExcelJS from 'exceljs';
import {
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
import {
  buildGoogleAppsScriptBridgeCode,
  CATALOG_CONNECTORS,
} from './connectorsCatalog';
import {
  generateBridgeSecret,
  getEffectiveConnectorEntry,
  listPublicConnectorsStatus,
  loadConnectorsStore,
  maskSecret,
  mergeConnectorUpdate,
  saveConnectorsStore,
} from './connectorsStore';
import { testDirectConnectorConnection } from './directConnectors';
import {
  buildOAuthPopupResultHtml,
  checkGoogleOAuthPort,
  completeGoogleOAuthCallback,
  resolveGoogleOAuthClientCreds,
  startGoogleOAuthFlow,
} from './googleOAuth';
import {
  invalidateMcpSession,
  testMcpServerConnection,
} from './mcpClient';
import {
  buildTurnToolSuite,
  getPendingActionForBot,
  savePendingActionForBot,
  supersedePendingActionsForBot,
  updatePendingActionStatus,
  type PendingActionCardData,
  type UnifiedToolEntry,
  type UnifiedToolExecutionContext,
} from './toolRegistry';
import type { InlineImageInput } from './tools/nanoBanana';

const execFileAsync = promisify(execFile);

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const SAVER_SECONDARY_MODEL = 'gemini-4-hydrogen';
export const DEEP_MODEL = 'gemini-4-neon';
export const FAILOVER_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
] as const;
const RETRY_DELAY_MS = 1200;
const MODEL_WEIGHT_RANK: Record<string, number> = {
  'gemini-3.5-flash-lite': 1,
  'gemini-4-hydrogen': 2,
  'gemini-3.8-flash': 3,
  'gemini-4-neon': 4,
  'gemini-4-carbon': 5,
  'gemini-4-argon': 6,
};
const HIGH_THINKING_MODELS = new Set<string>([
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
]);
const VALID_GEMINI_MODELS = new Set<string>([
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
]);

function buildFailoverChain(
  primaryModel: string,
  options?: { quotaSaver?: boolean; maxModel?: string }
): string[] {
  const normalized = normalizeModel(primaryModel);
  const baseChain = Array.from(new Set([normalized, ...FAILOVER_MODELS]));
  if (!options?.quotaSaver) {
    return baseChain;
  }
  const ceilingModel = normalizeModel(options.maxModel ?? primaryModel);
  const maxRank = MODEL_WEIGHT_RANK[ceilingModel] ?? 1;
  const filtered = baseChain.filter((m) => (MODEL_WEIGHT_RANK[m] ?? 99) <= maxRank);
  return filtered.length > 0 ? filtered : [normalized];
}

function normalizeModel(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return DEFAULT_MODEL;
  if (VALID_GEMINI_MODELS.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (lower.includes('argon')) return 'gemini-4-argon';
  if (lower.includes('carbon')) return 'gemini-4-carbon';
  if (lower.includes('neon') || lower.includes('2.5-pro') || lower.includes('pro')) {
    return DEEP_MODEL;
  }
  if (lower.includes('3.8-flash')) return 'gemini-3.8-flash';
  if (lower.includes('hydrogen')) return SAVER_SECONDARY_MODEL;
  return DEFAULT_MODEL;
}

function isTemporary503Error(err: unknown): boolean {
  const status = getHttpStatusFromError(err);
  if (status === 503) return true;
  const msg = extractApiErrorMessage(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('service unavailable') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('high demand')
  );
}

function isRateLimitOrOverloadedError(err: unknown): boolean {
  const status = getHttpStatusFromError(err);
  if (status === 503 || status === 429) return true;
  const msg = extractApiErrorMessage(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('service unavailable') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('quota')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientRetryableError(err: unknown): boolean {
  if (isRateLimitOrOverloadedError(err)) return true;
  const msg = extractApiErrorMessage(err).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up')
  );
}

export type ChatRoutingMode = 'saver' | 'escalated' | 'fixed';

function selectChatModelAndThinking(params: {
  configuredModel: string;
  quotaSaver: boolean;
  userMessage: string;
  extraParts?: Part[];
  isTeamMode?: boolean;
  hasComplexToolIntent?: boolean;
  imageCount?: number;
}): {
  model: string;
  thinkingLevel: 'low' | 'medium';
  thinkingEnum: ThinkingLevel;
  routingMode: ChatRoutingMode;
} {
  const {
    configuredModel,
    quotaSaver,
    userMessage,
    extraParts,
    isTeamMode = false,
    hasComplexToolIntent = false,
    imageCount = 0,
  } = params;
  const normalized = normalizeModel(configuredModel);
  const configuredRank = MODEL_WEIGHT_RANK[normalized] ?? 1;

  // Si el usuario desactivó Modo Ahorro, respetar estrictamente el modelo elegido en el selector
  if (!quotaSaver) {
    const isDeep = HIGH_THINKING_MODELS.has(normalized);
    return {
      model: normalized,
      thinkingLevel: isDeep ? 'medium' : 'low',
      thinkingEnum: isDeep ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      routingMode: 'fixed',
    };
  }

  const hasHeavyUploads =
    imageCount >= 2 ||
    (extraParts ?? []).some(
      (p) =>
        Boolean(p.fileData?.fileUri) ||
        p.inlineData?.mimeType === 'application/pdf' ||
        (typeof p.text === 'string' && p.text.length > 6000)
    );

  const asksDeepAnalysis =
    /\b(?:analiz[aá]\s+(?:en\s+profundidad|a\s+fondo|detalladamente|completamente)|auditor[ií]a\s+completa|plan\s+estrat[eé]gico|arquitectura\s+completa|compar[aá]\s+en\s+detalle|m[uú]ltiples\s+herramientas|investigaci[oó]n\s+profunda)\b/i.test(
      userMessage
    );

  // Regla estricta de Modo Ahorro: NUNCA escalar por encima del modelo elegido por el usuario.
  // Si la tarea es compleja, usar como máximo el modelo elegido por el usuario; en charla diaria, usar el tier liviano (sin exceder el elegido).
  if (hasHeavyUploads || hasComplexToolIntent || isTeamMode || asksDeepAnalysis) {
    const isDeep = HIGH_THINKING_MODELS.has(normalized);
    return {
      model: normalized,
      thinkingLevel: isDeep ? 'medium' : 'low',
      thinkingEnum: isDeep ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      routingMode: configuredRank > 2 ? 'escalated' : 'saver',
    };
  }

  // Charla diaria, preguntas rápidas, resúmenes y dictado -> Flash-Lite o Hydrogen (sin superar el elegido)
  const saverModel =
    normalized === SAVER_SECONDARY_MODEL ? SAVER_SECONDARY_MODEL : DEFAULT_MODEL;
  return {
    model: saverModel,
    thinkingLevel: 'low',
    thinkingEnum: ThinkingLevel.LOW,
    routingMode: 'saver',
  };
}

function getHttpStatusFromError(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    if ('status' in err) {
      const n = Number((err as { status?: unknown }).status);
      if (Number.isFinite(n) && n >= 100) return n;
    }
    if ('code' in err) {
      const n = Number((err as { code?: unknown }).code);
      if (Number.isFinite(n) && n >= 100) return n;
    }
  }
  return undefined;
}

export function formatFriendlyGeminiError(err: unknown): string {
  const status = getHttpStatusFromError(err);
  const raw = extractApiErrorMessage(err);
  const lower = raw.toLowerCase();

  const isQuotaOrBilling =
    status === 429 ||
    status === 403 ||
    /\b429\b/.test(lower) ||
    /\b403\b/.test(lower) ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('permission_denied') ||
    lower.includes('billing') ||
    lower.includes('forbidden');

  if (isQuotaOrBilling) {
    return 'Este modelo superó el límite gratuito o requiere API paga. Probá bajar a **Flash-Lite** o **Hydrogen** en Ajustes.';
  }

  const isOverloaded =
    status === 503 ||
    /\b503\b/.test(lower) ||
    lower.includes('service unavailable') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand');

  if (isOverloaded) {
    return 'Este modelo está con mucha demanda en Google justo ahora. Probá de nuevo en unos segundos o cambiá a **Flash-Lite**.';
  }

  // Evitar devolver bloques JSON crudos si vino un error raro del SDK
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return 'No se pudo completar la solicitud con Gemini API. Revisá tu clave o probá con **Flash-Lite** en Ajustes.';
  }
  return trimmed || 'Error inesperado comunicándose con Gemini API.';
}

function extractApiErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message || 'Error desconocido en Gemini API';
    try {
      const jsonStart = msg.indexOf('{');
      if (jsonStart !== -1) {
        const parsed = JSON.parse(msg.slice(jsonStart)) as {
          error?: { message?: string; status?: string; code?: number };
        };
        if (parsed.error?.message) {
          const codePart = parsed.error.code ? ` (${parsed.error.code})` : '';
          return `${parsed.error.message}${codePart}`;
        }
      }
    } catch {
      // Usar mensaje original
    }
    return msg;
  }
  return String(err);
}

function isModelUnavailableError(err: unknown): boolean {
  const msg = extractApiErrorMessage(err).toLowerCase();
  return (
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('is not found') ||
    msg.includes('not supported') ||
    msg.includes('model_not_found') ||
    msg.includes('unsupported model') ||
    msg.includes('invalid model') ||
    msg.includes('unknown model') ||
    msg.includes('does not exist')
  );
}

export async function generateWithFallback(
  ai: GoogleGenAI,
  requestedModel: string,
  contents: Content[] | string,
  config: Record<string, unknown>,
  failoverOptions?: { quotaSaver?: boolean; maxModel?: string }
): Promise<{ response: GenerateContentResponse; usedModel: string }> {
  const candidates = buildFailoverChain(requestedModel, failoverOptions);

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config,
        });
        return { response, usedModel: model };
      } catch (err) {
        lastError = err;
        if (attempt === 0 && isTransientRetryableError(err)) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        if (
          (isModelUnavailableError(err) || isTransientRetryableError(err)) &&
          i < candidates.length - 1
        ) {
          break;
        }
        throw err;
      }
    }
  }
  throw lastError ?? new Error('Los servidores de Gemini están con mucha demanda. Intentá de nuevo en unos segundos.');
}

export interface ChatAttachment {
  botSlug: string;
  fileName: string;
  downloadUrl: string;
  relativePath: string;
  summary?: string;
  mimeType?: string;
  imageEngine?: 'nano-banana' | 'fallback';
  imageEngineLabel?: string;
}

export interface StoredChatThread {
  id: string;
  title: string;
  preview: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  messages: StoredChatMessage[];
}

export interface ChatCitation {
  title: string;
  url: string;
}

export interface SuggestedConnectorRef {
  id: string;
  name: string;
}

export interface UserUploadMeta {
  fileName: string;
  mimeType: string;
  size: number;
}

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  botSlug?: string;
  botName?: string;
  modelUsed?: string;
  routingMode?: ChatRoutingMode;
  text: string;
  attachments?: ChatAttachment[];
  uploads?: UserUploadMeta[];
  toolsUsed?: string[];
  citations?: ChatCitation[];
  pendingAction?: PendingActionCardData;
  suggestedConnector?: SuggestedConnectorRef;
  timestamp: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function isInsideDir(baseDir: string, candidate: string): boolean {
  const rel = path.relative(baseDir, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function readEnvFile(repoRoot: string): Promise<Record<string, string>> {
  const envPath = path.join(repoRoot, '.env');
  const map: Record<string, string> = {};
  try {
    const raw = await fs.readFile(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      map[key] = val;
    }
  } catch {
    // .env opcional
  }
  return map;
}

function getHeaderString(req: IncomingMessage | undefined, name: string): string {
  if (!req) return '';
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && raw.length > 0) return raw[0].trim();
  return '';
}

function parseQuotaSaverFlag(raw?: string): boolean | undefined {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === '0' || clean === 'false' || clean === 'off') return false;
  if (clean === '1' || clean === 'true' || clean === 'on') return true;
  return undefined;
}

export async function getGeminiConfig(
  repoRoot: string,
  req?: IncomingMessage
): Promise<{ apiKey: string; model: string; quotaSaver: boolean }> {
  const fileEnv = await readEnvFile(repoRoot);
  const headerKey = getHeaderString(req, 'x-gemini-api-key');
  const headerModel = getHeaderString(req, 'x-gemini-model');
  const headerQuota = getHeaderString(req, 'x-gemini-quota-saver');
  const apiKey = (headerKey || process.env.GEMINI_API_KEY || fileEnv.GEMINI_API_KEY || '').trim();
  const model = normalizeModel(headerModel || process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL);
  const quotaSaver =
    parseQuotaSaverFlag(headerQuota) ??
    parseQuotaSaverFlag(process.env.GEMINI_QUOTA_SAVER) ??
    parseQuotaSaverFlag(fileEnv.GEMINI_QUOTA_SAVER) ??
    true;
  return { apiKey, model, quotaSaver };
}

async function saveGeminiApiKey(
  repoRoot: string,
  apiKey: string,
  model?: string,
  quotaSaver?: boolean
): Promise<{ model: string; quotaSaver: boolean }> {
  const envPath = path.join(repoRoot, '.env');
  const trimmedKey = apiKey.trim();
  const trimmedModel = normalizeModel(model);
  const effectiveQuotaSaver = typeof quotaSaver === 'boolean' ? quotaSaver : true;
  const quotaVal = effectiveQuotaSaver ? '1' : '0';

  let lines: string[] = [];
  try {
    const raw = await fs.readFile(envPath, 'utf-8');
    lines = raw.split(/\r?\n/);
  } catch {
    lines = [];
  }

  let updatedKey = false;
  let updatedModel = false;
  let updatedQuota = false;
  const nextLines = lines.map((line) => {
    if (trimmedKey && /^\s*GEMINI_API_KEY\s*=/.test(line)) {
      updatedKey = true;
      return `GEMINI_API_KEY=${trimmedKey}`;
    }
    if (/^\s*GEMINI_MODEL\s*=/.test(line)) {
      updatedModel = true;
      return `GEMINI_MODEL=${trimmedModel}`;
    }
    if (/^\s*GEMINI_QUOTA_SAVER\s*=/.test(line)) {
      updatedQuota = true;
      return `GEMINI_QUOTA_SAVER=${quotaVal}`;
    }
    return line;
  });

  if (trimmedKey && !updatedKey) nextLines.push(`GEMINI_API_KEY=${trimmedKey}`);
  if (!updatedModel) nextLines.push(`GEMINI_MODEL=${trimmedModel}`);
  if (!updatedQuota) nextLines.push(`GEMINI_QUOTA_SAVER=${quotaVal}`);

  await fs.writeFile(
    envPath,
    `${nextLines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n')}\n`,
    'utf-8'
  );
  if (trimmedKey) process.env.GEMINI_API_KEY = trimmedKey;
  process.env.GEMINI_MODEL = trimmedModel;
  process.env.GEMINI_QUOTA_SAVER = quotaVal;

  return { model: trimmedModel, quotaSaver: effectiveQuotaSaver };
}

async function updateBotStatus(
  botsDir: string,
  slug: string,
  state: 'idle' | 'thinking' | 'working' | 'waiting_approval' | 'done',
  currentTask: string,
  progress: number
): Promise<void> {
  const statusPath = path.join(botsDir, slug, 'status.json');
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(await fs.readFile(statusPath, 'utf-8')) as Record<string, unknown>;
  } catch {
    existing = {};
  }

  const next = {
    ...existing,
    state,
    currentTask,
    progress: Math.max(0, Math.min(100, Math.round(progress))),
    updatedAt: nowIso(),
  };

  try {
    await fs.writeFile(statusPath, JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    // Ignorar error de escritura temporal
  }
}

async function appendPipelineEvent(
  botsDir: string,
  event: {
    type: 'message' | 'file_transfer' | 'file_ready';
    from: string;
    to: string;
    text: string;
    fileName?: string;
    filePath?: string;
    summary?: string;
  }
): Promise<void> {
  const eventsPath = path.join(botsDir, 'pipeline_events.json');
  let events: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(await fs.readFile(eventsPath, 'utf-8')) as {
      events?: Array<Record<string, unknown>>;
    };
    if (Array.isArray(parsed.events)) events = parsed.events;
  } catch {
    events = [];
  }

  events.push({
    id: `evt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    ...event,
    timestamp: nowIso(),
  });

  try {
    await fs.writeFile(
      eventsPath,
      JSON.stringify({ events: events.slice(-40) }, null, 2),
      'utf-8'
    );
  } catch {
    // Ignorar error de escritura
  }
}

async function readHistoryFile(historyPath: string): Promise<StoredChatMessage[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(historyPath, 'utf-8')) as {
      messages?: StoredChatMessage[];
    };
    return Array.isArray(parsed.messages) ? parsed.messages : [];
  } catch {
    return [];
  }
}

async function writeHistoryFile(
  historyPath: string,
  messages: StoredChatMessage[]
): Promise<void> {
  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  await fs.writeFile(
    historyPath,
    JSON.stringify({ messages: messages.slice(-60) }, null, 2),
    'utf-8'
  );
}

function deriveThreadsPathFromHistory(historyPath: string): string {
  if (historyPath.endsWith('chat_history.json')) {
    return historyPath.replace(/chat_history\.json$/, 'chat_threads.json');
  }
  return historyPath.replace(/\.json$/i, '_threads.json');
}

function summarizeThread(thread: StoredChatThread) {
  return {
    id: thread.id,
    title: thread.title,
    preview: thread.preview,
    messageCount: thread.messageCount,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  };
}

function buildThreadTitleFromMessages(messages: StoredChatMessage[]): {
  title: string;
  preview: string;
} {
  const firstUser = messages.find((m) => m.role === 'user' && m.text.trim());
  const lastMsg = [...messages].reverse().find((m) => m.text.trim());
  const rawTitle = (firstUser?.text ?? lastMsg?.text ?? 'Charla guardada')
    .replace(/\s+/g, ' ')
    .trim();
  const title =
    rawTitle.length > 52 ? `${rawTitle.slice(0, 50).trimEnd()}…` : rawTitle || 'Charla guardada';
  const rawPreview = (lastMsg?.text ?? rawTitle).replace(/\s+/g, ' ').trim();
  const preview =
    rawPreview.length > 90 ? `${rawPreview.slice(0, 88).trimEnd()}…` : rawPreview;
  return { title, preview };
}

async function readThreadsFile(threadsPath: string): Promise<StoredChatThread[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(threadsPath, 'utf-8')) as {
      threads?: StoredChatThread[];
    };
    return Array.isArray(parsed.threads) ? parsed.threads : [];
  } catch {
    return [];
  }
}

async function writeThreadsFile(
  threadsPath: string,
  threads: StoredChatThread[]
): Promise<void> {
  await fs.mkdir(path.dirname(threadsPath), { recursive: true });
  // Conservar hasta los últimos 40 hilos ordenados por fecha más reciente
  const sorted = [...threads]
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    .slice(0, 40);
  await fs.writeFile(threadsPath, JSON.stringify({ threads: sorted }, null, 2), 'utf-8');
}

async function archiveMessagesToThreads(
  historyPath: string,
  messages: StoredChatMessage[]
): Promise<{ archivedThread: StoredChatThread | null; threads: StoredChatThread[] }> {
  const threadsPath = deriveThreadsPathFromHistory(historyPath);
  const existing = await readThreadsFile(threadsPath);
  if (messages.length === 0) {
    return { archivedThread: null, threads: existing };
  }
  const { title, preview } = buildThreadTitleFromMessages(messages);
  const createdAt = messages[0]?.timestamp || nowIso();
  const updatedAt = messages[messages.length - 1]?.timestamp || nowIso();
  const thread: StoredChatThread = {
    id: `thr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    preview,
    messageCount: messages.length,
    createdAt,
    updatedAt,
    messages: messages.slice(-60),
  };
  const nextThreads = [thread, ...existing];
  await writeThreadsFile(threadsPath, nextThreads);
  return { archivedThread: thread, threads: nextThreads.slice(0, 40) };
}

function markHistoryPendingActionsSuperseded(
  history: StoredChatMessage[],
  excludeActionId?: string
): { updatedHistory: StoredChatMessage[]; supersededIds: string[] } {
  const supersededIds: string[] = [];
  const resolvedAt = nowIso();
  const updatedHistory = history.map((msg) => {
    if (
      msg.pendingAction &&
      msg.pendingAction.status === 'pending' &&
      msg.pendingAction.actionId !== excludeActionId
    ) {
      supersededIds.push(msg.pendingAction.actionId);
      return {
        ...msg,
        pendingAction: {
          ...msg.pendingAction,
          status: 'superseded' as const,
          resolvedAt,
          resultSummary: 'Reemplazada por una nueva acción.',
        },
      };
    }
    return msg;
  });
  return { updatedHistory, supersededIds };
}

function buildContentDisposition(inline: boolean, fileName: string): string {
  const cleanName = fileName.replace(/[\r\n"]/g, '').trim() || 'archivo';
  const asciiFallback =
    cleanName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\;]/g, '_')
      .replace(/_+/g, '_')
      .trim() || 'archivo';
  const encoded = encodeURIComponent(cleanName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

const MAX_MEMORY_PROMPT_CHARS = 1500;
const SLIDING_HISTORY_MESSAGES = 10;

function compactMemoryForPrompt(rawMemory: string, maxChars = MAX_MEMORY_PROMPT_CHARS): string {
  const clean = (rawMemory ?? '').trim();
  if (!clean) return '(Sin memoria previa.)';
  if (clean.length <= maxChars) return clean;

  // Conservar encabezados y líneas más recientes dentro del tope de caracteres
  const lines = clean.split(/\r?\n/);
  const kept: string[] = [];
  let used = 0;
  const suffix = '\n[... memoria resumida para optimizar cuota ...]';
  const budget = Math.max(200, maxChars - suffix.length);

  for (const line of lines) {
    const addLen = line.length + 1;
    if (used + addLen > budget) break;
    kept.push(line);
    used += addLen;
  }

  return `${kept.join('\n').trimEnd()}${suffix}`;
}

async function readBotPromptContext(
  botsDir: string,
  botSlug: string,
  connectorsPromptSection: string,
  hasActiveTools = true
): Promise<{ name: string; systemInstruction: string }> {
  const botDir = path.join(botsDir, botSlug);
  let agentsMd = '';
  let memoriaMd = '';

  try {
    agentsMd = await fs.readFile(path.join(botDir, 'AGENTS.md'), 'utf-8');
  } catch {
    agentsMd = `# Bot: ${botSlug}\nSos un bot asistente especializado.`;
  }
  try {
    memoriaMd = await fs.readFile(path.join(botDir, 'memoria.md'), 'utf-8');
  } catch {
    memoriaMd = '(Sin memoria previa.)';
  }

  const nameMatch = agentsMd.match(/^#\s+(?:Bot:\s*)?(.+)$/m);
  const name = nameMatch ? nameMatch[1].trim() : botSlug;
  const compactMemory = compactMemoryForPrompt(memoriaMd, MAX_MEMORY_PROMPT_CHARS);

  const executionBlock = hasActiveTools
    ? [
        '## Instrucciones de ejecución en Kubi:',
        '- PRIORIDAD MÁXIMA DE PERSONALIDAD: Respetá siempre al 100% el tono, humor, sarcasmo, emojis y estilo propio definidos en tu identidad arriba (`AGENTS.md`). Estas reglas técnicas nunca deben volverte robótico ni neutralizar tu voz.',
        '- REGLA ANTI-ALUCINACIÓN ESTRICTA: NUNCA afirmes haber agendado un evento en Calendar, enviado o guardado un correo, creado una página en Notion o generado/guardado un archivo si no ejecutaste realmente la herramienta (`tool_call`) correspondiente en este turno. Si falta información o la herramienta no está activa, decilo con claridad.',
        '- PROTOCOLO DE CALIDAD PROFESIONAL (CERO TRABAJOS INCOMPLETOS): Cuando el usuario pida un entregable (planilla Excel, documento Word, presentación PowerPoint, PDF, página de Notion o imagen), está ESTRICTAMENTE PROHIBIDO entregar versiones resumidas, truncadas con "..." o con datos faltantes. Construí el entregable completo de punta a punta respetando todos los períodos, meses, ítems y números que dio el usuario.',
        '- EXCEL EJECUTIVO (`create_excel_file`): Generá archivos `.xlsx` reales y completos (si pide enero a diciembre, incluí los 12 meses completos). Usá múltiples hojas cuando corresponda (`Resumen / Dashboard`, `Detalle Mensual`, `Configuración`), encabezados claros, columnas de moneda/porcentaje y SIEMPRE fórmulas vivas reales en inglés (`=SUM(...)`, `=SUMIF(...)`, `=AVERAGE(...)`, `=B2-B10`, `=IFERROR(...)`) en totales mensuales, anuales, subtotales, balance y ahorro.',
        '- SUITE OFFICE COMPLETA: Usá `create_word_file` (`.docx`), `create_powerpoint_file` (`.pptx`), `create_pdf_file` (`.pdf`) o `guardar_archivo_workspace` (`.csv`/`.md`/`.txt`/`.json`) según el formato ideal pedido.',
        '- NOTION E IMÁGENES: En Notion (`notion_create_page`) estructurá siempre con títulos `#`/`##`, callouts (`> 💡 ...`), tablas Markdown con totales y listas claras (nunca texto plano corrido). En imágenes (`edit_or_generate_image`), redactá un prompt visual detallado (composición, iluminación, estilo y nitidez) sin inventar texto deformado salvo que el usuario lo pida.',
        '- Si adjuntan archivos o imágenes, analizalos con precisión o retocalos con `edit_or_generate_image` si piden editar una imagen.',
      ]
    : [
        '## Instrucciones de ejecución en Kubi:',
        '- PRIORIDAD MÁXIMA DE PERSONALIDAD: Respetá siempre al 100% el tono, humor, sarcasmo, emojis y estilo propio definidos en tu identidad arriba (`AGENTS.md`).',
        '- REGLA ANTI-ALUCINACIÓN: Nunca afirmes haber agendado eventos, enviado correos o creado archivos si no ejecutaste una herramienta real en este turno.',
      ];

  const systemInstruction = [
    agentsMd,
    '',
    '---',
    '## Memoria persistente actual del usuario (`memoria.md`):',
    compactMemory,
    '',
    '---',
    ...executionBlock,
    '',
    connectorsPromptSection,
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  return { name, systemInstruction };
}

const WORKSPACE_TEXT_EXTENSIONS = new Set(['.md', '.csv', '.txt', '.json', '.html']);
const MAX_WORKSPACE_FILE_BYTES = 2 * 1024 * 1024;

export function sanitizeWorkspaceFileName(raw: string): string {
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
  if (!clean) clean = `archivo_${Date.now()}`;
  let ext = path.extname(clean).toLowerCase();
  let stem = ext ? clean.slice(0, -ext.length) : clean;
  if (!WORKSPACE_TEXT_EXTENSIONS.has(ext)) {
    stem = clean.replace(/\./g, '_');
    ext = '.md';
  }
  stem = stem.slice(0, 80) || `archivo_${Date.now()}`;
  return `${stem}${ext}`;
}

async function saveWorkspaceDeliverable(
  botsDir: string,
  botSlug: string,
  rawName: string,
  content: string
): Promise<{ fileName: string; relativePath: string; downloadUrl: string }> {
  const wsDir = path.resolve(botsDir, botSlug, 'workspace');
  if (!isInsideDir(botsDir, wsDir)) throw new Error('Ruta de workspace inválida.');
  await fs.mkdir(wsDir, { recursive: true });

  const safeName = sanitizeWorkspaceFileName(rawName);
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
  const target = path.resolve(wsDir, fileName);
  if (!isInsideDir(wsDir, target)) throw new Error('Nombre de archivo inválido.');
  await fs.writeFile(target, content, 'utf-8');
  return {
    fileName,
    relativePath: `bots/${botSlug}/workspace/${fileName}`,
    downloadUrl: `/api/files/${encodeURIComponent(botSlug)}/${encodeURIComponent(fileName)}`,
  };
}

// ---------- Adjuntos del usuario (multimodal) ----------

const UPLOAD_MAX_FILES = 3;
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const INLINE_TOTAL_LIMIT = 18 * 1024 * 1024;
const MAX_TEXT_CHARS = 200_000;
const UPLOAD_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
};
const TEXT_UPLOAD_EXTS = new Set(['.csv', '.txt', '.md', '.json']);
const EXCEL_UPLOAD_EXTS = new Set(['.xlsx', '.xls']);
const IMAGE_UPLOAD_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function formatExcelCellValue(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (val instanceof Date) {
    const iso = val.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return formatExcelCellValue(val.result as ExcelJS.CellValue);
    }
    if ('formula' in val && typeof val.formula === 'string') {
      return `=${val.formula}`;
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text ?? '').join('');
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return val.hyperlink;
    }
    if ('error' in val && typeof val.error === 'string') {
      return val.error;
    }
  }
  return String(val);
}

function escapeCsvCell(raw: string): string {
  const normalized = raw.replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

async function extractExcelAsText(
  bytes: Buffer,
  fileName: string,
  ext: string
): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch {
    if (ext === '.xls') {
      throw new HttpError(
        400,
        `El archivo "${fileName}" está en formato binario antiguo (.xls / Excel 97-2003). Guardalo como .xlsx o .csv para que el Kubi pueda leer todas sus hojas.`
      );
    }
    throw new HttpError(
      400,
      `No se pudo leer el archivo Excel "${fileName}". Verificá que no esté dañado ni protegido con contraseña.`
    );
  }

  if (workbook.worksheets.length === 0) {
    return '(El libro Excel no contiene hojas.)';
  }

  const sections: string[] = [];
  for (const sheet of workbook.worksheets) {
    const rows: string[] = [];
    const maxCols = Math.max(sheet.actualColumnCount, sheet.columnCount, 1);
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      let lastNonEmpty = -1;
      for (let col = 1; col <= maxCols; col += 1) {
        const cell = row.getCell(col);
        const text = formatExcelCellValue(cell.value);
        if (text.trim() !== '') lastNonEmpty = col - 1;
        cells.push(escapeCsvCell(text));
      }
      if (lastNonEmpty >= 0) {
        rows.push(cells.slice(0, lastNonEmpty + 1).join(','));
      }
    });

    const header = `### Hoja: ${sheet.name} (${rows.length} filas con datos)`;
    sections.push(rows.length > 0 ? `${header}\n${rows.join('\n')}` : `${header}\n(Hoja vacía)`);
  }

  return sections.join('\n\n');
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface PreparedUploads {
  parts: Part[];
  meta: UserUploadMeta[];
  imageInputs: InlineImageInput[];
}

async function prepareUploads(
  rawUploads: unknown,
  storeDir: string,
  repoRoot: string,
  req: IncomingMessage
): Promise<PreparedUploads> {
  if (!Array.isArray(rawUploads) || rawUploads.length === 0) {
    return { parts: [], meta: [], imageInputs: [] };
  }
  if (rawUploads.length > UPLOAD_MAX_FILES) {
    throw new HttpError(400, `Podés adjuntar hasta ${UPLOAD_MAX_FILES} archivos por mensaje.`);
  }

  const decoded: Array<{ name: string; ext: string; mimeType: string; bytes: Buffer }> = [];
  for (const item of rawUploads) {
    const rec = (item ?? {}) as Record<string, unknown>;
    const originalName = typeof rec.name === 'string' ? rec.name : '';
    const name = path
      .basename(originalName.replace(/\\/g, '/'))
      .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '')
      .slice(0, 120);
    const ext = path.extname(name).toLowerCase();
    const mimeType = UPLOAD_MIME_BY_EXT[ext];
    if (!name || !mimeType) {
      throw new HttpError(400, `Tipo de archivo no permitido: ${originalName || '(sin nombre)'}`);
    }
    const rawData = typeof rec.dataBase64 === 'string' ? rec.dataBase64 : '';
    const b64 = rawData.includes(',') ? rawData.slice(rawData.indexOf(',') + 1) : rawData;
    const bytes = Buffer.from(b64, 'base64');
    if (bytes.length === 0) throw new HttpError(400, `El archivo ${name} está vacío.`);
    if (bytes.length > UPLOAD_MAX_BYTES) {
      throw new HttpError(400, `${name} supera el máximo de 10 MB.`);
    }
    decoded.push({ name, ext, mimeType, bytes });
  }

  await fs.mkdir(storeDir, { recursive: true });
  const parts: Part[] = [];
  const meta: UserUploadMeta[] = [];
  const imageInputs: InlineImageInput[] = [];

  const binaryTotal = decoded
    .filter((d) => !TEXT_UPLOAD_EXTS.has(d.ext) && !EXCEL_UPLOAD_EXTS.has(d.ext))
    .reduce((acc, d) => acc + d.bytes.length, 0);
  const useFilesApi = binaryTotal > INLINE_TOTAL_LIMIT;
  let aiForUpload: GoogleGenAI | null = null;

  for (const d of decoded) {
    const storedName = `${Date.now()}-${d.name.replace(/\s+/g, '_')}`;
    const storedPath = path.resolve(storeDir, storedName);
    if (isInsideDir(storeDir, storedPath)) {
      await fs.writeFile(storedPath, d.bytes).catch(() => undefined);
    }
    meta.push({ fileName: d.name, mimeType: d.mimeType, size: d.bytes.length });

    if (IMAGE_UPLOAD_EXTS.has(d.ext)) {
      imageInputs.push({
        fileName: d.name,
        mimeType: d.mimeType,
        base64Data: d.bytes.toString('base64'),
      });
    }

    if (EXCEL_UPLOAD_EXTS.has(d.ext)) {
      let text = await extractExcelAsText(d.bytes, d.name, d.ext);
      let truncatedNote = '';
      if (text.length > MAX_TEXT_CHARS) {
        text = text.slice(0, MAX_TEXT_CHARS);
        truncatedNote = '\n[... contenido truncado por longitud ...]';
      }
      parts.push({
        text: `<archivo_adjunto nombre="${d.name.replace(/"/g, '')}" tipo="${d.mimeType}" formato="excel_extraido">\n${text}${truncatedNote}\n</archivo_adjunto>`,
      });
      continue;
    }

    if (TEXT_UPLOAD_EXTS.has(d.ext)) {
      let text = d.bytes.toString('utf-8').replace(/^\uFEFF/, '');
      let truncatedNote = '';
      if (text.length > MAX_TEXT_CHARS) {
        text = text.slice(0, MAX_TEXT_CHARS);
        truncatedNote = '\n[... contenido truncado por longitud ...]';
      }
      parts.push({
        text: `<archivo_adjunto nombre="${d.name.replace(/"/g, '')}" tipo="${d.mimeType}">\n${text}${truncatedNote}\n</archivo_adjunto>`,
      });
      continue;
    }

    if (useFilesApi) {
      if (!aiForUpload) {
        const { apiKey } = await getGeminiConfig(repoRoot, req);
        if (!apiKey) throw new HttpError(400, 'Falta configurar GEMINI_API_KEY.');
        aiForUpload = new GoogleGenAI({ apiKey });
      }
      const uploaded = await aiForUpload.files.upload({
        file: new Blob([new Uint8Array(d.bytes)], { type: d.mimeType }),
        config: { mimeType: d.mimeType, displayName: d.name },
      });
      if (uploaded.uri) {
        parts.push({ text: `Archivo adjunto: ${d.name}` });
        parts.push({ fileData: { fileUri: uploaded.uri, mimeType: uploaded.mimeType ?? d.mimeType } });
        continue;
      }
    }

    parts.push({ text: `Archivo adjunto: ${d.name}` });
    parts.push({ inlineData: { mimeType: d.mimeType, data: d.bytes.toString('base64') } });
  }

  return { parts, meta, imageInputs };
}

function uploadsMarker(meta?: UserUploadMeta[]): string {
  if (!meta || meta.length === 0) return '';
  return `\n[Adjuntos: ${meta.map((m) => m.fileName).join(', ')}]`;
}

async function executeLegacyWorkspaceTool(
  repoRoot: string,
  botsDir: string,
  botSlug: string,
  toolName: string,
  args: Record<string, unknown>,
  attachments: ChatAttachment[],
  defaultNotifyTo?: string
): Promise<Record<string, unknown>> {
  if (toolName === 'generar_excel_gastos') {
    const sueldo = Number(args.sueldo ?? 0);
    const mes =
      typeof args.mes === 'string' && /^\d{4}-\d{2}$/.test(args.mes)
        ? args.mes
        : new Date().toISOString().slice(0, 7);
    const gastos = Array.isArray(args.gastos) ? args.gastos : [];
    const notifyTo =
      typeof args.notify_to === 'string' && args.notify_to.trim()
        ? args.notify_to.trim()
        : defaultNotifyTo;

    if (!Number.isFinite(sueldo) || sueldo <= 0 || gastos.length === 0) {
      return {
        ok: false,
        error: 'Se necesita un sueldo mayor a 0 y al menos un gasto en la lista.',
      };
    }

    await updateBotStatus(botsDir, botSlug, 'working', `Ejecutando script de Excel (${mes})...`, 55);

    const tmpFile = path.join(os.tmpdir(), `gastos_${Date.now()}.json`);
    await fs.writeFile(tmpFile, JSON.stringify(gastos, null, 2), 'utf-8');

    const scriptPath = path.join(
      repoRoot,
      '.agents',
      'skills',
      'generar-excel-gastos',
      'tools',
      'generador_excel_gastos.py'
    );
    const cliArgs = [
      scriptPath,
      '--sueldo',
      String(sueldo),
      '--mes',
      mes,
      '--gastos-file',
      tmpFile,
      '--bot',
      botSlug,
    ];
    if (notifyTo) {
      cliArgs.push('--notify-to', notifyTo);
    }

    try {
      const { stdout } = await execFileAsync('python', cliArgs, {
        cwd: repoRoot,
        timeout: 30000,
      });
      const balance = JSON.parse(stdout.trim()) as Record<string, unknown>;
      const fileName = String(balance.nombre_excel ?? `Panel_Gastos_${mes}.xlsx`);
      const relativePath = String(
        balance.ruta_excel ?? `bots/raul/workspace/${fileName}`
      );
      const downloadUrl = `/api/files/raul/${encodeURIComponent(fileName)}`;

      attachments.push({
        botSlug: 'raul',
        fileName,
        downloadUrl,
        relativePath,
        summary: `Sobrante invertible: $${Math.round(
          Number(balance.sobrante_mensual ?? 0)
        ).toLocaleString('es-AR')} (${String(balance.porcentaje_ahorro ?? 0)}%)`,
      });

      return { ok: true, balance, fileName, downloadUrl };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Error ejecutando generador_excel_gastos.py',
      };
    } finally {
      await fs.unlink(tmpFile).catch(() => undefined);
    }
  }

  if (toolName === 'leer_balance_raul') {
    await updateBotStatus(botsDir, botSlug, 'working', 'Leyendo balance de Raúl...', 45);
    const balPath = path.join(botsDir, 'raul', 'workspace', 'ultimo_balance.json');
    try {
      const data = JSON.parse(await fs.readFile(balPath, 'utf-8')) as Record<string, unknown>;
      return { ok: true, balance: data };
    } catch {
      return {
        ok: false,
        error: 'Todavía no existe ultimo_balance.json. Pedile primero a Raúl que arme el panel de gastos.',
      };
    }
  }

  if (toolName === 'guardar_memoria') {
    await updateBotStatus(botsDir, botSlug, 'working', 'Actualizando memoria...', 60);
    const nota = typeof args.nota === 'string' ? args.nota.trim() : '';
    const seccion =
      typeof args.seccion === 'string' && args.seccion.trim()
        ? args.seccion.trim()
        : 'Aprendizajes y decisiones';

    if (!nota) return { ok: false, error: 'Nota vacía.' };
    if (/AIza|sk-|ntn_|ghp_|password|contraseñ/i.test(nota)) {
      return { ok: false, error: 'Bloqueado: no se permiten secretos ni contraseñas en memoria.md.' };
    }

    const memPath = path.join(botsDir, botSlug, 'memoria.md');
    let content = '';
    try {
      content = await fs.readFile(memPath, 'utf-8');
    } catch {
      content = `# Memoria del Bot: ${botSlug}\n\n## ${seccion}\n`;
    }

    const dateTag = new Date().toISOString().slice(0, 10);
    const line = `- [${dateTag}] ${nota}`;
    const headingRegex = new RegExp(`(##\\s+${seccion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n)`, 'i');
    if (headingRegex.test(content)) {
      content = content.replace(headingRegex, `$1${line}\n`);
    } else {
      content = `${content.trimEnd()}\n\n## ${seccion}\n${line}\n`;
    }
    await fs.writeFile(memPath, content, 'utf-8');
    return { ok: true, saved: line };
  }

  if (toolName === 'listar_archivos_workspace') {
    await updateBotStatus(botsDir, botSlug, 'working', 'Revisando archivos del workspace...', 45);
    const wsDir = path.join(botsDir, botSlug, 'workspace');
    try {
      const entries = await fs.readdir(wsDir, { withFileTypes: true });
      const files = entries
        .filter((e) => e.isFile() && e.name !== '.gitkeep' && !e.name.startsWith('.'))
        .map((e) => ({
          fileName: e.name,
          downloadUrl: `/api/files/${encodeURIComponent(botSlug)}/${encodeURIComponent(e.name)}`,
        }));
      return { ok: true, files };
    } catch {
      return { ok: true, files: [] };
    }
  }

  if (toolName === 'guardar_plan_inversion') {
    const mes =
      typeof args.mes === 'string' && /^\d{4}-\d{2}$/.test(args.mes)
        ? args.mes
        : new Date().toISOString().slice(0, 7);
    const md = typeof args.contenido_markdown === 'string' ? args.contenido_markdown : '';
    if (!md.trim()) return { ok: false, error: 'Contenido vacío.' };

    await updateBotStatus(botsDir, botSlug, 'working', `Guardando Plan_Inversion_${mes}.md...`, 80);
    const targetSlug = botSlug === 'jose' ? 'jose' : botSlug;
    const fileName = `Plan_Inversion_${mes}.md`;
    const wsDir = path.join(botsDir, targetSlug, 'workspace');
    await fs.mkdir(wsDir, { recursive: true });
    await fs.writeFile(path.join(wsDir, fileName), md, 'utf-8');

    const relativePath = `bots/${targetSlug}/workspace/${fileName}`;
    const downloadUrl = `/api/files/${encodeURIComponent(targetSlug)}/${encodeURIComponent(fileName)}`;

    attachments.push({
      botSlug: targetSlug,
      fileName,
      downloadUrl,
      relativePath,
      summary: 'Informe de 3 carteras rumbo a 2027',
    });

    await appendPipelineEvent(botsDir, {
      type: 'file_ready',
      from: targetSlug,
      to: 'usuario',
      text: `Informe listo: ${fileName} con 3 carteras concretas rumbo a 2027.`,
      fileName,
      filePath: relativePath,
      summary: 'Plan de inversión guardado',
    });

    return { ok: true, fileName, downloadUrl };
  }

  if (toolName === 'guardar_archivo_workspace') {
    const rawName = typeof args.filename === 'string' ? args.filename : '';
    const content = typeof args.content === 'string' ? args.content : '';
    const resumen = typeof args.resumen === 'string' ? args.resumen.trim().slice(0, 140) : '';
    if (!content.trim()) return { ok: false, error: 'El contenido del archivo está vacío.' };
    if (Buffer.byteLength(content, 'utf-8') > MAX_WORKSPACE_FILE_BYTES) {
      return { ok: false, error: 'El archivo supera el máximo de 2 MB.' };
    }
    const safePreview = sanitizeWorkspaceFileName(rawName);
    if (safePreview.endsWith('.json')) {
      try {
        JSON.parse(content);
      } catch {
        return { ok: false, error: 'El contenido no es un JSON válido. Corregilo y volvé a intentar.' };
      }
    }

    await updateBotStatus(botsDir, botSlug, 'working', `Guardando ${safePreview}...`, 80);
    try {
      const saved = await saveWorkspaceDeliverable(botsDir, botSlug, rawName, content);
      attachments.push({
        botSlug,
        fileName: saved.fileName,
        downloadUrl: saved.downloadUrl,
        relativePath: saved.relativePath,
        ...(resumen ? { summary: resumen } : {}),
      });
      await appendPipelineEvent(botsDir, {
        type: 'file_ready',
        from: botSlug,
        to: 'usuario',
        text: `Archivo listo: ${saved.fileName}`,
        fileName: saved.fileName,
        filePath: saved.relativePath,
        summary: resumen || 'Entregable guardado en workspace',
      });
      return { ok: true, fileName: saved.fileName, downloadUrl: saved.downloadUrl };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'No se pudo guardar el archivo.' };
    }
  }

  return { ok: false, error: `Herramienta desconocida: ${toolName}` };
}

function detectDisconnectedConnectorMention(
  userMessage: string,
  disconnectedCatalog: Array<{ id: string; name: string }>
): SuggestedConnectorRef | undefined {
  const lower = userMessage.toLowerCase();
  const patterns: Array<{ id: string; regex: RegExp }> = [
    { id: 'google-workspace', regex: /\b(google\s*calendar|calendario|agend[aá]|gmail|google\s*drive)\b/i },
    { id: 'canva', regex: /\bcanva\b/i },
    { id: 'notion', regex: /\bnotion\b/i },
    { id: 'notebooklm', regex: /\bnotebook\s*lm\b/i },
    { id: 'obsidian', regex: /\bobsidian\b/i },
    { id: 'todoist', regex: /\btodoist\b/i },
    { id: 'github', regex: /\bgithub\b/i },
  ];
  for (const p of patterns) {
    if (p.regex.test(lower)) {
      const found = disconnectedCatalog.find((d) => d.id === p.id);
      if (found) return { id: found.id, name: found.name };
    }
  }
  return undefined;
}

function dedupeCitations(list: ChatCitation[]): ChatCitation[] {
  const seen = new Set<string>();
  const out: ChatCitation[] = [];
  for (const c of list) {
    const url = (c.url ?? '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      title: (c.title ?? '').trim() || new URL(url).hostname,
      url,
    });
    if (out.length >= 8) break;
  }
  return out;
}

function toGenerateContentFunctionDecls(
  toolsMap: Map<string, UnifiedToolEntry>
): FunctionDeclaration[] {
  return Array.from(toolsMap.values()).map(
    (t) =>
      ({
        name: t.name,
        description: t.description,
        parametersJsonSchema: t.parameters,
      }) as unknown as FunctionDeclaration
  );
}

async function runBotTurn(params: {
  repoRoot: string;
  botsDir: string;
  botSlug: string;
  userMessage: string;
  history: StoredChatMessage[];
  defaultNotifyTo?: string;
  extraParts?: Part[];
  currentTurnImages?: InlineImageInput[];
  teamId?: string;
  req?: IncomingMessage;
  onDelta?: (chunk: string) => void;
  onStatus?: (taskLabel: string, progress: number) => void;
}): Promise<{
  botName: string;
  reply: string;
  attachments: ChatAttachment[];
  toolsUsed: string[];
  citations: ChatCitation[];
  pendingAction?: PendingActionCardData;
  suggestedConnector?: SuggestedConnectorRef;
  usedModel: string;
  routingMode: ChatRoutingMode;
}> {
  const {
    repoRoot,
    botsDir,
    botSlug,
    userMessage,
    history,
    defaultNotifyTo,
    extraParts,
    currentTurnImages = [],
    teamId,
    req,
    onDelta,
    onStatus,
  } = params;

  const { apiKey, model, quotaSaver } = await getGeminiConfig(repoRoot, req);
  if (!apiKey) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY. Hacé clic en "API Key / Ajustes" abajo a la izquierda o agregala en .env.'
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const suite = await buildTurnToolSuite({
    repoRoot,
    botsDir,
    botSlug,
    userMessage,
    recentHistory: history.slice(-4),
    quotaSaver,
    hasImages: currentTurnImages.length > 0,
    hasAttachments: Boolean(extraParts && extraParts.length > 0),
    isTeamMode: Boolean(teamId),
  });
  const hasActiveTools = suite.toolsMap.size > 0 || suite.googleSearchEnabled;
  const { name: botName, systemInstruction } = await readBotPromptContext(
    botsDir,
    botSlug,
    suite.connectorsPromptSection,
    hasActiveTools
  );

  const attachments: ChatAttachment[] = [];
  const toolsUsed: string[] = [];
  const rawCitations: ChatCitation[] = [];
  let pendingAction: PendingActionCardData | undefined;
  let suggestedConnector: SuggestedConnectorRef | undefined;

  const emitStatus = async (
    state: 'idle' | 'thinking' | 'working' | 'waiting_approval' | 'done',
    taskLabel: string,
    progress: number
  ) => {
    onStatus?.(taskLabel, progress);
    await updateBotStatus(botsDir, botSlug, state, taskLabel, progress);
  };

  const toolCtx: UnifiedToolExecutionContext = {
    repoRoot,
    botsDir,
    botSlug,
    apiKey,
    defaultNotifyTo,
    currentTurnImages,
    onAttachment: (att) => {
      attachments.push(att);
      void appendPipelineEvent(botsDir, {
        type: 'file_ready',
        from: botSlug,
        to: 'usuario',
        text: `Archivo listo: ${att.fileName}`,
        fileName: att.fileName,
        filePath: att.relativePath,
        summary: att.summary || 'Archivo generado en workspace',
      });
    },
    onSuggestedConnector: (info) => {
      suggestedConnector = info;
    },
    onStatusUpdate: (taskLabel, progress) => emitStatus('working', taskLabel, progress),
    executeLegacyWorkspaceTool: (toolName, args) =>
      executeLegacyWorkspaceTool(
        repoRoot,
        botsDir,
        botSlug,
        toolName,
        args,
        attachments,
        defaultNotifyTo
      ),
  };

  const initialTask =
    extraParts && extraParts.length > 0
      ? 'Analizando adjunto...'
      : 'Pensando...';
  await emitStatus('thinking', initialTask, 18);

  const routing = selectChatModelAndThinking({
    configuredModel: model,
    quotaSaver,
    userMessage,
    extraParts,
    isTeamMode: Boolean(teamId),
    hasComplexToolIntent: suite.intent.isComplexToolIntent,
    imageCount: currentTurnImages.length,
  });

  let finalReply = '';
  let activeModel = routing.model;
  const MAX_STEPS = 8;

  const hasFileUriUpload = (extraParts ?? []).some((p) => Boolean(p.fileData?.fileUri));
  const recentHistory = history.slice(-SLIDING_HISTORY_MESSAGES);

  try {
    let handledByInteractions = false;

    // --- MOTOR PRINCIPAL: Gemini 4 Interactions API (combina google_search + function calling nativo) ---
    if (!hasFileUriUpload) {
      try {
        const interactionTools: Array<Record<string, unknown>> = [];
        if (suite.googleSearchEnabled) {
          interactionTools.push({ type: 'google_search' });
        }
        for (const t of suite.toolsMap.values()) {
          interactionTools.push({
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          });
        }

        const historyTranscript =
          recentHistory.length > 0
            ? [
                '<historial_reciente_conversacion>',
                ...recentHistory.map((m) => {
                  const who = m.role === 'user' ? 'Usuario' : m.botName || botName;
                  return `${who}: ${m.text}${uploadsMarker(m.uploads)}`;
                }),
                '</historial_reciente_conversacion>\n',
              ].join('\n')
            : '';

        const inputBlocks: Array<Record<string, unknown>> = [
          {
            type: 'text',
            text: `${historyTranscript}${userMessage}`,
          },
        ];

        for (const p of extraParts ?? []) {
          if (p.text && !p.text.startsWith('Archivo adjunto:')) {
            inputBlocks.push({ type: 'text', text: p.text });
          } else if (p.inlineData?.data && p.inlineData?.mimeType) {
            const mime = p.inlineData.mimeType;
            if (mime.startsWith('image/')) {
              inputBlocks.push({
                type: 'image',
                data: p.inlineData.data,
                mime_type: mime,
              });
            } else if (mime === 'application/pdf') {
              inputBlocks.push({
                type: 'document',
                data: p.inlineData.data,
                mime_type: mime,
              });
            }
          }
        }

        const candidateModels = buildFailoverChain(activeModel, {
          quotaSaver,
          maxModel: model,
        });
        let prevInteractionId: string | undefined;
        let currentInput: unknown = inputBlocks;

        for (let step = 0; step < MAX_STEPS; step += 1) {
          let interactionResp: {
            id?: string;
            steps?: Array<Record<string, unknown>>;
            output_text?: string;
          } | null = null;
          let stepErr: unknown = null;
          let streamedStepText = '';
          let streamedFnCalls: Array<{
            id: string;
            name: string;
            arguments: Record<string, unknown>;
          }> = [];

          for (let mIdx = 0; mIdx < candidateModels.length; mIdx += 1) {
            const tryModel = candidateModels[mIdx];
            let succeededModel = false;
            for (let attempt = 0; attempt < 2; attempt += 1) {
              try {
                const basePayload = {
                  model: tryModel,
                  system_instruction: systemInstruction,
                  input: currentInput as never,
                  ...(interactionTools.length > 0 ? { tools: interactionTools as never } : {}),
                  generation_config: {
                    thinking_level: routing.thinkingLevel,
                  },
                  ...(prevInteractionId ? { previous_interaction_id: prevInteractionId } : {}),
                };

                if (onDelta) {
                  const eventStream = await ai.interactions.create({
                    ...basePayload,
                    stream: true,
                  } as never);
                  let completedInteraction: Record<string, unknown> | null = null;
                  let createdId: string | undefined;

                  for await (const ev of eventStream as unknown as AsyncIterable<Record<string, unknown>>) {
                    const evType = String(ev.event_type ?? '');
                    if (evType === 'interaction.created') {
                      const inter = ev.interaction as Record<string, unknown> | undefined;
                      if (inter && typeof inter.id === 'string') createdId = inter.id;
                    } else if (evType === 'step.delta') {
                      const delta = ev.delta as Record<string, unknown> | undefined;
                      if (delta?.type === 'text' && typeof delta.text === 'string' && delta.text) {
                        streamedStepText += delta.text;
                        onDelta(delta.text);
                      } else if (delta?.type === 'google_search_call') {
                        if (!toolsUsed.includes('google_search')) toolsUsed.push('google_search');
                        void emitStatus('working', '🌐 Buscando en Google...', 42);
                      }
                    } else if (evType === 'step.stop') {
                      const st = ev.step as Record<string, unknown> | undefined;
                      if (st?.type === 'function_call') {
                        streamedFnCalls.push({
                          id: String(st.id ?? `call_${Date.now()}`),
                          name: String(st.name ?? ''),
                          arguments:
                            st.arguments && typeof st.arguments === 'object'
                              ? (st.arguments as Record<string, unknown>)
                              : {},
                        });
                      }
                    } else if (evType === 'interaction.completed') {
                      completedInteraction = (ev.interaction as Record<string, unknown>) ?? null;
                    } else if (evType === 'error') {
                      const errObj = ev.error as Record<string, unknown> | undefined;
                      throw new Error(String(errObj?.message ?? 'Error en el stream de Gemini.'));
                    }
                  }

                  interactionResp = {
                    id:
                      (typeof completedInteraction?.id === 'string' ? completedInteraction.id : undefined) ??
                      createdId,
                    steps: Array.isArray(completedInteraction?.steps)
                      ? (completedInteraction.steps as Array<Record<string, unknown>>)
                      : [],
                    output_text:
                      typeof completedInteraction?.output_text === 'string'
                        ? completedInteraction.output_text
                        : streamedStepText,
                  };
                } else {
                  const nonStreamResp = await ai.interactions.create(basePayload as never);
                  interactionResp = nonStreamResp as unknown as {
                    id?: string;
                    steps?: Array<Record<string, unknown>>;
                    output_text?: string;
                  };
                }

                activeModel = tryModel;
                succeededModel = true;
                break;
              } catch (err) {
                stepErr = err;
                if (!streamedStepText && attempt === 0 && isTransientRetryableError(err)) {
                  await sleep(RETRY_DELAY_MS);
                  continue;
                }
                if (
                  !streamedStepText &&
                  (isModelUnavailableError(err) || isTransientRetryableError(err)) &&
                  mIdx < candidateModels.length - 1
                ) {
                  break;
                }
                throw err;
              }
            }
            if (succeededModel) break;
          }

          if (!interactionResp) {
            throw stepErr ?? new Error('Sin respuesta de Gemini Interactions API.');
          }

          handledByInteractions = true;
          prevInteractionId = interactionResp.id;

          const steps = interactionResp.steps ?? [];
          const fnCallSteps: Array<{
            id: string;
            name: string;
            arguments: Record<string, unknown>;
          }> = [];
          let stepOutputText = '';

          for (const st of steps) {
            const stRec = st as unknown as Record<string, unknown>;
            if (stRec.type === 'google_search_call') {
              if (!toolsUsed.includes('google_search')) toolsUsed.push('google_search');
              await emitStatus('working', '🌐 Buscando en Google...', 42);
            } else if (stRec.type === 'function_call') {
              fnCallSteps.push({
                id: String(stRec.id ?? `call_${Date.now()}`),
                name: String(stRec.name ?? ''),
                arguments:
                  stRec.arguments && typeof stRec.arguments === 'object'
                    ? (stRec.arguments as Record<string, unknown>)
                    : {},
              });
            } else if (stRec.type === 'model_output' && Array.isArray(stRec.content)) {
              for (const block of stRec.content as Array<Record<string, unknown>>) {
                if (block.type === 'text' && typeof block.text === 'string') {
                  stepOutputText += block.text;
                  if (Array.isArray(block.annotations)) {
                    for (const ann of block.annotations as Array<Record<string, unknown>>) {
                      if (ann.type === 'url_citation' && typeof ann.url === 'string') {
                        rawCitations.push({
                          title: typeof ann.title === 'string' ? ann.title : '',
                          url: ann.url,
                        });
                      }
                    }
                  }
                }
              }
            }
          }

          const effectiveFnCalls = fnCallSteps.length > 0 ? fnCallSteps : streamedFnCalls;

          if (effectiveFnCalls.length === 0) {
            finalReply = (interactionResp.output_text ?? stepOutputText ?? streamedStepText ?? '').trim();
            if (onDelta && !streamedStepText && finalReply) {
              onDelta(finalReply);
            }
            break;
          }

          const functionResultsInput: Array<Record<string, unknown>> = [];

          for (const call of effectiveFnCalls) {
            const toolEntry = suite.toolsMap.get(call.name);
            if (!toolEntry) {
              functionResultsInput.push({
                type: 'function_result',
                name: call.name,
                call_id: call.id,
                is_error: true,
                result: [{ type: 'text', text: JSON.stringify({ ok: false, error: `Herramienta no disponible: ${call.name}` }) }],
              });
              continue;
            }

            // Si es de ESCRITURA / IMPACTO -> Pausar y emitir Tarjeta de Confirmación Visual
            if (toolEntry.access === 'write') {
              try {
                const preview = toolEntry.buildPreview
                  ? toolEntry.buildPreview(call.arguments, repoRoot)
                  : {
                      title: `${toolEntry.connectorName}: ${toolEntry.name}`,
                      summaryLines: [JSON.stringify(call.arguments).slice(0, 240)],
                    };

                const actionId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const card: PendingActionCardData = {
                  actionId,
                  botSlug,
                  toolName: toolEntry.name,
                  connectorId: toolEntry.connectorId,
                  connectorName: toolEntry.connectorName,
                  title: preview.title,
                  summaryLines: preview.summaryLines,
                  safetyNote: preview.safetyNote,
                  status: 'pending',
                  createdAt: nowIso(),
                };

                await savePendingActionForBot(botsDir, botSlug, {
                  ...card,
                  args: call.arguments,
                  userMessage,
                  teamId,
                });

                pendingAction = card;
                finalReply =
                  stepOutputText.trim() ||
                  `Preparé los cambios en **${toolEntry.connectorName}**. Revisá el detalle acá abajo y confirmá si querés que lo ejecute:`;
                break;
              } catch (previewErr) {
                // Ej. ruta protegida bloqueada: devolver error al modelo para que corrija/explique
                const msg =
                  previewErr instanceof Error ? previewErr.message : 'Acción bloqueada por validación de seguridad.';
                functionResultsInput.push({
                  type: 'function_result',
                  name: call.name,
                  call_id: call.id,
                  is_error: true,
                  result: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }],
                });
                continue;
              }
            }

            // Si es de SOLO LECTURA -> Ejecutar directo con estado discreto en vivo
            toolsUsed.push(toolEntry.name);
            await updateBotStatus(
              botsDir,
              botSlug,
              'working',
              toolEntry.statusLabel(call.arguments),
              Math.min(82, 35 + step * 14)
            );
            let toolResult: Record<string, unknown>;
            try {
              toolResult = await toolEntry.execute(call.arguments, toolCtx);
            } catch (execErr) {
              toolResult = {
                ok: false,
                error: execErr instanceof Error ? execErr.message : 'Error ejecutando herramienta.',
              };
            }

            functionResultsInput.push({
              type: 'function_result',
              name: call.name,
              call_id: call.id,
              result: [{ type: 'text', text: JSON.stringify(toolResult) }],
            });
          }

          if (pendingAction) {
            break;
          }

          await updateBotStatus(botsDir, botSlug, 'working', 'Analizando resultados...', 86);
          currentInput = functionResultsInput;
        }
      } catch (interactionsErr) {
        if (handledByInteractions) {
          throw new Error(extractApiErrorMessage(interactionsErr));
        }
        // Si falló el primer llamado a /interactions, cae al fallback clásico generateContent
      }
    }

    // --- FALLBACK COMPATIBLE: ai.models.generateContent ---
    if (!handledByInteractions) {
      // En generateContent clásico, si hay functionDeclarations activas agregamos un puente
      // directo a Google Search Grounding nativo (gratis, misma API Key) que devuelve citas reales.
      if (suite.googleSearchEnabled && !suite.toolsMap.has('google_web_search')) {
        suite.toolsMap.set('google_web_search', {
          name: 'google_web_search',
          description: 'Busca datos actuales en Google y devuelve síntesis con fuentes citadas.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Consulta de búsqueda en Google.' },
            },
            required: ['query'],
          },
          access: 'read',
          connectorName: 'Google Search',
          statusLabel: (args) =>
            `🌐 Buscando en Google: "${String(args.query ?? '').slice(0, 36)}"...`,
          execute: async (args) => {
            const q = String(args.query ?? '').trim();
            if (!q) return { ok: false, error: 'Consulta vacía.' };

            // 1. Intentar Google Search Grounding nativo de Gemini (probando modelo activo y fallback a Flash-Lite ante 429)
            const groundingModels = Array.from(
              new Set([activeModel, DEFAULT_MODEL])
            );
            for (const gModel of groundingModels) {
              try {
                const searchResp = await ai.models.generateContent({
                  model: gModel,
                  contents: `Buscá información actual y verificada en Google sobre: ${q}\nDevolvé los datos concretos, fechas y hechos clave encontrados.`,
                  config: {
                    tools: [{ googleSearch: {} }],
                    maxOutputTokens: 1800,
                  },
                });
                const cand = searchResp.candidates?.[0];
                const chunks = cand?.groundingMetadata?.groundingChunks ?? [];
                const foundSources: ChatCitation[] = [];
                for (const ch of chunks) {
                  if (ch.web?.uri) {
                    const cit = {
                      title: ch.web.title || new URL(ch.web.uri).hostname,
                      url: ch.web.uri,
                    };
                    rawCitations.push(cit);
                    foundSources.push(cit);
                  }
                }
                if (!toolsUsed.includes('google_search')) toolsUsed.push('google_search');
                return {
                  ok: true,
                  query: q,
                  groundedSummary: (searchResp.text ?? '').trim(),
                  sources: dedupeCitations(foundSources),
                };
              } catch (gErr) {
                const msg = extractApiErrorMessage(gErr).toLowerCase();
                if (msg.includes('429') || msg.includes('quota') || isModelUnavailableError(gErr)) {
                  continue;
                }
                break;
              }
            }

            // 2. Respaldo automático sin API Key extra si la cuota gratuita de Grounding devolvió 429
            try {
              const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=es-419&gl=AR&ceid=AR:es-419`;
              const rssRes = await fetch(rssUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0 KubiSearch/1.0' },
                signal: AbortSignal.timeout(9000),
              });
              if (rssRes.ok) {
                const xml = await rssRes.text();
                const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 8);
                const parsedItems = items.map((m) => {
                  const block = m[1];
                  const title =
                    block
                      .match(/<title>([\s\S]*?)<\/title>/i)?.[1]
                      ?.replace(/<!\[CDATA\[|\]\]>/g, '')
                      .trim() ?? '';
                  const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1]?.trim() ?? '';
                  const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? '';
                  const sourceName =
                    block
                      .match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1]
                      ?.replace(/<!\[CDATA\[|\]\]>/g, '')
                      .trim() ?? 'Google News';
                  if (link) {
                    rawCitations.push({ title: sourceName || title.slice(0, 36), url: link });
                  }
                  return { title, source: sourceName, pubDate, url: link };
                });

                if (parsedItems.length > 0) {
                  if (!toolsUsed.includes('google_search')) toolsUsed.push('google_search');
                  return {
                    ok: true,
                    query: q,
                    results: parsedItems,
                  };
                }
              }
            } catch {
              // Ignorar error de RSS fallback
            }

            return {
              ok: false,
              error: 'Límite de cuota temporal (429) en Google Search Grounding. Usá web_fetch sobre un sitio relevante.',
            };
          },
        });
      }

      const contents: Content[] = recentHistory.map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: `${m.text}${uploadsMarker(m.uploads)}` }],
      }));
      contents.push({ role: 'user', parts: [{ text: userMessage }, ...(extraParts ?? [])] });

      const fnDecls = toGenerateContentFunctionDecls(suite.toolsMap);

      for (let step = 0; step < MAX_STEPS; step += 1) {
        if (step > 0) {
          await emitStatus('working', 'Redactando respuesta...', 88);
        }

        const combinedTools: Array<Record<string, unknown>> = [];
        if (suite.googleSearchEnabled) combinedTools.push({ googleSearch: {} });
        if (fnDecls.length > 0) combinedTools.push({ functionDeclarations: fnDecls });

        const baseConfig: Record<string, unknown> = {
          systemInstruction,
          maxOutputTokens: 8192,
          thinkingConfig: { thinkingLevel: routing.thinkingEnum },
        };

        let parts: Part[] = [];
        let responseText = '';
        let streamedAnyText = false;

        if (onDelta) {
          const candidates = buildFailoverChain(activeModel, {
            quotaSaver,
            maxModel: model,
          });
          let streamedOk = false;
          let lastStreamErr: unknown;

          for (let cIdx = 0; cIdx < candidates.length; cIdx += 1) {
            const tryModel = candidates[cIdx];
            const toolConfigs: Array<Array<Record<string, unknown>>> =
              combinedTools.length > 0 && fnDecls.length > 0 && suite.googleSearchEnabled
                ? [combinedTools, [{ functionDeclarations: fnDecls }]]
                : [combinedTools];

            for (const toolsForAttempt of toolConfigs) {
              let shouldRotateModel = false;
              for (let attempt = 0; attempt < 2; attempt += 1) {
                try {
                  const streamResp = await ai.models.generateContentStream({
                    model: tryModel,
                    contents,
                    config: {
                      ...baseConfig,
                      ...(toolsForAttempt.length > 0 ? { tools: toolsForAttempt } : {}),
                    } as never,
                  });

                  const collectedParts: Part[] = [];
                  let collectedText = '';
                  for await (const chunk of streamResp) {
                    const cand = chunk.candidates?.[0];
                    const groundingChunks = cand?.groundingMetadata?.groundingChunks ?? [];
                    if (groundingChunks.length > 0) {
                      if (!toolsUsed.includes('google_search')) toolsUsed.push('google_search');
                      for (const ch of groundingChunks) {
                        if (ch.web?.uri) {
                          rawCitations.push({
                            title: ch.web.title ?? '',
                            url: ch.web.uri,
                          });
                        }
                      }
                    }

                    const chunkParts: Part[] = cand?.content?.parts ?? [];
                    for (const p of chunkParts) {
                      collectedParts.push(p);
                      if (typeof p.text === 'string' && p.text && !p.thought) {
                        collectedText += p.text;
                        streamedAnyText = true;
                        onDelta(p.text);
                      }
                    }
                  }

                  parts = collectedParts;
                  responseText = collectedText;
                  activeModel = tryModel;
                  streamedOk = true;
                  break;
                } catch (sErr) {
                  lastStreamErr = sErr;
                  if (streamedAnyText) throw sErr;
                  if (attempt === 0 && isTransientRetryableError(sErr)) {
                    await sleep(RETRY_DELAY_MS);
                    continue;
                  }
                  if (isModelUnavailableError(sErr) || isTransientRetryableError(sErr)) {
                    shouldRotateModel = true;
                  }
                  break;
                }
              }
              if (streamedOk || shouldRotateModel) break;
            }
            if (streamedOk) break;
          }

          if (!streamedOk) {
            throw lastStreamErr ?? new Error('Los servidores de Gemini están con mucha demanda. Intentá de nuevo en unos segundos.');
          }
        } else {
          let response: GenerateContentResponse;
          let usedModel: string;
          try {
            const r = await generateWithFallback(
              ai,
              activeModel,
              contents,
              {
                ...baseConfig,
                ...(combinedTools.length > 0 ? { tools: combinedTools } : {}),
              },
              { quotaSaver, maxModel: model }
            );
            response = r.response;
            usedModel = r.usedModel;
          } catch {
            // Si un modelo legacy rechaza combinar googleSearch + functionDeclarations en generateContent
            const r = await generateWithFallback(
              ai,
              activeModel,
              contents,
              {
                ...baseConfig,
                ...(fnDecls.length > 0 ? { tools: [{ functionDeclarations: fnDecls }] } : {}),
              },
              { quotaSaver, maxModel: model }
            );
            response = r.response;
            usedModel = r.usedModel;
          }
          activeModel = usedModel;

          const candidate = response.candidates?.[0];
          const groundingChunks = candidate?.groundingMetadata?.groundingChunks ?? [];
          if (groundingChunks.length > 0) {
            if (!toolsUsed.includes('google_search')) toolsUsed.push('google_search');
            for (const ch of groundingChunks) {
              if (ch.web?.uri) {
                rawCitations.push({
                  title: ch.web.title ?? '',
                  url: ch.web.uri,
                });
              }
            }
          }

          parts = candidate?.content?.parts ?? [];
          responseText = response.text?.trim() || '';
        }

        const functionCalls = parts.filter((p) => Boolean(p.functionCall));

        if (functionCalls.length > 0) {
          contents.push({ role: 'model', parts });
          const responseParts: Part[] = [];

          for (const callPart of functionCalls) {
            const fn = callPart.functionCall!;
            const fnName = fn.name ?? '';
            const fnArgs = ((fn.args as Record<string, unknown>) ?? {});
            const toolEntry = suite.toolsMap.get(fnName);

            if (!toolEntry) {
              responseParts.push({
                functionResponse: {
                  name: fnName,
                  response: { ok: false, error: `Herramienta desconocida: ${fnName}` },
                },
              });
              continue;
            }

            if (toolEntry.access === 'write') {
              try {
                const preview = toolEntry.buildPreview
                  ? toolEntry.buildPreview(fnArgs, repoRoot)
                  : {
                      title: `${toolEntry.connectorName}: ${toolEntry.name}`,
                      summaryLines: [JSON.stringify(fnArgs).slice(0, 240)],
                    };
                const actionId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const card: PendingActionCardData = {
                  actionId,
                  botSlug,
                  toolName: toolEntry.name,
                  connectorId: toolEntry.connectorId,
                  connectorName: toolEntry.connectorName,
                  title: preview.title,
                  summaryLines: preview.summaryLines,
                  safetyNote: preview.safetyNote,
                  status: 'pending',
                  createdAt: nowIso(),
                };
                await savePendingActionForBot(botsDir, botSlug, {
                  ...card,
                  args: fnArgs,
                  userMessage,
                  teamId,
                });
                pendingAction = card;
                const textBefore = parts
                  .map((p) => p.text ?? '')
                  .join('')
                  .trim();
                finalReply =
                  textBefore ||
                  `Preparé los cambios en **${toolEntry.connectorName}**. Revisá el resumen abajo y confirmá para ejecutarlo:`;
                break;
              } catch (previewErr) {
                responseParts.push({
                  functionResponse: {
                    name: fnName,
                    response: {
                      ok: false,
                      error:
                        previewErr instanceof Error
                          ? previewErr.message
                          : 'Acción bloqueada por seguridad.',
                    },
                  },
                });
                continue;
              }
            }

            toolsUsed.push(fnName);
            await updateBotStatus(
              botsDir,
              botSlug,
              'working',
              toolEntry.statusLabel(fnArgs),
              Math.min(84, 38 + step * 14)
            );
            let result: Record<string, unknown>;
            try {
              result = await toolEntry.execute(fnArgs, toolCtx);
            } catch (execErr) {
              result = {
                ok: false,
                error: execErr instanceof Error ? execErr.message : 'Error ejecutando herramienta.',
              };
            }
            responseParts.push({
              functionResponse: {
                name: fnName,
                response: result,
              },
            });
          }

          if (pendingAction) break;
          contents.push({ role: 'user', parts: responseParts });
          continue;
        }

        finalReply =
          responseText.trim() ||
          parts
            .filter((p) => !p.thought)
            .map((p) => p.text ?? '')
            .join('')
            .trim();
        break;
      }
    }

    if (!suggestedConnector && !pendingAction) {
      suggestedConnector = detectDisconnectedConnectorMention(
        userMessage,
        suite.disconnectedCatalog
      );
    }

    if (!finalReply) {
      finalReply = pendingAction
        ? 'Revisá el resumen acá abajo y confirmá si querés ejecutar la acción.'
        : 'Listo, ya procesé tu pedido.';
    }

    if (pendingAction) {
      await updateBotStatus(
        botsDir,
        botSlug,
        'waiting_approval',
        `Esperando confirmación: ${pendingAction.connectorName}`,
        50
      );
    } else {
      await updateBotStatus(
        botsDir,
        botSlug,
        'done',
        attachments.length > 0
          ? `Listo: ${attachments[attachments.length - 1].fileName}`
          : 'Respuesta enviada',
        100
      );

      setTimeout(() => {
        void updateBotStatus(botsDir, botSlug, 'idle', 'En espera de instrucciones', 0);
      }, 6000);
    }

    return {
      botName,
      reply: finalReply,
      attachments,
      toolsUsed,
      citations: dedupeCitations(rawCitations),
      pendingAction,
      suggestedConnector,
      usedModel: activeModel,
      routingMode: routing.routingMode,
    };
  } catch (err) {
    await updateBotStatus(botsDir, botSlug, 'idle', 'Listo para reintentar', 0);
    throw err;
  }
}

const MAX_JSON_BODY_BYTES = 50 * 1024 * 1024;
const MAX_AUDIO_BODY_BYTES = 50 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 120_000;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, 'El payload supera el límite de 50 MB.');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>;
}

async function readRawBody(
  req: IncomingMessage,
  maxBytes = MAX_AUDIO_BODY_BYTES
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, 'El audio supera el límite máximo de 50 MB.');
    }
    chunks.push(buf);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function contentTypeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case '.md':
      return 'text/markdown; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.csv':
      return 'text/csv; charset=utf-8';
    case '.pdf':
      return 'application/pdf';
    case '.txt':
      return 'text/plain; charset=utf-8';
    case '.html':
      return 'text/html; charset=utf-8';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

export interface StoredTeamConfig {
  id: string;
  name: string;
  memberSlugs: string[];
  routingRule?: string;
  isDefault?: boolean;
  createdAt: string;
}

const DEFAULT_TEAM_ID = 'raul-jose';

function slugifyTeamId(raw: string): string {
  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return clean || `equipo-${Date.now().toString(36)}`;
}

async function readBotDisplayName(botsDir: string, slug: string): Promise<string> {
  try {
    const md = await fs.readFile(path.join(botsDir, slug, 'AGENTS.md'), 'utf-8');
    const match = md.match(/^#\s+(?:Bot:\s*)?(.+)$/m);
    if (match?.[1]?.trim()) return match[1].trim();
  } catch {
    // Fallback al slug formateado
  }
  return slug
    .split('-')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

async function loadTeams(repoRoot: string): Promise<StoredTeamConfig[]> {
  const teamsDir = path.join(repoRoot, 'teams');
  const teamsFile = path.join(teamsDir, 'teams.json');
  let customTeams: StoredTeamConfig[] = [];

  try {
    const parsed = JSON.parse(await fs.readFile(teamsFile, 'utf-8')) as {
      teams?: StoredTeamConfig[];
    };
    if (Array.isArray(parsed.teams)) {
      customTeams = parsed.teams.filter(
        (t) =>
          t &&
          typeof t.id === 'string' &&
          typeof t.name === 'string' &&
          Array.isArray(t.memberSlugs) &&
          t.memberSlugs.length >= 2
      );
    }
  } catch {
    customTeams = [];
  }

  return customTeams;
}

async function saveTeams(repoRoot: string, teams: StoredTeamConfig[]): Promise<void> {
  const teamsDir = path.join(repoRoot, 'teams');
  await fs.mkdir(teamsDir, { recursive: true });
  await fs.writeFile(
    path.join(teamsDir, 'teams.json'),
    JSON.stringify({ teams }, null, 2),
    'utf-8'
  );
}

/** Quita un bot eliminado de todos los equipos; los equipos que quedan con <2 integrantes se eliminan. */
export async function removeBotFromTeams(repoRoot: string, slug: string): Promise<void> {
  const teams = await loadTeams(repoRoot);
  if (!teams.some((t) => t.memberSlugs.includes(slug))) return;
  const teamsDir = path.join(repoRoot, 'teams');
  const next: StoredTeamConfig[] = [];
  for (const t of teams) {
    const members = t.memberSlugs.filter((m) => m !== slug);
    if (members.length >= 2) {
      next.push({ ...t, memberSlugs: members });
    } else if (!t.isDefault) {
      const folder = path.resolve(teamsDir, t.id);
      if (isInsideDir(teamsDir, folder)) {
        await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }
  await saveTeams(repoRoot, next);
}

async function resolveTeamHistoryPath(
  repoRoot: string,
  botsDir: string,
  teamId: string
): Promise<string> {
  const safeId = teamId.replace(/[^a-z0-9-_]/gi, '');
  const teamPath = path.join(repoRoot, 'teams', safeId, 'chat_history.json');
  if (safeId === DEFAULT_TEAM_ID) {
    try {
      await fs.access(teamPath);
      return teamPath;
    } catch {
      const legacyPath = path.join(botsDir, 'team_chat_history.json');
      try {
        await fs.access(legacyPath);
        return legacyPath;
      } catch {
        return teamPath;
      }
    }
  }
  return teamPath;
}

export async function handleChatApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  urlObj: URL,
  repoRoot: string,
  botsDir: string
): Promise<boolean> {
  // 1. GET /api/config/status
  if (urlObj.pathname === '/api/config/status' && req.method === 'GET') {
    const cfg = await getGeminiConfig(repoRoot, req);
    sendJson(res, 200, {
      configured: Boolean(cfg.apiKey),
      model: cfg.model,
      quotaSaver: cfg.quotaSaver,
    });
    return true;
  }

  // 2. POST /api/config/api-key y alias POST /api/config/key
  if (
    (urlObj.pathname === '/api/config/api-key' || urlObj.pathname === '/api/config/key') &&
    req.method === 'POST'
  ) {
    const body = await readJsonBody(req);
    const existingCfg = await getGeminiConfig(repoRoot, req);
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : existingCfg.model;
    const quotaSaver =
      typeof body.quotaSaver === 'boolean' ? body.quotaSaver : existingCfg.quotaSaver;
    if (!apiKey && !existingCfg.apiKey) {
      sendJson(res, 400, { error: 'Ingresá una GEMINI_API_KEY válida.' });
      return true;
    }
    const saved = await saveGeminiApiKey(repoRoot, apiKey, model, quotaSaver);
    sendJson(res, 200, {
      ok: true,
      configured: true,
      model: saved.model,
      quotaSaver: saved.quotaSaver,
    });
    return true;
  }

  // 2b. POST /api/config/test (Ping real a Gemini con @google/genai)
  if (urlObj.pathname === '/api/config/test' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const cfg = await getGeminiConfig(repoRoot, req);
    const apiKey =
      typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : cfg.apiKey;
    const requestedModel =
      typeof body.model === 'string' && body.model.trim()
        ? normalizeModel(body.model)
        : cfg.model;

    if (!apiKey) {
      sendJson(res, 400, {
        ok: false,
        error: 'Ingresá una GEMINI_API_KEY antes de probar la conexión.',
      });
      return true;
    }

    const startedAt = Date.now();
    const TEST_TIMEOUT_MS = 15_000;
    const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Tiempo de espera agotado (15s) probando la conexión con Gemini.')),
          ms
        );
        promise.then(
          (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          }
        );
      });

    try {
      const ai = new GoogleGenAI({ apiKey });
      const modelsToTest = Array.from(new Set([requestedModel, DEFAULT_MODEL]));
      let response: GenerateContentResponse | undefined;
      let resolvedModel = requestedModel;
      let retried = false;
      let lastErr: unknown;

      for (let mIdx = 0; mIdx < modelsToTest.length; mIdx += 1) {
        const tryModel = modelsToTest[mIdx];
        let okModel = false;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            response = await withTimeout(
              ai.models.generateContent({
                model: tryModel,
                contents: 'Respondé únicamente: OK',
                config: {
                  temperature: 0,
                  maxOutputTokens: 16,
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                },
              }),
              TEST_TIMEOUT_MS
            );
            resolvedModel = tryModel;
            okModel = true;
            break;
          } catch (err) {
            lastErr = err;
            const isTimeout =
              err instanceof Error && /tiempo de espera agotado|timeout/i.test(err.message);
            if (attempt === 0 && isRateLimitOrOverloadedError(err)) {
              retried = true;
              await sleep(RETRY_DELAY_MS);
              continue;
            }
            if (
              (isRateLimitOrOverloadedError(err) || isModelUnavailableError(err) || isTimeout) &&
              mIdx < modelsToTest.length - 1
            ) {
              break;
            }
            throw err;
          }
        }
        if (okModel) break;
      }

      if (!response) {
        throw lastErr ?? new Error('No se recibió respuesta de Gemini.');
      }

      const latencyMs = Date.now() - startedAt;
      sendJson(res, 200, {
        ok: true,
        model: resolvedModel,
        requestedModel,
        fallbackUsed: resolvedModel !== requestedModel,
        retried,
        latencyMs,
        reply: (response?.text ?? 'OK').trim(),
      });
    } catch (err) {
      const statusCode = isTemporary503Error(err) ? 503 : 400;
      sendJson(res, statusCode, {
        ok: false,
        model: requestedModel,
        error: formatFriendlyGeminiError(err),
      });
    }
    return true;
  }

  // ==========================================================================
  // 2-CONECTORES: Gestión de Conectores y Cliente MCP (connectors.local.json)
  // ==========================================================================

  // GET /api/connectors
  if (urlObj.pathname === '/api/connectors' && req.method === 'GET') {
    const fileEnv = await readEnvFile(repoRoot);
    if (!process.env.GOOGLE_OAUTH_CLIENT_ID && fileEnv.GOOGLE_OAUTH_CLIENT_ID) {
      process.env.GOOGLE_OAUTH_CLIENT_ID = fileEnv.GOOGLE_OAUTH_CLIENT_ID;
    }
    if (!process.env.GOOGLE_OAUTH_CLIENT_SECRET && fileEnv.GOOGLE_OAUTH_CLIENT_SECRET) {
      process.env.GOOGLE_OAUTH_CLIENT_SECRET = fileEnv.GOOGLE_OAUTH_CLIENT_SECRET;
    }
    const status = await listPublicConnectorsStatus(repoRoot);
    sendJson(res, 200, { ok: true, connectors: status.connectors });
    return true;
  }

  // POST /api/connectors/google-workspace/oauth/start (Inicia login OAuth 2.0 + PKCE en 1 clic)
  if (urlObj.pathname === '/api/connectors/google-workspace/oauth/start' && req.method === 'POST') {
    const fileEnv = await readEnvFile(repoRoot);
    if (!process.env.GOOGLE_OAUTH_CLIENT_ID && fileEnv.GOOGLE_OAUTH_CLIENT_ID) {
      process.env.GOOGLE_OAUTH_CLIENT_ID = fileEnv.GOOGLE_OAUTH_CLIENT_ID;
    }
    if (!process.env.GOOGLE_OAUTH_CLIENT_SECRET && fileEnv.GOOGLE_OAUTH_CLIENT_SECRET) {
      process.env.GOOGLE_OAUTH_CLIENT_SECRET = fileEnv.GOOGLE_OAUTH_CLIENT_SECRET;
    }

    const body = await readJsonBody(req);
    const store = await loadConnectorsStore(repoRoot);
    const current = getEffectiveConnectorEntry('google-workspace', store);

    const incomingId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
    const incomingSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';

    if (incomingId || incomingSecret) {
      store['google-workspace'] = mergeConnectorUpdate(current, 'google-workspace', {
        mode: 'oauth',
        enabled: current?.enabled ?? false,
        googleOAuth: {
          ...(incomingId ? { clientId: incomingId } : {}),
          ...(incomingSecret ? { clientSecret: incomingSecret } : {}),
        },
      });
      await saveConnectorsStore(repoRoot, store);
    }

    const effectiveEntry = store['google-workspace'] ?? current;
    const creds = resolveGoogleOAuthClientCreds(effectiveEntry);
    if (!creds.clientId) {
      sendJson(res, 400, {
        ok: false,
        error:
          'Cargá tu Google OAuth Client ID en "Credenciales OAuth" (una sola vez) o agregá GOOGLE_OAUTH_CLIENT_ID en .env.',
      });
      return true;
    }

    const portCheck = checkGoogleOAuthPort(req);
    if (!portCheck.ok) {
      sendJson(res, 409, {
        ok: false,
        portMismatch: true,
        currentPort: portCheck.currentPort,
        expectedPort: portCheck.expectedPort,
        error: `Kubi está corriendo en el puerto ${portCheck.currentPort} en lugar del ${portCheck.expectedPort}. Liberá el puerto ${portCheck.expectedPort} y reiniciá Kubi en http://localhost:${portCheck.expectedPort} antes de conectar Google OAuth para evitar el error redirect_uri_mismatch.`,
      });
      return true;
    }

    const flow = startGoogleOAuthFlow({
      req,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret || undefined,
    });
    sendJson(res, 200, { ok: true, authUrl: flow.authUrl, redirectUri: flow.redirectUri });
    return true;
  }

  // GET /api/connectors/google-workspace/oauth/callback (Recibe autorización de Google y cierra el popup)
  if (urlObj.pathname === '/api/connectors/google-workspace/oauth/callback' && req.method === 'GET') {
    const errParam = urlObj.searchParams.get('error');
    const code = urlObj.searchParams.get('code') ?? '';
    const state = urlObj.searchParams.get('state') ?? '';

    let outcome: { ok: boolean; email?: string; error?: string };
    if (errParam) {
      outcome = { ok: false, error: `Autorización cancelada o rechazada por Google (${errParam}).` };
    } else if (!code || !state) {
      outcome = { ok: false, error: 'Faltan parámetros de autorización de Google.' };
    } else {
      outcome = await completeGoogleOAuthCallback({ repoRoot, code, state });
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(buildOAuthPopupResultHtml(outcome));
    return true;
  }

  // GET /api/connectors/google-workspace/script (Código listo para script.google.com)
  if (urlObj.pathname === '/api/connectors/google-workspace/script' && req.method === 'GET') {
    const store = await loadConnectorsStore(repoRoot);
    const current = store['google-workspace'];
    const secret = current?.sharedSecret?.trim() || generateBridgeSecret();
    if (!current?.sharedSecret) {
      store['google-workspace'] = mergeConnectorUpdate(current, 'google-workspace', {
        enabled: current?.enabled ?? false,
        sharedSecret: secret,
      });
      await saveConnectorsStore(repoRoot, store);
    }
    const scriptCode = buildGoogleAppsScriptBridgeCode(secret);
    sendJson(res, 200, {
      ok: true,
      sharedSecretPreview: maskSecret(secret),
      scriptCode,
    });
    return true;
  }

  // POST /api/connectors (Crear MCP personalizado)
  if (urlObj.pathname === '/api/connectors' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!rawName) {
      sendJson(res, 400, { error: 'Escribí un nombre para el servidor MCP personalizado.' });
      return true;
    }
    const baseSlug =
      rawName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28) || 'mcp';
    const store = await loadConnectorsStore(repoRoot);
    let id = `custom-${baseSlug}`;
    let n = 2;
    while (store[id]) {
      id = `custom-${baseSlug}-${n}`;
      n += 1;
    }
    store[id] = mergeConnectorUpdate(undefined, id, {
      ...body,
      name: rawName,
      isCustom: true,
      mode: 'mcp',
      enabled: true,
    });
    await saveConnectorsStore(repoRoot, store);
    const status = await listPublicConnectorsStatus(repoRoot);
    sendJson(res, 201, {
      ok: true,
      connectorId: id,
      connectors: status.connectors,
    });
    return true;
  }

  // POST /api/connectors/:id/test
  if (
    urlObj.pathname.startsWith('/api/connectors/') &&
    urlObj.pathname.endsWith('/test') &&
    req.method === 'POST'
  ) {
    const id = decodeURIComponent(
      urlObj.pathname.slice('/api/connectors/'.length, -'/test'.length)
    ).trim();
    const body = await readJsonBody(req);
    const store = await loadConnectorsStore(repoRoot);
    const baseEntry = getEffectiveConnectorEntry(id, store);
    const merged = mergeConnectorUpdate(baseEntry, id, { ...body, enabled: true });

    if (merged.isCustom || merged.mode === 'mcp') {
      if (!merged.mcp) {
        sendJson(res, 400, { ok: false, message: 'Configurá los datos del servidor MCP primero.' });
        return true;
      }
      const resTest = await testMcpServerConnection(
        id,
        merged.name || id,
        merged.mcp
      );
      sendJson(res, 200, resTest);
      return true;
    }

    const resDirect = await testDirectConnectorConnection(id, merged, repoRoot);
    sendJson(res, 200, resDirect);
    return true;
  }

  // PUT / DELETE /api/connectors/:id
  if (
    urlObj.pathname.startsWith('/api/connectors/') &&
    !urlObj.pathname.endsWith('/test') &&
    !urlObj.pathname.includes('/oauth/') &&
    urlObj.pathname !== '/api/connectors/google-workspace/script' &&
    (req.method === 'PUT' || req.method === 'DELETE')
  ) {
    const id = decodeURIComponent(urlObj.pathname.slice('/api/connectors/'.length)).trim();
    if (!/^[a-z0-9-_]+$/i.test(id)) {
      sendJson(res, 400, { error: 'ID de conector inválido.' });
      return true;
    }
    const store = await loadConnectorsStore(repoRoot);
    await invalidateMcpSession(id);

    if (req.method === 'DELETE') {
      const meta = CATALOG_CONNECTORS.find((c) => c.id === id);
      if (meta) {
        store[id] = {
          id,
          name: meta.name,
          enabled: false,
          mode: meta.defaultMode,
          ...(meta.defaultMcpUrl
            ? { mcp: { transport: 'http', url: meta.defaultMcpUrl } }
            : {}),
          updatedAt: nowIso(),
        };
      } else {
        delete store[id];
      }
      await saveConnectorsStore(repoRoot, store);
      const status = await listPublicConnectorsStatus(repoRoot);
      sendJson(res, 200, { ok: true, connectors: status.connectors });
      return true;
    }

    const body = await readJsonBody(req);
    const current = getEffectiveConnectorEntry(id, store);
    store[id] = mergeConnectorUpdate(current, id, body);
    await saveConnectorsStore(repoRoot, store);
    const status = await listPublicConnectorsStatus(repoRoot);
    sendJson(res, 200, { ok: true, connectors: status.connectors });
    return true;
  }

  // ==========================================================================
  // 2-CONFIRMACIÓN VISUAL: POST /api/chat/confirm-action
  // ==========================================================================
  if (urlObj.pathname === '/api/chat/confirm-action' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const botSlug = typeof body.botSlug === 'string' ? body.botSlug.trim() : '';
    const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : '';
    const decision = body.decision === 'confirm' ? 'confirm' : 'cancel';
    const teamId = typeof body.teamId === 'string' ? body.teamId.trim() : '';

    if (!/^[a-z0-9-_]+$/i.test(botSlug) || !actionId) {
      sendJson(res, 400, { error: 'botSlug y actionId son obligatorios.' });
      return true;
    }

    const storedAction = await getPendingActionForBot(botsDir, botSlug, actionId);
    if (!storedAction) {
      sendJson(res, 404, { error: 'La acción pendiente ya no existe o expiró.' });
      return true;
    }
    if (storedAction.status !== 'pending') {
      sendJson(res, 400, { error: `Esta acción ya fue procesada (${storedAction.status}).` });
      return true;
    }

    const effectiveTeam = teamId || storedAction.teamId || '';
    const historyPath = effectiveTeam
      ? await resolveTeamHistoryPath(repoRoot, botsDir, effectiveTeam)
      : path.join(botsDir, botSlug, 'chat_history.json');
    const existingHistory = await readHistoryFile(historyPath);

    if (decision === 'cancel') {
      const updatedAction = await updatePendingActionStatus(
        botsDir,
        botSlug,
        actionId,
        'cancelled',
        'Cancelado por el usuario sin realizar cambios.'
      );
      const patchedHistory = existingHistory.map((m) =>
        m.pendingAction?.actionId === actionId && updatedAction
          ? { ...m, pendingAction: updatedAction }
          : m
      );
      await writeHistoryFile(historyPath, patchedHistory);
      await updateBotStatus(botsDir, botSlug, 'idle', 'Acción cancelada', 0);
      sendJson(res, 200, {
        ok: true,
        status: 'cancelled',
        pendingAction: updatedAction,
      });
      return true;
    }

    // Ejecutar acción aprobada por el usuario
    const { apiKey } = await getGeminiConfig(repoRoot, req);
    const suite = await buildTurnToolSuite({ repoRoot, botsDir, botSlug });
    const toolEntry = suite.toolsMap.get(storedAction.toolName);
    if (!toolEntry) {
      const failedAction = await updatePendingActionStatus(
        botsDir,
        botSlug,
        actionId,
        'failed',
        'El conector o herramienta ya no está habilitado.'
      );
      await updateBotStatus(botsDir, botSlug, 'idle', 'En espera de instrucciones', 0);
      sendJson(res, 400, {
        error: 'La herramienta asociada ya no está activa. Revisá Ajustes → Conectores.',
        pendingAction: failedAction,
      });
      return true;
    }

    const attachments: ChatAttachment[] = [];
    await updateBotStatus(
      botsDir,
      botSlug,
      'working',
      toolEntry.statusLabel(storedAction.args),
      65
    );

    let toolOutput: Record<string, unknown>;
    try {
      toolOutput = await toolEntry.execute(storedAction.args, {
        repoRoot,
        botsDir,
        botSlug,
        apiKey,
        currentTurnImages: [],
        onAttachment: (att) => attachments.push(att),
        onSuggestedConnector: () => undefined,
        onStatusUpdate: (lbl, prog) => updateBotStatus(botsDir, botSlug, 'working', lbl, prog),
        executeLegacyWorkspaceTool: (tName, tArgs) =>
          executeLegacyWorkspaceTool(repoRoot, botsDir, botSlug, tName, tArgs, attachments),
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Fallo al ejecutar la acción.';
      const failed = await updatePendingActionStatus(botsDir, botSlug, actionId, 'failed', errMsg);
      const patched = existingHistory.map((m) =>
        m.pendingAction?.actionId === actionId && failed ? { ...m, pendingAction: failed } : m
      );
      await writeHistoryFile(historyPath, patched);
      await updateBotStatus(botsDir, botSlug, 'idle', 'Listo para reintentar', 0);
      sendJson(res, 500, { error: errMsg, pendingAction: failed });
      return true;
    }

    const isSuccess = toolOutput.ok !== false;
    const resultUrl =
      typeof toolOutput.htmlLink === 'string' && toolOutput.htmlLink.trim()
        ? toolOutput.htmlLink.trim()
        : typeof toolOutput.url === 'string' && toolOutput.url.trim()
          ? toolOutput.url.trim()
          : undefined;

    const summaryText = isSuccess
      ? 'Confirmado y ejecutado correctamente.'
      : String(toolOutput.error ?? 'La acción devolvió una advertencia.');

    const updatedAction = await updatePendingActionStatus(
      botsDir,
      botSlug,
      actionId,
      isSuccess ? 'executed' : 'failed',
      summaryText,
      resultUrl
    );

    const nextHistory = existingHistory.map((m) => {
      if (m.pendingAction?.actionId !== actionId || !updatedAction) return m;
      const mergedAttachments =
        attachments.length > 0
          ? [...(m.attachments ?? []), ...attachments]
          : m.attachments;
      return {
        ...m,
        pendingAction: updatedAction,
        ...(mergedAttachments && mergedAttachments.length > 0
          ? { attachments: mergedAttachments }
          : {}),
      };
    });
    await writeHistoryFile(historyPath, nextHistory);

    await updateBotStatus(botsDir, botSlug, 'done', 'Acción confirmada y ejecutada', 100);
    setTimeout(() => {
      void updateBotStatus(botsDir, botSlug, 'idle', 'En espera de instrucciones', 0);
    }, 5000);

    sendJson(res, 200, {
      ok: true,
      status: updatedAction?.status ?? 'executed',
      pendingAction: updatedAction,
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    return true;
  }

  // 2b-bis. POST /api/voice/transcribe (Transcripción ultrarrápida de audio con Flash-Lite / Hydrogen)
  if (urlObj.pathname === '/api/voice/transcribe' && req.method === 'POST') {
    req.setTimeout(REQUEST_TIMEOUT_MS);
    res.setTimeout(REQUEST_TIMEOUT_MS);

    const cfg = await getGeminiConfig(repoRoot, req);
    if (!cfg.apiKey) {
      sendJson(res, 400, {
        ok: false,
        error: 'Configurá tu GEMINI_API_KEY para usar el dictado por voz con Gemini.',
      });
      return true;
    }

    const contentType = getHeaderString(req, 'content-type').toLowerCase();
    const isJsonPayload = contentType.includes('application/json');

    let audioBytes: Buffer;
    let rawMime = '';
    let contextHint = '';
    let durationSec = 0;

    if (isJsonPayload) {
      const body = await readJsonBody(req);
      const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const b64 = rawAudio.includes(',') ? rawAudio.slice(rawAudio.indexOf(',') + 1) : rawAudio;
      if (!b64) {
        sendJson(res, 400, { ok: false, error: 'No se recibió audio para transcribir.' });
        return true;
      }
      audioBytes = Buffer.from(b64, 'base64');
      rawMime = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase().trim() : '';
      contextHint =
        typeof body.contextHint === 'string' ? body.contextHint.trim().slice(0, 240) : '';
      durationSec =
        typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
          ? Math.max(0, body.durationSec)
          : 0;
    } else {
      audioBytes = await readRawBody(req, MAX_AUDIO_BODY_BYTES);
      rawMime = (getHeaderString(req, 'x-voice-mime-type') || contentType).toLowerCase().trim();
      const rawHintHeader = getHeaderString(req, 'x-voice-context-hint');
      if (rawHintHeader) {
        try {
          contextHint = decodeURIComponent(rawHintHeader).trim().slice(0, 240);
        } catch {
          contextHint = rawHintHeader.trim().slice(0, 240);
        }
      }
      const parsedDur = Number(getHeaderString(req, 'x-voice-duration-sec'));
      durationSec = Number.isFinite(parsedDur) && parsedDur > 0 ? parsedDur : 0;
    }

    if (audioBytes.length < 120) {
      sendJson(res, 200, { ok: true, text: '', modelUsed: DEFAULT_MODEL });
      return true;
    }
    if (audioBytes.length > MAX_AUDIO_BODY_BYTES) {
      sendJson(res, 413, { ok: false, error: 'El audio supera el límite de 50 MB.' });
      return true;
    }

    const baseMime = rawMime.split(';')[0]?.trim() || 'audio/webm';
    const ALLOWED_AUDIO_MIMES: Record<string, string> = {
      'audio/webm': 'audio/webm',
      'audio/ogg': 'audio/ogg',
      'audio/mp4': 'audio/mp4',
      'audio/x-m4a': 'audio/mp4',
      'audio/m4a': 'audio/mp4',
      'audio/wav': 'audio/wav',
      'audio/wave': 'audio/wav',
      'audio/mpeg': 'audio/mpeg',
      'audio/mp3': 'audio/mpeg',
    };
    const mimeType = ALLOWED_AUDIO_MIMES[baseMime] ?? 'audio/webm';

    const systemInstruction =
      'Transcribí literalmente el audio en español con puntuación natural y sin agregar comentarios, saludos ni explicaciones. Devolvé únicamente el texto transcripto.';
    const userPrompt = contextHint
      ? `Transcribí este audio literalmente. Contexto breve: ${contextHint}`
      : 'Transcribí este audio literalmente.';

    const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
    const useFilesApi =
      (durationSec > 90 && audioBytes.length > 3 * 1024 * 1024) ||
      audioBytes.length > 8 * 1024 * 1024;
    let uploadedFileName: string | null = null;

    try {
      let audioPart: Part;
      if (useFilesApi) {
        const blob = new Blob([new Uint8Array(audioBytes)], { type: mimeType });
        const uploaded = await ai.files.upload({
          file: blob,
          config: { mimeType },
        });
        uploadedFileName = uploaded.name ?? null;
        if (!uploaded.uri) {
          throw new Error('No se obtuvo URI al subir el audio a Gemini Files API.');
        }
        audioPart = {
          fileData: {
            fileUri: uploaded.uri,
            mimeType: uploaded.mimeType ?? mimeType,
          },
        };
      } else {
        audioPart = {
          inlineData: {
            mimeType,
            data: audioBytes.toString('base64'),
          },
        };
      }

      const result = await generateWithFallback(
        ai,
        DEFAULT_MODEL,
        [
          {
            role: 'user',
            parts: [{ text: userPrompt }, audioPart],
          },
        ],
        {
          systemInstruction,
          temperature: 0.1,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        }
      );

      let text = (result.response.text ?? '').trim();
      text = text
        .replace(/^["'«]+|["'»]+$/g, '')
        .replace(/^(?:transcripci[oó]n|texto)\s*:\s*/i, '')
        .trim();
      if (/^(?:\(silencio\)|\[silencio\]|silencio|ninguno|sin voz)$/i.test(text)) {
        text = '';
      }

      sendJson(res, 200, {
        ok: true,
        text,
        modelUsed: result.usedModel,
        transport: useFilesApi ? 'files_api' : 'inline',
      });
    } catch (err) {
      const msg = extractApiErrorMessage(err);
      const lower = msg.toLowerCase();
      const status =
        lower.includes('429') || lower.includes('quota')
          ? 429
          : lower.includes('403') || lower.includes('permission') || lower.includes('billing')
            ? 403
            : lower.includes('503') || lower.includes('unavailable') || lower.includes('overloaded')
              ? 503
              : 502;
      sendJson(res, status, {
        ok: false,
        error: formatFriendlyGeminiError(err),
      });
    } finally {
      if (uploadedFileName) {
        ai.files.delete({ name: uploadedFileName }).catch(() => undefined);
      }
    }
    return true;
  }

  // 2c. GET / POST / DELETE /api/teams (Equipos dinámicos)
  if (urlObj.pathname === '/api/teams' && req.method === 'GET') {
    const teams = await loadTeams(repoRoot);
    sendJson(res, 200, { teams });
    return true;
  }

  if (urlObj.pathname === '/api/teams' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const rawMembers = Array.isArray(body.memberSlugs) ? body.memberSlugs : [];
    const memberSlugs = Array.from(
      new Set(
        rawMembers
          .filter((s): s is string => typeof s === 'string' && /^[a-z0-9-_]+$/i.test(s.trim()))
          .map((s) => s.trim())
      )
    );
    if (memberSlugs.length < 2) {
      sendJson(res, 400, { error: 'Seleccioná al menos 2 bots para crear un equipo.' });
      return true;
    }

    const memberNames = await Promise.all(
      memberSlugs.map((slug) => readBotDisplayName(botsDir, slug))
    );
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const name = rawName || memberNames.join(' + ');
    const routingRule =
      typeof body.routingRule === 'string' && body.routingRule.trim()
        ? body.routingRule.trim()
        : undefined;

    const existingTeams = await loadTeams(repoRoot);
    let teamId = slugifyTeamId(name);
    let suffix = 2;
    while (existingTeams.some((t) => t.id === teamId)) {
      teamId = `${slugifyTeamId(name)}-${suffix}`;
      suffix += 1;
    }

    const newTeam: StoredTeamConfig = {
      id: teamId,
      name,
      memberSlugs,
      ...(routingRule ? { routingRule } : {}),
      createdAt: nowIso(),
    };

    const nextTeams = [...existingTeams, newTeam];
    await saveTeams(repoRoot, nextTeams);
    await fs.mkdir(path.join(repoRoot, 'teams', teamId), { recursive: true });

    sendJson(res, 201, { ok: true, team: newTeam, teams: nextTeams });
    return true;
  }

  if (urlObj.pathname.startsWith('/api/teams/') && req.method === 'PUT') {
    const teamId = decodeURIComponent(urlObj.pathname.replace('/api/teams/', '')).trim();
    if (!/^[a-z0-9-_]+$/i.test(teamId)) {
      sendJson(res, 400, { error: 'Identificador de equipo inválido.' });
      return true;
    }
    const existingTeams = await loadTeams(repoRoot);
    const current = existingTeams.find((t) => t.id === teamId);
    if (!current) {
      sendJson(res, 404, { error: 'Equipo no encontrado.' });
      return true;
    }
    const body = await readJsonBody(req);
    const rawMembers = Array.isArray(body.memberSlugs) ? body.memberSlugs : current.memberSlugs;
    const memberSlugs = Array.from(
      new Set(
        rawMembers
          .filter((s): s is string => typeof s === 'string' && /^[a-z0-9-_]+$/i.test(s.trim()))
          .map((s) => s.trim())
      )
    );
    const validMembers: string[] = [];
    for (const slug of memberSlugs) {
      const dir = path.resolve(botsDir, slug);
      if (!isInsideDir(botsDir, dir)) continue;
      try {
        await fs.access(dir);
        validMembers.push(slug);
      } catch {
        // Bot inexistente: se ignora
      }
    }
    if (validMembers.length < 2) {
      sendJson(res, 400, { error: 'Un equipo necesita al menos 2 bots existentes.' });
      return true;
    }
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const memberNames = await Promise.all(validMembers.map((s) => readBotDisplayName(botsDir, s)));
    const routingRule =
      typeof body.routingRule === 'string' ? body.routingRule.trim() : current.routingRule ?? '';
    const updated: StoredTeamConfig = {
      ...current,
      name: (rawName || memberNames.join(' + ')).slice(0, 80),
      memberSlugs: validMembers,
      ...(routingRule ? { routingRule } : {}),
    };
    if (!routingRule) delete updated.routingRule;
    const nextTeams = existingTeams.map((t) => (t.id === teamId ? updated : t));
    await saveTeams(repoRoot, nextTeams);
    sendJson(res, 200, { ok: true, team: updated, teams: nextTeams });
    return true;
  }

  if (urlObj.pathname.startsWith('/api/teams/') && req.method === 'DELETE') {
    const teamId = decodeURIComponent(urlObj.pathname.replace('/api/teams/', '')).trim();
    if (!/^[a-z0-9-_]+$/i.test(teamId) || teamId === DEFAULT_TEAM_ID) {
      sendJson(res, 400, { error: 'No se puede eliminar este equipo.' });
      return true;
    }
    const existingTeams = await loadTeams(repoRoot);
    const nextTeams = existingTeams.filter((t) => t.id !== teamId);
    await saveTeams(repoRoot, nextTeams);
    const teamFolder = path.resolve(repoRoot, 'teams', teamId);
    if (isInsideDir(path.join(repoRoot, 'teams'), teamFolder)) {
      await fs.rm(teamFolder, { recursive: true, force: true }).catch(() => undefined);
    }
    sendJson(res, 200, { ok: true, teams: nextTeams });
    return true;
  }

  // 3a. Multi-Hilo por Kubi / Equipo: GET /api/chat/threads, POST /api/chat/threads/new, POST /api/chat/threads/load, DELETE /api/chat/threads/:threadId
  if (
    urlObj.pathname === '/api/chat/threads' ||
    urlObj.pathname === '/api/chat/threads/new' ||
    urlObj.pathname === '/api/chat/threads/load' ||
    urlObj.pathname.startsWith('/api/chat/threads/')
  ) {
    const resolveTargetHistoryPath = async (
      params: { bot?: string; teamId?: string; mode?: string }
    ): Promise<string | null> => {
      const tId = (params.teamId ?? '').trim();
      const bSlug = (params.bot ?? '').trim();
      const md = (params.mode ?? '').trim();
      if (tId && /^[a-z0-9-_]+$/i.test(tId)) {
        return resolveTeamHistoryPath(repoRoot, botsDir, tId);
      }
      if (md === 'team') {
        return resolveTeamHistoryPath(repoRoot, botsDir, DEFAULT_TEAM_ID);
      }
      if (bSlug && /^[a-z0-9-_]+$/i.test(bSlug)) {
        return path.join(botsDir, bSlug, 'chat_history.json');
      }
      return null;
    };

    if (urlObj.pathname === '/api/chat/threads' && req.method === 'GET') {
      const historyPath = await resolveTargetHistoryPath({
        bot: urlObj.searchParams.get('bot') ?? '',
        teamId: urlObj.searchParams.get('teamId') ?? '',
        mode: urlObj.searchParams.get('mode') ?? '',
      });
      if (!historyPath) {
        sendJson(res, 400, { error: 'Parámetro bot, teamId o mode=team requerido.' });
        return true;
      }
      const threads = await readThreadsFile(deriveThreadsPathFromHistory(historyPath));
      sendJson(res, 200, { threads: threads.map(summarizeThread) });
      return true;
    }

    if (urlObj.pathname === '/api/chat/threads/new' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const historyPath = await resolveTargetHistoryPath({
        bot: typeof body.bot === 'string' ? body.bot : '',
        teamId: typeof body.teamId === 'string' ? body.teamId : '',
        mode: typeof body.mode === 'string' ? body.mode : '',
      });
      if (!historyPath) {
        sendJson(res, 400, { error: 'Parámetro bot o teamId requerido.' });
        return true;
      }
      const currentMessages = await readHistoryFile(historyPath);
      const { archivedThread, threads } = await archiveMessagesToThreads(
        historyPath,
        currentMessages
      );
      await writeHistoryFile(historyPath, []);
      if (body.teamId === DEFAULT_TEAM_ID || body.mode === 'team') {
        const legacyPath = path.join(botsDir, 'team_chat_history.json');
        await writeHistoryFile(legacyPath, []).catch(() => undefined);
      }
      sendJson(res, 200, {
        ok: true,
        archivedThread: archivedThread ? summarizeThread(archivedThread) : null,
        threads: threads.map(summarizeThread),
      });
      return true;
    }

    if (urlObj.pathname === '/api/chat/threads/load' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const threadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
      const historyPath = await resolveTargetHistoryPath({
        bot: typeof body.bot === 'string' ? body.bot : '',
        teamId: typeof body.teamId === 'string' ? body.teamId : '',
        mode: typeof body.mode === 'string' ? body.mode : '',
      });
      if (!historyPath || !threadId) {
        sendJson(res, 400, { error: 'Se requieren threadId y bot/teamId.' });
        return true;
      }
      const threadsPath = deriveThreadsPathFromHistory(historyPath);
      const threads = await readThreadsFile(threadsPath);
      const targetIdx = threads.findIndex((t) => t.id === threadId);
      if (targetIdx === -1) {
        sendJson(res, 404, { error: 'Hilo no encontrado.' });
        return true;
      }
      const targetThread = threads[targetIdx];
      const remainingThreads = threads.filter((t) => t.id !== threadId);

      // Archivar el hilo actual antes de reemplazarlo para evitar cualquier pérdida accidental
      const currentMessages = await readHistoryFile(historyPath);
      if (currentMessages.length > 0) {
        const { title, preview } = buildThreadTitleFromMessages(currentMessages);
        remainingThreads.unshift({
          id: `thr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title,
          preview,
          messageCount: currentMessages.length,
          createdAt: currentMessages[0]?.timestamp || nowIso(),
          updatedAt: currentMessages[currentMessages.length - 1]?.timestamp || nowIso(),
          messages: currentMessages.slice(-60),
        });
      }

      await writeThreadsFile(threadsPath, remainingThreads);
      await writeHistoryFile(historyPath, targetThread.messages);
      const savedThreads = await readThreadsFile(threadsPath);
      sendJson(res, 200, {
        ok: true,
        messages: targetThread.messages,
        threads: savedThreads.map(summarizeThread),
      });
      return true;
    }

    if (urlObj.pathname.startsWith('/api/chat/threads/') && req.method === 'DELETE') {
      const threadId = decodeURIComponent(
        urlObj.pathname.replace('/api/chat/threads/', '')
      ).trim();
      const historyPath = await resolveTargetHistoryPath({
        bot: urlObj.searchParams.get('bot') ?? '',
        teamId: urlObj.searchParams.get('teamId') ?? '',
        mode: urlObj.searchParams.get('mode') ?? '',
      });
      if (!historyPath || !threadId) {
        sendJson(res, 400, { error: 'Se requieren threadId y bot/teamId.' });
        return true;
      }
      const threadsPath = deriveThreadsPathFromHistory(historyPath);
      const threads = await readThreadsFile(threadsPath);
      const nextThreads = threads.filter((t) => t.id !== threadId);
      await writeThreadsFile(threadsPath, nextThreads);
      sendJson(res, 200, {
        ok: true,
        deletedId: threadId,
        threads: nextThreads.map(summarizeThread),
      });
      return true;
    }
  }

  // 3. GET / DELETE /api/chat/history
  if (urlObj.pathname === '/api/chat/history') {
    const mode = urlObj.searchParams.get('mode');
    const teamId = urlObj.searchParams.get('teamId') ?? '';
    const bot = urlObj.searchParams.get('bot') ?? '';
    let historyPath = '';

    if (teamId && /^[a-z0-9-_]+$/i.test(teamId)) {
      historyPath = await resolveTeamHistoryPath(repoRoot, botsDir, teamId);
    } else if (mode === 'team') {
      historyPath = await resolveTeamHistoryPath(repoRoot, botsDir, DEFAULT_TEAM_ID);
    } else if (/^[a-z0-9-_]+$/i.test(bot)) {
      historyPath = path.join(botsDir, bot, 'chat_history.json');
    } else {
      sendJson(res, 400, { error: 'Parámetro bot, teamId o mode=team requerido.' });
      return true;
    }

    if (req.method === 'GET') {
      const messages = await readHistoryFile(historyPath);
      sendJson(res, 200, { messages });
      return true;
    }
    if (req.method === 'DELETE') {
      await writeHistoryFile(historyPath, []);
      if (teamId === DEFAULT_TEAM_ID || mode === 'team') {
        const legacyPath = path.join(botsDir, 'team_chat_history.json');
        await writeHistoryFile(legacyPath, []).catch(() => undefined);
      }
      sendJson(res, 200, { ok: true, cleared: true });
      return true;
    }
  }

  // 3b. DELETE /api/chat/:botSlug (Borrado real de chat 1 a 1 en disco)
  if (
    urlObj.pathname.startsWith('/api/chat/') &&
    urlObj.pathname !== '/api/chat/history' &&
    urlObj.pathname !== '/api/chat/team' &&
    urlObj.pathname !== '/api/chat/confirm-action' &&
    req.method === 'DELETE'
  ) {
    const botSlug = decodeURIComponent(urlObj.pathname.replace('/api/chat/', '')).trim();
    if (!/^[a-z0-9-_]+$/i.test(botSlug)) {
      sendJson(res, 400, { error: 'Identificador de bot inválido.' });
      return true;
    }
    const historyPath = path.resolve(botsDir, botSlug, 'chat_history.json');
    if (!isInsideDir(botsDir, historyPath)) {
      sendJson(res, 403, { error: 'Ruta fuera de bots/' });
      return true;
    }
    await writeHistoryFile(historyPath, []);
    sendJson(res, 200, { ok: true, cleared: true, botSlug });
    return true;
  }

  // 3c. DELETE /api/team-chat/:teamId
  if (urlObj.pathname.startsWith('/api/team-chat/') && req.method === 'DELETE') {
    const teamId = decodeURIComponent(urlObj.pathname.replace('/api/team-chat/', '')).trim();
    if (!/^[a-z0-9-_]+$/i.test(teamId)) {
      sendJson(res, 400, { error: 'Identificador de equipo inválido.' });
      return true;
    }
    const historyPath = await resolveTeamHistoryPath(repoRoot, botsDir, teamId);
    await writeHistoryFile(historyPath, []);
    if (teamId === DEFAULT_TEAM_ID) {
      const legacyPath = path.join(botsDir, 'team_chat_history.json');
      await writeHistoryFile(legacyPath, []).catch(() => undefined);
    }
    sendJson(res, 200, { ok: true, cleared: true, teamId });
    return true;
  }

  // 4. POST /api/chat (1 a 1 con soporte SSE streaming en vivo + fallback JSON)
  if (urlObj.pathname === '/api/chat' && req.method === 'POST') {
    req.setTimeout(REQUEST_TIMEOUT_MS);
    res.setTimeout(REQUEST_TIMEOUT_MS);

    const body = await readJsonBody(req);
    const botSlug = typeof body.botSlug === 'string' ? body.botSlug.trim() : '';
    const hasUploads = Array.isArray(body.uploads) && body.uploads.length > 0;
    const message =
      (typeof body.message === 'string' ? body.message.trim() : '') ||
      (hasUploads ? 'Analizá el archivo adjunto.' : '');
    const wantsStream =
      body.stream === true ||
      getHeaderString(req, 'accept').toLowerCase().includes('text/event-stream');

    if (!/^[a-z0-9-_]+$/i.test(botSlug) || !message) {
      sendJson(res, 400, { error: 'botSlug y message son obligatorios.' });
      return true;
    }
    const botDirAbs = path.resolve(botsDir, botSlug);
    if (!isInsideDir(botsDir, botDirAbs)) {
      sendJson(res, 403, { error: 'Ruta fuera de bots/' });
      return true;
    }

    const prepared = await prepareUploads(
      body.uploads,
      path.join(botDirAbs, 'workspace', '_adjuntos'),
      repoRoot,
      req
    );

    const historyPath = path.join(botsDir, botSlug, 'chat_history.json');
    const existingHistory = await readHistoryFile(historyPath);

    await appendPipelineEvent(botsDir, {
      type: 'message',
      from: 'usuario',
      to: botSlug,
      text: message.length > 120 ? `${message.slice(0, 118)}…` : message,
    });

    if (wantsStream) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const writeSse = (event: string, payload: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      const keepAliveTimer = setInterval(() => {
        if (res.writableEnded || res.destroyed) return;
        res.write(': keepalive\n\n');
      }, 15_000);

      try {
        const result = await runBotTurn({
          repoRoot,
          botsDir,
          botSlug,
          userMessage: message,
          history: existingHistory,
          extraParts: prepared.parts,
          currentTurnImages: prepared.imageInputs,
          req,
          onDelta: (text) => writeSse('delta', { text }),
          onStatus: (label, progress) => writeSse('status', { label, progress }),
        });

        const userEntry: StoredChatMessage = {
          id: `msg-${Date.now()}-u`,
          role: 'user',
          text: message,
          ...(prepared.meta.length > 0 ? { uploads: prepared.meta } : {}),
          timestamp: nowIso(),
        };
        const botEntry: StoredChatMessage = {
          id: `msg-${Date.now()}-b`,
          role: 'assistant',
          botSlug,
          botName: result.botName,
          modelUsed: result.usedModel,
          routingMode: result.routingMode,
          text: result.reply,
          attachments: result.attachments,
          toolsUsed: result.toolsUsed,
          ...(result.citations.length > 0 ? { citations: result.citations } : {}),
          ...(result.pendingAction ? { pendingAction: result.pendingAction } : {}),
          ...(result.suggestedConnector ? { suggestedConnector: result.suggestedConnector } : {}),
          timestamp: nowIso(),
        };

        let historyToSave = existingHistory;
        let supersededActionIds: string[] = [];
        if (result.pendingAction) {
          await supersedePendingActionsForBot(botsDir, botSlug, result.pendingAction.actionId);
          const sup = markHistoryPendingActionsSuperseded(
            existingHistory,
            result.pendingAction.actionId
          );
          historyToSave = sup.updatedHistory;
          supersededActionIds = sup.supersededIds;
        }

        await writeHistoryFile(historyPath, [...historyToSave, userEntry, botEntry]);

        writeSse('done', {
          reply: result.reply,
          botName: result.botName,
          modelUsed: result.usedModel,
          routingMode: result.routingMode,
          attachments: result.attachments,
          toolsUsed: result.toolsUsed,
          citations: result.citations,
          pendingAction: result.pendingAction,
          supersededActionIds,
          suggestedConnector: result.suggestedConnector,
          message: botEntry,
          userMessage: userEntry,
        });
      } catch (err) {
        writeSse('error', {
          error: formatFriendlyGeminiError(err),
        });
      } finally {
        clearInterval(keepAliveTimer);
        if (!res.writableEnded) res.end();
      }
      return true;
    }

    const result = await runBotTurn({
      repoRoot,
      botsDir,
      botSlug,
      userMessage: message,
      history: existingHistory,
      extraParts: prepared.parts,
      currentTurnImages: prepared.imageInputs,
      req,
    });

    const userEntry: StoredChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      text: message,
      ...(prepared.meta.length > 0 ? { uploads: prepared.meta } : {}),
      timestamp: nowIso(),
    };
    const botEntry: StoredChatMessage = {
      id: `msg-${Date.now()}-b`,
      role: 'assistant',
      botSlug,
      botName: result.botName,
      modelUsed: result.usedModel,
      routingMode: result.routingMode,
      text: result.reply,
      attachments: result.attachments,
      toolsUsed: result.toolsUsed,
      ...(result.citations.length > 0 ? { citations: result.citations } : {}),
      ...(result.pendingAction ? { pendingAction: result.pendingAction } : {}),
      ...(result.suggestedConnector ? { suggestedConnector: result.suggestedConnector } : {}),
      timestamp: nowIso(),
    };

    let historyToSave = existingHistory;
    let supersededActionIds: string[] = [];
    if (result.pendingAction) {
      await supersedePendingActionsForBot(botsDir, botSlug, result.pendingAction.actionId);
      const sup = markHistoryPendingActionsSuperseded(
        existingHistory,
        result.pendingAction.actionId
      );
      historyToSave = sup.updatedHistory;
      supersededActionIds = sup.supersededIds;
    }

    await writeHistoryFile(historyPath, [...historyToSave, userEntry, botEntry]);

    sendJson(res, 200, {
      reply: result.reply,
      botName: result.botName,
      modelUsed: result.usedModel,
      routingMode: result.routingMode,
      attachments: result.attachments,
      toolsUsed: result.toolsUsed,
      citations: result.citations,
      pendingAction: result.pendingAction,
      supersededActionIds,
      suggestedConnector: result.suggestedConnector,
      message: botEntry,
      userMessage: userEntry,
    });
    return true;
  }

  // 5. POST /api/team-chat y alias POST /api/chat/team
  if (
    (urlObj.pathname === '/api/team-chat' || urlObj.pathname === '/api/chat/team') &&
    req.method === 'POST'
  ) {
    const body = await readJsonBody(req);
    const hasUploads = Array.isArray(body.uploads) && body.uploads.length > 0;
    const message =
      (typeof body.message === 'string' ? body.message.trim() : '') ||
      (hasUploads ? 'Analicen el archivo adjunto.' : '');
    const requestedTeamId =
      typeof body.teamId === 'string' && /^[a-z0-9-_]+$/i.test(body.teamId.trim())
        ? body.teamId.trim()
        : DEFAULT_TEAM_ID;

    if (!message) {
      sendJson(res, 400, { error: 'message es obligatorio.' });
      return true;
    }

    const teams = await loadTeams(repoRoot);
    const team = teams.find((t) => t.id === requestedTeamId) ?? teams[0];
    const effectiveTeamId = team?.id ?? DEFAULT_TEAM_ID;
    const memberSlugs = team?.memberSlugs?.length ? team.memberSlugs : ['raul', 'jose'];
    const historyPath = await resolveTeamHistoryPath(repoRoot, botsDir, effectiveTeamId);
    const existingHistory = await readHistoryFile(historyPath);
    const teamsRoot = path.join(repoRoot, 'teams');
    const uploadDir = path.resolve(
      teamsRoot,
      effectiveTeamId.replace(/[^a-z0-9-_]/gi, ''),
      '_adjuntos'
    );
    if (!isInsideDir(teamsRoot, uploadDir)) {
      sendJson(res, 403, { error: 'Ruta fuera de teams/' });
      return true;
    }
    const prepared = await prepareUploads(body.uploads, uploadDir, repoRoot, req);
    const extraParts = prepared.parts;

    const userEntry: StoredChatMessage = {
      id: `team-${Date.now()}-u`,
      role: 'user',
      text: message,
      ...(prepared.meta.length > 0 ? { uploads: prepared.meta } : {}),
      timestamp: nowIso(),
    };

    const newBotEntries: StoredChatMessage[] = [];
    const isClassicRaulJose =
      team?.id === DEFAULT_TEAM_ID &&
      memberSlugs.length === 2 &&
      memberSlugs.includes('raul') &&
      memberSlugs.includes('jose');

    if (isClassicRaulJose) {
      const mentionsRaul = /@?ra[uú]l/i.test(message);
      const mentionsJose = /@?jos[eé]/i.test(message);
      const onlyRaul =
        mentionsRaul && !mentionsJose && !/invert|cartera|2027|cedear|mep|lecap/i.test(message);
      const onlyJose =
        mentionsJose && !mentionsRaul && !/excel|sueldo|gasto|planilla/i.test(message);

      if (!onlyJose) {
        await appendPipelineEvent(botsDir, {
          type: 'message',
          from: 'usuario',
          to: 'raul',
          text: message.length > 120 ? `${message.slice(0, 118)}…` : message,
        });

        const raulResult = await runBotTurn({
          repoRoot,
          botsDir,
          botSlug: 'raul',
          userMessage: onlyRaul
            ? message
            : `${message}\n\n[Nota de coordinación: si generás el Excel con generar_excel_gastos, pasá notify_to="jose" para transferírselo en vivo a José.]`,
          history: existingHistory,
          defaultNotifyTo: onlyRaul ? undefined : 'jose',
          extraParts,
          currentTurnImages: prepared.imageInputs,
          teamId: effectiveTeamId,
          req,
        });

        newBotEntries.push({
          id: `team-${Date.now()}-raul`,
          role: 'assistant',
          botSlug: 'raul',
          botName: raulResult.botName,
          modelUsed: raulResult.usedModel,
          routingMode: raulResult.routingMode,
          text: raulResult.reply,
          attachments: raulResult.attachments,
          toolsUsed: raulResult.toolsUsed,
          ...(raulResult.citations.length > 0 ? { citations: raulResult.citations } : {}),
          ...(raulResult.pendingAction ? { pendingAction: raulResult.pendingAction } : {}),
          ...(raulResult.suggestedConnector
            ? { suggestedConnector: raulResult.suggestedConnector }
            : {}),
          timestamp: nowIso(),
        });
      }

      if (!onlyRaul) {
        const raulContext =
          newBotEntries.length > 0
            ? `\n\n[Raúl acaba de responder al usuario:\n${newBotEntries[0].text}\nAhora te toca a vos, José: llamá a leer_balance_raul para tomar los números exactos del sobrante mensual, armá las 3 carteras rumbo a 2027 y guardá el informe con guardar_plan_inversion.]`
            : '\n\n[Llamá a leer_balance_raul si necesitás el último balance guardado.]';

        const joseResult = await runBotTurn({
          repoRoot,
          botsDir,
          botSlug: 'jose',
          userMessage: `${message}${raulContext}`,
          history: [...existingHistory, ...newBotEntries],
          extraParts,
          currentTurnImages: prepared.imageInputs,
          teamId: effectiveTeamId,
          req,
        });

        newBotEntries.push({
          id: `team-${Date.now()}-jose`,
          role: 'assistant',
          botSlug: 'jose',
          botName: joseResult.botName,
          modelUsed: joseResult.usedModel,
          routingMode: joseResult.routingMode,
          text: joseResult.reply,
          attachments: joseResult.attachments,
          toolsUsed: joseResult.toolsUsed,
          ...(joseResult.citations.length > 0 ? { citations: joseResult.citations } : {}),
          ...(joseResult.pendingAction ? { pendingAction: joseResult.pendingAction } : {}),
          ...(joseResult.suggestedConnector
            ? { suggestedConnector: joseResult.suggestedConnector }
            : {}),
          timestamp: nowIso(),
        });
      }
    } else {
      const memberMeta = await Promise.all(
        memberSlugs.map(async (slug) => ({
          slug,
          name: await readBotDisplayName(botsDir, slug),
        }))
      );
      const normalizeMention = (s: string) =>
        s
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
      const normMessage = normalizeMention(message);
      const mentionedMembers = memberMeta.filter((m) => {
        const normName = normalizeMention(m.name);
        const normSlug = normalizeMention(m.slug);
        const firstWord = normName.split(/\s+/)[0] || normName;
        const patterns = Array.from(new Set([normName, normSlug, firstWord])).filter(Boolean);
        return patterns.some((p) => {
          const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`(?:^|\\s)@${escaped}(?=$|[\\s,.;:!?])`, 'i').test(normMessage);
        });
      });
      const activeMembers = mentionedMembers.length > 0 ? mentionedMembers : memberMeta;
      const rosterText = memberMeta.map((m) => `${m.name} (@${m.slug})`).join(', ');
      const routingNote = team?.routingRule
        ? `\nRegla de reparto del equipo: ${team.routingRule}`
        : '';

      for (let i = 0; i < activeMembers.length; i += 1) {
        const member = activeMembers[i];
        const prevActor = i === 0 ? 'usuario' : activeMembers[i - 1].slug;
        const nextMember = activeMembers[i + 1];

        await appendPipelineEvent(botsDir, {
          type: 'message',
          from: prevActor,
          to: member.slug,
          text:
            i === 0
              ? message.length > 120
                ? `${message.slice(0, 118)}…`
                : message
              : `Contexto transferido en equipo "${team?.name ?? effectiveTeamId}" para continuar la tarea.`,
        });

        const priorContributions =
          newBotEntries.length > 0
            ? `\n\n[Aportes previos de tus compañeros de equipo en este mismo turno:\n${newBotEntries
                .map((e) => `--- ${e.botName ?? e.botSlug} ---\n${e.text}`)
                .join('\n\n')}\n]`
            : '';

        const handoffInstruction = nextMember
          ? `\nEstás trabajando en el equipo "${team?.name ?? effectiveTeamId}" junto a: ${rosterText}.${routingNote}\nEnfocate en tu parte de la especialidad y dejá contexto claro para que ${nextMember.name} continúe a continuación.`
          : `\nEstás trabajando en el equipo "${team?.name ?? effectiveTeamId}" junto a: ${rosterText}.${routingNote}\nIntegrá tu aporte con lo que respondieron tus compañeros arriba sin repetir lo que ya dijeron, entregando valor concreto desde tu especialidad.`;

        const turnResult = await runBotTurn({
          repoRoot,
          botsDir,
          botSlug: member.slug,
          userMessage: `${message}${priorContributions}\n${handoffInstruction}`,
          history: [...existingHistory, ...newBotEntries],
          extraParts,
          currentTurnImages: prepared.imageInputs,
          defaultNotifyTo: nextMember?.slug,
          teamId: effectiveTeamId,
          req,
        });

        newBotEntries.push({
          id: `team-${Date.now()}-${member.slug}-${i}`,
          role: 'assistant',
          botSlug: member.slug,
          botName: turnResult.botName,
          modelUsed: turnResult.usedModel,
          routingMode: turnResult.routingMode,
          text: turnResult.reply,
          attachments: turnResult.attachments,
          toolsUsed: turnResult.toolsUsed,
          ...(turnResult.citations.length > 0 ? { citations: turnResult.citations } : {}),
          ...(turnResult.pendingAction ? { pendingAction: turnResult.pendingAction } : {}),
          ...(turnResult.suggestedConnector
            ? { suggestedConnector: turnResult.suggestedConnector }
            : {}),
          timestamp: nowIso(),
        });

        // Si un integrante frenó pidiendo confirmación visual al usuario, pausar el turno del equipo
        if (turnResult.pendingAction) {
          break;
        }
      }
    }

    let teamHistoryToSave = existingHistory;
    let supersededActionIds: string[] = [];
    const newestTeamAction = [...newBotEntries].reverse().find((e) => e.pendingAction)?.pendingAction;
    if (newestTeamAction) {
      await supersedePendingActionsForBot(
        botsDir,
        newestTeamAction.botSlug,
        newestTeamAction.actionId
      );
      const sup = markHistoryPendingActionsSuperseded(
        existingHistory,
        newestTeamAction.actionId
      );
      teamHistoryToSave = sup.updatedHistory;
      supersededActionIds = sup.supersededIds;
    }

    await writeHistoryFile(historyPath, [...teamHistoryToSave, userEntry, ...newBotEntries]);
    sendJson(res, 200, {
      messages: newBotEntries,
      userMessage: userEntry,
      supersededActionIds,
      teamId: effectiveTeamId,
    });
    return true;
  }

  // 6. GET /api/files/:botSlug/:filename (descarga directa o vista inline para imágenes)
  if (urlObj.pathname.startsWith('/api/files/') && req.method === 'GET') {
    const parts = urlObj.pathname.replace('/api/files/', '').split('/').filter(Boolean);
    if (parts.length !== 2) {
      sendJson(res, 400, { error: 'Ruta de archivo inválida.' });
      return true;
    }
    const botSlug = decodeURIComponent(parts[0]);
    const fileName = decodeURIComponent(parts[1]);
    if (
      !/^[a-z0-9-_]+$/i.test(botSlug) ||
      fileName.includes('..') ||
      fileName.includes('/') ||
      fileName.includes('\\')
    ) {
      sendJson(res, 403, { error: 'Acceso denegado.' });
      return true;
    }

    const wsDir = path.resolve(botsDir, botSlug, 'workspace');
    const filePath = path.resolve(wsDir, fileName);
    if (!isInsideDir(wsDir, filePath)) {
      sendJson(res, 403, { error: 'Ruta fuera del workspace.' });
      return true;
    }

    const bytes = await fs.readFile(filePath);
    const ext = path.extname(fileName);
    const inline = urlObj.searchParams.get('inline') === '1';
    res.statusCode = 200;
    res.setHeader('Content-Type', contentTypeForExt(ext));
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      buildContentDisposition(inline, fileName)
    );
    res.end(bytes);
    return true;
  }

  return false;
}
