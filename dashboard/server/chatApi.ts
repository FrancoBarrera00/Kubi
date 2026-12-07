import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';

const execFileAsync = promisify(execFile);

export const DEFAULT_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODELS = ['gemini-3.8-flash'];

function normalizeModel(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  return trimmed || DEFAULT_MODEL;
}

function extractApiErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message || 'Error desconocido en Gemini API';
    // Intentar extraer mensaje limpio si viene embebido como JSON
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
    msg.includes('not supported for generatecontent') ||
    msg.includes('model_not_found')
  );
}

export async function generateWithFallback(
  ai: GoogleGenAI,
  requestedModel: string,
  contents: Content[] | string,
  config: Record<string, unknown>
): Promise<{ response: GenerateContentResponse; usedModel: string }> {
  const candidates = Array.from(
    new Set([normalizeModel(requestedModel), ...FALLBACK_MODELS])
  );

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });
      return { response, usedModel: model };
    } catch (err) {
      lastError = err;
      if (isModelUnavailableError(err) && i < candidates.length - 1) {
        continue;
      }
      throw new Error(extractApiErrorMessage(err));
    }
  }
  throw new Error(extractApiErrorMessage(lastError));
}

export interface ChatAttachment {
  botSlug: string;
  fileName: string;
  downloadUrl: string;
  relativePath: string;
  summary?: string;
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
  text: string;
  attachments?: ChatAttachment[];
  uploads?: UserUploadMeta[];
  toolsUsed?: string[];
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

export async function getGeminiConfig(
  repoRoot: string,
  req?: IncomingMessage
): Promise<{ apiKey: string; model: string }> {
  const fileEnv = await readEnvFile(repoRoot);
  const headerKey = getHeaderString(req, 'x-gemini-api-key');
  const headerModel = getHeaderString(req, 'x-gemini-model');
  const apiKey = (headerKey || process.env.GEMINI_API_KEY || fileEnv.GEMINI_API_KEY || '').trim();
  const model = normalizeModel(headerModel || process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL);
  return { apiKey, model };
}

async function saveGeminiApiKey(
  repoRoot: string,
  apiKey: string,
  model?: string
): Promise<{ model: string }> {
  const envPath = path.join(repoRoot, '.env');
  const trimmedKey = apiKey.trim();
  const trimmedModel = normalizeModel(model);

  let lines: string[] = [];
  try {
    const raw = await fs.readFile(envPath, 'utf-8');
    lines = raw.split(/\r?\n/);
  } catch {
    lines = [];
  }

  let updatedKey = false;
  let updatedModel = false;
  const nextLines = lines.map((line) => {
    if (/^\s*GEMINI_API_KEY\s*=/.test(line)) {
      updatedKey = true;
      return `GEMINI_API_KEY=${trimmedKey}`;
    }
    if (/^\s*GEMINI_MODEL\s*=/.test(line)) {
      updatedModel = true;
      return `GEMINI_MODEL=${trimmedModel}`;
    }
    return line;
  });

  if (!updatedKey) nextLines.push(`GEMINI_API_KEY=${trimmedKey}`);
  if (!updatedModel) nextLines.push(`GEMINI_MODEL=${trimmedModel}`);

  await fs.writeFile(
    envPath,
    `${nextLines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n')}\n`,
    'utf-8'
  );
  process.env.GEMINI_API_KEY = trimmedKey;
  process.env.GEMINI_MODEL = trimmedModel;

  return { model: trimmedModel };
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

async function readBotPromptContext(
  botsDir: string,
  botSlug: string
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

  const systemInstruction = [
    agentsMd,
    '',
    '---',
    '## Memoria persistente actual del usuario (`memoria.md`):',
    memoriaMd,
    '',
    '---',
    '## Instrucciones de ejecución en el Monitor Local:',
    '- Respondé siempre en español rioplatense natural manteniendo tu personalidad.',
    '- Tenés herramientas locales reales disponibles mediante function calling:',
    '  - `generar_excel_gastos`: crea el archivo .xlsx ejecutivo en bots/raul/workspace/ y actualiza ultimo_balance.json.',
    '  - `leer_balance_raul`: lee bots/raul/workspace/ultimo_balance.json para conocer sueldo, gastos y sobrante real.',
    '  - `guardar_memoria`: guarda preferencias o aprendizajes útiles en tu memoria.md.',
    '  - `listar_archivos_workspace`: lista archivos ya creados en tu workspace/.',
    '  - `guardar_plan_inversion`: guarda un informe Markdown en bots/jose/workspace/Plan_Inversion_YYYY-MM.md.',
    '  - `guardar_archivo_workspace`: guarda cualquier entregable (.md, .csv, .txt, .json o .html) en tu workspace/ y le muestra al usuario una tarjeta de descarga.',
    '- Cuando el usuario pida un reporte, tabla, lista o documento descargable, usá `guardar_archivo_workspace` con el contenido completo (no digas que lo guardaste sin llamar la herramienta).',
    '- Si el usuario adjunta archivos, vas a recibir su contenido entre etiquetas <archivo_adjunto> o como PDF/imagen: analizalos y citá datos reales de ellos.',
    '- Cuando el usuario te pida generar un Excel o analizar el balance de Raúl, ejecutá la herramienta correspondiente en vez de inventar datos.',
    '- Sé claro, estructurado y directo.',
  ].join('\n');

  return { name, systemInstruction };
}

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'generar_excel_gastos',
    description:
      'Ejecuta el script Python generador_excel_gastos.py para crear el Panel de Gastos Mensual (.xlsx) con KPIs, fórmulas SUM/SUMIF y gráfico nativo en bots/raul/workspace/ y guarda ultimo_balance.json.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sueldo: {
          type: Type.NUMBER,
          description: 'Sueldo neto mensual del usuario en pesos argentinos (ARS).',
        },
        mes: {
          type: Type.STRING,
          description: 'Mes del panel en formato AAAA-MM (ej. 2026-12).',
        },
        gastos: {
          type: Type.ARRAY,
          description: 'Lista de gastos fijos y variables del mes.',
          items: {
            type: Type.OBJECT,
            properties: {
              categoria: { type: Type.STRING, description: 'Ej. Vivienda, Servicios, Supermercado, Transporte, Salidas' },
              concepto: { type: Type.STRING, description: 'Descripción corta del gasto' },
              tipo: { type: Type.STRING, description: 'Fijo o Variable' },
              monto: { type: Type.NUMBER, description: 'Monto numérico en ARS' },
              fecha: { type: Type.STRING, description: 'Fecha YYYY-MM-DD (opcional)' },
              estado: { type: Type.STRING, description: 'Pagado o Pendiente (opcional)' },
            },
            required: ['categoria', 'concepto', 'tipo', 'monto'],
          },
        },
        notify_to: {
          type: Type.STRING,
          description: 'Opcional: slug del bot destinatario (ej. "jose") para animar la transferencia del Excel.',
        },
      },
      required: ['sueldo', 'gastos'],
    },
  },
  {
    name: 'leer_balance_raul',
    description:
      'Lee bots/raul/workspace/ultimo_balance.json para obtener sueldo, gastos totales, sobrante mensual invertible y ruta del último Excel generado por Raúl.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'guardar_memoria',
    description:
      'Guarda una nueva preferencia, regla o dato útil en bots/<botSlug>/memoria.md (nunca guardar contraseñas ni API keys).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        nota: { type: Type.STRING, description: 'Dato o preferencia concreta en 1 línea.' },
        seccion: {
          type: Type.STRING,
          description:
            'Sección destino: Preferencias del usuario, Contexto activo, Aprendizajes y decisiones o Pendientes.',
        },
      },
      required: ['nota'],
    },
  },
  {
    name: 'listar_archivos_workspace',
    description:
      'Lista los archivos generados dentro de bots/<botSlug>/workspace/ con sus rutas de descarga.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'guardar_plan_inversion',
    description:
      'Guarda el informe completo de inversión en Markdown en bots/jose/workspace/Plan_Inversion_<mes>.md para que el usuario pueda descargarlo desde el chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mes: { type: Type.STRING, description: 'Mes en formato AAAA-MM (ej. 2026-12).' },
        contenido_markdown: { type: Type.STRING, description: 'Contenido completo del plan en Markdown.' },
      },
      required: ['mes', 'contenido_markdown'],
    },
  },
  {
    name: 'guardar_archivo_workspace',
    description:
      'Guarda un archivo entregable (.md, .csv, .txt, .json o .html) dentro de bots/<botSlug>/workspace/ para que el usuario lo descargue desde el chat. Usala siempre que el usuario pida un reporte, tabla o documento descargable.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filename: {
          type: Type.STRING,
          description: 'Nombre del archivo con extensión (ej. Reporte_Ventas_2026-12.md o tabla_gastos.csv).',
        },
        content: { type: Type.STRING, description: 'Contenido completo del archivo en texto.' },
        resumen: { type: Type.STRING, description: 'Opcional: descripción corta (1 línea) del entregable.' },
      },
      required: ['filename', 'content'],
    },
  },
];

