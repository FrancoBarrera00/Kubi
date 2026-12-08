import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CATALOG_CONNECTORS,
  type CatalogConnectorMeta,
  type ConnectorSetupMode,
  type McpServerConnectionConfig,
  type StoredConnectorEntry,
} from './connectorsCatalog';

interface ConnectorsFileSchema {
  version: 1;
  connectors: Record<string, StoredConnectorEntry>;
}

export interface PublicConnectorStatus {
  id: string;
  name: string;
  badge: string;
  description: string;
  isCustom: boolean;
  enabled: boolean;
  connected: boolean;
  mode: ConnectorSetupMode;
  supportsMcpOverride: boolean;
  defaultMcpUrl?: string;
  defaultMcpStdioHint?: string;
  stepsCriollo: string[];
  hasAppsScriptTemplate?: boolean;
  /** Indicadores seguros sin exponer secretos en texto plano */
  hasApiToken: boolean;
  maskedApiToken?: string;
  hasWebAppUrl: boolean;
  maskedWebAppUrl?: string;
  sharedSecretPreview?: string;
  googleOAuth?: {
    hasClientId: boolean;
    maskedClientId?: string;
    hasClientSecret: boolean;
    fromEnv: boolean;
    connectedEmail?: string;
    hasTokens: boolean;
  };
  localPath?: string;
  mcp?: {
    transport: 'stdio' | 'http';
    url?: string;
    hasBearerToken: boolean;
    maskedBearerToken?: string;
    command?: string;
    args?: string[];
    envKeys?: string[];
    headerKeys?: string[];
  };
  updatedAt?: string;
}

const CONNECTORS_FILENAME = 'connectors.local.json';

export function maskSecret(raw?: string): string | undefined {
  const val = (raw ?? '').trim();
  if (!val) return undefined;
  if (val.length <= 8) return '••••••••';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
}

export function generateBridgeSecret(): string {
  return `kubi_${crypto.randomBytes(16).toString('hex')}`;
}

export async function loadConnectorsStore(
  repoRoot: string
): Promise<Record<string, StoredConnectorEntry>> {
  const filePath = path.join(repoRoot, CONNECTORS_FILENAME);
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<ConnectorsFileSchema>;
    if (parsed && parsed.connectors && typeof parsed.connectors === 'object') {
      return parsed.connectors;
    }
  } catch {
    // Todavía no existe connectors.local.json
  }
  return {};
}

export async function saveConnectorsStore(
  repoRoot: string,
  connectors: Record<string, StoredConnectorEntry>
): Promise<void> {
  const filePath = path.join(repoRoot, CONNECTORS_FILENAME);
  const payload: ConnectorsFileSchema = {
    version: 1,
    connectors,
  };
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
}

export function isConnectorConfigured(
  meta: CatalogConnectorMeta | undefined,
  entry: StoredConnectorEntry | undefined
): boolean {
  if (meta?.id === 'youtube' && (!entry || entry.mode === 'easy')) {
    return entry ? entry.enabled : true;
  }
  if (!entry || !entry.enabled) return false;

  if (entry.isCustom || entry.mode === 'mcp') {
    const mcp = entry.mcp;
    if (!mcp) return false;
    if (mcp.transport === 'http') {
      return Boolean(mcp.url && mcp.url.trim());
    }
    return Boolean(mcp.command && mcp.command.trim());
  }

  switch (entry.id) {
    case 'google-workspace':
      if (entry.mode === 'oauth') {
        return Boolean(entry.googleOAuth?.accessToken || entry.googleOAuth?.refreshToken);
      }
      return Boolean(entry.webAppUrl?.trim());
    case 'notion':
    case 'todoist':
    case 'github':
      return Boolean(entry.apiToken?.trim());
    case 'obsidian':
    case 'notebooklm':
      return Boolean(entry.localPath?.trim());
    case 'canva':
      return Boolean(entry.mcp?.url?.trim() || entry.mcp?.command?.trim());
    default:
      return false;
  }
}

export function getEffectiveConnectorEntry(
  id: string,
  store: Record<string, StoredConnectorEntry>
): StoredConnectorEntry | undefined {
  const existing = store[id];
  const meta = CATALOG_CONNECTORS.find((c) => c.id === id);
  if (existing) {
    if (id === 'canva' && !existing.mcp) {
      return {
        ...existing,
        mode: 'mcp',
        mcp: {
          transport: 'http',
          url: meta?.defaultMcpUrl || 'https://mcp.canva.com/mcp',
        },
      };
    }
    return existing;
  }
  if (!meta) return undefined;
  return {
    id: meta.id,
    name: meta.name,
    enabled: meta.defaultEnabled,
    mode: meta.defaultMode,
    ...(meta.id === 'canva'
      ? {
          mcp: {
            transport: 'http',
            url: meta.defaultMcpUrl || 'https://mcp.canva.com/mcp',
          },
        }
      : {}),
  };
}

