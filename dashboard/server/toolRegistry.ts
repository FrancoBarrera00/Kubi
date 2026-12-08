import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CATALOG_CONNECTORS,
  type StoredConnectorEntry,
} from './connectorsCatalog';
import {
  getEffectiveConnectorEntry,
  isConnectorConfigured,
  loadConnectorsStore,
} from './connectorsStore';
import { buildDirectConnectorTools } from './directConnectors';
import {
  discoverActiveMcpTools,
  executeMcpToolCall,
} from './mcpClient';
import {
  executeValidatedMovePlan,
  getPcSpecs,
  inspectFolder,
  validateAndBuildMovePlan,
  webFetchClean,
  youtubeResearch,
} from './tools/localSystem';
import {
  editOrGenerateImageWithNanoBanana,
  type InlineImageInput,
} from './tools/nanoBanana';
import {
  createExcelFile,
  createPdfFile,
  createPowerPointFile,
  createWordFile,
  type OfficeGenerationResult,
} from './officeGenerators';

export interface BotToolPermissions {
  googleSearch?: boolean;
  imageGeneration?: boolean;
  localPc?: boolean;
  webAndYoutube?: boolean;
  disabledConnectors?: string[];
}

export interface PendingActionCardData {
  actionId: string;
  botSlug: string;
  toolName: string;
  connectorId?: string;
  connectorName: string;
  title: string;
  summaryLines: string[];
  safetyNote?: string;
  status: 'pending' | 'executed' | 'cancelled' | 'failed';
  createdAt: string;
  resolvedAt?: string;
  resultSummary?: string;
}

export interface StoredPendingAction extends PendingActionCardData {
  args: Record<string, unknown>;
  userMessage: string;
  teamId?: string;
}

