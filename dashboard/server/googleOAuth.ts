import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { StoredConnectorEntry } from './connectorsCatalog';
import { loadConnectorsStore, saveConnectorsStore } from './connectorsStore';

export interface GoogleOAuthTokens {
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  email?: string;
}

interface PendingOAuthSession {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  createdAt: number;
}

const pendingOAuthSessions = new Map<string, PendingOAuthSession>();
const SESSION_TTL_MS = 10 * 60 * 1000;

export const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.readonly',
].join(' ');

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function cleanupExpiredSessions(): void {
  const now = Date.now();
  for (const [k, s] of pendingOAuthSessions.entries()) {
    if (now - s.createdAt > SESSION_TTL_MS) {
      pendingOAuthSessions.delete(k);
    }
  }
}

export const EXPECTED_GOOGLE_OAUTH_PORT =
  (process.env.GOOGLE_OAUTH_EXPECTED_PORT ?? '5173').trim() || '5173';

export function resolveRequestOrigin(req: IncomingMessage): string {
  const host = req.headers.host || `localhost:${EXPECTED_GOOGLE_OAUTH_PORT}`;
  const proto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : 'http';
  return `${proto}://${host}`;
}

export function checkGoogleOAuthPort(req: IncomingMessage): {
  ok: boolean;
  currentPort: string;
  expectedPort: string;
  origin: string;
} {
  const origin = resolveRequestOrigin(req);
  try {
    const parsed = new URL(origin);
    const isLocal =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    const currentPort =
      parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    if (isLocal && currentPort !== EXPECTED_GOOGLE_OAUTH_PORT) {
      return {
        ok: false,
        currentPort,
        expectedPort: EXPECTED_GOOGLE_OAUTH_PORT,
        origin,
      };
    }
    return {
      ok: true,
      currentPort,
      expectedPort: EXPECTED_GOOGLE_OAUTH_PORT,
      origin,
    };
  } catch {
    return {
      ok: true,
      currentPort: EXPECTED_GOOGLE_OAUTH_PORT,
      expectedPort: EXPECTED_GOOGLE_OAUTH_PORT,
      origin,
    };
  }
}

export function resolveGoogleOAuthClientCreds(
  entry?: StoredConnectorEntry
): { clientId: string; clientSecret: string; fromEnv: boolean } {
  const envId = (process.env.GOOGLE_OAUTH_CLIENT_ID ?? '').trim();
  const envSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '').trim();
  const storedId = (entry?.googleOAuth?.clientId ?? '').trim();
  const storedSecret = (entry?.googleOAuth?.clientSecret ?? '').trim();

  if (storedId) {
    return {
      clientId: storedId,
      clientSecret: storedSecret || envSecret,
      fromEnv: false,
    };
  }
  return {
    clientId: envId,
    clientSecret: envSecret,
    fromEnv: Boolean(envId),
  };
}

export function startGoogleOAuthFlow(params: {
  req: IncomingMessage;
  clientId: string;
  clientSecret?: string;
}): { authUrl: string; redirectUri: string; state: string } {
  cleanupExpiredSessions();

  const origin = resolveRequestOrigin(params.req);
  const redirectUri = `${origin}/api/connectors/google-workspace/oauth/callback`;
  const state = base64UrlEncode(crypto.randomBytes(24));
  const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier).digest()
  );

  pendingOAuthSessions.set(state, {
    state,
    codeVerifier,
    redirectUri,
    clientId: params.clientId.trim(),
    clientSecret: params.clientSecret?.trim() || undefined,
    createdAt: Date.now(),
  });

  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.searchParams.set('client_id', params.clientId.trim());
  auth.searchParams.set('redirect_uri', redirectUri);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('scope', GOOGLE_OAUTH_SCOPES);
  auth.searchParams.set('access_type', 'offline');
  auth.searchParams.set('prompt', 'consent');
  auth.searchParams.set('include_granted_scopes', 'true');
  auth.searchParams.set('state', state);
  auth.searchParams.set('code_challenge', codeChallenge);
  auth.searchParams.set('code_challenge_method', 'S256');

  return {
    authUrl: auth.toString(),
    redirectUri,
    state,
  };
}

