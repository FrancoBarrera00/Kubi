import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConnectionConfig } from './connectorsCatalog';

export interface DiscoveredMcpTool {
  connectorId: string;
  connectorName: string;
  exposedName: string;
  originalName: string;
  description: string;
  parametersSchema: Record<string, unknown>;
  access: 'read' | 'write';
}

interface CachedMcpSession {
  configHash: string;
  client: Client;
  closeFn: () => Promise<void>;
  tools: DiscoveredMcpTool[];
  expiresAt: number;
}

const sessionCache = new Map<string, CachedMcpSession>();
const SESSION_TTL_MS = 3 * 60 * 1000;

function sanitizeToolIdentifier(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
}

function hashMcpConfig(cfg: McpServerConnectionConfig): string {
  return JSON.stringify({
    t: cfg.transport,
    u: cfg.url ?? '',
    b: cfg.bearerToken ? cfg.bearerToken.slice(-6) : '',
    h: cfg.headers ?? {},
    c: cfg.command ?? '',
    a: cfg.args ?? [],
    e: cfg.env ? Object.keys(cfg.env).sort() : [],
  });
}

function sanitizeJsonSchemaForGemini(rawSchema: unknown): Record<string, unknown> {
  if (!rawSchema || typeof rawSchema !== 'object') {
    return { type: 'object', properties: {} };
  }
  const cleanNode = (node: unknown, depth = 0): Record<string, unknown> => {
    if (!node || typeof node !== 'object' || depth > 6) {
      return { type: 'string' };
    }
    const rec = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};

    const rawType = rec.type;
    if (typeof rawType === 'string') {
      out.type = rawType.toLowerCase();
    } else if (Array.isArray(rawType)) {
      const nonNull = rawType.find((t) => typeof t === 'string' && t !== 'null');
      out.type = typeof nonNull === 'string' ? nonNull.toLowerCase() : 'string';
    } else if (rec.properties && typeof rec.properties === 'object') {
      out.type = 'object';
    } else {
      out.type = 'string';
    }

    if (typeof rec.description === 'string' && rec.description.trim()) {
      out.description = rec.description.trim().slice(0, 400);
    }
    if (Array.isArray(rec.enum) && rec.enum.every((v) => typeof v === 'string')) {
      out.enum = rec.enum.slice(0, 30);
    }

    if (out.type === 'object') {
      const props: Record<string, unknown> = {};
      if (rec.properties && typeof rec.properties === 'object') {
        for (const [k, v] of Object.entries(rec.properties as Record<string, unknown>)) {
          props[k] = cleanNode(v, depth + 1);
        }
      }
      out.properties = props;
      if (Array.isArray(rec.required)) {
        const req = rec.required.filter(
          (r): r is string => typeof r === 'string' && Object.prototype.hasOwnProperty.call(props, r)
        );
        if (req.length > 0) out.required = req;
      }
    } else if (out.type === 'array') {
      out.items = rec.items ? cleanNode(rec.items, depth + 1) : { type: 'string' };
    }

    return out;
  };

  const root = cleanNode(rawSchema, 0);
  if (root.type !== 'object') {
    return { type: 'object', properties: {} };
  }
  return root;
}

function classifyMcpToolAccess(
  originalName: string,
  annotations?: Record<string, unknown>
): 'read' | 'write' {
  if (annotations) {
    if (annotations.destructiveHint === true) return 'write';
    if (annotations.readOnlyHint === true) return 'read';
  }
  // Heurística conservadora: solo verbos estrictos de lectura sin verbos de mutación
  const lower = originalName.toLowerCase();
  const isReadVerb = /^(get|list|search|read|find|fetch|query|inspect|view|describe)(_|-|$)/i.test(
    lower
  );
  const hasMutationWord =
    /(create|update|delete|remove|send|post|put|patch|write|edit|move|archive|upload|export|import|set|add|complete|close)/i.test(
      lower
    );
  return isReadVerb && !hasMutationWord ? 'read' : 'write';
}