export interface UnifiedToolExecutionContext {
  repoRoot: string;
  botsDir: string;
  botSlug: string;
  apiKey: string;
  defaultNotifyTo?: string;
  currentTurnImages: InlineImageInput[];
  onAttachment: (att: {
    botSlug: string;
    fileName: string;
    downloadUrl: string;
    relativePath: string;
    summary?: string;
    mimeType?: string;
  }) => void;
  onSuggestedConnector: (info: { id: string; name: string }) => void;
  onStatusUpdate: (taskLabel: string, progress: number) => Promise<void>;
  executeLegacyWorkspaceTool: (
    toolName: string,
    args: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
}

export interface UnifiedToolEntry {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  access: 'read' | 'write';
  connectorId?: string;
  connectorName: string;
  statusLabel: (args: Record<string, unknown>) => string;
  buildPreview?: (
    args: Record<string, unknown>,
    repoRoot: string
  ) => {
    title: string;
    summaryLines: string[];
    safetyNote?: string;
  };
  execute: (
    args: Record<string, unknown>,
    ctx: UnifiedToolExecutionContext
  ) => Promise<Record<string, unknown>>;
}

export function normalizeBotToolPermissions(raw: unknown): BotToolPermissions {
  if (!raw || typeof raw !== 'object') {
    return {
      googleSearch: true,
      imageGeneration: true,
      localPc: true,
      webAndYoutube: true,
      disabledConnectors: [],
    };
  }
  const rec = raw as Record<string, unknown>;
  return {
    googleSearch: rec.googleSearch !== false,
    imageGeneration: rec.imageGeneration !== false,
    localPc: rec.localPc !== false,
    webAndYoutube: rec.webAndYoutube !== false,
    disabledConnectors: Array.isArray(rec.disabledConnectors)
      ? rec.disabledConnectors.filter((s): s is string => typeof s === 'string')
      : [],
  };
}

export async function readBotToolPermissions(
  botsDir: string,
  botSlug: string
): Promise<BotToolPermissions> {
  try {
    const raw = JSON.parse(
      await fs.readFile(path.join(botsDir, botSlug, 'status.json'), 'utf-8')
    ) as Record<string, unknown>;
    return normalizeBotToolPermissions(raw.toolPermissions);
  } catch {
    return normalizeBotToolPermissions(undefined);
  }
}

// ---------- Persistencia de Acciones Pendientes de Confirmación ----------

async function readPendingActionsMap(
  botsDir: string,
  botSlug: string
): Promise<Record<string, StoredPendingAction>> {
  const filePath = path.join(botsDir, botSlug, 'pending_actions.json');
  try {
    const parsed = JSON.parse(await fs.readFile(filePath, 'utf-8')) as {
      actions?: Record<string, StoredPendingAction>;
    };
    return parsed.actions && typeof parsed.actions === 'object' ? parsed.actions : {};
  } catch {
    return {};
  }
}

async function writePendingActionsMap(
  botsDir: string,
  botSlug: string,
  actions: Record<string, StoredPendingAction>
): Promise<void> {
  const filePath = path.join(botsDir, botSlug, 'pending_actions.json');
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  // Conservar las últimas 40 acciones
  const entries = Object.entries(actions).slice(-40);
  await fs.writeFile(
    filePath,
    JSON.stringify({ actions: Object.fromEntries(entries) }, null, 2),
    'utf-8'
  );
}

export async function savePendingActionForBot(
  botsDir: string,
  botSlug: string,
  action: StoredPendingAction
): Promise<void> {
  const map = await readPendingActionsMap(botsDir, botSlug);
  map[action.actionId] = action;
  await writePendingActionsMap(botsDir, botSlug, map);
}

export async function getPendingActionForBot(
  botsDir: string,
  botSlug: string,
  actionId: string
): Promise<StoredPendingAction | null> {
  const map = await readPendingActionsMap(botsDir, botSlug);
  return map[actionId] ?? null;
}

export async function updatePendingActionStatus(
  botsDir: string,
  botSlug: string,
  actionId: string,
  status: 'executed' | 'cancelled' | 'failed',
  resultSummary?: string
): Promise<StoredPendingAction | null> {
  const map = await readPendingActionsMap(botsDir, botSlug);
  const current = map[actionId];
  if (!current) return null;
  const updated: StoredPendingAction = {
    ...current,
    status,
    resolvedAt: new Date().toISOString(),
    ...(resultSummary ? { resultSummary } : {}),
  };
  map[actionId] = updated;
  await writePendingActionsMap(botsDir, botSlug, map);
  return updated;
}

// ---------- Construcción Dinámica del Registro de Herramientas ----------

const LEGACY_WORKSPACE_TOOL_SCHEMAS: Array<{
  name: string;
  description: string;
  statusLabel: string;
  parameters: Record<string, unknown>;
}> = [
  {
    name: 'generar_excel_gastos',
    description: 'Genera el Panel de Gastos Mensual (.xlsx) con KPIs y gráfico en bots/raul/workspace/ y actualiza ultimo_balance.json.',
    statusLabel: '📊 Generando planilla Excel ejecutiva...',
    parameters: {
      type: 'object',
      properties: {
        sueldo: { type: 'number', description: 'Sueldo neto mensual en ARS.' },
        mes: { type: 'string', description: 'Mes AAAA-MM (ej. 2026-12).' },
        gastos: {
          type: 'array',
          description: 'Lista de gastos del mes.',
          items: {
            type: 'object',
            properties: {
              categoria: { type: 'string', description: 'Categoría del gasto.' },
              concepto: { type: 'string', description: 'Descripción corta.' },
              tipo: { type: 'string', description: 'Fijo o Variable.' },
              monto: { type: 'number', description: 'Monto en ARS.' },
              fecha: { type: 'string', description: 'Fecha YYYY-MM-DD (opcional).' },
              estado: { type: 'string', description: 'Pagado o Pendiente (opcional).' },
            },
            required: ['categoria', 'concepto', 'tipo', 'monto'],
          },
        },
        notify_to: { type: 'string', description: 'Slug destinatario opcional (ej. "jose").' },
      },
      required: ['sueldo', 'gastos'],
    },
  },
  {
    name: 'leer_balance_raul',
    description: 'Lee bots/raul/workspace/ultimo_balance.json para obtener sueldo, gastos y sobrante invertible.',
    statusLabel: '📊 Leyendo último balance de Raúl...',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'guardar_memoria',
    description: 'Guarda una preferencia o aprendizaje en memoria.md del Kubi (nunca secretos ni contraseñas).',
    statusLabel: '🧠 Guardando en memoria...',
    parameters: {
      type: 'object',
      properties: {
        nota: { type: 'string', description: 'Dato o preferencia en 1 línea.' },
        seccion: { type: 'string', description: 'Sección destino en memoria.md.' },
      },
      required: ['nota'],
    },
  },
  {
    name: 'listar_archivos_workspace',
    description: 'Lista los archivos generados en el workspace/ del Kubi actual.',
    statusLabel: '📂 Revisando archivos del workspace...',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'guardar_plan_inversion',
    description: 'Guarda el plan de inversión en Markdown en bots/jose/workspace/Plan_Inversion_<mes>.md.',
    statusLabel: '📈 Guardando plan de inversión...',
    parameters: {
      type: 'object',
      properties: {
        mes: { type: 'string', description: 'Mes AAAA-MM.' },
        contenido_markdown: { type: 'string', description: 'Contenido Markdown completo.' },
      },
      required: ['mes', 'contenido_markdown'],
    },
  },
  {
    name: 'guardar_archivo_workspace',
    description: 'Guarda un entregable (.md, .csv, .txt, .json, .html) en workspace/ con tarjeta de descarga.',
    statusLabel: '💾 Guardando archivo entregable...',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'Nombre con extensión (ej. Informe.md).' },
        content: { type: 'string', description: 'Contenido completo.' },
        resumen: { type: 'string', description: 'Resumen corto (1 línea).' },
      },
      required: ['filename', 'content'],
    },
  },
];

export interface TurnToolIntent {
  needsLocalPc: boolean;
  needsGoogleWorkspace: boolean;
  needsNotes: boolean;
  needsDesignOrImage: boolean;
  needsWebOrYoutube: boolean;
  needsTasksOrCode: boolean;
  needsWorkspaceFiles: boolean;
  needsExcel: boolean;
  needsWord: boolean;
  needsPowerPoint: boolean;
  needsPdf: boolean;
  needsGenericDeliverable: boolean;
  needsCustomMcp: boolean;
  isGeneralChat: boolean;
  isComplexToolIntent: boolean;
}

