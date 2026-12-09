import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI, Type } from '@google/genai';
import {
  DEFAULT_MODEL,
  formatFriendlyGeminiError,
  generateWithFallback,
  getGeminiConfig,
  handleChatApiRequest,
  HttpError,
  removeBotFromTeams,
} from './server/chatApi';
import { normalizeBotToolPermissions } from './server/toolRegistry';
import { inspectExcelSummary } from './server/officeGenerators';

const PALETTE = [
  '#38BDF8',
  '#8B5CF6',
  '#F43F5E',
  '#10B981',
  '#F59E0B',
  '#6366F1',
  '#EC4899',
  '#14B8A6',
];

const SHAPES = ['circle', 'squircle', 'triangle', 'cloud', 'drop', 'hexagon'] as const;
const VALID_SHAPES = new Set<string>(SHAPES);
const VALID_ACCESSORIES = new Set<string>(['none', 'glasses', 'cap', 'badge']);

const TOY_BODY_TYPES = [
  'organicCube',
  'retroRobot',
  'bentoFolder',
  'owlCapsule',
  'miniCrt',
  'kuboAstro',
  'kuboBoom',
] as const;
const TOY_FACE_STYLES = [
  'minimalDots',
  'sparkleBlush',
  'ledVisor',
  'owlAnalytical',
  'chillRelaxed',
  'scannerMonocle',
  'happyArcs',
  'curiousBento',
] as const;
const TOY_HEAD_ACCESSORIES = [
  'none',
  'streetCap',
  'chunkyHeadphones',
  'miniCrown',
  'beanieHat',
  'retroAntenna',
  'leafSprout',
] as const;

const VALID_TOY_BODIES = new Set<string>(TOY_BODY_TYPES);
const VALID_TOY_FACES = new Set<string>(TOY_FACE_STYLES);
const VALID_TOY_ACCESSORIES = new Set<string>(TOY_HEAD_ACCESSORIES);

const PRESET_SIGNATURES = new Set<string>([
  'organicCube|curiousBento|streetCap',
  'owlCapsule|owlAnalytical|miniCrown',
  'kuboAstro|ledVisor|retroAntenna',
  'kuboBoom|sparkleBlush|chunkyHeadphones',
  'miniCrt|scannerMonocle|beanieHat',
  'bentoFolder|curiousBento|leafSprout',
]);

function slugifyName(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean || `bot-${Date.now().toString(36)}`;
}

async function pickUniqueToyVisual(
  botsDir: string,
  slug: string,
  requested?: {
    bodyType?: string;
    faceStyle?: string;
    headAccessory?: string;
  }
) {
  const usedSignatures = new Set<string>(PRESET_SIGNATURES);
  const usedBodyAcc = new Set<string>([
    'organicCube|streetCap',
    'owlCapsule|miniCrown',
    'kuboAstro|retroAntenna',
    'kuboBoom|chunkyHeadphones',
    'miniCrt|beanieHat',
    'bentoFolder|leafSprout',
  ]);

  try {
    const entries = await fs.readdir(botsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const raw = JSON.parse(
          await fs.readFile(path.join(botsDir, entry.name, 'status.json'), 'utf-8')
        ) as Record<string, unknown>;
        if (
          typeof raw.bodyType === 'string' &&
          typeof raw.faceStyle === 'string' &&
          typeof raw.headAccessory === 'string'
        ) {
          usedSignatures.add(
            `${raw.bodyType}|${raw.faceStyle}|${raw.headAccessory}`
          );
          usedBodyAcc.add(`${raw.bodyType}|${raw.headAccessory}`);
        }
      } catch {
        // Ignorar status.json faltante
      }
    }
  } catch {
    // Ignorar error de lectura
  }

  const fixedBody =
    requested?.bodyType && VALID_TOY_BODIES.has(requested.bodyType)
      ? requested.bodyType
      : undefined;
  const fixedFace =
    requested?.faceStyle && VALID_TOY_FACES.has(requested.faceStyle)
      ? requested.faceStyle
      : undefined;
  const fixedAcc =
    requested?.headAccessory && VALID_TOY_ACCESSORIES.has(requested.headAccessory)
      ? requested.headAccessory
      : undefined;

  const baseHash = hashSlug(slug);

  // Intentar primero combinaciones donde ni (bodyType, headAccessory) se repitan
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const h = (baseHash + attempt * 2654435761) >>> 0;
    const bodyType = fixedBody ?? TOY_BODY_TYPES[h % TOY_BODY_TYPES.length];
    const faceStyle = fixedFace ?? TOY_FACE_STYLES[((h >>> 3) + attempt + 1) % TOY_FACE_STYLES.length];
    const headAccessory =
      fixedAcc ?? TOY_HEAD_ACCESSORIES[((h >>> 6) + attempt + 2) % TOY_HEAD_ACCESSORIES.length];

    const sig = `${bodyType}|${faceStyle}|${headAccessory}`;
    const bodyAccKey = `${bodyType}|${headAccessory}`;
    if (!usedSignatures.has(sig) && (attempt > 24 || !usedBodyAcc.has(bodyAccKey))) {
      return { bodyType, faceStyle, headAccessory };
    }
  }

  return {
    bodyType: fixedBody ?? TOY_BODY_TYPES[baseHash % TOY_BODY_TYPES.length],
    faceStyle: fixedFace ?? TOY_FACE_STYLES[(baseHash + 1) % TOY_FACE_STYLES.length],
    headAccessory:
      fixedAcc ?? TOY_HEAD_ACCESSORIES[(baseHash + 2) % TOY_HEAD_ACCESSORIES.length],
  };
}