async function buildConnectedMcpClient(
  config: McpServerConnectionConfig,
  timeoutMs = 15000
): Promise<{ client: Client; closeFn: () => Promise<void> }> {
  const createClient = () =>
    new Client(
      { name: 'kubi-universal-mcp-client', version: '1.0.0' },
      { capabilities: {} }
    );

  if (config.transport === 'stdio') {
    let cmd = (config.command ?? '').trim();
    const args = [...(config.args ?? [])];
    if (!cmd) {
      throw new Error('Falta configurar el comando del servidor MCP (ej. npx, node, python).');
    }
    // En Windows, npx/npm requieren .cmd cuando se ejecutan sin shell
    if (process.platform === 'win32' && (cmd === 'npx' || cmd === 'npm' || cmd === 'uvx')) {
      if (cmd === 'npx' || cmd === 'npm') cmd = `${cmd}.cmd`;
    }

    const mergedEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') mergedEnv[k] = v;
    }
    for (const [k, v] of Object.entries(config.env ?? {})) {
      if (typeof v === 'string' && v) mergedEnv[k] = v;
    }

    const transport = new StdioClientTransport({
      command: cmd,
      args,
      env: mergedEnv,
      stderr: 'ignore',
    });
    const client = createClient();
    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Tiempo de espera agotado iniciando servidor MCP local.')), timeoutMs)
      ),
    ]);

    return {
      client,
      closeFn: async () => {
        await client.close().catch(() => undefined);
      },
    };
  }

  // Transporte remoto: Streamable HTTP (estándar MCP moderno, ej. https://mcp.canva.com/mcp) con fallback a SSE
  const rawUrl = (config.url ?? '').trim();
  if (!rawUrl) {
    throw new Error('Falta la URL del servidor MCP remoto.');
  }
  const endpoint = new URL(rawUrl);
  const headers: Record<string, string> = { ...(config.headers ?? {}) };
  if (config.bearerToken?.trim()) {
    headers.Authorization = `Bearer ${config.bearerToken.trim()}`;
  }

  // 1. Probar StreamableHTTPClientTransport primero
  try {
    const httpTransport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers },
    });
    const client = createClient();
    await Promise.race([
      client.connect(httpTransport),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timeout conectando por Streamable HTTP')), timeoutMs)
      ),
    ]);
    return {
      client,
      closeFn: async () => {
        await client.close().catch(() => undefined);
      },
    };
  } catch (httpErr) {
    const msg = httpErr instanceof Error ? httpErr.message : String(httpErr);
    if (/401|403|unauthorized|forbidden/i.test(msg)) {
      throw new Error(
        `El servidor MCP (${endpoint.hostname}) respondió correctamente pero requiere autorización OAuth / Access Token. Usá el modo Login OAuth en navegador o pegá tu Access Token.`
      );
    }

    // 2. Fallback automático a SSEClientTransport
    try {
      const sseTransport = new SSEClientTransport(endpoint, {
        requestInit: { headers },
      });
      const client = createClient();
      await Promise.race([
        client.connect(sseTransport),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Timeout conectando por SSE')), timeoutMs)
        ),
      ]);
      return {
        client,
        closeFn: async () => {
          await client.close().catch(() => undefined);
        },
      };
    } catch {
      throw httpErr instanceof Error ? httpErr : new Error(msg);
    }
  }
}