export function classifyTurnToolIntent(params: {
  userMessage: string;
  hasImages?: boolean;
  hasAttachments?: boolean;
  isTeamMode?: boolean;
  customConnectorNames?: string[];
}): TurnToolIntent {
  const {
    userMessage,
    hasImages = false,
    hasAttachments = false,
    isTeamMode = false,
    customConnectorNames = [],
  } = params;
  const msg = (userMessage ?? '').trim();
  const lower = msg.toLowerCase();

  const needsLocalPc =
    /\b(?:pc|computadora|compu|notebook|laptop|placa(?:\s+de\s+video)?|gpu|cpu|procesador|ram|memoria\s+ram|disco|ssd|hdd|almacenamiento|espacio\s+en\s+disco|especificaciones|specs)\b/i.test(
      msg
    ) ||
    /\b(?:carpeta[s]?|descargas|downloads|escritorio|desktop|documentos|duplicados?|instaladores?)\b/i.test(
      msg
    ) ||
    /\b(?:ordenar|limpiar|mover|organizar|revisar|escanear|listar)\s+(?:mis\s+|las?\s+|los\s+|la\s+)?(?:carpetas?|archivos?|descargas|escritorio|documentos|fotos|im[aá]genes|videos)\b/i.test(
      msg
    );

  const hasPureDraftMail =
    /\b(?:redactar|escribir|armar|ayudame\s+a\s+(?:escribir|redactar))\s+(?:un\s+)?(?:mail|correo|email)\b/i.test(
      msg
    ) &&
    !/\b(?:enviar|envi[aá]|mandar|mand[aá]|revisar|revis[aá]|leer|le[eé]|bandeja|gmail|borrador\s+en\s+gmail|archivar)\b/i.test(
      msg
    );

  const needsGoogleWorkspace =
    /\b(?:google\s*calendar|calendario|evento[s]?|turno[s]?|agendar|agend[aá]|agenda\s+(?:de\s+)?(?:hoy|mañana|esta\s+semana|mi)|reuni[oó]n(?:es)?|gmail|google\s*drive|drive|bandeja\s+de\s+entrada)\b/i.test(
      msg
    ) ||
    (!hasPureDraftMail &&
      /\b(?:mail[s]?|correo[s]?|email[s]?)\b/i.test(msg) &&
      /\b(?:enviar|envi[aá]|mandar|mand[aá]|revisar|revis[aá]|leer|le[eé]|buscar|busc[aá]|listar|list[aá]|archivar|limpiar|no\s+le[ií]dos|recibidos|borrador|pendientes)\b/i.test(
        msg
      ));

  const needsNotes =
    /\b(?:notion|obsidian|b[oó]veda|vault|notebook\s*lm|base\s+de\s+datos)\b/i.test(msg) ||
    /\b(?:p[aá]gina[s]?\s+(?:de|en)\s+notion|mis\s+notas|guard[aá]r?\s+(?:una\s+)?nota|busc[aá]r?\s+en\s+(?:mis\s+)?notas|nota[s]?\s+en\s+(?:notion|obsidian|notebook))\b/i.test(
      msg
    );

  const needsDesignOrImage =
    hasImages ||
    /\b(?:canva|diseñ[oa]r?|flyer|p[oó]ster|poster|banner|logo|portada|miniatura|thumbnail|nano\s*banana)\b/i.test(
      msg
    ) ||
    /\b(?:edit[aá]r?|retoc[aá]r?|gener[aá]r?|cre[aá]r?|dibuj[aá]r?|mejor[aá]r?)\s+(?:esta\s+|la\s+|una\s+|mi\s+)?(?:foto|imagen|ilustraci[oó]n|gr[aá]fico|pieza)\b/i.test(
      msg
    );

  const needsWebOrYoutube =
    /https?:\/\/|www\./i.test(msg) ||
    /\b(?:internet|google|youtube|transcripci[oó]n|subt[ií]tulos?|cotizaci[oó]n|d[oó]lar|noticia[s]?|tendencia[s]?|nicho[s]?|clima\s+(?:en|de|hoy))\b/i.test(
      msg
    ) ||
    /\b(?:busc[aá]r?|investig[aá]r?|averigu[aá]r?|precio[s]?\s+(?:de|del|actual)|video[s]?\s+(?:de|en|sobre))\b/i.test(
      msg
    );

  const needsTasksOrCode =
    /\b(?:todoist|tareas?\s+(?:pendientes|de\s+hoy|en\s+todoist)|github|repositorio[s]?|repo[s]?|issue[s]?|pull\s+request)\b/i.test(
      msg
    );

  const needsExcel =
    /\b(?:excel|xlsx|sheet[s]?|planilla[s]?|gastos|presupuesto[s]?|tabla[s]?|dashboard)\b/i.test(
      msg
    );

  const needsWord =
    /\b(?:word|docx|documento[s]?|informe[s]?|contrato[s]?|carta[s]?|doc)\b/i.test(msg);

  const needsPowerPoint =
    /\b(?:powerpoint|pptx|presentaci[oó]n(?:es)?|diapositivas?|slides?|pitch)\b/i.test(msg);

  const needsPdf =
    /\b(?:pdf|comprobante[s]?|reporte[s]?|resumen\s+descargable|cv|curr[ií]culum)\b/i.test(msg);

  const needsGenericDeliverable =
    /\b(?:archivo\s+descargable|descargable|entregable|exportar|(?:armame|creame|generame|haceme|preparame)\s+(?:un\s+)?archivo)\b/i.test(
      msg
    );

  const needsOfficeAny =
    needsExcel || needsWord || needsPowerPoint || needsPdf || needsGenericDeliverable;

  const needsWorkspaceFiles =
    isTeamMode ||
    hasAttachments ||
    /\b(?:excel|xlsx|planilla|panel\s+de\s+gastos|sueldo|balance|inversi[oó]n|invertir|cartera[s]?|2027|descargable|exportar|workspace|archivos?\s+generados|guard[aá]r?\s+(?:archivo|reporte|informe|tabla|en\s+(?:tu\s+)?memoria)|record[aá]\s+que|acordate\s+que|no\s+te\s+olvides\s+que)\b/i.test(
      msg
    );

  const mentionsCustomName = customConnectorNames.some((n) => {
    const clean = n.trim().toLowerCase();
    return clean.length >= 2 && lower.includes(clean);
  });
  const needsCustomMcp =
    mentionsCustomName || /\b(?:mcp|conector(?:es)?|app[s]?\s+conectada[s]?)\b/i.test(msg);

  const isGeneralChat = !(
    needsLocalPc ||
    needsGoogleWorkspace ||
    needsNotes ||
    needsDesignOrImage ||
    needsWebOrYoutube ||
    needsTasksOrCode ||
    needsWorkspaceFiles ||
    needsOfficeAny ||
    needsCustomMcp
  );

  const isComplexToolIntent =
    /\b(?:ordenar|limpiar|mover|organizar|renombrar)\s+(?:mis\s+|las?\s+|los\s+|la\s+)?(?:carpetas?|archivos?|descargas|escritorio|documentos)\b/i.test(
      msg
    ) ||
    /\b(?:cre[aá]r?|edit[aá]r?|diseñ[aá]r?|arm[aá]r?|guard[aá]r?)\b.*\b(?:canva|notion|flyer|p[aá]gina\s+en\s+notion|base\s+de\s+datos)\b/i.test(
      msg
    ) ||
    /\b(?:gener[aá]r?|arm[aá]r?)\b.*\b(?:excel|planilla|panel\s+de\s+gastos|plan\s+de\s+inversi[oó]n|carteras)\b/i.test(
      msg
    ) ||
    (msg.includes('```') && msg.length > 900) ||
    msg.length > 2600 ||
    /\b(?:analiz[aá]\s+(?:en\s+profundidad|a\s+fondo|detalladamente|completamente|este\s+c[oó]digo)|auditor[ií]a\s+completa|plan\s+estrat[eé]gico|arquitectura\s+completa|compar[aá]\s+en\s+detalle|m[uú]ltiples\s+herramientas|investigaci[oó]n\s+profunda)\b/i.test(
      msg
    );

  return {
    needsLocalPc,
    needsGoogleWorkspace,
    needsNotes,
    needsDesignOrImage,
    needsWebOrYoutube,
    needsTasksOrCode,
    needsWorkspaceFiles,
    needsExcel,
    needsWord,
    needsPowerPoint,
    needsPdf,
    needsGenericDeliverable,
    needsCustomMcp,
    isGeneralChat,
    isComplexToolIntent,
  };
}

