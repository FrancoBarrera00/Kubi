import fs from 'node:fs/promises';
import path from 'node:path';
import type { StoredConnectorEntry } from './connectorsCatalog';
import { getValidGoogleAccessToken } from './googleOAuth';
import { youtubeResearch } from './tools/localSystem';

export interface DirectConnectorToolSpec {
  connectorId: string;
  connectorName: string;
  name: string;
  description: string;
  access: 'read' | 'write';
  statusLabel: string;
  parameters: Record<string, unknown>;
  buildPreview?: (args: Record<string, unknown>) => {
    title: string;
    summaryLines: string[];
  };
  execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

function isInsideVault(vaultRoot: string, candidate: string): boolean {
  const normRoot =
    process.platform === 'win32' ? path.resolve(vaultRoot).toLowerCase() : path.resolve(vaultRoot);
  const normCand =
    process.platform === 'win32' ? path.resolve(candidate).toLowerCase() : path.resolve(candidate);
  if (normRoot === normCand) return false;
  const rel = path.relative(normRoot, normCand);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function listMarkdownFilesRecursive(
  rootDir: string,
  maxFiles = 250
): Promise<Array<{ relPath: string; fullPath: string; mtimeIso: string; sizeBytes: number }>> {
  const out: Array<{ relPath: string; fullPath: string; mtimeIso: string; sizeBytes: number }> = [];
  const walk = async (dir: string, depth: number) => {
    if (out.length >= maxFiles || depth > 4) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= maxFiles) break;
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if (e.isFile() && /\.(md|txt|csv)$/i.test(e.name)) {
        try {
          const st = await fs.stat(full);
          out.push({
            relPath: path.relative(rootDir, full).replace(/\\/g, '/'),
            fullPath: full,
            mtimeIso: st.mtime.toISOString().slice(0, 10),
            sizeBytes: st.size,
          });
        } catch {
          // Ignorar
        }
      }
    }
  };
  await walk(rootDir, 0);
  return out;
}

async function callGoogleAppsScriptBridge(
  entry: StoredConnectorEntry,
  action: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const url = (entry.webAppUrl ?? '').trim();
  if (!url) throw new Error('Falta configurar la URL de Google Apps Script Web App.');

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      ok: false,
      error: 'La URL pegada no es válida. Debe empezar con https://script.google.com/macros/s/.../exec',
    };
  }

  if (parsedUrl.pathname.endsWith('/dev')) {
    return {
      ok: false,
      error:
        'Pegaste la URL de prueba (/dev). En script.google.com usá "Implementar → Nueva implementación → Aplicación web" y copiá la URL terminada en /exec.',
    };
  }

  const payloadBody = JSON.stringify({
    secret: (entry.sharedSecret ?? '').trim(),
    action,
    args,
  });

  // Google Apps Script responde 302 hacia script.googleusercontent.com/macros/echo?...
  // Seguimos el redirect manualmente para detectar si redirige a accounts.google.com (permisos).
  let res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'manual',
    body: payloadBody,
    signal: AbortSignal.timeout(15000),
  });

  for (let hop = 0; hop < 4 && res.status >= 300 && res.status < 400; hop += 1) {
    const location = res.headers.get('location') ?? '';
    if (!location) break;
    const nextUrl = new URL(location, res.url || url).toString();
    if (/accounts\.google\.com/i.test(nextUrl)) {
      return {
        ok: false,
        error:
          'Google pidió iniciar sesión al abrir la URL. En script.google.com → "Implementar → Gestionar implementaciones → Editar", cambiá "Quién tiene acceso" a "Cualquier persona" (no "Solo yo" ni solo tu organización) y guardá una nueva versión.',
      };
    }
    res = await fetch(nextUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  }

  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    const cleanSnippet = text
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    if (/Script function not found:\s*doPost/i.test(cleanSnippet) || /no se encontr[oó] la funci[oó]n.*doPost/i.test(cleanSnippet)) {
      return {
        ok: false,
        error:
          'Tu implementación en script.google.com no tiene la función doPost. Guardá el código (Ctrl+S) y creá una "Nueva implementación" para actualizar el enlace /exec.',
      };
    }
    if (/Authorization is required|Se requiere autorizaci[oó]n|permiso/i.test(cleanSnippet)) {
      return {
        ok: false,
        error:
          'Falta autorizar los permisos de Calendar/Gmail/Drive en Google Apps Script. Volvé a implementar como "Nueva implementación" y aceptá los permisos en la ventana de Google.',
      };
    }
    if (/accounts\.google\.com|Sign in|Iniciar sesi[oó]n/i.test(text)) {
      return {
        ok: false,
        error:
          'Google redirigió al login. Verificá que "Quién tiene acceso" esté exactamente en "Cualquier persona" (y que tu cuenta no sea de una empresa/escuela que bloquee Apps Script públicos).',
      };
    }

    return {
      ok: false,
      error: `Google Apps Script devolvió HTML en lugar de JSON (HTTP ${res.status}): ${cleanSnippet || 'sin detalle'}. Verificá que la URL termine en /exec y tenga "Nueva implementación" tras guardar el código.`,
    };
  }
}

