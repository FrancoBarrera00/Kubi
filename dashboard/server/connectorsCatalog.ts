export type ConnectorTransportKind = 'stdio' | 'http';
export type ConnectorSetupMode = 'easy' | 'mcp';

export interface McpServerConnectionConfig {
  transport: ConnectorTransportKind;
  /** Para HTTP / Streamable HTTP / SSE (ej. https://mcp.canva.com/mcp) */
  url?: string;
  bearerToken?: string;
  headers?: Record<string, string>;
  /** Para stdio local (ej. npx -y @modelcontextprotocol/server-...) */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface StoredConnectorEntry {
  id: string;
  name?: string;
  isCustom?: boolean;
  enabled: boolean;
  mode: ConnectorSetupMode;
  /** Token simple para Notion, Todoist, GitHub o Bearer de Canva */
  apiToken?: string;
  /** URL privada de Web App para Google Apps Script */
  webAppUrl?: string;
  /** Clave compartida para autenticar con el puente de Google Apps Script */
  sharedSecret?: string;
  /** Ruta local de carpeta para Obsidian Vault o fuentes de NotebookLM */
  localPath?: string;
  /** Configuración MCP (oficial, avanzado o personalizado) */
  mcp?: McpServerConnectionConfig;
  updatedAt?: string;
}

export interface CatalogFieldSpec {
  key: 'apiToken' | 'webAppUrl' | 'sharedSecret' | 'localPath' | 'mcpUrl' | 'mcpBearer';
  label: string;
  placeholder: string;
  secret?: boolean;
  helperText?: string;
}

export interface CatalogConnectorMeta {
  id: string;
  name: string;
  badge: string;
  description: string;
  defaultEnabled: boolean;
  defaultMode: ConnectorSetupMode;
  supportsMcpOverride: boolean;
  defaultMcpUrl?: string;
  defaultMcpStdioHint?: string;
  easyFields: CatalogFieldSpec[];
  stepsCriollo: [string, string, string];
  hasAppsScriptTemplate?: boolean;
}

export const CATALOG_CONNECTORS: CatalogConnectorMeta[] = [
  {
    id: 'canva',
    name: 'Canva',
    badge: 'MCP Oficial',
    description: 'Creá, editá y exportá diseños directo desde el chat.',
    defaultEnabled: false,
    defaultMode: 'mcp',
    supportsMcpOverride: true,
    defaultMcpUrl: 'https://mcp.canva.com/mcp',
    defaultMcpStdioHint: 'npx -y mcp-remote https://mcp.canva.com/mcp',
    easyFields: [
      {
        key: 'mcpUrl',
        label: 'Endpoint MCP de Canva',
        placeholder: 'https://mcp.canva.com/mcp',
      },
      {
        key: 'mcpBearer',
        label: 'Token OAuth (opcional si usás login en navegador)',
        placeholder: 'Pegá tu token Bearer de Canva',
        secret: true,
      },
    ],
    stepsCriollo: [
      'Elegí "Login OAuth en navegador" (o dejá https://mcp.canva.com/mcp con tu token).',
      'Tocá "Probar conexión" y autorizá tu cuenta de Canva.',
      'Tocá "Conectar y guardar" y listo.',
    ],
  },
  {
    id: 'google-workspace',
    name: 'Google Workspace',
    badge: 'Calendar · Gmail · Drive',
    description: 'Turnos en Calendar, correos en Gmail y archivos de Drive.',
    defaultEnabled: false,
    defaultMode: 'easy',
    supportsMcpOverride: true,
    easyFields: [
      {
        key: 'webAppUrl',
        label: 'URL de tu Google Apps Script (/exec)',
        placeholder: 'https://script.google.com/macros/s/AKfycb.../exec',
        secret: true,
      },
      {
        key: 'sharedSecret',
        label: 'Clave local automática',
        placeholder: 'Generada automáticamente',
        secret: true,
      },
    ],
    stepsCriollo: [
      'Tocá "Copiar código", abrí script.google.com → "Nuevo proyecto" y pegalo.',
      'Tocá "Implementar → Nueva implementación → Aplicación web" (Acceso: Cualquier persona) y autorizá.',
      'Copiá la URL terminada en /exec, pegala acá y probá la conexión.',
    ],
    hasAppsScriptTemplate: true,
  },
  {
    id: 'notion',
    name: 'Notion',
    badge: 'Notas y Tareas',
    description: 'Buscá, leé y creá páginas o tareas en tu workspace.',
    defaultEnabled: false,
    defaultMode: 'easy',
    supportsMcpOverride: true,
    easyFields: [
      {
        key: 'apiToken',
        label: 'Notion Integration Token',
        placeholder: 'ntn_... o secret_...',
        secret: true,
      },
    ],
    stepsCriollo: [
      'Entrá a notion.so/profile/integrations y creá una integración llamada "Kubi".',
      'Copiá el token (ntn_... o secret_...) y pegalo arriba.',
      'En tus páginas de Notion, tocá "••• → Conexiones" y agregá "Kubi".',
    ],
  },
  {
    id: 'notebooklm',
    name: 'NotebookLM',
    badge: 'Fuentes + MCP',
    description: 'Consultá tus fuentes y resúmenes por carpeta o MCP.',
    defaultEnabled: false,
    defaultMode: 'easy',
    supportsMcpOverride: true,
    easyFields: [
      {
        key: 'localPath',
        label: 'Carpeta local o Google Drive con tus fuentes',
        placeholder: 'Ej. C:\\Users\\TuUsuario\\Google Drive\\NotebookLM',
      },
    ],
    stepsCriollo: [
      'Modo Fácil: pegá la carpeta local o de Drive donde guardás tus fuentes (.md, .txt).',
      'Modo MCP: cambiá a "Servidor MCP" si tenés un servidor de NotebookLM.',
      'Tocá "Probar conexión" y guardá.',
    ],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    badge: 'Integrado',
    description: 'Buscá videos, nichos y transcripciones sin API Key.',
    defaultEnabled: true,
    defaultMode: 'easy',
    supportsMcpOverride: true,
    easyFields: [],
    stepsCriollo: [
      'Ya funciona de fábrica sin claves ni configuración.',
      'Pedile a cualquier Kubi investigar un tema o pasale un link de YouTube.',
      'Opcional: pasalo a "Servidor MCP" si querés sumar otro MCP de YouTube.',
    ],
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    badge: 'Local · Sin clave',
    description: 'Leé y creá notas Markdown directo en tu Vault local.',
    defaultEnabled: false,
    defaultMode: 'easy',
    supportsMcpOverride: false,
    easyFields: [
      {
        key: 'localPath',
        label: 'Ruta de tu Vault de Obsidian',
        placeholder: 'Ej. C:\\Users\\TuUsuario\\Documents\\MiVault',
      },
    ],
    stepsCriollo: [
      'Ubicá la carpeta de tu Vault de Obsidian en tu PC.',
      'Pegá la ruta completa arriba.',
      'Tocá "Probar conexión" para verificar tus notas y guardá.',
    ],
  },
  {
    id: 'todoist',
    name: 'Todoist',
    badge: 'Tareas',
    description: 'Consultá tus pendientes y creá tareas desde el chat.',
    defaultEnabled: false,
    defaultMode: 'easy',
    supportsMcpOverride: true,
    easyFields: [
      {
        key: 'apiToken',
        label: 'Todoist API Token',
        placeholder: 'Pegá tu token de Todoist',
        secret: true,
      },
    ],
    stepsCriollo: [
      'En Todoist abrí Configuración → Integraciones → Desarrollador.',
      'Copiá tu Token de API y pegalo arriba.',
      'Tocá "Probar conexión" y guardá.',
    ],
  },
  {
    id: 'github',
    name: 'GitHub',
    badge: 'Repos e Issues',
    description: 'Revisá repositorios, issues abiertos y creá tickets.',
    defaultEnabled: false,
    defaultMode: 'easy',
    supportsMcpOverride: true,
    easyFields: [
      {
        key: 'apiToken',
        label: 'Personal Access Token (PAT)',
        placeholder: 'ghp_... o github_pat_...',
        secret: true,
      },
    ],
    stepsCriollo: [
      'Entrá a github.com/settings/tokens y generá un Personal Access Token.',
      'Pegalo en el campo de arriba.',
      'Tocá "Probar conexión" y guardá.',
    ],
  },
];

/**
 * Genera el código completo de Google Apps Script (Code.gs) listo para copiar y pegar
 * en script.google.com en 1 minuto sin necesitar Google Cloud Console.
 */
export function buildGoogleAppsScriptBridgeCode(sharedSecret: string): string {
  const safeSecret = sharedSecret.replace(/['"\\]/g, '');
  return `/**
 * Puente Privado Kubi <-> Google Calendar, Gmail y Drive (Modo Fácil - Sin Google Cloud)
 * 1. Pegá este código en https://script.google.com (reemplazando todo).
 * 2. Tocá "Implementar" -> "Nueva implementación" -> Tipo: "Aplicación web".
 *    - Ejecutar como: "Yo"
 *    - Quién tiene acceso: "Cualquier persona" (queda protegido por tu CLAVE_SECRETA_KUBI).
 * 3. Copiá la URL terminada en /exec y pegala en Kubi -> Ajustes -> Conectores.
 */
const CLAVE_SECRETA_KUBI = '${safeSecret}';

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!CLAVE_SECRETA_KUBI || body.secret !== CLAVE_SECRETA_KUBI) {
      return jsonResponse({ ok: false, error: 'Clave secreta inválida en puente Kubi.' });
    }

    const action = body.action || 'ping';
    const args = body.args || {};

    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        email: Session.getActiveUser().getEmail() || 'Cuenta Google conectada',
        services: ['Calendar', 'Gmail', 'Drive']
      });
    }

    // --- GOOGLE CALENDAR ---
    if (action === 'calendar_list_events') {
      const days = Math.min(30, Math.max(1, Number(args.daysAhead || 7)));
      const now = args.startIso ? new Date(args.startIso) : new Date();
      const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      const events = CalendarApp.getDefaultCalendar().getEvents(now, end).slice(0, 30).map(function(ev) {
        return {
          id: ev.getId(),
          title: ev.getTitle(),
          start: ev.getStartTime().toISOString(),
          end: ev.getEndTime().toISOString(),
          location: ev.getLocation() || '',
          description: (ev.getDescription() || '').slice(0, 300)
        };
      });
      return jsonResponse({ ok: true, events: events });
    }

    if (action === 'calendar_create_event') {
      const cal = CalendarApp.getDefaultCalendar();
      const start = new Date(args.startIso);
      const end = args.endIso ? new Date(args.endIso) : new Date(start.getTime() + 60 * 60 * 1000);
      const ev = cal.createEvent(String(args.title || 'Evento Kubi'), start, end, {
        description: args.description || '',
        location: args.location || ''
      });
      return jsonResponse({
        ok: true,
        eventId: ev.getId(),
        title: ev.getTitle(),
        start: ev.getStartTime().toISOString(),
        end: ev.getEndTime().toISOString()
      });
    }

    // --- GMAIL ---
    if (action === 'gmail_list_messages') {
      const query = String(args.query || 'in:inbox');
      const max = Math.min(25, Math.max(1, Number(args.maxResults || 12)));
      const threads = GmailApp.search(query, 0, max);
      const items = threads.map(function(th) {
        const msg = th.getMessages()[th.getMessageCount() - 1];
        const from = msg.getFrom();
        const subj = msg.getSubject();
        const bodyPreview = msg.getPlainBody().slice(0, 260).replace(/\\s+/g, ' ');
        const isPromoOrSpamCandidate = /unsubscribe|desuscrib|promoci|oferta|newsletter|no-reply|noreply/i.test(from + ' ' + subj + ' ' + bodyPreview);
        return {
          threadId: th.getId(),
          subject: subj,
          from: from,
          date: msg.getDate().toISOString(),
          unread: th.isUnread(),
          isPromoOrJunkCandidate: isPromoOrSpamCandidate,
          snippet: bodyPreview
        };
      });
      return jsonResponse({ ok: true, messages: items });
    }

    if (action === 'gmail_create_draft') {
      const draft = GmailApp.createDraft(String(args.to || ''), String(args.subject || ''), String(args.body || ''));
      return jsonResponse({ ok: true, draftId: draft.getId(), to: args.to, subject: args.subject });
    }

    if (action === 'gmail_send_email') {
      GmailApp.sendEmail(String(args.to || ''), String(args.subject || ''), String(args.body || ''));
      return jsonResponse({ ok: true, sentTo: args.to, subject: args.subject });
    }

    if (action === 'gmail_archive_threads') {
      const ids = Array.isArray(args.threadIds) ? args.threadIds : [];
      let archived = 0;
      ids.slice(0, 30).forEach(function(id) {
        const th = GmailApp.getThreadById(String(id));
        if (th) { th.moveToArchive(); archived++; }
      });
      return jsonResponse({ ok: true, archivedCount: archived });
    }

    // --- GOOGLE DRIVE ---
    if (action === 'drive_search_files') {
      const q = String(args.query || '').replace(/'/g, "\\\\'");
      const searchExpr = q ? "title contains '" + q + "' and trashed = false" : 'trashed = false';
      const it = DriveApp.searchFiles(searchExpr);
      const files = [];
      while (it.hasNext() && files.length < 20) {
        const f = it.next();
        files.push({
          id: f.getId(),
          name: f.getName(),
          mimeType: f.getMimeType(),
          url: f.getUrl(),
          updatedAt: f.getLastUpdated().toISOString()
        });
      }
      return jsonResponse({ ok: true, files: files });
    }

    return jsonResponse({ ok: false, error: 'Acción no reconocida: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
`;
}