const WORKSPACE_TEXT_EXTENSIONS = new Set(['.md', '.csv', '.txt', '.json', '.html']);
const MAX_WORKSPACE_FILE_BYTES = 2 * 1024 * 1024;

export function sanitizeWorkspaceFileName(raw: string): string {
  const base = path.basename(String(raw ?? '').replace(/\\/g, '/'));
  let clean = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, '_')
    .replace(/^[.\-_]+/, '')
    .trim();
  if (!clean) clean = `archivo_${Date.now()}`;
  let ext = path.extname(clean).toLowerCase();
  let stem = ext ? clean.slice(0, -ext.length) : clean;
  if (!WORKSPACE_TEXT_EXTENSIONS.has(ext)) {
    // Extensión no permitida o ausente: se fuerza Markdown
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
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
};
const TEXT_UPLOAD_EXTS = new Set(['.csv', '.txt', '.md', '.json']);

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
}

async function prepareUploads(
  rawUploads: unknown,
  storeDir: string,
  repoRoot: string,
  req: IncomingMessage
): Promise<PreparedUploads> {
  if (!Array.isArray(rawUploads) || rawUploads.length === 0) return { parts: [], meta: [] };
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
  const binaryTotal = decoded
    .filter((d) => !TEXT_UPLOAD_EXTS.has(d.ext))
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

  return { parts, meta };
}