function encodeRawRfc2822Email(to: string, subject: string, body: string): string {
  const utf8Subject = `=?UTF-8?B?${Buffer.from(subject, 'utf-8').toString('base64')}?=`;
  const raw = [
    `To: ${to}`,
    `Subject: ${utf8Subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ].join('\r\n');
  return Buffer.from(raw, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function callGoogleRestApi(
  repoRoot: string,
  entry: StoredConnectorEntry,
  action: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const { accessToken, email } = await getValidGoogleAccessToken(repoRoot, entry);
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  if (action === 'ping') {
    const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        error: `Google OAuth devolvió HTTP ${res.status}. Reconectá tu cuenta.`,
      };
    }
    return {
      ok: true,
      email: typeof data.email === 'string' ? data.email : email || 'Cuenta Google conectada',
      services: ['Calendar', 'Gmail', 'Drive'],
    };
  }

  // --- GOOGLE CALENDAR v3 ---
  if (action === 'calendar_list_events') {
    const days = Math.min(30, Math.max(1, Number(args.daysAhead ?? 7)));
    const now = typeof args.startIso === 'string' && args.startIso ? new Date(args.startIso) : new Date();
    const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    const params = new URLSearchParams({
      timeMin: now.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '30',
    });
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
      { headers: authHeaders, signal: AbortSignal.timeout(12000) }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, error: `Calendar API HTTP ${res.status}: ${JSON.stringify(data.error ?? data).slice(0, 200)}` };
    }
    const items = Array.isArray(data.items)
      ? (data.items as Array<Record<string, unknown>>).map((ev) => ({
          id: ev.id,
          title: ev.summary ?? '(Sin título)',
          start: (ev.start as Record<string, unknown> | undefined)?.dateTime ?? (ev.start as Record<string, unknown> | undefined)?.date,
          end: (ev.end as Record<string, unknown> | undefined)?.dateTime ?? (ev.end as Record<string, unknown> | undefined)?.date,
          location: ev.location ?? '',
          description: typeof ev.description === 'string' ? ev.description.slice(0, 300) : '',
          htmlLink: ev.htmlLink,
        }))
      : [];
    return { ok: true, events: items };
  }

  if (action === 'calendar_create_event') {
    const start = new Date(String(args.startIso ?? ''));
    const end =
      typeof args.endIso === 'string' && args.endIso
        ? new Date(args.endIso)
        : new Date(start.getTime() + 60 * 60 * 1000);
    const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        summary: String(args.title ?? 'Evento Kubi'),
        description: typeof args.description === 'string' ? args.description : '',
        location: typeof args.location === 'string' ? args.location : '',
        start: { dateTime: start.toISOString() },
        end: { dateTime: end.toISOString() },
      }),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, error: `Calendar API HTTP ${res.status}: ${JSON.stringify(data.error ?? data).slice(0, 200)}` };
    }
    return {
      ok: true,
      eventId: data.id,
      title: data.summary,
      htmlLink: data.htmlLink,
      start: start.toISOString(),
      end: end.toISOString(),
    };
  }

  // --- GMAIL v1 ---
  if (action === 'gmail_list_messages') {
    const q = String(args.query ?? 'in:inbox');
    const max = Math.min(20, Math.max(1, Number(args.maxResults ?? 10)));
    const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/threads?q=${encodeURIComponent(q)}&maxResults=${max}`;
    const listRes = await fetch(listUrl, { headers: authHeaders, signal: AbortSignal.timeout(12000) });
    const listData = (await listRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!listRes.ok) {
      return { ok: false, error: `Gmail API HTTP ${listRes.status}: ${JSON.stringify(listData.error ?? listData).slice(0, 200)}` };
    }
    const threads = Array.isArray(listData.threads)
      ? (listData.threads as Array<{ id?: string }>).slice(0, max)
      : [];

    const messages = await Promise.all(
      threads.map(async (th) => {
        if (!th.id) return null;
        try {
          const r = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(th.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
            { headers: authHeaders, signal: AbortSignal.timeout(8000) }
          );
          if (!r.ok) return null;
          const d = (await r.json()) as {
            id?: string;
            messages?: Array<{
              labelIds?: string[];
              snippet?: string;
              payload?: { headers?: Array<{ name?: string; value?: string }> };
            }>;
          };
          const lastMsg = d.messages?.[d.messages.length - 1];
          const hdrs = lastMsg?.payload?.headers ?? [];
          const getH = (n: string) =>
            hdrs.find((h) => h.name?.toLowerCase() === n.toLowerCase())?.value ?? '';
          const from = getH('From');
          const subject = getH('Subject');
          const snippet = lastMsg?.snippet ?? '';
          const isPromoOrJunkCandidate =
            /unsubscribe|desuscrib|promoci|oferta|newsletter|no-reply|noreply/i.test(
              `${from} ${subject} ${snippet}`
            ) || Boolean(lastMsg?.labelIds?.includes('CATEGORY_PROMOTIONS'));
          return {
            threadId: d.id,
            subject,
            from,
            date: getH('Date'),
            unread: Boolean(lastMsg?.labelIds?.includes('UNREAD')),
            isPromoOrJunkCandidate,
            snippet: snippet.slice(0, 240),
          };
        } catch {
          return null;
        }
      })
    );

    return { ok: true, messages: messages.filter(Boolean) };
  }

  if (action === 'gmail_create_draft') {
    const raw = encodeRawRfc2822Email(
      String(args.to ?? ''),
      String(args.subject ?? ''),
      String(args.body ?? '')
    );
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: { raw } }),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: `Gmail API HTTP ${res.status}` };
    return { ok: true, draftId: data.id, to: args.to, subject: args.subject };
  }

  if (action === 'gmail_send_email') {
    const raw = encodeRawRfc2822Email(
      String(args.to ?? ''),
      String(args.subject ?? ''),
      String(args.body ?? '')
    );
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: `Gmail API HTTP ${res.status}` };
    return { ok: true, messageId: data.id, sentTo: args.to, subject: args.subject };
  }

  if (action === 'gmail_archive_threads') {
    const ids = Array.isArray(args.threadIds) ? args.threadIds.slice(0, 25) : [];
    let archivedCount = 0;
    for (const id of ids) {
      const res = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(String(id))}/modify`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ removeLabelIds: ['INBOX'] }),
          signal: AbortSignal.timeout(8000),
        }
      );
      if (res.ok) archivedCount += 1;
    }
    return { ok: true, archivedCount };
  }

  // --- GOOGLE DRIVE v3 ---
  if (action === 'drive_search_files') {
    const q = String(args.query ?? '').replace(/'/g, "\\'");
    const expr = q ? `name contains '${q}' and trashed = false` : 'trashed = false';
    const params = new URLSearchParams({
      q: expr,
      pageSize: '20',
      fields: 'files(id,name,mimeType,webViewLink,modifiedTime)',
      orderBy: 'modifiedTime desc',
    });
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(12000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: `Drive API HTTP ${res.status}` };
    return { ok: true, files: Array.isArray(data.files) ? data.files : [] };
  }

  return { ok: false, error: `Acción no soportada: ${action}` };
}

async function callGoogleWorkspaceAction(
  repoRoot: string,
  entry: StoredConnectorEntry,
  action: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (entry.mode === 'oauth') {
    return callGoogleRestApi(repoRoot, entry, action, args);
  }
  return callGoogleAppsScriptBridge(entry, action, args);
}

export async function testDirectConnectorConnection(
  id: string,
  entry: StoredConnectorEntry,
  repoRoot = ''
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const startedAt = Date.now();
  try {
    if (id === 'youtube') {
      const r = await youtubeResearch({ query: 'inteligencia artificial', max_results: 2, include_transcripts_count: 0 });
      const latencyMs = Date.now() - startedAt;
      return r.ok
        ? {
            ok: true,
            latencyMs,
            message: `YouTube Investigación operativo · ${String(r.totalFound ?? 2)} resultados de prueba (${latencyMs}ms)`,
          }
        : { ok: false, latencyMs, message: String(r.error ?? 'No se pudo consultar YouTube.') };
    }

    if (id === 'google-workspace') {
      const r = await callGoogleWorkspaceAction(repoRoot, entry, 'ping', {});
      const latencyMs = Date.now() - startedAt;
      if (!r.ok) {
        return { ok: false, latencyMs, message: String(r.error ?? 'No se pudo conectar a Google.') };
      }
      return {
        ok: true,
        latencyMs,
        message: `Conectado a Google Workspace (${String(r.email ?? 'Calendar, Gmail y Drive listos')}) · ${latencyMs}ms`,
      };
    }

    if (id === 'notion') {
      const token = (entry.apiToken ?? '').trim();
      if (!token) return { ok: false, latencyMs: 0, message: 'Pegá tu Notion Integration Token primero.' };
      const res = await fetch('https://api.notion.com/v1/users/me', {
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': '2022-06-28',
        },
        signal: AbortSignal.timeout(10000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return {
          ok: false,
          latencyMs,
          message: String(data.message ?? `Notion devolvió HTTP ${res.status}`),
        };
      }
      return {
        ok: true,
        latencyMs,
        message: `Conectado a Notion como "${String(data.name ?? 'Integración Kubi')}" · ${latencyMs}ms`,
      };
    }

    if (id === 'obsidian' || id === 'notebooklm') {
      const folder = (entry.localPath ?? '').trim();
      if (!folder) {
        return { ok: false, latencyMs: 0, message: 'Indicá la ruta de la carpeta local primero.' };
      }
      const st = await fs.stat(folder);
      if (!st.isDirectory()) {
        return { ok: false, latencyMs: Date.now() - startedAt, message: 'La ruta indicada no es una carpeta.' };
      }
      const files = await listMarkdownFilesRecursive(folder, 500);
      const latencyMs = Date.now() - startedAt;
      return {
        ok: true,
        latencyMs,
        message: `Carpeta verificada · ${files.length} nota(s)/fuente(s) encontrada(s) (${latencyMs}ms)`,
      };
    }

    if (id === 'todoist') {
      const token = (entry.apiToken ?? '').trim();
      if (!token) return { ok: false, latencyMs: 0, message: 'Pegá tu Todoist API Token primero.' };
      const res = await fetch('https://api.todoist.com/rest/v2/projects', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, latencyMs, message: `Todoist devolvió HTTP ${res.status}. Verificá el token.` };
      }
      const projects = (await res.json().catch(() => [])) as unknown[];
      return {
        ok: true,
        latencyMs,
        message: `Conectado a Todoist · ${Array.isArray(projects) ? projects.length : 0} proyecto(s) detectado(s) (${latencyMs}ms)`,
      };
    }

    if (id === 'github') {
      const token = (entry.apiToken ?? '').trim();
      if (!token) return { ok: false, latencyMs: 0, message: 'Pegá tu Personal Access Token (PAT) primero.' };
      const res = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Kubi-Local-Assistant',
        },
        signal: AbortSignal.timeout(10000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return {
          ok: false,
          latencyMs,
          message: String(data.message ?? `GitHub devolvió HTTP ${res.status}`),
        };
      }
      return {
        ok: true,
        latencyMs,
        message: `Conectado a GitHub como @${String(data.login ?? 'usuario')} · ${latencyMs}ms`,
      };
    }

    return { ok: false, latencyMs: 0, message: 'Este conector utiliza modo Servidor MCP.' };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : 'Error probando la conexión.',
    };
  }
}

function formatIsoDateTimeEs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'short' })
    .format(d)
    .replace(/\.$/, '');
  const capWeekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  const day = d.getDate();
  const month = new Intl.DateTimeFormat('es-AR', { month: 'short' })
    .format(d)
    .replace(/\.$/, '');
  const year = d.getFullYear();
  const time = new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${capWeekday} ${day} ${month} ${year} · ${time} hs`;
}