export async function listPublicConnectorsStatus(
  repoRoot: string
): Promise<{
  connectors: PublicConnectorStatus[];
  defaultBridgeSecret: string;
}> {
  const store = await loadConnectorsStore(repoRoot);
  const gwsExisting = store['google-workspace'];
  const defaultBridgeSecret = gwsExisting?.sharedSecret?.trim() || generateBridgeSecret();

  const list: PublicConnectorStatus[] = [];

  for (const meta of CATALOG_CONNECTORS) {
    const entry = getEffectiveConnectorEntry(meta.id, store);
    const connected = isConnectorConfigured(meta, entry);

    list.push({
      id: meta.id,
      name: meta.name,
      badge: meta.badge,
      description: meta.description,
      isCustom: false,
      enabled: entry?.enabled ?? meta.defaultEnabled,
      connected,
      mode: entry?.mode ?? meta.defaultMode,
      supportsMcpOverride: meta.supportsMcpOverride,
      defaultMcpUrl: meta.defaultMcpUrl,
      defaultMcpStdioHint: meta.defaultMcpStdioHint,
      stepsCriollo: meta.stepsCriollo,
      hasAppsScriptTemplate: meta.hasAppsScriptTemplate,
      hasApiToken: Boolean(entry?.apiToken?.trim()),
      maskedApiToken: maskSecret(entry?.apiToken),
      hasWebAppUrl: Boolean(entry?.webAppUrl?.trim()),
      maskedWebAppUrl: maskSecret(entry?.webAppUrl),
      sharedSecretPreview:
        meta.id === 'google-workspace'
          ? maskSecret(entry?.sharedSecret || defaultBridgeSecret)
          : undefined,
      googleOAuth:
        meta.id === 'google-workspace'
          ? (() => {
              const envId = (process.env.GOOGLE_OAUTH_CLIENT_ID ?? '').trim();
              const envSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '').trim();
              const storedId = (entry?.googleOAuth?.clientId ?? '').trim();
              const storedSecret = (entry?.googleOAuth?.clientSecret ?? '').trim();
              const effectiveId = storedId || envId;
              return {
                hasClientId: Boolean(effectiveId),
                maskedClientId: maskSecret(effectiveId),
                hasClientSecret: Boolean(storedSecret || envSecret),
                fromEnv: !storedId && Boolean(envId),
                connectedEmail: entry?.googleOAuth?.email,
                hasTokens: Boolean(
                  entry?.googleOAuth?.accessToken || entry?.googleOAuth?.refreshToken
                ),
              };
            })()
          : undefined,
      localPath: entry?.localPath,
      mcp: entry?.mcp
        ? {
            transport: entry.mcp.transport,
            url: entry.mcp.url,
            hasBearerToken: Boolean(entry.mcp.bearerToken?.trim()),
            maskedBearerToken: maskSecret(entry.mcp.bearerToken),
            command: entry.mcp.command,
            args: entry.mcp.args,
            envKeys: entry.mcp.env ? Object.keys(entry.mcp.env) : [],
            headerKeys: entry.mcp.headers ? Object.keys(entry.mcp.headers) : [],
          }
        : meta.defaultMcpUrl
          ? {
              transport: 'http',
              url: meta.defaultMcpUrl,
              hasBearerToken: false,
            }
          : undefined,
      updatedAt: entry?.updatedAt,
    });
  }

  // Agregar servidores MCP personalizados creados por el usuario
  for (const [id, entry] of Object.entries(store)) {
    if (!entry.isCustom) continue;
    const connected = isConnectorConfigured(undefined, entry);
    list.push({
      id,
      name: entry.name || id,
      badge: entry.mcp?.transport === 'stdio' ? 'MCP Local (stdio)' : 'MCP Remoto (HTTP/SSE)',
      description:
        entry.mcp?.transport === 'stdio'
          ? `Comando: ${entry.mcp.command ?? ''} ${(entry.mcp.args ?? []).join(' ')}`.trim()
          : `Endpoint: ${entry.mcp?.url ?? ''}`,
      isCustom: true,
      enabled: entry.enabled,
      connected,
      mode: 'mcp',
      supportsMcpOverride: true,
      stepsCriollo: [
        'Servidor MCP personalizado registrado en connectors.local.json (ignorado por Git).',
        'Sus herramientas de solo lectura corren directo y las de escritura piden confirmación visual en el chat.',
        'Podés probar la conexión o desconectarlo en cualquier momento.',
      ],
      hasApiToken: false,
      hasWebAppUrl: false,
      mcp: entry.mcp
        ? {
            transport: entry.mcp.transport,
            url: entry.mcp.url,
            hasBearerToken: Boolean(entry.mcp.bearerToken?.trim()),
            maskedBearerToken: maskSecret(entry.mcp.bearerToken),
            command: entry.mcp.command,
            args: entry.mcp.args,
            envKeys: entry.mcp.env ? Object.keys(entry.mcp.env) : [],
            headerKeys: entry.mcp.headers ? Object.keys(entry.mcp.headers) : [],
          }
        : undefined,
      updatedAt: entry.updatedAt,
    });
  }

  return { connectors: list, defaultBridgeSecret };
}