const KNOWN_COLORS: Record<string, string> = {
  'asistente-personal': '#38BDF8',
  'investigador-grokar': '#7C3AED',
  'creador-contenido': '#F43F5E',
  raul: '#10B981',
  jose: '#F59E0B',
  'organizador-descargas': '#EC4899',
};

const KNOWN_SHAPES: Record<string, string> = {
  'asistente-personal': 'circle',
  'investigador-grokar': 'drop',
  'creador-contenido': 'triangle',
  raul: 'cloud',
  jose: 'hexagon',
  'organizador-descargas': 'squircle',
};

const KNOWN_ACCESSORIES: Record<string, string> = {
  raul: 'cap',
  jose: 'glasses',
};

const VALID_STATES = new Set([
  'idle',
  'thinking',
  'working',
  'waiting_approval',
  'done',
]);

const DELIVERABLE_EXTENSIONS = new Set([
  '.xlsx',
  '.docx',
  '.pptx',
  '.pdf',
  '.md',
  '.csv',
  '.txt',
  '.json',
  '.html',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
]);
// Archivos internos de coordinación que no son entregables para el usuario
const INTERNAL_WORKSPACE_FILES = new Set(['ultimo_balance.json']);

// Bot base inicial del template público: se puede editar, pero no eliminar desde la UI
const BASE_BOT_SLUGS = new Set(['asistente-personal']);

function cleanSingleLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/^#+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Limpia un rol posiblemente multi-línea (generado o importado desde .md) preservando su estructura. */
function cleanMultilineRole(value: unknown, max = 12000): string {
  if (typeof value !== 'string') return '';
  const normalized = value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
    .slice(0, max);
  // Evitar headings # o ## dentro del bloque para no romper las secciones de AGENTS.md
  return normalized
    .replace(/^#{1,2}\s+/gm, '### ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Extrae un subtítulo corto y limpio (2-5 palabras) para la píldora 3D y cabecera del chat. */
function deriveShortRole(rawRole: string): string {
  const firstLine =
    rawRole
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*•]\s*/, '').replace(/\*\*/g, '').trim())
      .find((l) => l.length > 0) ?? '';
  const stripped = firstLine
    .replace(/^(?:Sos|Soy|Eres)\s+[^,.—–:\-]{1,42}[,.—–:\-]\s*/i, '')
    .replace(/^(?:Sos|Soy|Eres)\s+(?:un|una)?\s*/i, '')
    .replace(
      /^(?:especialista|asistente|experto|experta|bot)\s+(?:personal\s+)?(?:(?:dedicado|dedicada|enfocado|enfocada|especializado|especializada)\s+(?:a|en)\b|en\b)\s*[:;\-—–]?\s*/i,
      ''
    )
    .replace(/^tu\s+(?:rol|misión|objetivo)\s+es\s*/i, '')
    .replace(/^[:;\-—–,\s]+/, '')
    .trim();
  if (!stripped) return 'Especialista personal';
  const clause = stripped.split(/[.·•;:|]/)[0]?.trim() || stripped;
  const words = clause.split(/\s+/).filter(Boolean).slice(0, 5);
  const joined = words.join(' ').replace(/[,.;:]+$/, '');
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return capitalized.length <= 42 ? capitalized : `${capitalized.slice(0, 40).trimEnd()}…`;
}