function formatCalendarPreviewLines(args: Record<string, unknown>): string[] {
  const startRaw = String(args.startIso ?? '').trim();
  const endRaw = typeof args.endIso === 'string' ? args.endIso.trim() : '';
  const startDate = startRaw ? new Date(startRaw) : null;
  const endDate = endRaw ? new Date(endRaw) : null;
  const lines: string[] = [];

  if (startDate && !Number.isNaN(startDate.getTime())) {
    if (endDate && !Number.isNaN(endDate.getTime())) {
      const sameDay =
        startDate.getFullYear() === endDate.getFullYear() &&
        startDate.getMonth() === endDate.getMonth() &&
        startDate.getDate() === endDate.getDate();
      if (sameDay) {
        const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'short' })
          .format(startDate)
          .replace(/\.$/, '');
        const capWeekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
        const month = new Intl.DateTimeFormat('es-AR', { month: 'short' })
          .format(startDate)
          .replace(/\.$/, '');
        const startTime = new Intl.DateTimeFormat('es-AR', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(startDate);
        const endTime = new Intl.DateTimeFormat('es-AR', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(endDate);
        lines.push(
          `Horario: ${capWeekday} ${startDate.getDate()} ${month} ${startDate.getFullYear()} · ${startTime} a ${endTime} hs`
        );
      } else {
        lines.push(`Inicio: ${formatIsoDateTimeEs(startRaw)}`);
        lines.push(`Fin: ${formatIsoDateTimeEs(endRaw)}`);
      }
    } else {
      lines.push(`Horario: ${formatIsoDateTimeEs(startRaw)}`);
    }
  } else if (startRaw) {
    lines.push(`Inicio: ${startRaw}`);
  }

  if (args.location) lines.push(`Lugar: ${String(args.location)}`);
  if (args.description) lines.push(`Notas: ${String(args.description)}`);
  return lines;
}