export function mergeConnectorUpdate(
  existing: StoredConnectorEntry | undefined,
  id: string,
  patch: Record<string, unknown>
): StoredConnectorEntry {
  const meta = CATALOG_CONNECTORS.find((c) => c.id === id);
  const isCustom = Boolean(patch.isCustom ?? existing?.isCustom ?? !meta);
  const mode: ConnectorSetupMode =
    patch.mode === 'mcp' || isCustom
      ? 'mcp'
      : patch.mode === 'oauth'
        ? 'oauth'
        : patch.mode === 'easy'
          ? 'easy'
          : existing?.mode ?? meta?.defaultMode ?? 'easy';

  const enabled =
    typeof patch.enabled === 'boolean'
      ? patch.enabled
      : existing?.enabled ?? true;

  // Preservar secretos previos si el frontend manda string vacío (sin tocar) a menos que clearSecrets=true
  const clearSecrets = Boolean(patch.clearSecrets);
  const resolveSecretField = (incoming: unknown, prev?: string): string | undefined => {
    if (clearSecrets) return undefined;
    if (typeof incoming === 'string') {
      const trimmed = incoming.trim();
      return trimmed ? trimmed : prev;
    }
    return prev;
  };

  let nextMcp: McpServerConnectionConfig | undefined = existing?.mcp;
  if (patch.mcp && typeof patch.mcp === 'object') {
    const rawMcp = patch.mcp as Record<string, unknown>;
    const transport: 'stdio' | 'http' = rawMcp.transport === 'stdio' ? 'stdio' : 'http';
    const rawArgs = Array.isArray(rawMcp.args)
      ? rawMcp.args.map((a) => String(a).trim()).filter(Boolean)
      : typeof rawMcp.argsText === 'string'
        ? rawMcp.argsText
            .split(/\s+/)
            .map((a) => a.trim())
            .filter(Boolean)
        : existing?.mcp?.args;

    const rawEnv =
      rawMcp.env && typeof rawMcp.env === 'object'
        ? Object.fromEntries(
            Object.entries(rawMcp.env as Record<string, unknown>)
              .map(([k, v]) => [k.trim(), String(v ?? '').trim()])
              .filter(([k, v]) => k && v)
          )
        : existing?.mcp?.env;

    const rawHeaders =
      rawMcp.headers && typeof rawMcp.headers === 'object'
        ? Object.fromEntries(
            Object.entries(rawMcp.headers as Record<string, unknown>)
              .map(([k, v]) => [k.trim(), String(v ?? '').trim()])
              .filter(([k, v]) => k && v)
          )
        : existing?.mcp?.headers;

    nextMcp = {
      transport,
      url:
        typeof rawMcp.url === 'string' && rawMcp.url.trim()
          ? rawMcp.url.trim()
          : existing?.mcp?.url ?? meta?.defaultMcpUrl,
      bearerToken: resolveSecretField(rawMcp.bearerToken, existing?.mcp?.bearerToken),
      headers: rawHeaders,
      command:
        typeof rawMcp.command === 'string' ? rawMcp.command.trim() : existing?.mcp?.command,
      args: rawArgs,
      env: rawEnv,
    };
  } else if (id === 'canva' && !nextMcp) {
    nextMcp = {
      transport: 'http',
      url: meta?.defaultMcpUrl || 'https://mcp.canva.com/mcp',
    };
  }

  let nextGoogleOAuth = existing?.googleOAuth;
  if (clearSecrets) {
    nextGoogleOAuth = undefined;
  } else if (patch.googleOAuth && typeof patch.googleOAuth === 'object') {
    const rawOAuth = patch.googleOAuth as Record<string, unknown>;
    nextGoogleOAuth = {
      ...(existing?.googleOAuth ?? {}),
      clientId: resolveSecretField(rawOAuth.clientId, existing?.googleOAuth?.clientId),
      clientSecret: resolveSecretField(rawOAuth.clientSecret, existing?.googleOAuth?.clientSecret),
    };
  }

  return {
    id,
    name:
      typeof patch.name === 'string' && patch.name.trim()
        ? patch.name.trim().slice(0, 64)
        : existing?.name ?? meta?.name ?? id,
    isCustom,
    enabled,
    mode,
    apiToken: resolveSecretField(patch.apiToken, existing?.apiToken),
    webAppUrl: resolveSecretField(patch.webAppUrl, existing?.webAppUrl),
    sharedSecret: resolveSecretField(patch.sharedSecret, existing?.sharedSecret),
    ...(nextGoogleOAuth ? { googleOAuth: nextGoogleOAuth } : {}),
    localPath:
      typeof patch.localPath === 'string'
        ? patch.localPath.trim() || undefined
        : existing?.localPath,
    mcp: nextMcp,
    updatedAt: new Date().toISOString(),
  };
}