function formatRoleSectionBody(name: string, role: string, isGeneratedFormat: boolean): string {
  const trimmed = role.trim();
  const isMultiline = trimmed.includes('\n');
  const alreadyAddressed = /^(?:Sos|Eres|Actuá|Actúa|Tu rol|###)/i.test(trimmed);
  if (isMultiline || alreadyAddressed) {
    return trimmed;
  }
  if (isGeneratedFormat) {
    return `Sos **${name}**, especialista dedicado a: ${trimmed}`;
  }
  return trimmed;
}

function parseEditableFields(markdown: string, slug: string) {
  const titleMatch = markdown.match(/^#\s+(?:Bot:\s*)?(.+)$/m);
  const name = titleMatch ? titleMatch[1].trim() : titleFromSlug(slug);
  const roleSec = markdown.match(/##\s+Rol[^\n]*\r?\n+([\s\S]*?)(?=\r?\n##\s+|$)/i);
  const roleBlock = roleSec ? roleSec[1].trim() : '';
  const generated = !roleBlock.includes('\n')
    ? roleBlock.match(/especialista dedicado a:\s*(.+)$/i)
    : null;
  const role = generated
    ? generated[1].trim()
    : roleBlock.replace(/^Sos \*\*[^*]+\*\*, especialista dedicado a:\s*/i, '').trim();
  const persSec = markdown.match(/##\s+Personalidad[^\n]*\r?\n+-\s*([^\n]+)/i);
  const personality = persSec ? persSec[1].trim() : '';
  return { name, role, personality, isGenerated: Boolean(generated) };
}

/** Edita AGENTS.md de forma quirúrgica: título, sección completa de Rol y primer bullet de Personalidad. */
function applyAgentsEdit(
  markdown: string,
  slug: string,
  next: { name: string; role: string; personality: string; shortRole?: string }
): string {
  const orig = parseEditableFields(markdown, slug);
  let out = markdown || `# Bot: ${next.name || titleFromSlug(slug)}\n`;
  const name = next.name || orig.name;

  if (next.name && next.name !== orig.name) {
    if (/^#\s+.+$/m.test(out)) {
      out = out.replace(/^#\s+(?:Bot:\s*)?.+$/m, () => `# Bot: ${name}`);
    } else {
      out = `# Bot: ${name}\n\n${out}`;
    }
    out = out.split(`**${orig.name}**`).join(`**${name}**`);
  }

  if (next.role && next.role !== orig.role) {
    const roleBody = formatRoleSectionBody(name, next.role, orig.isGenerated || !orig.role);
    if (/##\s+Rol[^\n]*\r?\n+[\s\S]*?(?=\r?\n##\s+|$)/i.test(out)) {
      out = out.replace(
        /(##\s+Rol[^\n]*\r?\n+)[\s\S]*?(?=\r?\n##\s+|$)/i,
        (_m, heading: string) => `${heading}${roleBody}\n`
      );
    } else {
      out = out.replace(
        /^(#\s+.+\r?\n)/m,
        (_m, title: string) => `${title}\n## Rol y Especialidad\n${roleBody}\n`
      );
    }
    const missionLabel = next.shortRole || deriveShortRole(next.role);
    out = out.replace(
      /(Ejecutar con rigor todo lo relacionado con:\s*)[^\n]+/,
      (_m, prefix: string) => `${prefix}${missionLabel}`
    );
  }

  if (next.personality && next.personality !== orig.personality) {
    if (/##\s+Personalidad[^\n]*\r?\n+-\s*[^\n]+/i.test(out)) {
      out = out.replace(
        /(##\s+Personalidad[^\n]*\r?\n+-\s*)[^\n]+/i,
        (_m, prefix: string) => `${prefix}${next.personality}`
      );
    } else if (/##\s+Rol[^\n]*\r?\n+[\s\S]*?(?=\r?\n##\s+|$)/i.test(out)) {
      out = out.replace(
        /(##\s+Rol[^\n]*\r?\n+[\s\S]*?)(?=\r?\n##\s+|$)/i,
        (_m, block: string) => `${block.trimEnd()}\n\n## Personalidad y Tono\n- ${next.personality}\n`
      );
    } else {
      out = `${out.trimEnd()}\n\n## Personalidad y Tono\n- ${next.personality}\n`;
    }
  }

  return out;
}

function hashSlug(slug: string): number {
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function pickColor(slug: string): string {
  if (KNOWN_COLORS[slug]) return KNOWN_COLORS[slug];
  return PALETTE[hashSlug(slug) % PALETTE.length];
}

function pickShape(slug: string): string {
  if (KNOWN_SHAPES[slug]) return KNOWN_SHAPES[slug];
  return SHAPES[hashSlug(slug) % SHAPES.length];
}

function pickAccessory(slug: string): string {
  return KNOWN_ACCESSORIES[slug] ?? 'none';
}

function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function parseAgentsMd(markdown: string, slug: string) {
  const titleMatch = markdown.match(/^#\s+(?:Bot:\s*)?(.+)$/m);
  const name = titleMatch ? titleMatch[1].trim() : titleFromSlug(slug);

  const roleSection = markdown.match(/##\s+Rol[^\n]*\n+([^\n#]+)/i);
  const role = roleSection
    ? roleSection[1].replace(/\*\*/g, '').trim()
    : 'Bot autónomo especializado';

  const skillMatches = [
    ...markdown.matchAll(/\.agents\/skills\/([a-z0-9-_]+)\/SKILL\.md/gi),
  ];
  const skills = Array.from(new Set(skillMatches.map((m) => m[1])));

  return { name, role, skills };
}

function formatArs(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '$0';
  return `$${Math.round(value).toLocaleString('es-AR')}`;
}

async function readPipelineEvents(botsDir: string) {
  const eventsPath = path.join(botsDir, 'pipeline_events.json');
  try {
    const text = await fs.readFile(eventsPath, 'utf-8');
    const parsed = JSON.parse(text) as { events?: unknown[] };
    return Array.isArray(parsed.events) ? parsed.events.slice(-25) : [];
  } catch {
    return [];
  }
}

async function readBotsAndFiles(repoRoot: string, botsDir: string) {
  let entries;
  try {
    entries = await fs.readdir(botsDir, { withFileTypes: true });
  } catch {
    return { bots: [], readyFiles: [] };
  }

  const botDirs = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  const readyFiles: Array<{
    botSlug: string;
    botName: string;
    fileName: string;
    relativePath: string;
    extension: string;
    summary?: string;
    updatedAt: string;
    mtimeMs: number;
  }> = [];

  const bots = await Promise.all(
    botDirs.map(async (dir) => {
      const slug = dir.name;
      const botPath = path.join(botsDir, slug);

      let agentsMd = '';
      try {
        agentsMd = await fs.readFile(path.join(botPath, 'AGENTS.md'), 'utf-8');
      } catch {
        agentsMd = '';
      }
      const { name, role, skills } = parseAgentsMd(agentsMd, slug);
      const editable = parseEditableFields(agentsMd, slug);

      let memoria = '';
      try {
        memoria = await fs.readFile(path.join(botPath, 'memoria.md'), 'utf-8');
      } catch {
        memoria = '# Memoria\n\n(Todavía no hay memoria guardada para este bot.)';
      }

      let avatarUrl: string | null = null;
      try {
        await fs.access(path.join(botPath, 'avatar.png'));
        avatarUrl = `/api/avatar/${encodeURIComponent(slug)}`;
      } catch {
        avatarUrl = null;
      }

      let rawStatus: Record<string, unknown> = {};
      try {
        const statusText = await fs.readFile(path.join(botPath, 'status.json'), 'utf-8');
        rawStatus = JSON.parse(statusText) as Record<string, unknown>;
      } catch {
        rawStatus = {};
      }

      const rawState = typeof rawStatus.state === 'string' ? rawStatus.state : 'idle';
      const state = VALID_STATES.has(rawState) ? rawState : 'idle';
      const currentTask =
        typeof rawStatus.currentTask === 'string' && rawStatus.currentTask.trim()
          ? rawStatus.currentTask.trim()
          : 'En espera de instrucciones';
      const progress =
        typeof rawStatus.progress === 'number' && Number.isFinite(rawStatus.progress)
          ? Math.max(0, Math.min(100, Math.round(rawStatus.progress)))
          : 0;
      const color =
        typeof rawStatus.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(rawStatus.color)
          ? rawStatus.color
          : pickColor(slug);
      const shape =
        typeof rawStatus.shape === 'string' && VALID_SHAPES.has(rawStatus.shape)
          ? rawStatus.shape
          : pickShape(slug);
      const accessory =
        typeof rawStatus.accessory === 'string' && VALID_ACCESSORIES.has(rawStatus.accessory)
          ? rawStatus.accessory
          : pickAccessory(slug);
      const bodyType =
        typeof rawStatus.bodyType === 'string' && rawStatus.bodyType.trim()
          ? VALID_TOY_BODIES.has(rawStatus.bodyType)
            ? rawStatus.bodyType
            : 'organicCube'
          : undefined;
      const faceStyle =
        typeof rawStatus.faceStyle === 'string' && rawStatus.faceStyle.trim()
          ? VALID_TOY_FACES.has(rawStatus.faceStyle)
            ? rawStatus.faceStyle
            : 'curiousBento'
          : undefined;
      const headAccessory =
        typeof rawStatus.headAccessory === 'string' && rawStatus.headAccessory.trim()
          ? VALID_TOY_ACCESSORIES.has(rawStatus.headAccessory)
            ? rawStatus.headAccessory
            : 'none'
          : undefined;
      const updatedAt =
        typeof rawStatus.updatedAt === 'string' ? rawStatus.updatedAt : null;
      const shortRole =
        typeof rawStatus.shortRole === 'string' && rawStatus.shortRole.trim()
          ? cleanSingleLine(rawStatus.shortRole, 60)
          : undefined;

      let balanceSummary: string | undefined;
      try {
        const balRaw = await fs.readFile(
          path.join(botPath, 'workspace', 'ultimo_balance.json'),
          'utf-8'
        );
        const bal = JSON.parse(balRaw) as Record<string, unknown>;
        balanceSummary = `Sueldo: ${formatArs(bal.sueldo)} · Gastos: ${formatArs(
          bal.gastos_totales
        )} · Sobrante: ${formatArs(bal.sobrante_mensual)}`;
      } catch {
        balanceSummary = undefined;
      }

      let workspaceFiles: Array<{ name: string; updatedAt: string }> = [];
      try {
        const wsPath = path.join(botPath, 'workspace');
        const wsEntries = await fs.readdir(wsPath, { withFileTypes: true });
        const fileStats = await Promise.all(
          wsEntries
            .filter((e) => e.isFile() && e.name !== '.gitkeep' && !e.name.startsWith('.'))
            .map(async (e) => {
              const full = path.join(wsPath, e.name);
              const stat = await fs.stat(full);
              return {
                name: e.name,
                full,
                mtimeMs: stat.mtimeMs,
                updatedAt: stat.mtime.toISOString(),
              };
            })
        );

        for (const f of fileStats) {
          const ext = path.extname(f.name).toLowerCase();
          if (DELIVERABLE_EXTENSIONS.has(ext) && !INTERNAL_WORKSPACE_FILES.has(f.name)) {
            const rel = path.relative(repoRoot, f.full).replace(/\\/g, '/');
            readyFiles.push({
              botSlug: slug,
              botName: name,
              fileName: f.name,
              relativePath: rel,
              extension: ext.replace('.', '').toUpperCase(),
              summary: ext === '.xlsx' ? balanceSummary : undefined,
              updatedAt: f.updatedAt,
              mtimeMs: f.mtimeMs,
            });
          }
        }

        workspaceFiles = fileStats
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 8)
          .map(({ name: fileName, updatedAt: fileUpdatedAt }) => ({
            name: fileName,
            updatedAt: fileUpdatedAt,
          }));
      } catch {
        workspaceFiles = [];
      }

      return {
        slug,
        name,
        role: shortRole || role,
        ...(shortRole ? { shortRole } : {}),
        editableRole: editable.role,
        personality: editable.personality,
        isBase: BASE_BOT_SLUGS.has(slug),
        skills,
        memoria,
        avatarUrl,
        workspaceFiles,
        toolPermissions: normalizeBotToolPermissions(rawStatus.toolPermissions),
        status: {
          state,
          currentTask,
          progress,
          color,
          shape,
          accessory,
          ...(bodyType ? { bodyType } : {}),
          ...(faceStyle ? { faceStyle } : {}),
          ...(headAccessory ? { headAccessory } : {}),
          updatedAt,
        },
      };
    })
  );

  const sortedReadyFiles = readyFiles
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 12)
    .map(({ mtimeMs: _ignored, ...rest }) => rest);

  return { bots, readyFiles: sortedReadyFiles };
}

function isInsideDir(baseDir: string, candidate: string): boolean {
  const rel = path.relative(baseDir, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>;
}

function openFolderInOs(folderPath: string): void {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [folderPath], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [folderPath], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [folderPath], { detached: true, stdio: 'ignore' }).unref();
  }
}

function botsLiveApiPlugin(): Plugin {
  const repoRoot = path.resolve(__dirname, '..');
  const botsDir = path.join(repoRoot, 'bots');

  const middleware = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ) => {
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith('/api/')) {
      next();
      return;
    }

    // Habilitar CORS local para localhost y 127.0.0.1 (incluyendo preflight OPTIONS)
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Accept, x-gemini-api-key, x-gemini-model, x-gemini-quota-saver, x-voice-mime-type, x-voice-context-hint, x-voice-duration-sec'
      );
    }
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const urlObj = new URL(rawUrl, 'http://localhost');

    try {
      const handledByChat = await handleChatApiRequest(
        req,
        res,
        urlObj,
        repoRoot,
        botsDir
      );
      if (handledByChat) return;

      // POST /api/bots/enhance-role (Generador automático de rol profesional con Gemini 4 Hydrogen)
      if (urlObj.pathname === '/api/bots/enhance-role' && req.method === 'POST') {
        const sendJsonRes = (status: number, payload: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(payload));
        };

        const body = await readJsonBody(req);
        const name = cleanSingleLine(body.name, 80);
        const idea = cleanMultilineRole(body.idea, 2500);
        const tone = cleanSingleLine(body.tone, 240);

        if (!name && !idea) {
          sendJsonRes(400, {
            error: 'Escribí al menos un nombre o una idea breve para armar el rol profesional.',
          });
          return;
        }

        const { apiKey: serverKey } = await getGeminiConfig(repoRoot, req);
        const bodyKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        const apiKey = serverKey || bodyKey;

        if (!apiKey) {
          sendJsonRes(400, {
            error:
              'Configurá tu API Key de Gemini para usar el generador automático, o pegá tu rol manualmente.',
          });
          return;
        }

        const ai = new GoogleGenAI({ apiKey });
        const metaPrompt = [
          'Sos un Arquitecto de Agentes de IA experto en diseñar prompts de sistema sobrios, concretos y confiables.',
          'Transformá el pedido breve del usuario en una especificación profesional lista para pegar en un agente Kubi.',
          '',
          `Nombre del agente: ${name || '(sin definir todavía)'}`,
          `Idea o rol inicial: ${idea || name}`,
          tone ? `Tono preferido actual: ${tone}` : 'Tono preferido actual: (sin preferencia específica)',
          '',
          'Devolvé EXCLUSIVAMENTE un objeto JSON válido con estas 3 claves exactas:',
          '1. "shortRole": título breve de 2 a 4 palabras para mostrar en la píldora debajo del avatar y cabecera del chat (ej. "Coach de Inglés Laboral", "Nutricionista Deportivo", "Contador Personal"). Sin emojis ni punto final.',
          '2. "professionalRole": instrucciones claras, concretas y sin humo en español rioplatense (entre 100 y 160 palabras, redactadas en segunda persona "Sos..." o directa). Debe definir:',
          '   - Especialidad real y alcance concreto.',
          '   - Cómo razonar paso a paso antes de responder.',
          '   - Regla anti-alucinación explícita: si faltan datos clave o métricas del usuario, preguntar primero en lugar de inventar.',
          '   - Qué entregables útiles puede crear y guardar usando la herramienta `guardar_archivo_workspace` (por ejemplo `.md`, `.csv`, `.xlsx`, planes, checklists o tablas según el rubro).',
          '3. "suggestedTone": una sola línea corta y natural describiendo la personalidad y tono ideal (ej. "Cercana, exigente en lo técnico y directa en español rioplatense").',
        ].join('\n');

        const { response, usedModel } = await generateWithFallback(
          ai,
          DEFAULT_MODEL,
          metaPrompt,
          {
            temperature: 0.45,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                shortRole: { type: Type.STRING },
                professionalRole: { type: Type.STRING },
                suggestedTone: { type: Type.STRING },
              },
              required: ['shortRole', 'professionalRole', 'suggestedTone'],
            },
          }
        );

        const rawText = (response.text ?? '').trim();
        const cleanedJson = rawText
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
        } catch {
          throw new HttpError(502, 'Gemini devolvió un formato inesperado. Intentá de nuevo.');
        }

        const professionalRole = cleanMultilineRole(parsed.professionalRole, 4000);
        const shortRole =
          cleanSingleLine(parsed.shortRole, 48).replace(/[.]+$/, '') ||
          deriveShortRole(professionalRole || idea || name);
        const suggestedTone =
          cleanSingleLine(parsed.suggestedTone, 200) ||
          tone ||
          'Cercana, clara y profesional en español rioplatense.';

        if (!professionalRole) {
          throw new HttpError(502, 'No se pudo generar el rol profesional. Intentá de nuevo.');
        }

        sendJsonRes(200, {
          ok: true,
          shortRole,
          professionalRole,
          suggestedTone,
          modelUsed: usedModel,
        });
        return;
      }

      // POST /api/bots (Crear bot nuevo con AGENTS.md especializado y Designer Toy 3D único)
      if (urlObj.pathname === '/api/bots' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const name = cleanSingleLine(body.name, 60);
        const role = cleanMultilineRole(body.role, 12000);
        const shortRole =
          cleanSingleLine(body.shortRole, 60) || deriveShortRole(role);
        const personality =
          cleanSingleLine(body.personality, 300) ||
          'Cercana, clara y profesional en español rioplatense.';
        const rawColor = typeof body.color === 'string' ? body.color.trim() : '';
        const color = /^#[0-9A-Fa-f]{6}$/.test(rawColor) ? rawColor.toUpperCase() : '#6366F1';

        if (!name || !role) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'El nombre y el rol del bot son obligatorios.' }));
          return;
        }

        let slug = slugifyName(name);
        let suffix = 2;
        while (true) {
          try {
            await fs.access(path.join(botsDir, slug));
            slug = `${slugifyName(name)}-${suffix}`;
            suffix += 1;
          } catch {
            break;
          }
        }

        const botPath = path.resolve(botsDir, slug);
        if (!isInsideDir(botsDir, botPath)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Nombre de bot inválido.' }));
          return;
        }

        const visual = await pickUniqueToyVisual(botsDir, slug, {
          bodyType: typeof body.bodyType === 'string' ? body.bodyType : undefined,
          faceStyle: typeof body.faceStyle === 'string' ? body.faceStyle : undefined,
          headAccessory: typeof body.headAccessory === 'string' ? body.headAccessory : undefined,
        });

        await fs.mkdir(path.join(botPath, 'workspace'), { recursive: true });

        const roleSectionBody = formatRoleSectionBody(name, role, true);

        const agentsContent = [
          `# Bot: ${name}`,
          '',
          '## Rol y Especialidad',
          roleSectionBody,
          '',
          '## Personalidad y Tono',
          `- ${personality}`,
          '- Respondé siempre en personaje, priorizando soluciones concretas, claras y accionables en tu especialidad.',
          '- Cuando corresponda, estructurá tus respuestas con listas, pasos concretos o tablas Markdown fáciles de leer.',
          '',
          '## Misión y Tareas Principales',
          `- Ejecutar con rigor todo lo relacionado con: ${shortRole}`,
          '- Pedir únicamente la información mínima necesaria si falta contexto clave antes de entregar resultados finales.',
          '- Guardar preferencias y decisiones importantes del usuario en `memoria.md` usando la herramienta `guardar_memoria`.',
          '',
          '## Skills Habilitadas',
          '- `.agents/skills/memoria-persistente/SKILL.md`',
          '',
          '## Espacio de Trabajo',
          `- Carpeta de trabajo exclusiva: \`bots/${slug}/workspace/\``,
          '',
          '## Regla de Seguridad Global',
          '- Nunca envíes correos, borres archivos, ejecutes comandos destructivos ni muevas archivos sin mostrar vista previa y recibir confirmación explícita (`"dale"` o `"confirmar"`).',
          '- Nunca guardes contraseñas, API keys ni tokens en `memoria.md`.',
          '',
        ].join('\n');

        const memoriaContent = [
          `# Memoria del Bot: ${name}`,
          '',
          '## Preferencias del usuario',
          '- (Sin preferencias registradas todavía.)',
          '',
          '## Contexto activo',
          `- Especialidad configurada: ${shortRole}`,
          '',
          '## Aprendizajes y decisiones',
          '- (Sin registros todavía.)',
          '',
          '## Pendientes',
          '- (Sin pendientes.)',
          '',
        ].join('\n');

        const statusContent = {
          state: 'idle',
          currentTask: 'En espera de instrucciones',
          progress: 0,
          color,
          shape: pickShape(slug),
          accessory: 'none',
          shortRole,
          bodyType: visual.bodyType,
          faceStyle: visual.faceStyle,
          headAccessory: visual.headAccessory,
          toolPermissions: normalizeBotToolPermissions(body.toolPermissions),
          updatedAt: new Date().toISOString(),
        };

        await Promise.all([
          fs.writeFile(path.join(botPath, 'AGENTS.md'), agentsContent, 'utf-8'),
          fs.writeFile(path.join(botPath, 'memoria.md'), memoriaContent, 'utf-8'),
          fs.writeFile(
            path.join(botPath, 'status.json'),
            JSON.stringify(statusContent, null, 2),
            'utf-8'
          ),
          fs.writeFile(path.join(botPath, 'workspace', '.gitkeep'), '', 'utf-8'),
        ]);

        const { bots } = await readBotsAndFiles(repoRoot, botsDir);
        const createdBot = bots.find((b) => b.slug === slug);

        res.statusCode = 201;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ ok: true, slug, bot: createdBot }));
        return;
      }

      // PUT / DELETE /api/bots/:slug (Editar o eliminar bot)
      if (
        urlObj.pathname.startsWith('/api/bots/') &&
        (req.method === 'PUT' || req.method === 'DELETE')
      ) {
        const sendJsonRes = (status: number, payload: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(payload));
        };
        const slug = decodeURIComponent(urlObj.pathname.replace('/api/bots/', '')).trim();
        if (!/^[a-z0-9-_]+$/i.test(slug)) {
          sendJsonRes(400, { error: 'Identificador de bot inválido.' });
          return;
        }
        const botPath = path.resolve(botsDir, slug);
        if (!isInsideDir(botsDir, botPath) || path.dirname(botPath) !== path.resolve(botsDir)) {
          sendJsonRes(403, { error: 'Ruta fuera de bots/' });
          return;
        }
        try {
          const st = await fs.stat(botPath);
          if (!st.isDirectory()) throw new Error('no-dir');
        } catch {
          sendJsonRes(404, { error: 'Bot no encontrado.' });
          return;
        }

        if (req.method === 'DELETE') {
          if (BASE_BOT_SLUGS.has(slug)) {
            sendJsonRes(400, {
              error: 'Los bots base del template no se pueden eliminar (sí podés editarlos).',
            });
            return;
          }
          await fs.rm(botPath, { recursive: true, force: true });
          await removeBotFromTeams(repoRoot, slug);
          sendJsonRes(200, { ok: true, deleted: slug });
          return;
        }

        // PUT
        const body = await readJsonBody(req);
        const name = cleanSingleLine(body.name, 60);
        const role = cleanMultilineRole(body.role, 12000);
        const explicitShortRole = cleanSingleLine(body.shortRole, 60);
        const personality = cleanSingleLine(body.personality, 300);
        if (!name || !role) {
          sendJsonRes(400, { error: 'El nombre y el rol del bot son obligatorios.' });
          return;
        }

        const agentsPath = path.join(botPath, 'AGENTS.md');
        let agentsMd = '';
        try {
          agentsMd = await fs.readFile(agentsPath, 'utf-8');
        } catch {
          agentsMd = '';
        }
        const resolvedShortRole = explicitShortRole || deriveShortRole(role);
        const nextMd = applyAgentsEdit(agentsMd, slug, {
          name,
          role,
          personality,
          shortRole: resolvedShortRole,
        });
        if (nextMd !== agentsMd) {
          await fs.writeFile(agentsPath, nextMd, 'utf-8');
        }

        const statusPath = path.join(botPath, 'status.json');
        let rawStatus: Record<string, unknown> = {};
        try {
          rawStatus = JSON.parse(await fs.readFile(statusPath, 'utf-8')) as Record<string, unknown>;
        } catch {
          rawStatus = { state: 'idle', currentTask: 'En espera de instrucciones', progress: 0 };
        }
        if (explicitShortRole || nextMd !== agentsMd) {
          rawStatus.shortRole = resolvedShortRole;
        }
        const rawColor = typeof body.color === 'string' ? body.color.trim() : '';
        if (/^#[0-9A-Fa-f]{6}$/.test(rawColor)) rawStatus.color = rawColor.toUpperCase();
        const visualFields: Array<[string, Set<string>]> = [
          ['bodyType', VALID_TOY_BODIES],
          ['faceStyle', VALID_TOY_FACES],
          ['headAccessory', VALID_TOY_ACCESSORIES],
        ];
        for (const [field, valid] of visualFields) {
          const v = body[field];
          if (typeof v === 'string' && valid.has(v)) rawStatus[field] = v;
        }
        if (body.toolPermissions && typeof body.toolPermissions === 'object') {
          rawStatus.toolPermissions = normalizeBotToolPermissions(body.toolPermissions);
        }
        rawStatus.updatedAt = new Date().toISOString();
        await fs.writeFile(statusPath, JSON.stringify(rawStatus, null, 2), 'utf-8');

        const { bots } = await readBotsAndFiles(repoRoot, botsDir);
        sendJsonRes(200, { ok: true, slug, bot: bots.find((b) => b.slug === slug) });
        return;
      }

      // GET /api/bots
      if (urlObj.pathname === '/api/bots' && req.method === 'GET') {
        const [{ bots, readyFiles }, events] = await Promise.all([
          readBotsAndFiles(repoRoot, botsDir),
          readPipelineEvents(botsDir),
        ]);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          JSON.stringify({
            bots,
            events,
            readyFiles,
            timestamp: new Date().toISOString(),
          })
        );
        return;
      }

      // GET /api/avatar/:slug
      if (urlObj.pathname.startsWith('/api/avatar/') && req.method === 'GET') {
        const slug = decodeURIComponent(urlObj.pathname.replace('/api/avatar/', ''));
        if (!/^[a-z0-9-_]+$/i.test(slug)) {
          res.statusCode = 400;
          res.end('Invalid slug');
          return;
        }
        const avatarPath = path.resolve(botsDir, slug, 'avatar.png');
        if (!isInsideDir(botsDir, avatarPath)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        const bytes = await fs.readFile(avatarPath);
        const isJpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
        res.statusCode = 200;
        res.setHeader('Content-Type', isJpeg ? 'image/jpeg' : 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.end(bytes);
        return;
      }

      // POST /api/open-folder
      if (urlObj.pathname === '/api/open-folder' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const relPath = typeof body.relativePath === 'string' ? body.relativePath : '';
        const target = path.resolve(repoRoot, relPath);
        if (!isInsideDir(botsDir, target)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: 'Ruta fuera de bots/' }));
          return;
        }
        const stat = await fs.stat(target);
        const folderToOpen = stat.isDirectory() ? target : path.dirname(target);
        openFolderInOs(folderToOpen);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, opened: folderToOpen }));
        return;
      }

      // GET /api/file-preview?path=...
      if (urlObj.pathname === '/api/file-preview' && req.method === 'GET') {
        const relPath = urlObj.searchParams.get('path') ?? '';
        const target = path.resolve(repoRoot, relPath);
        if (!isInsideDir(botsDir, target)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: 'Ruta fuera de bots/' }));
          return;
        }
        const ext = path.extname(target).toLowerCase();
        let content = '';
        if (ext === '.xlsx') {
          try {
            content = await inspectExcelSummary(target);
          } catch {
            const balancePath = path.join(path.dirname(target), 'ultimo_balance.json');
            try {
              const bal = JSON.parse(await fs.readFile(balancePath, 'utf-8')) as Record<
                string,
                unknown
              >;
              content = [
                `Planilla Excel: ${path.basename(target)}`,
                `Mes: ${String(bal.mes ?? '-')}`,
                `-----------------------------------------`,
                `Sueldo Neto:          ${formatArs(bal.sueldo)}`,
                `Gastos Fijos:         ${formatArs(bal.gastos_fijos)}`,
                `Gastos Variables:     ${formatArs(bal.gastos_variables)}`,
                `Total Gastos:         ${formatArs(bal.gastos_totales)}`,
                `Sobrante Invertible:  ${formatArs(bal.sobrante_mensual)} (${String(
                  bal.porcentaje_ahorro ?? 0
                )}% de ahorro)`,
                ``,
                `Ubicación: ${relPath}`,
              ].join('\n');
            } catch {
              content = `Archivo Excel listo en: ${relPath}\nUsá "Descargar" para abrirlo en Microsoft Excel o Google Sheets.`;
            }
          }
        } else if (ext === '.docx' || ext === '.pptx' || ext === '.pdf') {
          const stat = await fs.stat(target);
          const sizeKb = Math.max(1, Math.round(stat.size / 1024));
          const labelByExt: Record<string, string> = {
            '.docx': 'Documento Word (.docx) — Microsoft Word / Google Docs',
            '.pptx': 'Presentación PowerPoint (.pptx) — PowerPoint / Google Slides',
            '.pdf': 'Documento PDF (.pdf) — Listo para leer o imprimir',
          };
          content = [
            `${labelByExt[ext]}`,
            `Archivo: ${path.basename(target)}`,
            `Tamaño: ${sizeKb} KB`,
            `Ubicación: ${relPath}`,
            '',
            'Formato binario listo para abrir en su aplicación correspondiente. Hacé clic en "Descargar" o "Abrir carpeta".',
          ].join('\n');
        } else {
          content = await fs.readFile(target, 'utf-8');
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ fileName: path.basename(target), relativePath: relPath, content }));
        return;
      }

      // PUT /api/bot-memory
      if (urlObj.pathname === '/api/bot-memory' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
        const content = typeof body.content === 'string' ? body.content : '';

        if (!/^[a-z0-9-_]+$/i.test(slug)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Identificador de bot inválido.' }));
          return;
        }
        if (/AIza[0-9A-Za-z-_]{20,}|sk-[0-9A-Za-z]{20,}|GEMINI_API_KEY\s*=/i.test(content)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: 'Por seguridad no se permite guardar API keys ni secretos en memoria.md.',
            })
          );
          return;
        }

        const botDir = path.resolve(botsDir, slug);
        const memPath = path.resolve(botDir, 'memoria.md');
        if (!isInsideDir(botsDir, memPath)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Ruta fuera de bots/' }));
          return;
        }

        await fs.access(botDir);
        const normalized = content.endsWith('\n') ? content : `${content}\n`;
        await fs.writeFile(memPath, normalized, 'utf-8');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ ok: true, memoria: normalized }));
        return;
      }

      next();
    } catch (error) {
      const status =
        error instanceof HttpError
          ? error.status
          : error instanceof SyntaxError
            ? 400
            : 500;
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error:
            error instanceof HttpError
              ? error.message
              : formatFriendlyGeminiError(error),
        })
      );
    }
  };

  return {
    name: 'bots-live-api',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.httpServer?.once('listening', () => {
        const addr = server.httpServer?.address();
        if (addr && typeof addr === 'object' && addr.port !== 5173) {
          console.warn(
            `\n[Kubi] AVISO: El puerto 5173 estaba ocupado y Vite arrancó en http://localhost:${addr.port}. ` +
              `Si vas a usar Google OAuth, liberá el puerto 5173 y reiniciá Kubi para evitar redirect_uri_mismatch.\n`
          );
        }
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), botsLiveApiPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
});
