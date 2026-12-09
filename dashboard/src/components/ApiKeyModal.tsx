import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  KeyRound,
  X,
  Check,
  PlugZap,
  Loader2,
  AlertCircle,
  Blocks,
  ChevronDown,
  ChevronRight,
  Copy,
  Plus,
  Trash2,
  ExternalLink,
  HelpCircle,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { PublicConnectorStatus } from '../types';
import { ConnectorIcon, getConnectorShortName } from './ConnectorIcon';
import { apiFetch } from '../utils/apiClient';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  buildGeminiHeaders,
  formatModelDisplayName,
  getGeminiModelOption,
  getStoredGeminiKey,
  getStoredGeminiModel,
  getStoredQuotaSaver,
  saveStoredGeminiConfig,
  saveStoredQuotaSaver,
} from '../utils/geminiStorage';

export type SettingsModalTab = 'gemini' | 'connectors';

interface ApiKeyModalProps {
  configured: boolean;
  currentModel: string;
  initialTab?: SettingsModalTab;
  focusConnectorId?: string;
  onSaved: (model: string) => void;
  onClose: () => void;
}

interface ConnectorDraft {
  mode: 'oauth' | 'easy' | 'mcp';
  apiToken: string;
  webAppUrl: string;
  googleClientId: string;
  googleClientSecret: string;
  localPath: string;
  mcpTransport: 'http' | 'stdio';
  mcpUrl: string;
  mcpBearer: string;
  mcpCommand: string;
  mcpArgsText: string;
}

function createDraftFromStatus(c: PublicConnectorStatus): ConnectorDraft {
  return {
    mode: c.mode,
    apiToken: '',
    webAppUrl: '',
    googleClientId: '',
    googleClientSecret: '',
    localPath: c.localPath ?? '',
    mcpTransport: c.mcp?.transport ?? (c.defaultMcpUrl ? 'http' : 'stdio'),
    mcpUrl: c.mcp?.url ?? c.defaultMcpUrl ?? '',
    mcpBearer: '',
    mcpCommand: c.mcp?.command ?? '',
    mcpArgsText: (c.mcp?.args ?? []).join(' '),
  };
}

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={idx}>{part.slice(2, -2)}</strong>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

interface ModelDropdownProps {
  value: string;
  onChange: (nextModel: string) => void;
  onOpenChange?: (open: boolean) => void;
}