function parseInlineNotionRichText(text: string): Array<Record<string, unknown>> {
  const clean = text.slice(0, 1900);
  const tokens = clean.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).filter(Boolean);
  if (tokens.length === 0) {
    return [{ type: 'text', text: { content: '' } }];
  }
  return tokens.map((tok) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return {
        type: 'text',
        text: { content: tok.slice(2, -2) },
        annotations: { bold: true },
      };
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return {
        type: 'text',
        text: { content: tok.slice(1, -1) },
        annotations: { code: true },
      };
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return {
        type: 'text',
        text: { content: tok.slice(1, -1) },
        annotations: { italic: true },
      };
    }
    return { type: 'text', text: { content: tok } };
  });
}

function parseMarkdownToNotionBlocks(markdown: string): Array<Record<string, unknown>> {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: Array<Record<string, unknown>> = [];
  let i = 0;

  while (i < lines.length && blocks.length < 95) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) {
      i += 1;
      continue;
    }

    // Divisor
    if (/^(?:---+|\*\*\*+|___+)$/.test(line)) {
      blocks.push({ object: 'block', type: 'divider', divider: {} });
      i += 1;
      continue;
    }

    // Tabla Markdown (| col1 | col2 |)
    if (line.startsWith('|') && line.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (t.startsWith('|') && t.endsWith('|')) {
          tableLines.push(t);
          i += 1;
        } else {
          break;
        }
      }
      const parsedRows = tableLines
        .filter((tl) => !/^\|[\s:|-]+\|$/.test(tl))
        .map((tl) =>
          tl
            .slice(1, -1)
            .split('|')
            .map((cell) => cell.trim())
        )
        .filter((cells) => cells.length > 0);

      if (parsedRows.length > 0) {
        const tableWidth = Math.max(...parsedRows.map((r) => r.length));
        blocks.push({
          object: 'block',
          type: 'table',
          table: {
            table_width: tableWidth,
            has_column_header: true,
            has_row_header: false,
            children: parsedRows.slice(0, 50).map((row) => ({
              object: 'block',
              type: 'table_row',
              table_row: {
                cells: Array.from({ length: tableWidth }).map((_, cIdx) =>
                  parseInlineNotionRichText(row[cIdx] ?? '')
                ),
              },
            })),
          },
        });
      }
      continue;
    }

    // Encabezados H1, H2, H3
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      blocks.push({
        object: 'block',
        type: 'heading_3',
        heading_3: { rich_text: parseInlineNotionRichText(h3[1].trim()) },
      });
      i += 1;
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      blocks.push({
        object: 'block',
        type: 'heading_2',
        heading_2: { rich_text: parseInlineNotionRichText(h2[1].trim()) },
      });
      i += 1;
      continue;
    }
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1) {
      blocks.push({
        object: 'block',
        type: 'heading_1',
        heading_1: { rich_text: parseInlineNotionRichText(h1[1].trim()) },
      });
      i += 1;
      continue;
    }

    // Callout (> ... o > 💡 ...)
    const quoteMatch = line.match(/^>\s*(.+)$/);
    if (quoteMatch) {
      let calloutText = quoteMatch[1].replace(/^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, '').trim();
      let emoji = '💡';
      const emojiPrefix = calloutText.match(/^(\p{Extended_Pictographic})\s+([\s\S]+)$/u);
      if (emojiPrefix) {
        emoji = emojiPrefix[1];
        calloutText = emojiPrefix[2].trim();
      }
      blocks.push({
        object: 'block',
        type: 'callout',
        callout: {
          icon: { type: 'emoji', emoji },
          color: 'gray_background',
          rich_text: parseInlineNotionRichText(calloutText),
        },
      });
      i += 1;
      continue;
    }

    // Checkbox / To-do
    const todoMatch = line.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (todoMatch) {
      blocks.push({
        object: 'block',
        type: 'to_do',
        to_do: {
          checked: todoMatch[1].toLowerCase() === 'x',
          rich_text: parseInlineNotionRichText(todoMatch[2].trim()),
        },
      });
      i += 1;
      continue;
    }

    // Lista con viñetas
    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: parseInlineNotionRichText(bulletMatch[1].trim()) },
      });
      i += 1;
      continue;
    }

    // Lista numerada
    const numMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (numMatch) {
      blocks.push({
        object: 'block',
        type: 'numbered_list_item',
        numbered_list_item: { rich_text: parseInlineNotionRichText(numMatch[1].trim()) },
      });
      i += 1;
      continue;
    }

    // Párrafo estándar
    blocks.push({
      object: 'block',
      type: 'paragraph',
      paragraph: { rich_text: parseInlineNotionRichText(line) },
    });
    i += 1;
  }

  return blocks;
}