async function getOrConnectMcpSession(
  connectorId: string,
  connectorName: string,
  config: McpServerConnectionConfig
): Promise<CachedMcpSession> {
  const cfgHash = hashMcpConfig(config);
  const existing = sessionCache.get(connectorId);
  if (existing && existing.configHash === cfgHash && existing.expiresAt > Date.now()) {
    return existing;
  }
  if (existing) {
    await existing.closeFn().catch(() => undefined);
    sessionCache.delete(connectorId);
  }

  const { client, closeFn } = await buildConnectedMcpClient(config);
  const listed = await client.listTools();
  const safeConn = sanitizeToolIdentifier(connectorId);

  const tools: DiscoveredMcpTool[] = (listed.tools ?? []).slice(0, 48).map((t) => {
    const safeTool = sanitizeToolIdentifier(t.name);
    const exposedName = `mcp__${safeConn}__${safeTool}`;
    const annotations = (t.annotations ?? undefined) as Record<string, unknown> | undefined;
    return {
      connectorId,
      connectorName,
      exposedName,
      originalName: t.name,
      description:
        `[${connectorName} MCP] ${(t.description ?? t.name).trim()}`.slice(0, 480),
      parametersSchema: sanitizeJsonSchemaForGemini(t.inputSchema),
      access: classifyMcpToolAccess(t.name, annotations),
    };
  });

  const session: CachedMcpSession = {
    configHash: cfgHash,
    client,
    closeFn,
    tools,
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  sessionCache.set(connectorId, session);
  return session;
}

export async function invalidateMcpSession(connectorId: string): Promise<void> {
  const existing = sessionCache.get(connectorId);
  if (existing) {
    sessionCache.delete(connectorId);
    await existing.closeFn().catch(() => undefined);
  }
}

export async function testMcpServerConnection(
  connectorId: string,
  connectorName: string,
  config: McpServerConnectionConfig
): Promise<{
  ok: boolean;
  latencyMs: number;
  toolsCount?: number;
  sampleTools?: string[];
  message: string;
}> {
  const startedAt = Date.now();
  await invalidateMcpSession(connectorId);
  try {
    const session = await getOrConnectMcpSession(connectorId, connectorName, config);
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      latencyMs,
      toolsCount: session.tools.length,
      sampleTools: session.tools.slice(0, 6).map((t) => t.originalName),
      message: `Conectado a ${connectorName} · ${session.tools.length} herramienta(s) MCP listas (${latencyMs}ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : 'No se pudo conectar al servidor MCP.',
    };
  }
}

export async function discoverActiveMcpTools(
  connectorId: string,
  connectorName: string,
  config: McpServerConnectionConfig
): Promise<DiscoveredMcpTool[]> {
  try {
    const session = await getOrConnectMcpSession(connectorId, connectorName, config);
    return session.tools;
  } catch {
    return [];
  }
}

export async function executeMcpToolCall(
  connectorId: string,
  connectorName: string,
  config: McpServerConnectionConfig,
  originalToolName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  let session = await getOrConnectMcpSession(connectorId, connectorName, config);
  try {
    const res = await session.client.callTool({
      name: originalToolName,
      arguments: args,
    });
    const contentArr = Array.isArray(res.content) ? res.content : [];
    const textParts = contentArr
      .map((item) => {
        const rec = item as Record<string, unknown>;
        if (rec.type === 'text' && typeof rec.text === 'string') return rec.text;
        return JSON.stringify(rec);
      })
      .join('\n')
      .slice(0, 24000);

    return {
      ok: !res.isError,
      connector: connectorName,
      tool: originalToolName,
      output: textParts || 'Ejecutado sin salida textual.',
    };
  } catch (err) {
    // Reintentar una vez invalidando sesión si el transporte se cerró
    await invalidateMcpSession(connectorId);
    session = await getOrConnectMcpSession(connectorId, connectorName, config);
    const retryRes = await session.client.callTool({
      name: originalToolName,
      arguments: args,
    });
    const contentArr = Array.isArray(retryRes.content) ? retryRes.content : [];
    const textParts = contentArr
      .map((item) => {
        const rec = item as Record<string, unknown>;
        return rec.type === 'text' && typeof rec.text === 'string'
          ? rec.text
          : JSON.stringify(rec);
      })
      .join('\n')
      .slice(0, 24000);
    return {
      ok: !retryRes.isError,
      connector: connectorName,
      tool: originalToolName,
      output: textParts || String(err),
    };
  }
}