export async function completeGoogleOAuthCallback(params: {
  repoRoot: string;
  code: string;
  state: string;
}): Promise<{ ok: boolean; email?: string; error?: string }> {
  cleanupExpiredSessions();
  const session = pendingOAuthSessions.get(params.state);
  if (!session) {
    return {
      ok: false,
      error: 'La sesión de autorización expiró o no es válida. Volvé a tocar "Conectar con Google".',
    };
  }
  pendingOAuthSessions.delete(params.state);

  const form = new URLSearchParams();
  form.set('code', params.code);
  form.set('client_id', session.clientId);
  if (session.clientSecret) {
    form.set('client_secret', session.clientSecret);
  }
  form.set('redirect_uri', session.redirectUri);
  form.set('grant_type', 'authorization_code');
  form.set('code_verifier', session.codeVerifier);

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  const tokenData = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!tokenRes.ok || typeof tokenData.access_token !== 'string') {
    const desc =
      typeof tokenData.error_description === 'string'
        ? tokenData.error_description
        : typeof tokenData.error === 'string'
          ? tokenData.error
          : `HTTP ${tokenRes.status}`;
    return {
      ok: false,
      error: `Google rechazó el intercambio de token: ${desc}`,
    };
  }

  const accessToken = tokenData.access_token;
  const refreshToken =
    typeof tokenData.refresh_token === 'string' ? tokenData.refresh_token : undefined;
  const expiresIn = Number(tokenData.expires_in ?? 3500);
  const expiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;

  let email = '';
  try {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (userRes.ok) {
      const userData = (await userRes.json()) as Record<string, unknown>;
      if (typeof userData.email === 'string') email = userData.email;
    }
  } catch {
    // Opcional
  }

  const store = await loadConnectorsStore(params.repoRoot);
  const prev = store['google-workspace'];
  store['google-workspace'] = {
    ...(prev ?? { id: 'google-workspace', name: 'Google Workspace' }),
    id: 'google-workspace',
    name: prev?.name || 'Google Workspace',
    enabled: true,
    mode: 'oauth',
    googleOAuth: {
      clientId: session.clientId,
      ...(session.clientSecret ? { clientSecret: session.clientSecret } : {}),
      accessToken,
      refreshToken: refreshToken || prev?.googleOAuth?.refreshToken,
      expiresAt,
      email: email || prev?.googleOAuth?.email,
    },
    updatedAt: new Date().toISOString(),
  };

  await saveConnectorsStore(params.repoRoot, store);
  return { ok: true, email: email || 'Cuenta Google conectada' };
}

/**
 * Obtiene un Access Token válido de Google, renovándolo automáticamente si expiró.
 */
export async function getValidGoogleAccessToken(
  repoRoot: string,
  entry: StoredConnectorEntry
): Promise<{ accessToken: string; email?: string }> {
  const oauth = entry.googleOAuth;
  if (!oauth?.accessToken && !oauth?.refreshToken) {
    throw new Error('Tu cuenta de Google no está conectada. Tocá "Conectar con Google" en Ajustes.');
  }

  if (oauth.accessToken && (!oauth.expiresAt || oauth.expiresAt > Date.now() + 60_000)) {
    return { accessToken: oauth.accessToken, email: oauth.email };
  }

  if (!oauth.refreshToken) {
    throw new Error('La sesión de Google venció. Tocá "Conectar con Google" nuevamente.');
  }

  const { clientId, clientSecret } = resolveGoogleOAuthClientCreds(entry);
  if (!clientId) {
    throw new Error('Falta GOOGLE_OAUTH_CLIENT_ID para renovar el token de Google.');
  }

  const form = new URLSearchParams();
  form.set('client_id', clientId);
  if (clientSecret) form.set('client_secret', clientSecret);
  form.set('refresh_token', oauth.refreshToken);
  form.set('grant_type', 'refresh_token');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(12000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new Error('No se pudo renovar el acceso a Google. Reconectá tu cuenta en Ajustes.');
  }

  const nextToken = data.access_token;
  const expiresIn = Number(data.expires_in ?? 3500);
  const nextExpiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;

  // Persistir token renovado en connectors.local.json
  try {
    const store = await loadConnectorsStore(repoRoot);
    const cur = store['google-workspace'];
    if (cur) {
      store['google-workspace'] = {
        ...cur,
        googleOAuth: {
          ...cur.googleOAuth,
          accessToken: nextToken,
          expiresAt: nextExpiresAt,
        },
        updatedAt: new Date().toISOString(),
      };
      await saveConnectorsStore(repoRoot, store);
    }
  } catch {
    // Ignorar error menor de guardado
  }

  return { accessToken: nextToken, email: oauth.email };
}

export function buildOAuthPopupResultHtml(result: {
  ok: boolean;
  email?: string;
  error?: string;
}): string {
  const safePayload = JSON.stringify({
    type: 'kubi-google-oauth-done',
    ok: result.ok,
    email: result.email ?? '',
    error: result.error ?? '',
  }).replace(/</g, '\\u003c');

  const title = result.ok ? '¡Google conectado!' : 'No se pudo conectar';
  const bodyText = result.ok
    ? `Conectado como ${result.email || 'tu cuenta de Google'}. Ya podés cerrar esta ventana.`
    : result.error || 'Error autorizando con Google.';

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Kubi · Google OAuth</title>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: #0b0f19;
      color: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 24px;
      text-align: center;
    }
    .card {
      max-width: 380px;
      background: #111827;
      border: 1px solid rgba(148,163,184,0.22);
      border-radius: 16px;
      padding: 24px;
    }
    h2 { margin: 0 0 8px; font-size: 18px; color: ${result.ok ? '#34d399' : '#fb7185'}; }
    p { margin: 0; font-size: 13.5px; line-height: 1.5; color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="card">
    <h2>${title}</h2>
    <p>${bodyText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage(${safePayload}, window.location.origin);
      }
    } catch (e) {}
    ${result.ok ? 'setTimeout(function() { window.close(); }, 900);' : ''}
  </script>
</body>
</html>`;
}
