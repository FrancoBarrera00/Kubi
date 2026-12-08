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
    description:
      'Ejecuta generador_excel_gastos.py para crear el Panel de Gastos Mensual (.xlsx) con KPIs, fórmulas SUM/SUMIF y gráfico nativo en bots/raul/workspace/ y actualiza ultimo_balance.json.',
    statusLabel: '📊 Generando planilla Excel ejecutiva...',
    parameters: {
      type: 'object',
      properties: {
        sueldo: {
          type: 'number',
          description: 'Sueldo neto mensual del usuario en pesos argentinos (ARS).',
        },
        mes: {
          type: 'string',
          description: 'Mes del panel en formato AAAA-MM (ej. 2026-12).',
        },
        gastos: {
          type: 'array',
          description: 'Lista de gastos fijos y variables del mes.',
          items: {
            type: 'object',
            properties: {
              categoria: { type: 'string', description: 'Ej. Vivienda, Servicios, Supermercado' },
              concepto: { type: 'string', description: 'Descripción corta del gasto' },
              tipo: { type: 'string', description: 'Fijo o Variable' },
              monto: { type: 'number', description: 'Monto numérico en ARS' },
              fecha: { type: 'string', description: 'Fecha YYYY-MM-DD (opcional)' },
              estado: { type: 'string', description: 'Pagado o Pendiente (opcional)' },
            },
            required: ['categoria', 'concepto', 'tipo', 'monto'],
          },
        },
        notify_to: {
          type: 'string',
          description: 'Opcional: slug del bot destinatario (ej. "jose") para animar transferencia.',
        },
      },
      required: ['sueldo', 'gastos'],
    },
  },
  {
    name: 'leer_balance_raul',
    description:
      'Lee bots/raul/workspace/ultimo_balance.json para conocer sueldo, gastos totales y sobrante mensual invertible.',
    statusLabel: '📊 Leyendo último balance de Raúl...',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'guardar_memoria',
    description:
      'Guarda una nueva preferencia, regla o aprendizaje útil en memoria.md del Kubi actual (jamás contraseñas ni tokens).',
    statusLabel: '🧠 Guardando en memoria...',
    parameters: {
      type: 'object',
      properties: {
        nota: { type: 'string', description: 'Dato o preferencia concreta en 1 línea.' },
        seccion: {
          type: 'string',
          description:
            'Sección destino: Preferencias del usuario, Contexto activo, Aprendizajes y decisiones o Pendientes.',
        },
      },
      required: ['nota'],
    },
  },
  {
    name: 'listar_archivos_workspace',
    description: 'Lista los archivos generados dentro del workspace/ del Kubi actual.',
    statusLabel: '📂 Revisando archivos del workspace...',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'guardar_plan_inversion',
    description:
      'Guarda el informe completo de inversión en Markdown en bots/jose/workspace/Plan_Inversion_<mes>.md.',
    statusLabel: '📈 Guardando plan de inversión...',
    parameters: {
      type: 'object',
      properties: {
        mes: { type: 'string', description: 'Mes en formato AAAA-MM (ej. 2026-12).' },
        contenido_markdown: { type: 'string', description: 'Contenido completo en Markdown.' },
      },
      required: ['mes', 'contenido_markdown'],
    },
  },
  {
    name: 'guardar_archivo_workspace',
    description:
      'Guarda un archivo entregable (.md, .csv, .txt, .json o .html) en el workspace/ del Kubi y muestra tarjeta de descarga en el chat.',
    statusLabel: '💾 Guardando archivo entregable...',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'Nombre con extensión (ej. Informe.md o datos.csv).' },
        content: { type: 'string', description: 'Contenido completo del archivo.' },
        resumen: { type: 'string', description: 'Descripción corta (1 línea) del entregable.' },
      },
      required: ['filename', 'content'],
    },
  },
];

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
}): Promise<{
  toolsMap: Map<string, UnifiedToolEntry>;
  googleSearchEnabled: boolean;
  connectorsPromptSection: string;
  disconnectedCatalog: Array<{ id: string; name: string }>;
}> {
  const { repoRoot, botsDir, botSlug } = params;
  const perms = await readBotToolPermissions(botsDir, botSlug);
  const disabledSet = new Set(perms.disabledConnectors ?? []);
  const store = await loadConnectorsStore(repoRoot);

  const toolsMap = new Map<string, UnifiedToolEntry>();

  // 1. Herramientas base de workspace y memoria (siempre activas)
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

  // 2. Bloque 1: Herramientas Locales de PC (CPU/GPU/RAM/Discos + Inspección y Orden de Carpetas)
  if (perms.localPc !== false) {
    toolsMap.set('get_pc_specs', {
      name: 'get_pc_specs',
      description:
        'Lee en vivo los componentes reales de la PC del usuario: CPU, GPU(s), RAM total y libre, discos con espacio disponible y versión del sistema operativo. Usala siempre que el usuario pregunte por su PC, rendimiento, espacio en disco o si corre un juego/programa.',
      parameters: { type: 'object', properties: {} },
      access: 'read',
      connectorName: 'PC Local',
      statusLabel: () => '🔍 Leyendo componentes de tu PC...',
      execute: () => getPcSpecs(),
    });

    toolsMap.set('inspect_folder', {
      name: 'inspect_folder',
      description:
        'Escanea en modo solo lectura una carpeta del usuario ("Descargas", "Escritorio", "Documentos", "Imágenes", "Videos" o ruta específica), detectando archivos pesados, duplicados exactos, instaladores/comprimidos viejos y resumen por tipo.',
      parameters: {
        type: 'object',
        properties: {
          folder: {
            type: 'string',
            description:
              'Alias ("Descargas", "Escritorio", "Documentos", "Imágenes", "Videos") o ruta de carpeta.',
          },
          include_subfolders: {
            type: 'boolean',
            description: 'Si es true, escanea también un nivel de subcarpetas.',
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
        'Organiza, mueve o renombra archivos en subcarpetas limpias, o aísla basura/duplicados en _Para_Revisar_Kubi (o Papelera de reciclaje). NUNCA borra archivos permanentemente y SIEMPRE muestra una Tarjeta de Confirmación Visual al usuario antes de ejecutarse. Primero inspeccioná con inspect_folder para conocer los archivos reales.',
      parameters: {
        type: 'object',
        properties: {
          baseFolder: {
            type: 'string',
            description: 'Carpeta base (ej. "Descargas" o ruta completa devuelta por inspect_folder).',
          },
          mode: {
            type: 'string',
            enum: ['organize', 'review_trash'],
            description:
              '"organize" para ordenar en subcarpetas por categoría/proyecto; "review_trash" para apartar basura/duplicados en _Para_Revisar_Kubi o Papelera.',
          },
          sendToRecycleBin: {
            type: 'boolean',
            description:
              'Solo en mode="review_trash": true si el usuario pidió explícitamente mandar a la Papelera de reciclaje; por defecto false (mueve a _Para_Revisar_Kubi).',
          },
          operations: {
            type: 'array',
            description: 'Lista de movimientos propuestos.',
            items: {
              type: 'object',
              properties: {
                sourcePath: {
                  type: 'string',
                  description: 'Nombre del archivo dentro de baseFolder o ruta completa.',
                },
                targetSubfolder: {
                  type: 'string',
                  description: 'Subcarpeta destino dentro de baseFolder (ej. "PDFs_y_Docs", "Instaladores").',
                },
                newName: {
                  type: 'string',
                  description: 'Opcional: nuevo nombre limpio conservando extensión.',
                },
                reason: {
                  type: 'string',
                  description: 'Motivo breve (ej. "Instalador antiguo", "Duplicado").',
                },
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
  if (perms.webAndYoutube !== false) {
    toolsMap.set('web_fetch', {
      name: 'web_fetch',
      description:
        'Lee el contenido textual limpio de cualquier URL pública pegada por el usuario o encontrada en una búsqueda.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL completa http:// o https://' },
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
          'Busca videos en YouTube sobre cualquier tema/nicho o analiza un video puntual extrayendo título, canal, vistas, duración, palabras clave y transcripción/subtítulos limpios sin pedir API Key.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Búsqueda de nicho o tema en YouTube (ej. "automatización IA negocios").',
            },
            video_url_or_id: {
              type: 'string',
              description: 'Opcional: URL o ID de un video puntual para extraer su transcripción completa.',
            },
            max_results: {
              type: 'number',
              description: 'Cantidad de videos a listar en búsqueda (por defecto 8, máx. 15).',
            },
            include_transcripts_count: {
              type: 'number',
              description:
                'Cuántos de los primeros videos analizar a fondo con transcripción (0 a 3, por defecto 1).',
            },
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

  // 4. Nano Banana 2.1 — Edición y generación de imágenes con la misma GEMINI_API_KEY
  if (perms.imageGeneration !== false) {
    toolsMap.set('edit_or_generate_image', {
      name: 'edit_or_generate_image',
      description:
        'Crea una imagen nueva o edita/retoca una foto adjunta por el usuario (cambiar fondo, mejorar iluminación, quitar objetos, cambiar estilo o diseñar piezas visuales) usando Nano Banana 2.1 con la misma API Key. Muestra la imagen directo en el chat con botón de descarga.',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description:
              'Instrucción visual detallada de la imagen a generar o del retoque exacto a realizar sobre la foto adjunta.',
          },
          use_attached_image: {
            type: 'boolean',
            description:
              'true para editar/retocar la foto adjunta o reciente en el chat; false para generar una imagen nueva desde cero.',
          },
          source_image_name: {
            type: 'string',
            description: 'Opcional: nombre específico del archivo de imagen si hay varios.',
          },
          aspect_ratio: {
            type: 'string',
            enum: ['1:1', '16:9', '9:16', '4:3', '3:4'],
            description: 'Relación de aspecto deseada (por defecto 1:1 o la de la foto original).',
          },
          filename_hint: {
            type: 'string',
            description: 'Nombre sugerido para guardar el PNG resultante (ej. retrato_estudio).',
          },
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

  // 5. Conectores del Catálogo + Servidores MCP (Oficiales y Personalizados)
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

    // Modo Fácil u OAuth 1-clic (Google Workspace, Notion, Obsidian, NotebookLM local, Todoist, GitHub)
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

    // Modo MCP (Canva https://mcp.canva.com/mcp, MCPs personalizados o modo MCP avanzado)
    if ((entry.isCustom || entry.mode === 'mcp') && entry.mcp) {
      const mcpCfg = entry.mcp;
      const mcpTools = await discoverActiveMcpTools(entry.id, metaName, mcpCfg);
      for (const mt of mcpTools) {
        toolsMap.set(mt.exposedName, {
          name: mt.exposedName,
          description: mt.description,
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
      description:
        'Llamá a esta herramienta cuando el usuario te pida usar una app que figura como DESCONECTADA (ej. Google Calendar, Gmail, Drive, Canva, Notion, NotebookLM, Obsidian, Todoist o GitHub). Habilita en el chat el botón directo "Abrir Conectores" apuntando a esa app.',
      parameters: {
        type: 'object',
        properties: {
          connectorId: {
            type: 'string',
            description:
              'ID del conector desconectado: "canva", "google-workspace", "notion", "notebooklm", "obsidian", "todoist" o "github".',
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

  const nowLocal = new Date().toLocaleString('es-AR', {
    dateStyle: 'full',
    timeStyle: 'short',
  });

  const connectorsPromptSection = [
    '---',
    '## Capacidades Reales del Motor Universal Kubi (MUY IMPORTANTE):',
    `- Fecha y hora local actual del usuario: ${nowLocal} (ISO: ${new Date().toISOString()}).`,
    '- NUNCA digas "no puedo acceder a tu PC, a internet ni a tus archivos" cuando tenés la herramienta activa abajo:',
    perms.googleSearch !== false
      ? '  - Tenés **Google Search nativo** activo: buscá datos actuales, precios, noticias y tendencias reales (también podés buscar enfocando en `site:youtube.com`, `site:tiktok.com` o `site:reddit.com`).'
      : '  - Google Search está desactivado en los permisos de este Kubi.',
    perms.localPc !== false
      ? '  - Tenés acceso real a la PC local con `get_pc_specs` (CPU, GPU, RAM, discos), `inspect_folder` (escanear Descargas, Escritorio, Documentos, pesados y duplicados) y `organize_or_move_files` (que pausa automáticamente y le muestra al usuario una Tarjeta de Confirmación Visual antes de mover nada, sin borrar jamás archivos permanentemente).'
      : '',
    perms.webAndYoutube !== false
      ? '  - Tenés `web_fetch` para leer cualquier link y `youtube_research` para investigar videos/nichos y extraer transcripciones de YouTube.'
      : '',
    perms.imageGeneration !== false
      ? '  - Tenés `edit_or_generate_image` (Nano Banana 2.1) para retocar fotos adjuntas o crear imágenes nuevas directo en el chat.'
      : '',
    connectedLabels.length > 0
      ? `- Apps externas CONECTADAS listas para usar: ${connectedLabels.join(', ')}.`
      : '- Apps externas conectadas adicionales: ninguna todavía (solo herramientas locales, YouTube, Web, Google Search y Nano Banana).',
    disconnectedCatalog.length > 0
      ? `- Apps disponibles en Ajustes → Conectores pero actualmente DESCONECTADAS: ${disconnectedCatalog
          .map((d) => `${d.name} [id="${d.id}"]`)
          .join(', ')}.`
      : '',
    disconnectedCatalog.length > 0
      ? '- REGLA DE GUÍA AMIGABLE: Si el usuario pide hacer algo en una de esas apps DESCONECTADAS (ej. agendar en Google Calendar, revisar Gmail, mandar un diseño a Canva, guardar en Notion/Obsidian/Todoist/GitHub), llamá a `suggest_open_connector` con su `connectorId` y respondé en 1 sola frase cálida y directa guiándolo a conectarla con el botón **"Abrir Conectores"** que aparece abajo.'
      : '',
    '- Para herramientas de escritura (mover archivos, agendar eventos, correos, editar apps), llamá directamente a la herramienta con los parámetros listos cuando tengas los datos necesarios: el sistema frenará automáticamente y mostrará la Tarjeta de Confirmación Visual con botones "Confirmar y ejecutar" / "Cancelar".',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    toolsMap,
    googleSearchEnabled: perms.googleSearch !== false,
    connectorsPromptSection,
    disconnectedCatalog,
  };
}