/**
 * Construye las herramientas nativas de Modo Fácil para los conectores configurados.
 */
export function buildDirectConnectorTools(
  entry: StoredConnectorEntry,
  repoRoot = ''
): DirectConnectorToolSpec[] {
  const tools: DirectConnectorToolSpec[] = [];

  // 1. GOOGLE WORKSPACE (OAuth 1-clic oficial O puente Apps Script)
  const hasGoogleReady =
    entry.id === 'google-workspace' &&
    (entry.mode === 'oauth'
      ? Boolean(entry.googleOAuth?.accessToken || entry.googleOAuth?.refreshToken)
      : Boolean(entry.webAppUrl?.trim()));

  if (hasGoogleReady) {
    tools.push(
      {
        connectorId: 'google-workspace',
        connectorName: 'Google Calendar',
        name: 'gws_calendar_list_events',
        description: 'Lee los próximos eventos del Google Calendar del usuario.',
        access: 'read',
        statusLabel: '📅 Consultando tu Google Calendar...',
        parameters: {
          type: 'object',
          properties: {
            daysAhead: {
              type: 'number',
              description: 'Cantidad de días hacia adelante a consultar (por defecto 7, máx. 30).',
            },
            startIso: {
              type: 'string',
              description: 'Opcional: fecha/hora ISO 8601 desde donde listar.',
            },
          },
        },
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'calendar_list_events', args),
      },
      {
        connectorId: 'google-workspace',
        connectorName: 'Google Calendar',
        name: 'gws_calendar_create_event',
        description:
          'Agenda un nuevo evento o turno en Google Calendar (pide confirmación visual al usuario).',
        access: 'write',
        statusLabel: '📅 Agendando evento en Google Calendar...',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Título del evento o turno.' },
            startIso: {
              type: 'string',
              description: 'Fecha y hora de inicio en formato ISO 8601 (ej. 2026-12-10T16:00:00-03:00).',
            },
            endIso: {
              type: 'string',
              description: 'Fecha y hora de fin en formato ISO 8601 (opcional, por defecto +1 hora).',
            },
            location: { type: 'string', description: 'Ubicación o link (opcional).' },
            description: { type: 'string', description: 'Notas del evento (opcional).' },
          },
          required: ['title', 'startIso'],
        },
        buildPreview: (args) => ({
          title: `Agendar en Google Calendar: "${String(args.title ?? 'Evento')}"`,
          summaryLines: formatCalendarPreviewLines(args),
        }),
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'calendar_create_event', args),
      },
      {
        connectorId: 'google-workspace',
        connectorName: 'Gmail',
        name: 'gws_gmail_list_messages',
        description: 'Lista correos recientes de Gmail según búsqueda y detecta promociones.',
        access: 'read',
        statusLabel: '✉️ Revisando tu bandeja de Gmail...',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Filtro Gmail (defecto "in:inbox").' },
            maxResults: { type: 'number', description: 'Máximo de hilos (1-25).' },
          },
        },
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'gmail_list_messages', args),
      },
      {
        connectorId: 'google-workspace',
        connectorName: 'Gmail',
        name: 'gws_gmail_create_draft',
        description: 'Crea un borrador de correo en Gmail (con confirmación visual).',
        access: 'write',
        statusLabel: '✉️ Creando borrador en Gmail...',
        parameters: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Correo destinatario.' },
            subject: { type: 'string', description: 'Asunto del correo.' },
            body: { type: 'string', description: 'Cuerpo del mensaje.' },
          },
          required: ['to', 'subject', 'body'],
        },
        buildPreview: (args) => ({
          title: `Crear borrador en Gmail para ${String(args.to ?? '')}`,
          summaryLines: [
            `Asunto: ${String(args.subject ?? '')}`,
            `Vista previa: ${String(args.body ?? '').slice(0, 220)}`,
          ],
        }),
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'gmail_create_draft', args),
      },
      {
        connectorId: 'google-workspace',
        connectorName: 'Gmail',
        name: 'gws_gmail_send_email',
        description: 'Envía un correo electrónico desde Gmail (SIEMPRE requiere confirmación visual).',
        access: 'write',
        statusLabel: '✉️ Enviando correo por Gmail...',
        parameters: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Correo destinatario.' },
            subject: { type: 'string', description: 'Asunto del correo.' },
            body: { type: 'string', description: 'Cuerpo completo del correo.' },
          },
          required: ['to', 'subject', 'body'],
        },
        buildPreview: (args) => ({
          title: `Enviar correo real a ${String(args.to ?? '')}`,
          summaryLines: [
            `Para: ${String(args.to ?? '')}`,
            `Asunto: ${String(args.subject ?? '')}`,
            `Mensaje: ${String(args.body ?? '').slice(0, 240)}`,
          ],
        }),
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'gmail_send_email', args),
      },
      {
        connectorId: 'google-workspace',
        connectorName: 'Gmail',
        name: 'gws_gmail_archive_threads',
        description:
          'Archiva hilos de correos (ej. newsletters o basura detectada) sin borrarlos permanentemente.',
        access: 'write',
        statusLabel: '✉️ Archivando correos en Gmail...',
        parameters: {
          type: 'object',
          properties: {
            threadIds: {
              type: 'array',
              items: { type: 'string' },
              description: 'IDs de los hilos de Gmail a archivar.',
            },
            summaryReason: {
              type: 'string',
              description: 'Resumen breve de qué correos se están archivando.',
            },
          },
          required: ['threadIds'],
        },
        buildPreview: (args) => {
          const ids = Array.isArray(args.threadIds) ? args.threadIds : [];
          return {
            title: `Archivar ${ids.length} hilo(s) en Gmail`,
            summaryLines: [
              args.summaryReason
                ? `Detalle: ${String(args.summaryReason)}`
                : `Se van a archivar ${ids.length} conversaciones de la bandeja de entrada (no se borran permanentemente).`,
            ],
          };
        },
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'gmail_archive_threads', args),
      },
      {
        connectorId: 'google-workspace',
        connectorName: 'Google Drive',
        name: 'gws_drive_search_files',
        description: 'Busca archivos y documentos en Google Drive por nombre.',
        access: 'read',
        statusLabel: '📁 Buscando archivos en Google Drive...',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Término a buscar en el título del archivo.' },
          },
        },
        execute: (args) => callGoogleWorkspaceAction(repoRoot, entry, 'drive_search_files', args),
      }
    );
  }

  // 2. NOTION
  if (entry.id === 'notion' && entry.apiToken?.trim()) {
    const token = entry.apiToken.trim();
    const notionHeaders = {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    };

    tools.push(
      {
        connectorId: 'notion',
        connectorName: 'Notion',
        name: 'notion_search',
        description: 'Busca páginas y bases de datos compartidas con Kubi en Notion.',
        access: 'read',
        statusLabel: '📓 Buscando en Notion...',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Texto a buscar en Notion.' },
          },
        },
        execute: async (args) => {
          const res = await fetch('https://api.notion.com/v1/search', {
            method: 'POST',
            headers: notionHeaders,
            body: JSON.stringify({
              query: typeof args.query === 'string' ? args.query : '',
              page_size: 12,
            }),
            signal: AbortSignal.timeout(12000),
          });
          const data = (await res.json()) as Record<string, unknown>;
          if (!res.ok) return { ok: false, error: String(data.message ?? `HTTP ${res.status}`) };
          const results = Array.isArray(data.results)
            ? (data.results as Array<Record<string, unknown>>).map((r) => ({
                id: r.id,
                object: r.object,
                url: r.url,
                lastEditedTime: r.last_edited_time,
                propertiesSummary: JSON.stringify(r.properties ?? r.title ?? {}).slice(0, 320),
              }))
            : [];
          return { ok: true, results };
        },
      },
      {
        connectorId: 'notion',
        connectorName: 'Notion',
        name: 'notion_read_page',
        description: 'Lee los bloques de texto de una página de Notion dado su pageId.',
        access: 'read',
        statusLabel: '📓 Leyendo página de Notion...',
        parameters: {
          type: 'object',
          properties: {
            pageId: { type: 'string', description: 'ID de la página de Notion.' },
          },
          required: ['pageId'],
        },
        execute: async (args) => {
          const pageId = String(args.pageId ?? '').trim();
          const res = await fetch(
            `https://api.notion.com/v1/blocks/${encodeURIComponent(pageId)}/children?page_size=50`,
            { headers: notionHeaders, signal: AbortSignal.timeout(12000) }
          );
          const data = (await res.json()) as Record<string, unknown>;
          if (!res.ok) return { ok: false, error: String(data.message ?? `HTTP ${res.status}`) };
          return { ok: true, blocks: JSON.stringify(data.results ?? []).slice(0, 14000) };
        },
      },
      {
        connectorId: 'notion',
        connectorName: 'Notion',
        name: 'notion_create_page',
        description: 'Crea una nueva subpágina en Notion bajo una página padre (requiere confirmación).',
        access: 'write',
        statusLabel: '📓 Creando página en Notion...',
        parameters: {
          type: 'object',
          properties: {
            parentPageId: {
              type: 'string',
              description: 'ID de la página padre en Notion (obtenido con notion_search).',
            },
            title: { type: 'string', description: 'Título de la nueva página.' },
            contentText: {
              type: 'string',
              description:
                'Contenido estructurado en Markdown (# H1, ## H2, > 💡 Callout, tablas | Col1 | Col2 |, listas - y tareas - [ ]). Se convierte automáticamente en bloques reales de Notion.',
            },
          },
          required: ['parentPageId', 'title', 'contentText'],
        },
        buildPreview: (args) => ({
          title: `Crear página en Notion: "${String(args.title ?? '')}"`,
          summaryLines: [
            `Página padre ID: ${String(args.parentPageId ?? '')}`,
            `Contenido inicial: ${String(args.contentText ?? '').slice(0, 220)}`,
          ],
        }),
        execute: async (args) => {
          const blocks = parseMarkdownToNotionBlocks(String(args.contentText ?? ''));

          const res = await fetch('https://api.notion.com/v1/pages', {
            method: 'POST',
            headers: notionHeaders,
            body: JSON.stringify({
              parent: { page_id: String(args.parentPageId ?? '').trim() },
              properties: {
                title: {
                  title: [{ text: { content: String(args.title ?? 'Nota Kubi').slice(0, 200) } }],
                },
              },
              children: blocks,
            }),
            signal: AbortSignal.timeout(14000),
          });
          const data = (await res.json()) as Record<string, unknown>;
          if (!res.ok) return { ok: false, error: String(data.message ?? `HTTP ${res.status}`) };
          return { ok: true, id: data.id, url: data.url };
        },
      }
    );
  }

  // 3. OBSIDIAN / NOTEBOOKLM (Carpeta local de notas/fuentes)
  if ((entry.id === 'obsidian' || entry.id === 'notebooklm') && entry.localPath?.trim()) {
    const rootFolder = path.resolve(entry.localPath.trim());
    const prefix = entry.id === 'obsidian' ? 'obsidian' : 'notebooklm';
    const label = entry.id === 'obsidian' ? 'Obsidian' : 'NotebookLM';

    tools.push(
      {
        connectorId: entry.id,
        connectorName: label,
        name: `${prefix}_search_notes`,
        description: `Lista o busca notas y fuentes en la carpeta configurada de ${label}.`,
        access: 'read',
        statusLabel: `📚 Buscando en tus notas de ${label}...`,
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Opcional: palabra clave a buscar en nombres o contenido de notas.',
            },
          },
        },
        execute: async (args) => {
          const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
          const files = await listMarkdownFilesRecursive(rootFolder, 250);
          if (!q) {
            return {
              ok: true,
              folder: rootFolder,
              totalNotes: files.length,
              notes: files.slice(0, 50).map((f) => ({ path: f.relPath, updatedAt: f.mtimeIso })),
            };
          }
          const matches: Array<{ path: string; updatedAt: string; snippet?: string }> = [];
          for (const f of files) {
            if (matches.length >= 20) break;
            if (f.relPath.toLowerCase().includes(q)) {
              matches.push({ path: f.relPath, updatedAt: f.mtimeIso });
              continue;
            }
            if (f.sizeBytes <= 512 * 1024) {
              try {
                const txt = await fs.readFile(f.fullPath, 'utf-8');
                const idx = txt.toLowerCase().indexOf(q);
                if (idx !== -1) {
                  const start = Math.max(0, idx - 80);
                  matches.push({
                    path: f.relPath,
                    updatedAt: f.mtimeIso,
                    snippet: txt.slice(start, idx + 160).replace(/\s+/g, ' '),
                  });
                }
              } catch {
                // Ignorar
              }
            }
          }
          return { ok: true, query: q, matches };
        },
      },
      {
        connectorId: entry.id,
        connectorName: label,
        name: `${prefix}_read_note`,
        description: `Lee el contenido completo de una nota o fuente dentro de ${label}.`,
        access: 'read',
        statusLabel: `📖 Leyendo nota de ${label}...`,
        parameters: {
          type: 'object',
          properties: {
            relativePath: {
              type: 'string',
              description: 'Ruta relativa de la nota dentro de la carpeta (ej. Proyectos/Ideas.md).',
            },
          },
          required: ['relativePath'],
        },
        execute: async (args) => {
          const rel = String(args.relativePath ?? '').trim();
          const full = path.resolve(rootFolder, rel);
          if (!isInsideVault(rootFolder, full)) {
            return { ok: false, error: 'Ruta fuera de la carpeta autorizada.' };
          }
          const content = await fs.readFile(full, 'utf-8');
          return { ok: true, relativePath: rel, content: content.slice(0, 20000) };
        },
      },
      {
        connectorId: entry.id,
        connectorName: label,
        name: `${prefix}_save_note`,
        description: `Crea o agrega contenido a una nota Markdown (.md) en ${label} (con confirmación visual).`,
        access: 'write',
        statusLabel: `✍️ Guardando nota en ${label}...`,
        parameters: {
          type: 'object',
          properties: {
            relativePath: {
              type: 'string',
              description: 'Ruta relativa del archivo .md a crear/actualizar (ej. Resumen_Semanal.md).',
            },
            content: { type: 'string', description: 'Contenido Markdown a escribir.' },
            append: {
              type: 'boolean',
              description: 'Si es true, agrega al final si la nota ya existe; si es false, crea nota nueva sin pisar existentes.',
            },
          },
          required: ['relativePath', 'content'],
        },
        buildPreview: (args) => ({
          title: `${args.append ? 'Agregar a nota' : 'Crear nota'} en ${label}: ${String(args.relativePath ?? '')}`,
          summaryLines: [
            `Carpeta: ${rootFolder}`,
            `Vista previa: ${String(args.content ?? '').slice(0, 220)}`,
          ],
        }),
        execute: async (args) => {
          let rel = String(args.relativePath ?? '').trim().replace(/\\/g, '/');
          if (!rel.toLowerCase().endsWith('.md')) rel = `${rel}.md`;
          let target = path.resolve(rootFolder, rel);
          if (!isInsideVault(rootFolder, target)) {
            return { ok: false, error: 'Ruta fuera de la carpeta autorizada.' };
          }
          await fs.mkdir(path.dirname(target), { recursive: true });
          const content = String(args.content ?? '');
          if (args.append) {
            await fs.appendFile(target, `\n\n${content}`, 'utf-8');
          } else {
            // Evitar sobrescribir notas existentes
            const ext = path.extname(target);
            const stem = target.slice(0, -ext.length);
            for (let n = 2; n < 100; n += 1) {
              try {
                await fs.access(target);
                target = `${stem} (${n})${ext}`;
              } catch {
                break;
              }
            }
            await fs.writeFile(target, content, 'utf-8');
          }
          return {
            ok: true,
            savedPath: path.relative(rootFolder, target).replace(/\\/g, '/'),
          };
        },
      }
    );
  }

  // 4. TODOIST
  if (entry.id === 'todoist' && entry.apiToken?.trim()) {
    const token = entry.apiToken.trim();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    tools.push(
      {
        connectorId: 'todoist',
        connectorName: 'Todoist',
        name: 'todoist_list_tasks',
        description: 'Lista las tareas pendientes activas del usuario en Todoist.',
        access: 'read',
        statusLabel: '✅ Consultando tus tareas en Todoist...',
        parameters: {
          type: 'object',
          properties: {
            filter: {
              type: 'string',
              description: 'Opcional: filtro de Todoist (ej. "today", "overdue").',
            },
          },
        },
        execute: async (args) => {
          const q =
            typeof args.filter === 'string' && args.filter.trim()
              ? `?filter=${encodeURIComponent(args.filter.trim())}`
              : '';
          const res = await fetch(`https://api.todoist.com/rest/v2/tasks${q}`, {
            headers,
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) return { ok: false, error: `Todoist HTTP ${res.status}` };
          const tasks = (await res.json()) as Array<Record<string, unknown>>;
          return {
            ok: true,
            tasks: tasks.slice(0, 30).map((t) => ({
              id: t.id,
              content: t.content,
              description: t.description,
              priority: t.priority,
              due: t.due,
              url: t.url,
            })),
          };
        },
      },
      {
        connectorId: 'todoist',
        connectorName: 'Todoist',
        name: 'todoist_create_task',
        description: 'Crea una nueva tarea en Todoist (requiere confirmación visual).',
        access: 'write',
        statusLabel: '✅ Creando tarea en Todoist...',
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'Título de la tarea.' },
            dueString: {
              type: 'string',
              description: 'Fecha en lenguaje natural (ej. "mañana a las 15", "viernes").',
            },
            description: { type: 'string', description: 'Notas adicionales (opcional).' },
          },
          required: ['content'],
        },
        buildPreview: (args) => ({
          title: `Crear tarea en Todoist: "${String(args.content ?? '')}"`,
          summaryLines: [
            ...(args.dueString ? [`Vencimiento: ${String(args.dueString)}`] : []),
            ...(args.description ? [`Detalle: ${String(args.description)}`] : []),
          ],
        }),
        execute: async (args) => {
          const res = await fetch('https://api.todoist.com/rest/v2/tasks', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              content: String(args.content ?? ''),
              ...(args.dueString ? { due_string: String(args.dueString) } : {}),
              ...(args.description ? { description: String(args.description) } : {}),
            }),
            signal: AbortSignal.timeout(10000),
          });
          const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          if (!res.ok) return { ok: false, error: `Todoist HTTP ${res.status}` };
          return { ok: true, id: data.id, content: data.content, url: data.url };
        },
      }
    );
  }

  // 5. GITHUB
  if (entry.id === 'github' && entry.apiToken?.trim()) {
    const token = entry.apiToken.trim();
    const ghHeaders = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Kubi-Local-Assistant',
    };
    tools.push(
      {
        connectorId: 'github',
        connectorName: 'GitHub',
        name: 'github_list_repos_or_issues',
        description: 'Lista repositorios recientes del usuario o issues abiertos de un repo (owner/repo).',
        access: 'read',
        statusLabel: '🐙 Consultando GitHub...',
        parameters: {
          type: 'object',
          properties: {
            repoFullName: {
              type: 'string',
              description: 'Opcional: "owner/repo" para listar sus issues; si se omite, lista tus repos recientes.',
            },
          },
        },
        execute: async (args) => {
          const repo = typeof args.repoFullName === 'string' ? args.repoFullName.trim() : '';
          const url = repo
            ? `https://api.github.com/repos/${repo}/issues?state=open&per_page=15`
            : 'https://api.github.com/user/repos?sort=updated&per_page=15';
          const res = await fetch(url, { headers: ghHeaders, signal: AbortSignal.timeout(10000) });
          const data = (await res.json().catch(() => [])) as unknown;
          if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
          if (!Array.isArray(data)) return { ok: true, data };
          return {
            ok: true,
            items: data.map((it: Record<string, unknown>) =>
              repo
                ? {
                    number: it.number,
                    title: it.title,
                    state: it.state,
                    url: it.html_url,
                  }
                : {
                    fullName: it.full_name,
                    private: it.private,
                    description: it.description,
                    url: it.html_url,
                  }
            ),
          };
        },
      },
      {
        connectorId: 'github',
        connectorName: 'GitHub',
        name: 'github_create_issue',
        description: 'Crea un nuevo issue en un repositorio de GitHub (requiere confirmación visual).',
        access: 'write',
        statusLabel: '🐙 Creando issue en GitHub...',
        parameters: {
          type: 'object',
          properties: {
            repoFullName: { type: 'string', description: 'Repositorio en formato "owner/repo".' },
            title: { type: 'string', description: 'Título del issue.' },
            body: { type: 'string', description: 'Descripción en Markdown.' },
          },
          required: ['repoFullName', 'title'],
        },
        buildPreview: (args) => ({
          title: `Crear Issue en GitHub (${String(args.repoFullName ?? '')})`,
          summaryLines: [
            `Título: ${String(args.title ?? '')}`,
            ...(args.body ? [`Detalle: ${String(args.body).slice(0, 220)}`] : []),
          ],
        }),
        execute: async (args) => {
          const repo = String(args.repoFullName ?? '').trim();
          const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
            method: 'POST',
            headers: ghHeaders,
            body: JSON.stringify({
              title: String(args.title ?? ''),
              body: String(args.body ?? ''),
            }),
            signal: AbortSignal.timeout(12000),
          });
          const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          if (!res.ok) return { ok: false, error: String(data.message ?? `GitHub HTTP ${res.status}`) };
          return { ok: true, number: data.number, url: data.html_url };
        },
      }
    );
  }

  return tools;
}