function uploadsMarker(meta?: UserUploadMeta[]): string {
  if (!meta || meta.length === 0) return '';
  return `\n[Adjuntos: ${meta.map((m) => m.fileName).join(', ')}]`;
}

async function executeLocalTool(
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
    if (/AIza|sk-|password|contraseñ/i.test(nota)) {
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

async function runBotTurn(params: {
  repoRoot: string;
  botsDir: string;
  botSlug: string;
  userMessage: string;
  history: StoredChatMessage[];
  defaultNotifyTo?: string;
  extraParts?: Part[];
  req?: IncomingMessage;
}): Promise<{
  botName: string;
  reply: string;
  attachments: ChatAttachment[];
  toolsUsed: string[];
  usedModel: string;
}> {
  const { repoRoot, botsDir, botSlug, userMessage, history, defaultNotifyTo, extraParts, req } = params;
  const { apiKey, model } = await getGeminiConfig(repoRoot, req);
  if (!apiKey) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY. Hacé clic en el botón "API Key" arriba a la derecha o agregala en el archivo .env en la raíz.'
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const { name: botName, systemInstruction } = await readBotPromptContext(botsDir, botSlug);
  const attachments: ChatAttachment[] = [];
  const toolsUsed: string[] = [];

  const initialTask =
    extraParts && extraParts.length > 0
      ? 'Analizando adjunto...'
      : 'Consultando memoria...';
  await updateBotStatus(botsDir, botSlug, 'thinking', initialTask, 20);

  const contents: Content[] = history.slice(-14).map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: `${m.text}${uploadsMarker(m.uploads)}` }],
  }));
  contents.push({ role: 'user', parts: [{ text: userMessage }, ...(extraParts ?? [])] });

  let finalReply = '';
  let activeModel = model;

  try {
    for (let step = 0; step < 5; step += 1) {
      if (step > 0) {
        await updateBotStatus(botsDir, botSlug, 'working', 'Redactando respuesta...', 88);
      }
      const { response, usedModel } = await generateWithFallback(ai, activeModel, contents, {
        systemInstruction,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
        temperature: 0.55,
        maxOutputTokens: 2400,
      });
      activeModel = usedModel;

      const parts: Part[] = response.candidates?.[0]?.content?.parts ?? [];
      const functionCalls = parts.filter((p) => Boolean(p.functionCall));

      if (functionCalls.length > 0) {
        contents.push({ role: 'model', parts });
        const responseParts: Part[] = [];

        for (const callPart of functionCalls) {
          const fn = callPart.functionCall!;
          const fnName = fn.name ?? '';
          toolsUsed.push(fnName);
          const result = await executeLocalTool(
            repoRoot,
            botsDir,
            botSlug,
            fnName,
            (fn.args as Record<string, unknown>) ?? {},
            attachments,
            defaultNotifyTo
          );
          responseParts.push({
            functionResponse: {
              name: fnName,
              response: result,
            },
          });
        }

        contents.push({ role: 'user', parts: responseParts });
        continue;
      }

      finalReply =
        response.text?.trim() ||
        parts
          .map((p) => p.text ?? '')
          .join('')
          .trim();
      break;
    }

    if (!finalReply) {
      finalReply = 'Listo, ya procesé tu pedido.';
    }

    await updateBotStatus(
      botsDir,
      botSlug,
      'done',
      attachments.length > 0
        ? `Listo: ${attachments[attachments.length - 1].fileName}`
        : 'Respuesta enviada',
      100
    );

    // Volver suavemente a idle después de 6 segundos
    setTimeout(() => {
      void updateBotStatus(botsDir, botSlug, 'idle', 'En espera de instrucciones', 0);
    }, 6000);

    return { botName, reply: finalReply, attachments, toolsUsed, usedModel: activeModel };
  } catch (err) {
    await updateBotStatus(botsDir, botSlug, 'idle', 'Listo para reintentar', 0);
    throw err;
  }
}