function ModelDropdown({ value, onChange, onOpenChange }: ModelDropdownProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});

  const active = getGeminiModelOption(value);

  const setOpenState = useCallback(
    (next: boolean) => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange]
  );

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const desiredMaxHeight = 224; // max-h-56 (14rem)
    const spaceAbove = rect.top - 16;
    const spaceBelow = window.innerHeight - rect.bottom - 16;

    // Preferir abrir hacia arriba si hay espacio suficiente para no tapar los botones inferiores del modal
    const openUpward = spaceAbove >= Math.min(desiredMaxHeight, 180) || spaceAbove > spaceBelow;

    if (openUpward) {
      const maxHeight = Math.max(120, Math.min(desiredMaxHeight, spaceAbove - gap));
      setMenuStyle({
        position: 'fixed',
        left: rect.left,
        width: rect.width,
        bottom: window.innerHeight - rect.top + gap,
        maxHeight,
      });
    } else {
      const maxHeight = Math.max(120, Math.min(desiredMaxHeight, spaceBelow - gap));
      setMenuStyle({
        position: 'fixed',
        left: rect.left,
        width: rect.width,
        top: rect.bottom + gap,
        maxHeight,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const onResizeOrScroll = () => updateMenuPosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (
        (triggerRef.current && triggerRef.current.contains(target)) ||
        (menuRef.current && menuRef.current.contains(target))
      ) {
        return;
      }
      setOpenState(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpenState(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, setOpenState]);

  const portalTarget = typeof document !== 'undefined' ? document.body : null;

  return (
    <div className="kubo-model-dropdown">
      <button
        ref={triggerRef}
        type="button"
        className={`kubo-model-trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Seleccionar modelo Gemini"
        onClick={() => setOpenState(!open)}
      >
        <span className="kubo-model-trigger-left">
          <span
            className="kubo-model-dot"
            style={{ backgroundColor: active.color, boxShadow: `0 0 8px ${active.color}66` }}
            aria-hidden="true"
          />
          <span className="kubo-model-trigger-name">{active.name}</span>
        </span>
        <span className="kubo-model-trigger-right">
          <span className={`kubo-model-badge tone-${active.badgeTone}`}>{active.badge}</span>
          <ChevronDown size={14} className={`kubo-model-chevron ${open ? 'is-open' : ''}`} />
        </span>
      </button>

      {open &&
        portalTarget &&
        createPortal(
          <div
            ref={menuRef}
            className="kubo-model-menu"
            role="listbox"
            aria-label="Modelos Gemini disponibles"
            style={menuStyle}
            onClick={(e) => e.stopPropagation()}
          >
            {GEMINI_MODEL_OPTIONS.map((opt) => {
              const selected = opt.id === active.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`kubo-model-option ${selected ? 'is-selected' : ''}`}
                  onClick={() => {
                    onChange(opt.id);
                    setOpenState(false);
                  }}
                >
                  <span
                    className="kubo-model-dot"
                    style={{ backgroundColor: opt.color }}
                    aria-hidden="true"
                  />
                  <span className="kubo-model-option-main">
                    <span className="kubo-model-option-name">{opt.name}</span>
                    <span className="kubo-model-option-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="kubo-model-option-sub">{opt.subtitle}</span>
                  </span>
                  <span className="kubo-model-option-right">
                    <span className={`kubo-model-badge tone-${opt.badgeTone}`}>{opt.badge}</span>
                    <span className="kubo-model-check" aria-hidden="true">
                      {selected ? <Check size={13} /> : null}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>,
          portalTarget
        )}
    </div>
  );
}

export function ApiKeyModal({
  configured,
  currentModel,
  initialTab = 'gemini',
  focusConnectorId,
  onSaved,
  onClose,
}: ApiKeyModalProps) {
  const initialModel = GEMINI_MODEL_OPTIONS.some((m) => m.id === currentModel)
    ? currentModel
    : GEMINI_MODEL_OPTIONS.some((m) => m.id === getStoredGeminiModel())
      ? getStoredGeminiModel()
      : DEFAULT_GEMINI_MODEL;

  const [activeTab, setActiveTab] = useState<SettingsModalTab>(
    focusConnectorId ? 'connectors' : initialTab
  );

  // --- Pestaña 1: Motor Gemini ---
  const [apiKey, setApiKey] = useState(() => getStoredGeminiKey());
  const [model, setModel] = useState(initialModel);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [quotaSaver, setQuotaSaver] = useState(() => getStoredQuotaSaver());
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // --- Pestaña 2: Conectores y Cliente MCP ---
  const [connectors, setConnectors] = useState<PublicConnectorStatus[]>([]);
  const [loadingConnectors, setLoadingConnectors] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(focusConnectorId ?? null);
  const [guideOpenIds, setGuideOpenIds] = useState<Record<string, boolean>>({});
  const [advancedOpenIds, setAdvancedOpenIds] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, ConnectorDraft>>({});
  const [busyConnectorId, setBusyConnectorId] = useState<string | null>(null);
  const [connectorNotices, setConnectorNotices] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedCallbackUri, setCopiedCallbackUri] = useState(false);
  const [oauthCredsOpen, setOauthCredsOpen] = useState(false);

  // Formulario "+ Agregar MCP personalizado"
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customTransport, setCustomTransport] = useState<'http' | 'stdio'>('http');
  const [customUrl, setCustomUrl] = useState('');
  const [customBearer, setCustomBearer] = useState('');
  const [customCommand, setCustomCommand] = useState('npx');
  const [customArgs, setCustomArgs] = useState('');
  const [customEnvText, setCustomEnvText] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [creatingCustom, setCreatingCustom] = useState(false);

  const syncConnectorsState = (list: PublicConnectorStatus[]) => {
    setConnectors(list);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const item of list) {
        if (!next[item.id]) {
          next[item.id] = createDraftFromStatus(item);
        }
      }
      return next;
    });
  };

  useEffect(() => {
    if (activeTab !== 'connectors') return;
    setLoadingConnectors(true);
    fetch('/api/connectors', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data: { connectors?: PublicConnectorStatus[] }) => {
        if (Array.isArray(data.connectors)) {
          syncConnectorsState(data.connectors);
        }
      })
      .catch(() => undefined)
      .finally(() => setLoadingConnectors(false));
  }, [activeTab]);

  useEffect(() => {
    if (focusConnectorId) {
      setActiveTab('connectors');
      setExpandedId(focusConnectorId);
    }
  }, [focusConnectorId]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !modelDropdownOpen) onClose();
    };
    const onOAuthMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as {
        type?: string;
        ok?: boolean;
        email?: string;
        error?: string;
      } | null;
      if (!data || data.type !== 'kubi-google-oauth-done') return;

      setBusyConnectorId(null);
      if (data.ok) {
        setConnectorNotices((prev) => ({
          ...prev,
          'google-workspace': {
            ok: true,
            message: `¡Conectado a Google Workspace${data.email ? ` (${data.email})` : ''}!`,
          },
        }));
        fetch('/api/connectors', { cache: 'no-store' })
          .then((r) => r.json())
          .then((d: { connectors?: PublicConnectorStatus[] }) => {
            if (Array.isArray(d.connectors)) {
              setConnectors(d.connectors);
            }
          })
          .catch(() => undefined);
      } else {
        setConnectorNotices((prev) => ({
          ...prev,
          'google-workspace': {
            ok: false,
            message: data.error || 'No se pudo completar la autorización con Google.',
          },
        }));
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('message', onOAuthMsg);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('message', onOAuthMsg);
    };
  }, [onClose, modelDropdownOpen]);

  const handleTestGeminiConnection = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25_000);

    try {
      const trimmedKey = apiKey.trim();
      const selectedModel = model || DEFAULT_GEMINI_MODEL;
      const res = await apiFetch('/api/config/test', {
        method: 'POST',
        headers: buildGeminiHeaders({
          'Content-Type': 'application/json',
          'x-gemini-model': selectedModel,
          ...(trimmedKey ? { 'x-gemini-api-key': trimmedKey } : {}),
        }),
        body: JSON.stringify({
          apiKey: trimmedKey || undefined,
          model: selectedModel,
        }),
        signal: controller.signal,
      });

      let data: {
        ok?: boolean;
        model?: string;
        fallbackUsed?: boolean;
        retried?: boolean;
        latencyMs?: number;
        error?: string;
      } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        setTestResult({
          ok: false,
          message: 'El servidor local de Kubi está iniciando, esperá 3 segundos y probá de nuevo.',
        });
        return;
      }

      if (!res.ok || !data.ok) {
        setTestResult({
          ok: false,
          message: data.error || 'No se pudo conectar con Gemini API.',
        });
        return;
      }

      const resolvedModel = data.model || selectedModel;
      const fallbackTag = data.fallbackUsed ? ' (respaldo automático)' : '';
      const retryTag = data.retried && !data.fallbackUsed ? ' (tras 1 reintento)' : '';
      setTestResult({
        ok: true,
        message: `Conectado correctamente · Respondió: ${formatModelDisplayName(
          resolvedModel
        )}${fallbackTag}${retryTag} · ${data.latencyMs ?? 0}ms`,
      });
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const rawMsg = err instanceof Error ? err.message : '';
      const isServerBooting =
        !isAbort &&
        (err instanceof TypeError ||
          /failed to fetch|networkerror|load failed|fetch/i.test(rawMsg));

      setTestResult({
        ok: false,
        message: isAbort
          ? 'La prueba tardó demasiado (timeout). Verificá tu conexión a internet y probá de nuevo.'
          : isServerBooting
            ? 'El servidor local de Kubi está iniciando, esperá 3 segundos y probá de nuevo.'
            : rawMsg || 'Error de red probando Gemini API.',
      });
    } finally {
      window.clearTimeout(timeoutId);
      setTesting(false);
    }
  };

  const handleSubmitGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = apiKey.trim();
    const selectedModel = model || DEFAULT_GEMINI_MODEL;

    if (!trimmedKey && !configured) {
      setError('Pegá tu GEMINI_API_KEY antes de guardar.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      saveStoredGeminiConfig(trimmedKey, selectedModel, quotaSaver);
      const res = await apiFetch('/api/config/key', {
        method: 'POST',
        headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...(trimmedKey ? { apiKey: trimmedKey } : {}),
          model: selectedModel,
          quotaSaver,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        model?: string;
        quotaSaver?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar la configuración.');
      const finalModel = data.model || selectedModel;
      const finalQuota = typeof data.quotaSaver === 'boolean' ? data.quotaSaver : quotaSaver;
      saveStoredGeminiConfig(trimmedKey, finalModel, finalQuota);
      onSaved(finalModel);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando configuración.');
    } finally {
      setSaving(false);
    }
  };

  const updateDraft = (id: string, patch: Partial<ConnectorDraft>, base: PublicConnectorStatus) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? createDraftFromStatus(base)), ...patch },
    }));
  };

  const buildPayloadFromDraft = (c: PublicConnectorStatus, d: ConnectorDraft, enabled = true) => {
    const mode = c.isCustom ? 'mcp' : d.mode;
    return {
      enabled,
      mode,
      ...(d.apiToken.trim() ? { apiToken: d.apiToken.trim() } : {}),
      ...(d.webAppUrl.trim() ? { webAppUrl: d.webAppUrl.trim() } : {}),
      ...(mode === 'oauth' && (d.googleClientId.trim() || d.googleClientSecret.trim())
        ? {
            googleOAuth: {
              ...(d.googleClientId.trim() ? { clientId: d.googleClientId.trim() } : {}),
              ...(d.googleClientSecret.trim() ? { clientSecret: d.googleClientSecret.trim() } : {}),
            },
          }
        : {}),
      localPath: d.localPath.trim(),
      ...(mode === 'mcp'
        ? {
            mcp: {
              transport: d.mcpTransport,
              url: d.mcpUrl.trim() || c.defaultMcpUrl,
              ...(d.mcpBearer.trim() ? { bearerToken: d.mcpBearer.trim() } : {}),
              command: d.mcpCommand.trim(),
              argsText: d.mcpArgsText.trim(),
            },
          }
        : {}),
    };
  };

  const handleStartGoogleOAuth = async (c: PublicConnectorStatus) => {
    const isLocalHost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const currentPort = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
    if (isLocalHost && currentPort !== '5173') {
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: false,
          message: `Kubi está abierto en el puerto ${currentPort} en lugar del 5173. Liberá el puerto 5173 y reiniciá Kubi en http://localhost:5173 antes de conectar Google OAuth para evitar el error redirect_uri_mismatch.`,
        },
      }));
      return;
    }

    const d = drafts[c.id] ?? createDraftFromStatus(c);
    setBusyConnectorId(c.id);
    setConnectorNotices((prev) => {
      const copy = { ...prev };
      delete copy[c.id];
      return copy;
    });
    try {
      const res = await apiFetch('/api/connectors/google-workspace/oauth/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(d.googleClientId.trim() ? { clientId: d.googleClientId.trim() } : {}),
          ...(d.googleClientSecret.trim() ? { clientSecret: d.googleClientSecret.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        authUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.authUrl) {
        setOauthCredsOpen(true);
        setConnectorNotices((prev) => ({
          ...prev,
          [c.id]: {
            ok: false,
            message:
              data.error ||
              'Cargá tu Client ID de Google abajo (una sola vez) para habilitar el botón.',
          },
        }));
        setBusyConnectorId(null);
        return;
      }

      const w = 520;
      const h = 640;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
      const popup = window.open(
        data.authUrl,
        'kubi-google-oauth',
        `width=${w},height=${h},left=${left},top=${top},popup=yes`
      );
      if (!popup) {
        setConnectorNotices((prev) => ({
          ...prev,
          [c.id]: {
            ok: false,
            message: 'Tu navegador bloqueó la ventana emergente. Permití popups para localhost y reintentá.',
          },
        }));
        setBusyConnectorId(null);
      }
    } catch (err) {
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Error iniciando conexión con Google.',
        },
      }));
      setBusyConnectorId(null);
    }
  };

  const handleTestConnector = async (
    c: PublicConnectorStatus,
    overrideDraft?: ConnectorDraft
  ) => {
    const d = overrideDraft ?? drafts[c.id] ?? createDraftFromStatus(c);
    setBusyConnectorId(c.id);
    setConnectorNotices((prev) => {
      const copy = { ...prev };
      delete copy[c.id];
      return copy;
    });
    try {
      const res = await fetch(`/api/connectors/${encodeURIComponent(c.id)}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayloadFromDraft(c, d, true)),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: Boolean(data.ok),
          message: data.message || (data.ok ? 'Conexión exitosa.' : 'No se pudo conectar.'),
        },
      }));
    } catch (err) {
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Error probando conector.',
        },
      }));
    } finally {
      setBusyConnectorId(null);
    }
  };

  const handleConnectCanva = async (c: PublicConnectorStatus) => {
    const base = drafts[c.id] ?? createDraftFromStatus(c);
    const nextDraft: ConnectorDraft = {
      ...base,
      mode: 'mcp',
      mcpTransport: 'stdio',
      mcpCommand: 'npx',
      mcpArgsText: '-y mcp-remote https://mcp.canva.com/mcp',
    };
    updateDraft(c.id, nextDraft, c);
    await handleTestConnector(c, nextDraft);
  };

  const handleSaveConnector = async (c: PublicConnectorStatus, enabled = true) => {
    const d = drafts[c.id] ?? createDraftFromStatus(c);
    setBusyConnectorId(c.id);
    try {
      const res = await fetch(`/api/connectors/${encodeURIComponent(c.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayloadFromDraft(c, d, enabled)),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        connectors?: PublicConnectorStatus[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar el conector.');
      if (Array.isArray(data.connectors)) {
        syncConnectorsState(data.connectors);
      }
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: true,
          message: enabled
            ? '¡Conexión guardada en tu compu!'
            : 'Conector pausado.',
        },
      }));
    } catch (err) {
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Error al guardar conector.',
        },
      }));
    } finally {
      setBusyConnectorId(null);
    }
  };

  const handleDisconnectConnector = async (c: PublicConnectorStatus) => {
    setBusyConnectorId(c.id);
    try {
      const res = await fetch(`/api/connectors/${encodeURIComponent(c.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { connectors?: PublicConnectorStatus[] };
      if (Array.isArray(data.connectors)) {
        setConnectors(data.connectors);
        setDrafts((prev) => {
          const copy = { ...prev };
          delete copy[c.id];
          return copy;
        });
      }
      setConnectorNotices((prev) => ({
        ...prev,
        [c.id]: {
          ok: true,
          message: c.isCustom ? 'App eliminada.' : 'Conector desconectado y credenciales limpiadas.',
        },
      }));
    } finally {
      setBusyConnectorId(null);
    }
  };

  const handleCopyAppsScript = async () => {
    try {
      const res = await fetch('/api/connectors/google-workspace/script', { cache: 'no-store' });
      const data = (await res.json()) as { scriptCode?: string };
      if (!data.scriptCode) return;
      await navigator.clipboard.writeText(data.scriptCode);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 3200);
    } catch {
      // Ignorar si falla portapapeles
    }
  };

  const parseEnvKeyValues = (raw: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim();
      if (k && v) out[k] = v;
    }
    return out;
  };

  const handleCreateCustomMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim()) {
      setCustomError('Poné un nombre corto (ej. Apify TikTok, Slack, Trello).');
      return;
    }
    if (customTransport === 'http' && !customUrl.trim()) {
      setCustomError('Ingresá la URL del servidor MCP remoto.');
      return;
    }
    if (customTransport === 'stdio' && !customCommand.trim()) {
      setCustomError('Ingresá el comando local (ej. npx, uvx, node).');
      return;
    }

    setCreatingCustom(true);
    setCustomError(null);
    try {
      const res = await fetch('/api/connectors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customName.trim(),
          mcp: {
            transport: customTransport,
            url: customTransport === 'http' ? customUrl.trim() : undefined,
            bearerToken: customTransport === 'http' ? customBearer.trim() || undefined : undefined,
            command: customTransport === 'stdio' ? customCommand.trim() : undefined,
            argsText: customTransport === 'stdio' ? customArgs.trim() : undefined,
            env: customTransport === 'stdio' ? parseEnvKeyValues(customEnvText) : undefined,
          },
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        connectorId?: string;
        connectors?: PublicConnectorStatus[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'No se pudo agregar el servidor MCP.');
      if (Array.isArray(data.connectors)) {
        syncConnectorsState(data.connectors);
      }
      setShowAddCustom(false);
      setCustomName('');
      setCustomUrl('');
      setCustomBearer('');
      setCustomArgs('');
      setCustomEnvText('');
      if (data.connectorId) {
        setExpandedId(data.connectorId);
      }
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Error creando servidor MCP.');
    } finally {
      setCreatingCustom(false);
    }
  };

  const connectedCount = connectors.filter((c) => c.connected).length;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className={`modal-panel ${
          activeTab === 'connectors' ? 'kubo-settings-modal-wide' : 'modal-panel-sm'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header kubo-settings-header">
          <div className="modal-title-group">
            {activeTab === 'gemini' ? (
              <KeyRound size={18} color="#38BDF8" />
            ) : (
              <Blocks size={18} color="#10B981" />
            )}
            <div>
              <h2>Ajustes de Kubi</h2>
              <p className="modal-slug">
                {activeTab === 'gemini'
                  ? 'Motor Gemini, Google Search y Nano Banana'
                  : 'Conectá tus apps diarias para que tus Kubis las usen por vos.'}
              </p>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </header>

        <div className="kubo-settings-tabs" role="tablist" aria-label="Secciones de Ajustes">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'gemini'}
            className={`kubo-settings-tab ${activeTab === 'gemini' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('gemini')}
          >
            <KeyRound size={14} />
            <span>Motor Gemini</span>
            {configured && <span className="kubo-settings-pill ok">Activa</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'connectors'}
            className={`kubo-settings-tab ${activeTab === 'connectors' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('connectors')}
          >
            <Blocks size={14} />
            <span>Conectores y Permisos</span>
            {connectedCount > 0 && (
              <span className="kubo-settings-pill ok">{connectedCount}</span>
            )}
          </button>
        </div>

        {activeTab === 'gemini' ? (
          <form className="modal-body" onSubmit={(e) => void handleSubmitGemini(e)}>
            {configured && (
              <div className="config-ok-banner">
                <Check size={14} />
                <span>
                  Tenés una GEMINI_API_KEY activa (habilita Chat, Voz, Google Search y Nano Banana
                  2.1).
                </span>
              </div>
            )}

            <label className="field-group">
              <span>GEMINI_API_KEY</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setTestResult(null);
                }}
                placeholder={
                  configured ? 'Dejá vacío para mantener la clave actual' : 'AIza...'
                }
                autoFocus={!configured}
              />
            </label>

            <div className="field-group">
              <span>Modelo Gemini (respaldo automático a Flash-Lite)</span>
              <ModelDropdown
                value={model}
                onChange={(nextModel) => {
                  setModel(nextModel);
                  setTestResult(null);
                }}
                onOpenChange={setModelDropdownOpen}
              />
            </div>

            <div className={`kubo-quota-saver-card ${quotaSaver ? 'is-enabled' : ''}`}>
              <div className="kubo-quota-saver-copy">
                <div className="kubo-quota-saver-title">
                  <Zap size={14} />
                  <span>Modo Ahorro de Cuota (Recomendado)</span>
                </div>
                <p className="kubo-quota-saver-desc">
                  Usa Flash-Lite / Hydrogen para charla rápida y dictado, y reserva tu modelo
                  elegido para tareas complejas o archivos pesados.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={quotaSaver}
                aria-label="Modo Ahorro de Cuota (Recomendado)"
                className={`kubo-quota-saver-switch ${quotaSaver ? 'is-on' : ''}`}
                onClick={() => {
                  const next = !quotaSaver;
                  setQuotaSaver(next);
                  saveStoredQuotaSaver(next);
                }}
              >
                <span className="kubo-quota-saver-thumb" />
              </button>
            </div>

            {testResult && (
              <div className={testResult.ok ? 'config-ok-banner' : 'config-error-banner'}>
                {testResult.ok ? <Check size={14} /> : <AlertCircle size={14} />}
                <span>{renderInlineBold(testResult.message)}</span>
              </div>
            )}

            {error && <p className="form-error">{error}</p>}

            <div className="modal-actions-row modal-actions-between">
              <button
                type="button"
                className="inspect-btn test-conn-btn"
                onClick={() => void handleTestGeminiConnection()}
                disabled={testing || saving}
              >
                {testing ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />}
                <span>{testing ? 'Probando...' : 'Probar conexión'}</span>
              </button>

              <div className="modal-actions-row">
                <button type="button" className="inspect-btn" onClick={onClose}>
                  Cancelar
                </button>
                <button type="submit" className="primary-btn" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="modal-body kubo-connectors-body">
            <div className="kubo-connectors-topbar">
              <div className="kubo-connectors-privacy">
                <span>
                  🔒 Tus claves se guardan solo en tu compu. Kubi siempre te pide permiso antes de
                  modificar algo.
                </span>
              </div>
              <button
                type="button"
                className="kubo-add-mcp-btn"
                onClick={() => setShowAddCustom((v) => !v)}
              >
                <Plus size={14} />
                <span>Conectar otra app</span>
              </button>
            </div>

            {showAddCustom && (
              <form
                className="kubo-custom-mcp-card"
                onSubmit={(e) => void handleCreateCustomMcp(e)}
              >
                <div className="kubo-custom-mcp-head">
                  <strong>Nuevo servidor MCP (stdio o Streamable HTTP / SSE)</strong>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => setShowAddCustom(false)}
                    aria-label="Cerrar formulario MCP"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="kubo-custom-mcp-grid">
                  <label className="field-group">
                    <span>Nombre de la app o servidor</span>
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="Ej. Apify TikTok, Slack, Trello, Postgres..."
                    />
                  </label>
                  <label className="field-group">
                    <span>Transporte MCP</span>
                    <select
                      value={customTransport}
                      onChange={(e) => setCustomTransport(e.target.value as 'http' | 'stdio')}
                    >
                      <option value="http">Remoto (Streamable HTTP / SSE)</option>
                      <option value="stdio">Local (stdio: npx / uvx / node / python)</option>
                    </select>
                  </label>
                </div>

                {customTransport === 'http' ? (
                  <div className="kubo-custom-mcp-grid">
                    <label className="field-group">
                      <span>URL del servidor MCP</span>
                      <input
                        type="url"
                        value={customUrl}
                        onChange={(e) => setCustomUrl(e.target.value)}
                        placeholder="https://mcp.ejemplo.com/mcp"
                      />
                    </label>
                    <label className="field-group">
                      <span>Bearer Token (opcional)</span>
                      <input
                        type="password"
                        value={customBearer}
                        onChange={(e) => setCustomBearer(e.target.value)}
                        placeholder="Token de autorización"
                      />
                    </label>
                  </div>
                ) : (
                  <>
                    <div className="kubo-custom-mcp-grid">
                      <label className="field-group">
                        <span>Comando</span>
                        <input
                          type="text"
                          value={customCommand}
                          onChange={(e) => setCustomCommand(e.target.value)}
                          placeholder="npx"
                        />
                      </label>
                      <label className="field-group">
                        <span>Argumentos (separados por espacio)</span>
                        <input
                          type="text"
                          value={customArgs}
                          onChange={(e) => setCustomArgs(e.target.value)}
                          placeholder="-y @modelcontextprotocol/server-slack"
                        />
                      </label>
                    </div>
                    <label className="field-group">
                      <span>Variables de entorno opcionales (CLAVE=valor, una por línea)</span>
                      <textarea
                        rows={2}
                        value={customEnvText}
                        onChange={(e) => setCustomEnvText(e.target.value)}
                        placeholder="API_TOKEN=..."
                      />
                    </label>
                  </>
                )}

                {customError && <p className="form-error">{customError}</p>}

                <div className="modal-actions-row" style={{ justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="inspect-btn"
                    onClick={() => setShowAddCustom(false)}
                  >
                    Cancelar
                  </button>
                  <button type="submit" className="primary-btn" disabled={creatingCustom}>
                    {creatingCustom ? 'Agregando...' : 'Guardar MCP'}
                  </button>
                </div>
              </form>
            )}

            {loadingConnectors && connectors.length === 0 ? (
              <div className="kubo-connectors-loading">
                <Loader2 size={16} className="spin" />
                <span>Cargando catálogo de conectores...</span>
              </div>
            ) : (
              <div className="kubo-connectors-list">
                {connectors.map((c) => {
                  const isOpen = expandedId === c.id;
                  const draft = drafts[c.id] ?? createDraftFromStatus(c);
                  const isBusy = busyConnectorId === c.id;
                  const notice = connectorNotices[c.id];
                  const guideOpen = Boolean(guideOpenIds[c.id]);

                  return (
                    <div
                      key={c.id}
                      className={`kubo-connector-card ${c.connected ? 'is-connected' : ''} ${
                        isOpen ? 'is-open' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="kubo-connector-summary"
                        onClick={() => setExpandedId((prev) => (prev === c.id ? null : c.id))}
                        aria-expanded={isOpen}
                      >
                        <div className="kubo-connector-summary-left">
                          <ConnectorIcon id={c.id} size={15} />
                          <div className="kubo-connector-title-wrap">
                            <div className="kubo-connector-title-line">
                              <strong>{getConnectorShortName(c.id, c.name)}</strong>
                              <span className="kubo-connector-badge">{c.badge}</span>
                            </div>
                            <p className="kubo-connector-desc">{c.description}</p>
                          </div>
                        </div>

                        <div className="kubo-connector-right">
                          <span
                            className={`kubo-conn-status-pill ${
                              c.connected ? 'connected' : 'disconnected'
                            }`}
                          >
                            {c.connected ? 'Conectado' : 'Off'}
                          </span>
                          {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="kubo-connector-details">
                          {/* --- CANVA: Vista simple + Configuración avanzada desplegable --- */}
                          {c.id === 'canva' && (
                            <div className="kubo-gws-easy-box">
                              <div className="kubo-google-oauth-primary">
                                <button
                                  type="button"
                                  className="kubo-canva-connect-btn"
                                  onClick={() => void handleConnectCanva(c)}
                                  disabled={isBusy}
                                >
                                  {isBusy ? (
                                    <Loader2 size={15} className="spin" />
                                  ) : (
                                    <ExternalLink size={15} />
                                  )}
                                  <span>
                                    {isBusy
                                      ? 'Abriendo Canva...'
                                      : 'Conectar mi cuenta de Canva'}
                                  </span>
                                </button>
                              </div>

                              <ol className="kubo-criollo-steps kubo-inline-steps">
                                <li>
                                  Tocá <strong>Conectar mi cuenta de Canva</strong>.
                                </li>
                                <li>Iniciá sesión en la ventana que se abre y aceptá el permiso.</li>
                                <li>Volvé a Kubi y pedile a tu bot el diseño que quieras.</li>
                              </ol>

                              <div className="kubo-criollo-guide kubo-advanced-box">
                                <button
                                  type="button"
                                  className="kubo-criollo-guide-toggle"
                                  onClick={() =>
                                    setAdvancedOpenIds((prev) => ({
                                      ...prev,
                                      [c.id]: !prev[c.id],
                                    }))
                                  }
                                >
                                  <SlidersHorizontal size={12} />
                                  <span>Configuración avanzada</span>
                                  {advancedOpenIds[c.id] ? (
                                    <ChevronDown size={13} />
                                  ) : (
                                    <ChevronRight size={13} />
                                  )}
                                </button>
                                {advancedOpenIds[c.id] && (
                                  <div className="kubo-advanced-content">
                                    <div className="kubo-connector-mode-switch">
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mcpTransport === 'stdio' ? 'is-active' : ''
                                        }`}
                                        onClick={() =>
                                          updateDraft(
                                            c.id,
                                            {
                                              mode: 'mcp',
                                              mcpTransport: 'stdio',
                                              mcpCommand: 'npx',
                                              mcpArgsText:
                                                '-y mcp-remote https://mcp.canva.com/mcp',
                                            },
                                            c
                                          )
                                        }
                                      >
                                        Login en navegador (mcp-remote)
                                      </button>
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mcpTransport === 'http' ? 'is-active' : ''
                                        }`}
                                        onClick={() =>
                                          updateDraft(
                                            c.id,
                                            {
                                              mode: 'mcp',
                                              mcpTransport: 'http',
                                              mcpUrl: draft.mcpUrl || 'https://mcp.canva.com/mcp',
                                            },
                                            c
                                          )
                                        }
                                      >
                                        Streamable HTTP
                                      </button>
                                    </div>

                                    {draft.mcpTransport === 'http' && (
                                      <div className="kubo-custom-mcp-grid">
                                        <label className="field-group">
                                          <span>Endpoint MCP</span>
                                          <input
                                            type="url"
                                            value={draft.mcpUrl}
                                            onChange={(e) =>
                                              updateDraft(c.id, { mcpUrl: e.target.value }, c)
                                            }
                                            placeholder="https://mcp.canva.com/mcp"
                                          />
                                        </label>
                                        <label className="field-group">
                                          <span>
                                            Access Token{' '}
                                            {c.mcp?.hasBearerToken
                                              ? `(guardado: ${c.mcp.maskedBearerToken})`
                                              : '(opcional)'}
                                          </span>
                                          <input
                                            type="password"
                                            value={draft.mcpBearer}
                                            onChange={(e) =>
                                              updateDraft(c.id, { mcpBearer: e.target.value }, c)
                                            }
                                            placeholder={
                                              c.mcp?.hasBearerToken
                                                ? 'Dejá vacío para conservar el actual'
                                                : 'Token de Canva'
                                            }
                                          />
                                        </label>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {/* --- GOOGLE WORKSPACE: Conexión rápida (1 minuto) + Modo avanzado --- */}
                          {!c.isCustom && c.id === 'google-workspace' && (
                            <div className="kubo-gws-easy-box">
                              {draft.mode === 'easy' && (
                                <>
                                  <div className="kubo-quick-badge">Conexión rápida (1 minuto)</div>

                                  <ol className="kubo-criollo-steps kubo-inline-steps">
                                    <li>
                                      Tocá <strong>Copiar código</strong> y abrí{' '}
                                      <a
                                        href="https://script.google.com"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="kubo-inline-link"
                                      >
                                        script.google.com
                                      </a>{' '}
                                      (<em>Nuevo proyecto</em>).
                                    </li>
                                    <li>
                                      Pegá el código, tocá{' '}
                                      <strong>
                                        Implementar → Nueva implementación → Aplicación web
                                      </strong>{' '}
                                      (acceso: <em>Cualquier persona</em>) y copiá el enlace.
                                    </li>
                                    <li>
                                      Pegá ese enlace abajo y tocá <strong>Guardar</strong>.
                                    </li>
                                  </ol>

                                  <div className="kubo-gws-script-row">
                                    <button
                                      type="button"
                                      className="inspect-btn"
                                      onClick={() => void handleCopyAppsScript()}
                                    >
                                      {copiedScript ? <Check size={13} /> : <Copy size={13} />}
                                      <span>
                                        {copiedScript ? '¡Código copiado!' : 'Copiar código'}
                                      </span>
                                    </button>
                                    <a
                                      href="https://script.google.com"
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inspect-btn"
                                    >
                                      <ExternalLink size={13} />
                                      <span>Abrir script.google.com</span>
                                    </a>
                                  </div>

                                  <label className="field-group">
                                    <span>
                                      Enlace de tu puente de Google{' '}
                                      {c.hasWebAppUrl ? `(guardado: ${c.maskedWebAppUrl})` : ''}
                                    </span>
                                    <input
                                      type="password"
                                      value={draft.webAppUrl}
                                      onChange={(e) =>
                                        updateDraft(c.id, { webAppUrl: e.target.value }, c)
                                      }
                                      placeholder={
                                        c.hasWebAppUrl
                                          ? 'Dejá vacío para mantener el enlace actual'
                                          : 'Pegá acá el enlace que termina en /exec'
                                      }
                                    />
                                  </label>
                                </>
                              )}

                              {draft.mode === 'oauth' && (
                                <div className="kubo-google-oauth-box">
                                  <div className="kubo-google-oauth-primary">
                                    {c.googleOAuth?.hasTokens ? (
                                      <div className="kubo-google-connected-row">
                                        <span className="kubo-google-account-pill">
                                          <Check size={13} />
                                          <span>
                                            Conectado como{' '}
                                            <strong>
                                              {c.googleOAuth.connectedEmail ||
                                                'tu cuenta de Google'}
                                            </strong>
                                          </span>
                                        </span>
                                        <button
                                          type="button"
                                          className="inspect-btn"
                                          onClick={() => void handleStartGoogleOAuth(c)}
                                          disabled={isBusy}
                                        >
                                          {isBusy ? (
                                            <Loader2 size={13} className="spin" />
                                          ) : (
                                            <ExternalLink size={13} />
                                          )}
                                          <span>Cambiar cuenta</span>
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        className="kubo-google-signin-btn"
                                        onClick={() => void handleStartGoogleOAuth(c)}
                                        disabled={isBusy}
                                      >
                                        {isBusy ? (
                                          <Loader2 size={15} className="spin" />
                                        ) : (
                                          <svg
                                            width="16"
                                            height="16"
                                            viewBox="0 0 24 24"
                                            aria-hidden="true"
                                          >
                                            <path
                                              fill="#4285F4"
                                              d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87z"
                                            />
                                            <path
                                              fill="#34A853"
                                              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09A12 12 0 0 0 12 24z"
                                            />
                                            <path
                                              fill="#FBBC05"
                                              d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.29a12 12 0 0 0 0 10.76l3.99-3.09z"
                                            />
                                            <path
                                              fill="#EA4335"
                                              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.09c.95-2.85 3.6-4.96 6.72-4.96z"
                                            />
                                          </svg>
                                        )}
                                        <span>
                                          {isBusy
                                            ? 'Esperando autorización...'
                                            : 'Conectar con Google'}
                                        </span>
                                      </button>
                                    )}
                                  </div>

                                  <div className="kubo-criollo-guide">
                                    <button
                                      type="button"
                                      className="kubo-criollo-guide-toggle"
                                      onClick={() => setOauthCredsOpen((v) => !v)}
                                    >
                                      <KeyRound size={12} />
                                      <span>
                                        Credenciales OAuth{' '}
                                        {c.googleOAuth?.hasClientId
                                          ? `(configuradas: ${c.googleOAuth.maskedClientId})`
                                          : '(solo la primera vez)'}
                                      </span>
                                      {oauthCredsOpen || !c.googleOAuth?.hasClientId ? (
                                        <ChevronDown size={13} />
                                      ) : (
                                        <ChevronRight size={13} />
                                      )}
                                    </button>
                                    {(oauthCredsOpen || !c.googleOAuth?.hasClientId) && (
                                      <div className="kubo-google-oauth-creds">
                                        <div className="kubo-custom-mcp-grid">
                                          <label className="field-group">
                                            <span>Google Client ID</span>
                                            <input
                                              type="text"
                                              value={draft.googleClientId}
                                              onChange={(e) =>
                                                updateDraft(
                                                  c.id,
                                                  { googleClientId: e.target.value },
                                                  c
                                                )
                                              }
                                              placeholder={
                                                c.googleOAuth?.hasClientId
                                                  ? 'Dejá vacío para mantener el actual'
                                                  : '123456-...apps.googleusercontent.com'
                                              }
                                            />
                                          </label>
                                          <label className="field-group">
                                            <span>Client Secret (recomendado)</span>
                                            <input
                                              type="password"
                                              value={draft.googleClientSecret}
                                              onChange={(e) =>
                                                updateDraft(
                                                  c.id,
                                                  { googleClientSecret: e.target.value },
                                                  c
                                                )
                                              }
                                              placeholder={
                                                c.googleOAuth?.hasClientSecret
                                                  ? 'Guardado (dejá vacío para conservar)'
                                                  : 'GOCSPX-...'
                                              }
                                            />
                                          </label>
                                        </div>
                                        <div className="kubo-oauth-uri-row">
                                          <span>URI de redirección autorizada:</span>
                                          <code>
                                            {`${window.location.origin}/api/connectors/google-workspace/oauth/callback`}
                                          </code>
                                          <button
                                            type="button"
                                            className="kubo-studio-role-btn"
                                            onClick={() => {
                                              void navigator.clipboard.writeText(
                                                `${window.location.origin}/api/connectors/google-workspace/oauth/callback`
                                              );
                                              setCopiedCallbackUri(true);
                                              window.setTimeout(
                                                () => setCopiedCallbackUri(false),
                                                2200
                                              );
                                            }}
                                          >
                                            {copiedCallbackUri ? (
                                              <Check size={11} />
                                            ) : (
                                              <Copy size={11} />
                                            )}
                                            <span>{copiedCallbackUri ? 'Copiada' : 'Copiar'}</span>
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}

                              {/* Selector discreto Modo avanzado para Google Workspace */}
                              <div className="kubo-criollo-guide kubo-advanced-box">
                                <button
                                  type="button"
                                  className="kubo-criollo-guide-toggle"
                                  onClick={() =>
                                    setAdvancedOpenIds((prev) => ({
                                      ...prev,
                                      [c.id]: !prev[c.id],
                                    }))
                                  }
                                >
                                  <SlidersHorizontal size={12} />
                                  <span>Modo avanzado</span>
                                  {advancedOpenIds[c.id] || draft.mode !== 'easy' ? (
                                    <ChevronDown size={13} />
                                  ) : (
                                    <ChevronRight size={13} />
                                  )}
                                </button>
                                {(advancedOpenIds[c.id] || draft.mode !== 'easy') && (
                                  <div className="kubo-advanced-content">
                                    <div className="kubo-connector-mode-switch">
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mode === 'easy' ? 'is-active' : ''
                                        }`}
                                        onClick={() => updateDraft(c.id, { mode: 'easy' }, c)}
                                      >
                                        Conexión rápida (1 minuto)
                                      </button>
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mode === 'oauth' ? 'is-active' : ''
                                        }`}
                                        onClick={() => updateDraft(c.id, { mode: 'oauth' }, c)}
                                      >
                                        Google OAuth
                                      </button>
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mode === 'mcp' ? 'is-active' : ''
                                        }`}
                                        onClick={() => updateDraft(c.id, { mode: 'mcp' }, c)}
                                      >
                                        MCP
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {/* --- NOTION, TODOIST, GITHUB --- */}
                          {!c.isCustom &&
                            draft.mode === 'easy' &&
                            (c.id === 'notion' || c.id === 'todoist' || c.id === 'github') && (
                              <div className="kubo-gws-easy-box">
                                {c.id === 'notion' && (
                                  <ol className="kubo-criollo-steps kubo-inline-steps">
                                    <li>
                                      Entrá a{' '}
                                      <a
                                        href="https://www.notion.so/profile/integrations"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="kubo-inline-link"
                                      >
                                        notion.so/profile/integrations
                                      </a>{' '}
                                      y creá una clave nueva llamada <strong>Kubi</strong>.
                                    </li>
                                    <li>Copiá la clave y pegala abajo.</li>
                                    <li>
                                      Abrí la página de Notion que quieras usar, tocá{' '}
                                      <strong>••• → Conexiones</strong> y elegí{' '}
                                      <strong>Kubi</strong>.
                                    </li>
                                  </ol>
                                )}

                                {c.id === 'todoist' && (
                                  <ol className="kubo-criollo-steps kubo-inline-steps">
                                    <li>
                                      En Todoist abrí{' '}
                                      <strong>Configuración → Integraciones → Desarrollador</strong>{' '}
                                      y copiá tu clave.
                                    </li>
                                    <li>
                                      Pegala abajo y tocá <strong>Conectar y guardar</strong>.
                                    </li>
                                  </ol>
                                )}

                                {c.id === 'github' && (
                                  <ol className="kubo-criollo-steps kubo-inline-steps">
                                    <li>
                                      Entrá a{' '}
                                      <a
                                        href="https://github.com/settings/tokens"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="kubo-inline-link"
                                      >
                                        github.com/settings/tokens
                                      </a>{' '}
                                      y generá una clave nueva.
                                    </li>
                                    <li>
                                      Pegala abajo y tocá <strong>Conectar y guardar</strong>.
                                    </li>
                                  </ol>
                                )}

                                <label className="field-group">
                                  <span>
                                    {c.id === 'notion'
                                      ? 'Clave secreta de Notion'
                                      : c.id === 'todoist'
                                        ? 'Clave de acceso de Todoist'
                                        : 'Clave de acceso de GitHub'}{' '}
                                    {c.hasApiToken ? `(guardada: ${c.maskedApiToken})` : ''}
                                  </span>
                                  <input
                                    type="password"
                                    value={draft.apiToken}
                                    onChange={(e) =>
                                      updateDraft(c.id, { apiToken: e.target.value }, c)
                                    }
                                    placeholder={
                                      c.hasApiToken
                                        ? 'Dejá vacío para conservar tu clave actual'
                                        : c.id === 'notion'
                                          ? 'Pegá tu clave secreta de Notion'
                                          : c.id === 'github'
                                            ? 'Pegá tu clave de acceso de GitHub'
                                            : 'Pegá tu clave de acceso de Todoist'
                                    }
                                  />
                                </label>
                              </div>
                            )}

                          {/* --- OBSIDIAN & NOTEBOOKLM --- */}
                          {!c.isCustom &&
                            draft.mode === 'easy' &&
                            (c.id === 'obsidian' || c.id === 'notebooklm') && (
                              <label className="field-group">
                                <span>
                                  {c.id === 'obsidian'
                                    ? 'Carpeta de tus notas de Obsidian'
                                    : 'Carpeta de tus apuntes (local o Google Drive)'}
                                </span>
                                <input
                                  type="text"
                                  value={draft.localPath}
                                  onChange={(e) =>
                                    updateDraft(c.id, { localPath: e.target.value }, c)
                                  }
                                  placeholder={
                                    c.id === 'obsidian'
                                      ? 'Ej. C:\\Users\\TuNombre\\Documents\\MisNotas'
                                      : 'Ej. C:\\Users\\TuNombre\\Google Drive\\NotebookLM'
                                  }
                                />
                              </label>
                            )}

                          {/* Campos Modo MCP genérico (cuando se elige MCP en avanzado o es app personalizada) */}
                          {(c.isCustom || (draft.mode === 'mcp' && c.id !== 'canva')) && (
                            <div className="kubo-mcp-fields-stack">
                              <div className="kubo-custom-mcp-grid">
                                <label className="field-group">
                                  <span>Transporte</span>
                                  <select
                                    value={draft.mcpTransport}
                                    onChange={(e) =>
                                      updateDraft(
                                        c.id,
                                        { mcpTransport: e.target.value as 'http' | 'stdio' },
                                        c
                                      )
                                    }
                                  >
                                    <option value="http">Remoto (HTTP)</option>
                                    <option value="stdio">Local (comando)</option>
                                  </select>
                                </label>

                                {draft.mcpTransport === 'http' ? (
                                  <label className="field-group">
                                    <span>URL del servidor</span>
                                    <input
                                      type="url"
                                      value={draft.mcpUrl}
                                      onChange={(e) =>
                                        updateDraft(c.id, { mcpUrl: e.target.value }, c)
                                      }
                                      placeholder="https://..."
                                    />
                                  </label>
                                ) : (
                                  <label className="field-group">
                                    <span>Comando ejecutable</span>
                                    <input
                                      type="text"
                                      value={draft.mcpCommand}
                                      onChange={(e) =>
                                        updateDraft(c.id, { mcpCommand: e.target.value }, c)
                                      }
                                      placeholder="npx"
                                    />
                                  </label>
                                )}
                              </div>

                              {draft.mcpTransport === 'http' ? (
                                <label className="field-group">
                                  <span>
                                    Clave de acceso{' '}
                                    {c.mcp?.hasBearerToken
                                      ? `(guardada: ${c.mcp.maskedBearerToken})`
                                      : '(opcional)'}
                                  </span>
                                  <input
                                    type="password"
                                    value={draft.mcpBearer}
                                    onChange={(e) =>
                                      updateDraft(c.id, { mcpBearer: e.target.value }, c)
                                    }
                                    placeholder="Clave opcional"
                                  />
                                </label>
                              ) : (
                                <label className="field-group">
                                  <span>Argumentos</span>
                                  <input
                                    type="text"
                                    value={draft.mcpArgsText}
                                    onChange={(e) =>
                                      updateDraft(c.id, { mcpArgsText: e.target.value }, c)
                                    }
                                    placeholder="-y @servidor/mcp"
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {/* Configuración avanzada discreta para Notion, NotebookLM, Todoist, GitHub, YouTube */}
                          {c.supportsMcpOverride &&
                            !c.isCustom &&
                            c.id !== 'canva' &&
                            c.id !== 'google-workspace' && (
                              <div className="kubo-criollo-guide kubo-advanced-box">
                                <button
                                  type="button"
                                  className="kubo-criollo-guide-toggle"
                                  onClick={() =>
                                    setAdvancedOpenIds((prev) => ({
                                      ...prev,
                                      [c.id]: !prev[c.id],
                                    }))
                                  }
                                >
                                  <SlidersHorizontal size={12} />
                                  <span>Configuración avanzada</span>
                                  {advancedOpenIds[c.id] || draft.mode === 'mcp' ? (
                                    <ChevronDown size={13} />
                                  ) : (
                                    <ChevronRight size={13} />
                                  )}
                                </button>
                                {(advancedOpenIds[c.id] || draft.mode === 'mcp') && (
                                  <div className="kubo-advanced-content">
                                    <div className="kubo-connector-mode-switch">
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mode === 'easy' ? 'is-active' : ''
                                        }`}
                                        onClick={() => updateDraft(c.id, { mode: 'easy' }, c)}
                                      >
                                        Conexión simple
                                      </button>
                                      <button
                                        type="button"
                                        className={`kubo-mode-chip ${
                                          draft.mode === 'mcp' ? 'is-active' : ''
                                        }`}
                                        onClick={() => updateDraft(c.id, { mode: 'mcp' }, c)}
                                      >
                                        Servidor MCP
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                          {/* Guía desplegable para conectores sin pasos inline */}
                          {(c.isCustom ||
                            c.id === 'obsidian' ||
                            c.id === 'notebooklm' ||
                            c.id === 'youtube') && (
                            <div className="kubo-criollo-guide">
                              <button
                                type="button"
                                className="kubo-criollo-guide-toggle"
                                onClick={() =>
                                  setGuideOpenIds((prev) => ({
                                    ...prev,
                                    [c.id]: !prev[c.id],
                                  }))
                                }
                              >
                                <HelpCircle size={13} />
                                <span>Cómo conectarlo paso a paso</span>
                                {guideOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                              </button>
                              {guideOpen && (
                                <ol className="kubo-criollo-steps">
                                  {c.stepsCriollo.map((step, idx) => (
                                    <li key={idx}>{step}</li>
                                  ))}
                                </ol>
                              )}
                            </div>
                          )}

                          {notice && (
                            <div
                              className={
                                notice.ok ? 'config-ok-banner' : 'config-error-banner'
                              }
                            >
                              {notice.ok ? <Check size={14} /> : <AlertCircle size={14} />}
                              <span>{notice.message}</span>
                            </div>
                          )}

                          <div className="kubo-connector-actions">
                            <button
                              type="button"
                              className="inspect-btn test-conn-btn"
                              onClick={() => void handleTestConnector(c)}
                              disabled={isBusy}
                            >
                              {isBusy ? (
                                <Loader2 size={13} className="spin" />
                              ) : (
                                <PlugZap size={13} />
                              )}
                              <span>Probar conexión</span>
                            </button>

                            <div className="modal-actions-row">
                              {(c.connected || c.isCustom) && (
                                <button
                                  type="button"
                                  className="inspect-btn kubo-disconnect-btn"
                                  onClick={() => void handleDisconnectConnector(c)}
                                  disabled={isBusy}
                                >
                                  <Trash2 size={13} />
                                  <span>{c.isCustom ? 'Eliminar' : 'Desconectar'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="primary-btn"
                                onClick={() => void handleSaveConnector(c, true)}
                                disabled={isBusy}
                              >
                                {c.connected ? 'Guardar cambios' : 'Conectar y guardar'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