function summarizeGenericMcpArgs(args: Record<string, unknown>): string[] {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null || v === '') continue;
    const formatted =
      typeof v === 'string'
        ? v.slice(0, 180)
        : JSON.stringify(v).slice(0, 180);
    lines.push(`${k}: ${formatted}`);
    if (lines.length >= 6) break;
  }
  return lines.length > 0 ? lines : ['Acción solicitada sobre conector externo.'];
}

export async function buildTurnToolSuite(params: {
  repoRoot: string;
  botsDir: string;
  botSlug: string;
  userMessage?: string;
  quotaSaver?: boolean;
  hasImages?: boolean;
  hasAttachments?: boolean;
  isTeamMode?: boolean;
}): Promise<{
  toolsMap: Map<string, UnifiedToolEntry>;
  googleSearchEnabled: boolean;
  connectorsPromptSection: string;
  disconnectedCatalog: Array<{ id: string; name: string }>;
  intent: TurnToolIntent;
}> {
  const {
    repoRoot,
    botsDir,
    botSlug,
    userMessage = '',
    quotaSaver = false,
    hasImages = false,
    hasAttachments = false,
    isTeamMode = false,
  } = params;
  const perms = await readBotToolPermissions(botsDir, botSlug);
  const disabledSet = new Set(perms.disabledConnectors ?? []);
  const store = await loadConnectorsStore(repoRoot);

  const customNames = Object.values(store)
    .filter((e) => e.isCustom)
    .flatMap((e) => [e.name || '', e.id.replace(/^custom-/, '')])
    .filter(Boolean);

  const intent = classifyTurnToolIntent({
    userMessage,
    hasImages,
    hasAttachments,
    isTeamMode,
    customConnectorNames: customNames,
  });

  const filterByIntent = quotaSaver && Boolean(userMessage.trim());
  const toolsMap = new Map<string, UnifiedToolEntry>();

  const nowLocal = new Date().toLocaleString('es-AR', {
    dateStyle: 'full',
    timeStyle: 'short',
  });

  // Modo Ahorro + charla general: cero esquemas pesados de herramientas, cero llamadas MCP
  if (filterByIntent && intent.isGeneralChat) {
    const minimalPromptSection = [
      '---',
      `Fecha y hora local actual del usuario: ${nowLocal}.`,
    ].join('\n');

    return {
      toolsMap,
      googleSearchEnabled: false,
      connectorsPromptSection: minimalPromptSection,
      disconnectedCatalog: [],
      intent,
    };
  }

  // 1. Herramientas base de workspace y memoria
  if (!filterByIntent || intent.needsWorkspaceFiles) {
    for (const legacy of LEGACY_WORKSPACE_TOOL_SCHEMAS) {
      toolsMap.set(legacy.name, {
        name: legacy.name,
        description: legacy.description,
        parameters: legacy.parameters,
        access: 'read',
        connectorName: 'Workspace Local',
        statusLabel: () => legacy.statusLabel,
        execute: (args, ctx) => ctx.executeLegacyWorkspaceTool(legacy.name, args),
      });
    }
  }

  // 1b. Suite de Documentos Office (.xlsx, .docx, .pptx) y PDF (.pdf)
  const officeAllowed = perms.localPc !== false;
  const hasSpecificOffice =
    intent.needsExcel || intent.needsWord || intent.needsPowerPoint || intent.needsPdf;
  const injectAllOffice = !filterByIntent || (!hasSpecificOffice && intent.needsGenericDeliverable);
  const wantExcel = officeAllowed && (injectAllOffice || intent.needsExcel);
  const wantWord = officeAllowed && (injectAllOffice || intent.needsWord);
  const wantPowerPoint = officeAllowed && (injectAllOffice || intent.needsPowerPoint);
  const wantPdf = officeAllowed && (injectAllOffice || intent.needsPdf);
  const activeOfficeTools: string[] = [];

  const emitOfficeAttachment = (
    res: OfficeGenerationResult,
    ctx: UnifiedToolExecutionContext
  ): Record<string, unknown> => {
    if (res.ok && res.fileName && res.downloadUrl && res.relativePath) {
      ctx.onAttachment({
        botSlug: ctx.botSlug,
        fileName: res.fileName,
        downloadUrl: res.downloadUrl,
        relativePath: res.relativePath,
        summary: res.summary,
        mimeType: res.mimeType,
      });
    }
    return res as unknown as Record<string, unknown>;
  };

  if (wantExcel) {
    activeOfficeTools.push('create_excel_file');
    toolsMap.set('create_excel_file', {
      name: 'create_excel_file',
      description:
        'Genera un Excel (.xlsx) real con hojas estilizadas, fórmulas en inglés (SUM, SUMIF, AVERAGE) y formatos moneda/porcentaje.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Nombre del archivo (ej. Presupuesto_2026.xlsx).' },
          sheets: {
            type: 'array',
            description: 'Hojas del libro Excel.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Nombre de la pestaña.' },
                columns: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Encabezados de columna.',
                },
                rows: {
                  type: 'array',
                  description: 'Filas de datos (celdas que empiecen con "=" se guardan como fórmula real en inglés).',
                  items: { type: 'array' },
                },
                currencyColumns: {
                  type: 'array',
                  description: 'Índices (0-based) o nombres de columnas con formato moneda.',
                },
                percentColumns: {
                  type: 'array',
                  description: 'Índices (0-based) o nombres de columnas con formato porcentaje.',
                },
                themeColor: { type: 'string', description: 'Color hex de cabecera (defecto #1E293B).' },
              },
              required: ['name', 'columns', 'rows'],
            },
          },
        },
        required: ['filename', 'sheets'],
      },
      access: 'read',
      connectorName: 'Documentos Office',
      statusLabel: () => '📊 Generando archivo Excel (.xlsx)...',
      execute: async (args, ctx) => {
        const res = await createExcelFile(ctx.botsDir, ctx.botSlug, args);
        return emitOfficeAttachment(res, ctx);
      },
    });
  }

  if (wantWord) {
    activeOfficeTools.push('create_word_file');
    toolsMap.set('create_word_file', {
      name: 'create_word_file',
      description:
        'Genera un documento Word (.docx) real con títulos, párrafos, viñetas, tablas y notas destacadas.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Nombre del archivo (ej. Informe_Mensual.docx).' },
          title: { type: 'string', description: 'Título principal H1.' },
          subtitle: { type: 'string', description: 'Subtítulo o bajada opcional.' },
          sections: {
            type: 'array',
            description: 'Secciones del documento.',
            items: {
              type: 'object',
              properties: {
                heading: { type: 'string', description: 'Subtítulo H2.' },
                paragraphs: { type: 'array', items: { type: 'string' } },
                bullets: { type: 'array', items: { type: 'string' } },
                table: {
                  type: 'object',
                  properties: {
                    headers: { type: 'array', items: { type: 'string' } },
                    rows: { type: 'array', items: { type: 'array' } },
                  },
                },
                callout: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    text: { type: 'string' },
                  },
                },
              },
            },
          },
        },
        required: ['filename', 'title', 'sections'],
      },
      access: 'read',
      connectorName: 'Documentos Office',
      statusLabel: () => '📝 Generando documento Word (.docx)...',
      execute: async (args, ctx) => {
        const res = await createWordFile(ctx.botsDir, ctx.botSlug, args);
        return emitOfficeAttachment(res, ctx);
      },
    });
  }

  if (wantPowerPoint) {
    activeOfficeTools.push('create_powerpoint_file');
    toolsMap.set('create_powerpoint_file', {
      name: 'create_powerpoint_file',
      description:
        'Genera una presentación PowerPoint (.pptx) 16:9 con portadas, viñetas, columnas, KPIs y tablas.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Nombre del archivo (ej. Pitch_Comercial.pptx).' },
          title: { type: 'string', description: 'Título principal.' },
          subtitle: { type: 'string', description: 'Subtítulo opcional.' },
          theme: {
            type: 'string',
            enum: ['dark', 'light', 'corporate'],
            description: 'Tema visual de la presentación.',
          },
          slides: {
            type: 'array',
            description: 'Diapositivas de la presentación.',
            items: {
              type: 'object',
              properties: {
                layout: {
                  type: 'string',
                  enum: ['title', 'bullets', 'two_column', 'kpi', 'table'],
                },
                heading: { type: 'string' },
                subheading: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                leftColumn: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    bullets: { type: 'array', items: { type: 'string' } },
                  },
                },
                rightColumn: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    bullets: { type: 'array', items: { type: 'string' } },
                  },
                },
                kpis: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      value: { type: 'string' },
                      detail: { type: 'string' },
                    },
                  },
                },
                table: {
                  type: 'object',
                  properties: {
                    headers: { type: 'array', items: { type: 'string' } },
                    rows: { type: 'array', items: { type: 'array' } },
                  },
                },
                speakerNotes: { type: 'string' },
              },
              required: ['layout', 'heading'],
            },
          },
        },
        required: ['filename', 'title', 'slides'],
      },
      access: 'read',
      connectorName: 'Documentos Office',
      statusLabel: () => '📽️ Generando presentación PowerPoint (.pptx)...',
      execute: async (args, ctx) => {
        const res = await createPowerPointFile(ctx.botsDir, ctx.botSlug, args);
        return emitOfficeAttachment(res, ctx);
      },
    });
  }

  if (wantPdf) {
    activeOfficeTools.push('create_pdf_file');
    toolsMap.set('create_pdf_file', {
      name: 'create_pdf_file',
      description:
        'Genera un PDF (.pdf) A4 prolijo con cabecera, secciones, tablas paginadas y bloque de totales.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Nombre del archivo (ej. Presupuesto.pdf).' },
          title: { type: 'string', description: 'Título principal.' },
          subtitle: { type: 'string', description: 'Subtítulo opcional.' },
          metadata: {
            type: 'object',
            properties: {
              author: { type: 'string' },
              date: { type: 'string' },
              subject: { type: 'string' },
            },
          },
          sections: {
            type: 'array',
            description: 'Secciones del PDF.',
            items: {
              type: 'object',
              properties: {
                heading: { type: 'string' },
                paragraphs: { type: 'array', items: { type: 'string' } },
                bullets: { type: 'array', items: { type: 'string' } },
                table: {
                  type: 'object',
                  properties: {
                    headers: { type: 'array', items: { type: 'string' } },
                    rows: { type: 'array', items: { type: 'array' } },
                  },
                },
                summaryBlock: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          label: { type: 'string' },
                          value: { type: 'string' },
                          highlight: { type: 'boolean' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        required: ['filename', 'title', 'sections'],
      },
      access: 'read',
      connectorName: 'Documentos Office',
      statusLabel: () => '📄 Generando documento PDF (.pdf)...',
      execute: async (args, ctx) => {
        const res = await createPdfFile(ctx.botsDir, ctx.botSlug, args);
        return emitOfficeAttachment(res, ctx);
      },
    });
  }

  // 2. Bloque 1: Herramientas Locales de PC (CPU/GPU/RAM/Discos + Inspección y Orden de Carpetas)
  const loadLocalPc = perms.localPc !== false && (!filterByIntent || intent.needsLocalPc);
  if (loadLocalPc) {
    toolsMap.set('get_pc_specs', {
      name: 'get_pc_specs',
      description: 'Lee CPU, GPU, RAM total/libre, discos y SO reales de la PC del usuario.',
      parameters: { type: 'object', properties: {} },
      access: 'read',
      connectorName: 'PC Local',
      statusLabel: () => '🔍 Leyendo componentes de tu PC...',
      execute: () => getPcSpecs(),
    });

    toolsMap.set('inspect_folder', {
      name: 'inspect_folder',
      description:
        'Escanea en solo lectura una carpeta local (Descargas, Escritorio, Documentos o ruta) detectando pesados y duplicados.',
      parameters: {
        type: 'object',
        properties: {
          folder: {
            type: 'string',
            description: 'Alias ("Descargas", "Escritorio", "Documentos") o ruta local.',
          },
          include_subfolders: {
            type: 'boolean',
            description: 'Escanear un nivel de subcarpetas.',
          },
        },
        required: ['folder'],
      },
      access: 'read',
      connectorName: 'Archivos de PC',
      statusLabel: (args) => `📂 Escaneando carpeta ${String(args.folder ?? 'Descargas')}...`,
      execute: (args, ctx) => inspectFolder(args, ctx.repoRoot),
    });

    toolsMap.set('organize_or_move_files', {
      name: 'organize_or_move_files',
      description:
        'Organiza o aparta archivos en subcarpetas (sin borrado permanente y siempre con confirmación visual previa).',
      parameters: {
        type: 'object',
        properties: {
          baseFolder: {
            type: 'string',
            description: 'Carpeta base (ej. "Descargas" o ruta de inspect_folder).',
          },
          mode: {
            type: 'string',
            enum: ['organize', 'review_trash'],
            description: '"organize" para ordenar; "review_trash" para apartar basura/duplicados.',
          },
          sendToRecycleBin: {
            type: 'boolean',
            description: 'Solo en review_trash: true para Papelera, false para _Para_Revisar_Kubi.',
          },
          operations: {
            type: 'array',
            description: 'Movimientos propuestos.',
            items: {
              type: 'object',
              properties: {
                sourcePath: { type: 'string', description: 'Archivo o ruta dentro de baseFolder.' },
                targetSubfolder: { type: 'string', description: 'Subcarpeta destino.' },
                newName: { type: 'string', description: 'Nuevo nombre opcional.' },
                reason: { type: 'string', description: 'Motivo breve.' },
              },
              required: ['sourcePath'],
            },
          },
        },
        required: ['baseFolder', 'operations'],
      },
      access: 'write',
      connectorName: 'Organizador Seguro de Archivos',
      statusLabel: () => '🗂️ Moviendo y organizando archivos aprobados...',
      buildPreview: (args, repoRoot) => {
        const plan = validateAndBuildMovePlan(args, repoRoot);
        return {
          title:
            plan.mode === 'review_trash'
              ? `Apartar ${plan.items.length} archivo(s) para limpieza segura`
              : `Organizar ${plan.items.length} archivo(s) en ${path.basename(plan.baseFolder)}`,
          summaryLines: plan.summaryLines,
          safetyNote: plan.sendToRecycleBin
            ? 'Se envían a la Papelera de reciclaje (recuperables, sin borrado permanente).'
            : 'Cero borrado permanente · Si un nombre existe no se sobrescribe · Se guarda respaldo de deshacer.',
        };
      },
      execute: (args, ctx) => executeValidatedMovePlan(args, ctx.repoRoot),
    });
  }

  // 3. Web Fetch y YouTube Research
  const loadWebYoutube = perms.webAndYoutube !== false && (!filterByIntent || intent.needsWebOrYoutube);
  if (loadWebYoutube) {
    toolsMap.set('web_fetch', {
      name: 'web_fetch',
      description: 'Lee el contenido textual limpio de una URL pública.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL http:// o https://' },
        },
        required: ['url'],
      },
      access: 'read',
      connectorName: 'Lectura Web',
      statusLabel: (args) => {
        try {
          return `🌐 Leyendo ${new URL(String(args.url ?? '')).hostname}...`;
        } catch {
          return '🌐 Leyendo página web...';
        }
      },
      execute: (args) => webFetchClean(args),
    });

    const ytEntry = getEffectiveConnectorEntry('youtube', store);
    const ytMeta = CATALOG_CONNECTORS.find((c) => c.id === 'youtube');
    if (isConnectorConfigured(ytMeta, ytEntry) && !disabledSet.has('youtube')) {
      toolsMap.set('youtube_research', {
        name: 'youtube_research',
        description:
          'Busca videos en YouTube o analiza un video por URL/ID extrayendo datos y transcripción.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Tema o nicho a buscar.' },
            video_url_or_id: { type: 'string', description: 'URL o ID de video puntual.' },
            max_results: { type: 'number', description: 'Cantidad de resultados (defecto 8, máx. 15).' },
            include_transcripts_count: { type: 'number', description: 'Transcripciones a extraer (0-3).' },
          },
        },
        access: 'read',
        connectorId: 'youtube',
        connectorName: 'YouTube Investigación',
        statusLabel: (args) =>
          args.video_url_or_id
            ? '🎬 Extrayendo transcripción y datos de YouTube...'
            : `🎬 Investigando en YouTube: "${String(args.query ?? '').slice(0, 34)}"...`,
        execute: (args) => youtubeResearch(args),
      });
    }
  }

  // 4. Nano Banana 2.1 — Edición y generación de imágenes
  const loadImageGen =
    perms.imageGeneration !== false && (!filterByIntent || intent.needsDesignOrImage);
  if (loadImageGen) {
    toolsMap.set('edit_or_generate_image', {
      name: 'edit_or_generate_image',
      description: 'Genera una imagen nueva o edita una foto adjunta usando Nano Banana 2.1.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Instrucción visual detallada.' },
          use_attached_image: {
            type: 'boolean',
            description: 'true para editar foto adjunta; false para generar desde cero.',
          },
          source_image_name: { type: 'string', description: 'Nombre de imagen si hay varias.' },
          aspect_ratio: {
            type: 'string',
            enum: ['1:1', '16:9', '9:16', '4:3', '3:4'],
            description: 'Relación de aspecto.',
          },
          filename_hint: { type: 'string', description: 'Nombre sugerido del PNG.' },
        },
        required: ['prompt'],
      },
      access: 'read',
      connectorName: 'Nano Banana 2.1',
      statusLabel: (args) =>
        args.use_attached_image === false
          ? '🎨 Generando imagen con Nano Banana...'
          : '🎨 Editando imagen con Nano Banana...',
      execute: async (args, ctx) => {
        const res = await editOrGenerateImageWithNanoBanana({
          apiKey: ctx.apiKey,
          botsDir: ctx.botsDir,
          botSlug: ctx.botSlug,
          prompt: String(args.prompt ?? ''),
          useAttachedImage:
            typeof args.use_attached_image === 'boolean'
              ? args.use_attached_image
              : ctx.currentTurnImages.length > 0,
          sourceImageName:
            typeof args.source_image_name === 'string' ? args.source_image_name : undefined,
          aspectRatio: typeof args.aspect_ratio === 'string' ? args.aspect_ratio : undefined,
          filenameHint: typeof args.filename_hint === 'string' ? args.filename_hint : undefined,
          currentTurnImages: ctx.currentTurnImages,
        });

        if (res.ok && res.fileName && res.downloadUrl && res.relativePath) {
          ctx.onAttachment({
            botSlug: ctx.botSlug,
            fileName: res.fileName,
            downloadUrl: res.downloadUrl,
            relativePath: res.relativePath,
            summary: res.caption || 'Imagen lista con Nano Banana',
            mimeType: res.mimeType || 'image/png',
          });
        }
        return res as unknown as Record<string, unknown>;
      },
    });
  }

  // 5. Conectores del Catálogo + Servidores MCP (filtrados por intención si Modo Ahorro está activo)
  const shouldLoadConnector = (entry: StoredConnectorEntry): boolean => {
    if (!filterByIntent) return true;
    if (entry.isCustom) return intent.needsCustomMcp;
    switch (entry.id) {
      case 'google-workspace':
        return intent.needsGoogleWorkspace;
      case 'notion':
      case 'obsidian':
      case 'notebooklm':
        return intent.needsNotes;
      case 'canva':
        return intent.needsDesignOrImage;
      case 'todoist':
      case 'github':
        return intent.needsTasksOrCode;
      case 'youtube':
        return intent.needsWebOrYoutube;
      default:
        return intent.needsCustomMcp;
    }
  };

  const connectedLabels: string[] = [];
  const disconnectedCatalog: Array<{ id: string; name: string }> = [];

  const allEntries: Array<{ metaName: string; entry: StoredConnectorEntry; connected: boolean }> = [];
  for (const meta of CATALOG_CONNECTORS) {
    const entry = getEffectiveConnectorEntry(meta.id, store)!;
    const connected = isConnectorConfigured(meta, entry);
    allEntries.push({ metaName: meta.name, entry, connected });
  }
  for (const [, customEntry] of Object.entries(store)) {
    if (!customEntry.isCustom) continue;
    allEntries.push({
      metaName: customEntry.name || customEntry.id,
      entry: customEntry,
      connected: isConnectorConfigured(undefined, customEntry),
    });
  }

  for (const { metaName, entry, connected } of allEntries) {
    if (!shouldLoadConnector(entry)) continue;

    if (!connected) {
      disconnectedCatalog.push({ id: entry.id, name: metaName });
      continue;
    }
    if (disabledSet.has(entry.id)) {
      disconnectedCatalog.push({
        id: entry.id,
        name: `${metaName} (desactivado en los permisos de este Kubi)`,
      });
      continue;
    }

    if (entry.id !== 'youtube') {
      connectedLabels.push(metaName);
    }

    if (!entry.isCustom && (entry.mode === 'easy' || entry.mode === 'oauth')) {
      const directTools = buildDirectConnectorTools(entry, repoRoot);
      for (const dt of directTools) {
        toolsMap.set(dt.name, {
          name: dt.name,
          description: dt.description,
          parameters: dt.parameters,
          access: dt.access,
          connectorId: dt.connectorId,
          connectorName: dt.connectorName,
          statusLabel: () => dt.statusLabel,
          buildPreview: dt.buildPreview
            ? (args) => dt.buildPreview!(args)
            : undefined,
          execute: (args) => dt.execute(args),
        });
      }
    }

    if ((entry.isCustom || entry.mode === 'mcp') && entry.mcp) {
      const mcpCfg = entry.mcp;
      const mcpTools = await discoverActiveMcpTools(entry.id, metaName, mcpCfg);
      for (const mt of mcpTools) {
        toolsMap.set(mt.exposedName, {
          name: mt.exposedName,
          description: mt.description.length > 180 ? `${mt.description.slice(0, 177)}...` : mt.description,
          parameters: mt.parametersSchema,
          access: mt.access,
          connectorId: mt.connectorId,
          connectorName: mt.connectorName,
          statusLabel: () => `🔌 ${mt.connectorName}: ejecutando ${mt.originalName}...`,
          buildPreview:
            mt.access === 'write'
              ? (args) => ({
                  title: `${mt.connectorName}: ${mt.originalName}`,
                  summaryLines: summarizeGenericMcpArgs(args),
                })
              : undefined,
          execute: (args) =>
            executeMcpToolCall(mt.connectorId, mt.connectorName, mcpCfg, mt.originalName, args),
        });
      }
    }
  }

  // 6. Herramienta liviana para mostrar el botón rápido "Abrir Conectores" cuando falta conectar una app
  if (disconnectedCatalog.length > 0) {
    toolsMap.set('suggest_open_connector', {
      name: 'suggest_open_connector',
      description: 'Muestra el botón "Abrir Conectores" cuando el usuario pide usar una app desconectada.',
      parameters: {
        type: 'object',
        properties: {
          connectorId: {
            type: 'string',
            description: 'ID del conector: canva, google-workspace, notion, notebooklm, obsidian, todoist o github.',
          },
        },
        required: ['connectorId'],
      },
      access: 'read',
      connectorName: 'Guía de Conectores',
      statusLabel: () => '🔌 Verificando conector requerido...',
      execute: async (args, ctx) => {
        const rawId = String(args.connectorId ?? '').trim().toLowerCase();
        const hit =
          disconnectedCatalog.find((d) => d.id === rawId) ??
          disconnectedCatalog.find((d) => d.name.toLowerCase().includes(rawId)) ??
          disconnectedCatalog[0];
        if (hit) {
          ctx.onSuggestedConnector({ id: hit.id, name: hit.name });
        }
        return {
          ok: true,
          connectorConnected: false,
          connectorId: hit?.id ?? rawId,
          connectorName: hit?.name ?? rawId,
          instructionForAssistant:
            'Respondé en 1 sola frase amigable en español rioplatense indicando que falta conectar esa app en Ajustes → Conectores (el usuario ya verá el botón "Abrir Conectores" debajo de tu mensaje).',
        };
      },
    });
  }

  const googleSearchEnabled =
    perms.googleSearch !== false && (!filterByIntent || intent.needsWebOrYoutube);

  const connectorsPromptSection = [
    '---',
    '## Capacidades Reales Activas en este turno:',
    `- Fecha y hora local: ${nowLocal} (ISO: ${new Date().toISOString()}).`,
    googleSearchEnabled
      ? '- Google Search nativo activo para datos actuales, precios, noticias y tendencias.'
      : '',
    loadLocalPc
      ? '- PC local activa: `get_pc_specs`, `inspect_folder` y `organize_or_move_files` (con confirmación visual).'
      : '',
    activeOfficeTools.length > 0
      ? `- Documentos Office/PDF reales activos: ${activeOfficeTools
          .map((t) => `\`${t}\``)
          .join(', ')}. Usalos para entregar binarios reales (.xlsx con fórmulas en inglés como SUM/SUMIF/AVERAGE/IFERROR, .docx, .pptx o .pdf) en vez de limitarte a texto plano o .csv.`
      : '',
    loadWebYoutube ? '- Web y YouTube activos: `web_fetch` y `youtube_research`.' : '',
    loadImageGen ? '- Nano Banana 2.1 activo: `edit_or_generate_image`.' : '',
    connectedLabels.length > 0 ? `- Apps conectadas activas: ${connectedLabels.join(', ')}.` : '',
    disconnectedCatalog.length > 0
      ? `- Apps DESCONECTADAS solicitadas: ${disconnectedCatalog
          .map((d) => `${d.name} [id="${d.id}"]`)
          .join(', ')}. Si piden usarlas, llamá a \`suggest_open_connector\` y guiá en 1 frase.`
      : '',
    '- Para acciones de escritura, llamá directo a la herramienta: el sistema mostrará la Tarjeta de Confirmación Visual antes de ejecutar.',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    toolsMap,
    googleSearchEnabled,
    connectorsPromptSection,
    disconnectedCatalog,
    intent,
  };
}