const MAX_JSON_BODY_BYTES = 45 * 1024 * 1024;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, 'El mensaje con adjuntos es demasiado grande (máx. 3 archivos de 10 MB).');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>;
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
    sendJson(res, 200, { configured: Boolean(cfg.apiKey), model: cfg.model });
    return true;
  }

  // 2. POST /api/config/api-key y alias POST /api/config/key
  if (
    (urlObj.pathname === '/api/config/api-key' || urlObj.pathname === '/api/config/key') &&
    req.method === 'POST'
  ) {
    const body = await readJsonBody(req);
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : undefined;
    if (!apiKey) {
      sendJson(res, 400, { error: 'Ingresá una GEMINI_API_KEY válida.' });
      return true;
    }
    const saved = await saveGeminiApiKey(repoRoot, apiKey, model);
    sendJson(res, 200, { ok: true, configured: true, model: saved.model });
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
    try {
      const ai = new GoogleGenAI({ apiKey });
      const { response, usedModel } = await generateWithFallback(
        ai,
        requestedModel,
        'Respondé únicamente: OK',
        {
          temperature: 0,
          maxOutputTokens: 16,
        }
      );
      const latencyMs = Date.now() - startedAt;
      sendJson(res, 200, {
        ok: true,
        model: usedModel,
        requestedModel,
        fallbackUsed: usedModel !== requestedModel,
        latencyMs,
        reply: (response.text ?? 'OK').trim(),
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: extractApiErrorMessage(err),
      });
    }
    return true;
  }

  // 2b-bis. POST /api/voice/transcribe (Transcripción real de audio con Gemini 4 Hydrogen)
  if (urlObj.pathname === '/api/voice/transcribe' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const cfg = await getGeminiConfig(repoRoot, req);
    if (!cfg.apiKey) {
      sendJson(res, 400, {
        ok: false,
        error: 'Configurá tu GEMINI_API_KEY para usar el dictado por voz con Gemini.',
      });
      return true;
    }

    const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const b64 = rawAudio.includes(',') ? rawAudio.slice(rawAudio.indexOf(',') + 1) : rawAudio;
    if (!b64) {
      sendJson(res, 400, { ok: false, error: 'No se recibió audio para transcribir.' });
      return true;
    }

    const audioBytes = Buffer.from(b64, 'base64');
    const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
    if (audioBytes.length < 120) {
      sendJson(res, 200, { ok: true, text: '', modelUsed: cfg.model });
      return true;
    }
    if (audioBytes.length > MAX_AUDIO_BYTES) {
      sendJson(res, 400, { ok: false, error: 'El audio supera el límite de 15 MB.' });
      return true;
    }

    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase().trim() : '';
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
    const contextHint =
      typeof body.contextHint === 'string' ? body.contextHint.trim().slice(0, 240) : '';

    const transcribePrompt = [
      'Transcribí con máxima precisión el siguiente audio hablado por el usuario.',
      'Reglas estrictas:',
      '- Idioma principal: español argentino (rioplatense), respetando modismos, voseo, cifras, nombres propios y términos técnicos o en inglés tal como se digan.',
      '- Si el usuario hace pausas para pensar o dice muletillas vacías ("eh", "mmm"), limpiá ligeramente las muletillas sin alterar el significado ni inventar palabras.',
      '- Agregá puntuación natural (signos de pregunta, comas, puntos).',
      '- Devolvé EXCLUSIVAMENTE el texto transcripto limpio, sin comillas, sin prefijos ("Transcripción:") y sin explicaciones.',
      '- Si el audio es solo silencio, ruido de fondo o no contiene voz inteligible, devolvé una cadena vacía.',
      contextHint ? `Contexto de conversación (nombres/temas posibles): ${contextHint}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
      const { response, usedModel } = await generateWithFallback(
        ai,
        cfg.model || DEFAULT_MODEL,
        [
          {
            role: 'user',
            parts: [
              { text: transcribePrompt },
              {
                inlineData: {
                  mimeType,
                  data: b64,
                },
              },
            ],
          },
        ],
        {
          temperature: 0.1,
        }
      );

      let text = (response.text ?? '').trim();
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
        modelUsed: usedModel,
      });
    } catch (err) {
      sendJson(res, 502, {
        ok: false,
        error: extractApiErrorMessage(err),
      });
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

  // 3c. DELETE /api/team-chat/:teamId (Borrado real de chat de equipo en disco)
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

  // 4. POST /api/chat (1 a 1)
  if (urlObj.pathname === '/api/chat' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const botSlug = typeof body.botSlug === 'string' ? body.botSlug.trim() : '';
    const hasUploads = Array.isArray(body.uploads) && body.uploads.length > 0;
    const message =
      (typeof body.message === 'string' ? body.message.trim() : '') ||
      (hasUploads ? 'Analizá el archivo adjunto.' : '');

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

    const result = await runBotTurn({
      repoRoot,
      botsDir,
      botSlug,
      userMessage: message,
      history: existingHistory,
      extraParts: prepared.parts,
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
      text: result.reply,
      attachments: result.attachments,
      toolsUsed: result.toolsUsed,
      timestamp: nowIso(),
    };

    await writeHistoryFile(historyPath, [...existingHistory, userEntry, botEntry]);

    sendJson(res, 200, {
      reply: result.reply,
      botName: result.botName,
      modelUsed: result.usedModel,
      attachments: result.attachments,
      toolsUsed: result.toolsUsed,
      message: botEntry,
      userMessage: userEntry,
    });
    return true;
  }

  // 5. POST /api/team-chat y alias POST /api/chat/team (Equipos Dinámicos encadenados en vivo)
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
    const memberSlugs = team?.memberSlugs?.length ? team.memberSlugs : ['raul', 'jose'];
    const historyPath = await resolveTeamHistoryPath(repoRoot, botsDir, team?.id ?? DEFAULT_TEAM_ID);
    const existingHistory = await readHistoryFile(historyPath);
    const teamsRoot = path.join(repoRoot, 'teams');
    const uploadDir = path.resolve(teamsRoot, (team?.id ?? DEFAULT_TEAM_ID).replace(/[^a-z0-9-_]/gi, ''), '_adjuntos');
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
          req,
        });

        newBotEntries.push({
          id: `team-${Date.now()}-raul`,
          role: 'assistant',
          botSlug: 'raul',
          botName: raulResult.botName,
          modelUsed: raulResult.usedModel,
          text: raulResult.reply,
          attachments: raulResult.attachments,
          toolsUsed: raulResult.toolsUsed,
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
          req,
        });

        newBotEntries.push({
          id: `team-${Date.now()}-jose`,
          role: 'assistant',
          botSlug: 'jose',
          botName: joseResult.botName,
          modelUsed: joseResult.usedModel,
          text: joseResult.reply,
          attachments: joseResult.attachments,
          toolsUsed: joseResult.toolsUsed,
          timestamp: nowIso(),
        });
      }
    } else {
      // Orquestación encadenada para cualquier equipo dinámico de 2 o más bots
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
              : `Contexto transferido en equipo "${team.name}" para continuar la tarea.`,
        });

        const priorContributions =
          newBotEntries.length > 0
            ? `\n\n[Aportes previos de tus compañeros de equipo en este mismo turno:\n${newBotEntries
                .map((e) => `--- ${e.botName ?? e.botSlug} ---\n${e.text}`)
                .join('\n\n')}\n]`
            : '';

        const handoffInstruction = nextMember
          ? `\nEstás trabajando en el equipo "${team.name}" junto a: ${rosterText}.${routingNote}\nEnfocate en tu parte de la especialidad y dejá contexto claro para que ${nextMember.name} continúe a continuación.`
          : `\nEstás trabajando en el equipo "${team.name}" junto a: ${rosterText}.${routingNote}\nIntegrá tu aporte con lo que respondieron tus compañeros arriba sin repetir lo que ya dijeron, entregando valor concreto desde tu especialidad.`;

        const turnResult = await runBotTurn({
          repoRoot,
          botsDir,
          botSlug: member.slug,
          userMessage: `${message}${priorContributions}\n${handoffInstruction}`,
          history: [...existingHistory, ...newBotEntries],
          extraParts,
          defaultNotifyTo: nextMember?.slug,
          req,
        });

        newBotEntries.push({
          id: `team-${Date.now()}-${member.slug}-${i}`,
          role: 'assistant',
          botSlug: member.slug,
          botName: turnResult.botName,
          modelUsed: turnResult.usedModel,
          text: turnResult.reply,
          attachments: turnResult.attachments,
          toolsUsed: turnResult.toolsUsed,
          timestamp: nowIso(),
        });
      }
    }

    await writeHistoryFile(historyPath, [...existingHistory, userEntry, ...newBotEntries]);
    sendJson(res, 200, {
      messages: newBotEntries,
      userMessage: userEntry,
      teamId: team?.id ?? DEFAULT_TEAM_ID,
    });
    return true;
  }

  // 6. GET /api/files/:botSlug/:filename (descarga directa)
  if (urlObj.pathname.startsWith('/api/files/') && req.method === 'GET') {
    const parts = urlObj.pathname.replace('/api/files/', '').split('/').filter(Boolean);
    if (parts.length !== 2) {
      sendJson(res, 400, { error: 'Ruta de archivo inválida.' });
      return true;
    }
    const botSlug = decodeURIComponent(parts[0]);
    const fileName = decodeURIComponent(parts[1]);
    if (!/^[a-z0-9-_]+$/i.test(botSlug) || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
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
    res.statusCode = 200;
    res.setHeader('Content-Type', contentTypeForExt(ext));
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
    res.end(bytes);
    return true;
  }

  return false;
}
