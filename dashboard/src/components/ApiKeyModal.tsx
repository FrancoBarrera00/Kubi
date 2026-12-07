import { useEffect, useState } from 'react';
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
  ShieldCheck,
  ExternalLink,
  HelpCircle,
} from 'lucide-react';
import type { PublicConnectorStatus } from '../types';
import { ConnectorIcon, getConnectorShortName } from './ConnectorIcon';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  buildGeminiHeaders,
  formatModelDisplayName,
  getStoredGeminiKey,
  getStoredGeminiModel,
  saveStoredGeminiConfig,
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
  mode: 'easy' | 'mcp';
  apiToken: string;
  webAppUrl: string;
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
    localPath: c.localPath ?? '',
    mcpTransport: c.mcp?.transport ?? (c.defaultMcpUrl ? 'http' : 'stdio'),
    mcpUrl: c.mcp?.url ?? c.defaultMcpUrl ?? '',
    mcpBearer: '',
    mcpCommand: c.mcp?.command ?? '',
    mcpArgsText: (c.mcp?.args ?? []).join(' '),
  };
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
  const [drafts, setDrafts] = useState<Record<string, ConnectorDraft>>({});
  const [busyConnectorId, setBusyConnectorId] = useState<string | null>(null);
  const [connectorNotices, setConnectorNotices] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [copiedScript, setCopiedScript] = useState(false);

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
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleTestGeminiConnection = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);

    try {
      const trimmedKey = apiKey.trim();
      const selectedModel = model || DEFAULT_GEMINI_MODEL;
      const res = await fetch('/api/config/test', {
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
      });

      const data = (await res.json()) as {
        ok?: boolean;
        model?: string;
        fallbackUsed?: boolean;
        latencyMs?: number;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setTestResult({
          ok: false,
          message: data.error || 'No se pudo conectar con Gemini API.',
        });
        return;
      }

      const resolvedModel = data.model || selectedModel;
      const fallbackTag = data.fallbackUsed ? ' (fallback automático)' : '';
      setTestResult({
        ok: true,
        message: `Conectado correctamente · Respondió: ${formatModelDisplayName(
          resolvedModel
        )}${fallbackTag} · ${data.latencyMs ?? 0}ms`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Error de red probando Gemini API.',
      });
    } finally {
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
      if (trimmedKey) {
        saveStoredGeminiConfig(trimmedKey, selectedModel);
        const res = await fetch('/api/config/key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: trimmedKey, model: selectedModel }),
        });
        const data = (await res.json()) as { ok?: boolean; model?: string; error?: string };
        if (!res.ok) throw new Error(data.error || 'No se pudo guardar la clave.');
        const finalModel = data.model || selectedModel;
        saveStoredGeminiConfig(trimmedKey, finalModel);
        onSaved(finalModel);
      } else {
        saveStoredGeminiConfig('', selectedModel);
        onSaved(selectedModel);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando API Key.');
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

  const handleTestConnector = async (c: PublicConnectorStatus) => {
    const d = drafts[c.id] ?? createDraftFromStatus(c);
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
            ? 'Guardado en connectors.local.json (ignorado por Git).'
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
          message: c.isCustom ? 'Servidor MCP eliminado.' : 'Conector desconectado y credenciales limpiadas.',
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
                  ? 'Motor Gemini 4, Google Search y Nano Banana (.env local ignorado por Git)'
                  : 'Conectores de apps diarias y Cliente MCP Universal (connectors.local.json)'}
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

            <label className="field-group">
              <span>Modelo Gemini (fallback automático a Gemini 3.8 Flash)</span>
              <select
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  setTestResult(null);
                }}
              >
                {GEMINI_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {testResult && (
              <div className={testResult.ok ? 'config-ok-banner' : 'config-error-banner'}>
                {testResult.ok ? <Check size={14} /> : <AlertCircle size={14} />}
                <span>{testResult.message}</span>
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
                <ShieldCheck size={14} />
                <span>
                  Claves solo en tu PC (<code>connectors.local.json</code>) · Escrituras con confirmación.
                </span>
              </div>
              <button
                type="button"
                className="kubo-add-mcp-btn"
                onClick={() => setShowAddCustom((v) => !v)}
              >
                <Plus size={14} />
                <span>+ MCP personalizado</span>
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
                          {/* Selector Modo Fácil vs Modo MCP cuando aplica */}
                          {c.supportsMcpOverride && !c.isCustom && c.id !== 'canva' && (
                            <div className="kubo-connector-mode-switch">
                              <button
                                type="button"
                                className={`kubo-mode-chip ${
                                  draft.mode === 'easy' ? 'is-active' : ''
                                }`}
                                onClick={() => updateDraft(c.id, { mode: 'easy' }, c)}
                              >
                                Modo Fácil (Recomendado)
                              </button>
                              <button
                                type="button"
                                className={`kubo-mode-chip ${
                                  draft.mode === 'mcp' ? 'is-active' : ''
                                }`}
                                onClick={() => updateDraft(c.id, { mode: 'mcp' }, c)}
                              >
                                Modo Avanzado (Servidor MCP)
                              </button>
                            </div>
                          )}

                          {/* Configuración especial Canva MCP Oficial */}
                          {c.id === 'canva' && (
                            <>
                              <div className="kubo-connector-mode-switch">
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
                                  Streamable HTTP (https://mcp.canva.com/mcp)
                                </button>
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
                                        mcpArgsText: '-y mcp-remote https://mcp.canva.com/mcp',
                                      },
                                      c
                                    )
                                  }
                                >
                                  Login OAuth en navegador (mcp-remote)
                                </button>
                              </div>

                              {draft.mcpTransport === 'http' ? (
                                <div className="kubo-custom-mcp-grid">
                                  <label className="field-group">
                                    <span>Endpoint MCP Oficial de Canva</span>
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
                                      Access Token OAuth{' '}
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
                                          : 'Bearer token de Canva'
                                      }
                                    />
                                  </label>
                                </div>
                              ) : (
                                <p className="kubo-connector-helper">
                                  Al tocar <strong>Probar conexión</strong>,{' '}
                                  <code>npx -y mcp-remote https://mcp.canva.com/mcp</code> abrirá tu
                                  navegador para autorizar tu cuenta de Canva con OAuth oficial.
                                </p>
                              )}
                            </>
                          )}

                          {/* Campos Modo Fácil por conector */}
                          {!c.isCustom && draft.mode === 'easy' && c.id === 'google-workspace' && (
                            <div className="kubo-gws-easy-box">
                              <div className="kubo-gws-script-row">
                                <button
                                  type="button"
                                  className="inspect-btn"
                                  onClick={() => void handleCopyAppsScript()}
                                >
                                  {copiedScript ? <Check size={13} /> : <Copy size={13} />}
                                  <span>
                                    {copiedScript
                                      ? '¡Código copiado al portapapeles!'
                                      : '1. Copiar código Apps Script'}
                                  </span>
                                </button>
                                <a
                                  href="https://script.google.com"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inspect-btn"
                                >
                                  <ExternalLink size={13} />
                                  <span>2. Abrir script.google.com</span>
                                </a>
                              </div>

                              <label className="field-group">
                                <span>
                                  3. Pegá la URL de Aplicación Web (/exec){' '}
                                  {c.hasWebAppUrl ? `(guardada: ${c.maskedWebAppUrl})` : ''}
                                </span>
                                <input
                                  type="password"
                                  value={draft.webAppUrl}
                                  onChange={(e) =>
                                    updateDraft(c.id, { webAppUrl: e.target.value }, c)
                                  }
                                  placeholder={
                                    c.hasWebAppUrl
                                      ? 'Dejá vacío para mantener la URL actual'
                                      : 'https://script.google.com/macros/s/AKfycb.../exec'
                                  }
                                />
                              </label>
                            </div>
                          )}

                          {!c.isCustom &&
                            draft.mode === 'easy' &&
                            (c.id === 'notion' || c.id === 'todoist' || c.id === 'github') && (
                              <label className="field-group">
                                <span>
                                  {c.id === 'notion'
                                    ? 'Notion Integration Token'
                                    : c.id === 'todoist'
                                      ? 'Todoist API Token'
                                      : 'GitHub Personal Access Token (PAT)'}{' '}
                                  {c.hasApiToken ? `(guardado: ${c.maskedApiToken})` : ''}
                                </span>
                                <input
                                  type="password"
                                  value={draft.apiToken}
                                  onChange={(e) =>
                                    updateDraft(c.id, { apiToken: e.target.value }, c)
                                  }
                                  placeholder={
                                    c.hasApiToken
                                      ? 'Dejá vacío para conservar el token actual'
                                      : c.id === 'notion'
                                        ? 'ntn_... o secret_...'
                                        : c.id === 'github'
                                          ? 'ghp_... o github_pat_...'
                                          : 'Pegá tu API Token'
                                  }
                                />
                              </label>
                            )}

                          {!c.isCustom &&
                            draft.mode === 'easy' &&
                            (c.id === 'obsidian' || c.id === 'notebooklm') && (
                              <label className="field-group">
                                <span>
                                  {c.id === 'obsidian'
                                    ? 'Ruta local de tu Vault de Obsidian'
                                    : 'Carpeta local o Google Drive con fuentes de NotebookLM'}
                                </span>
                                <input
                                  type="text"
                                  value={draft.localPath}
                                  onChange={(e) =>
                                    updateDraft(c.id, { localPath: e.target.value }, c)
                                  }
                                  placeholder="Ej. C:\Users\TuNombre\Documents\Notas"
                                />
                              </label>
                            )}

                          {/* Campos Modo MCP genérico (cuando se elige Modo MCP o es un MCP personalizado) */}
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
                                    <option value="http">Streamable HTTP / SSE</option>
                                    <option value="stdio">Local stdio (npx / uvx / node)</option>
                                  </select>
                                </label>

                                {draft.mcpTransport === 'http' ? (
                                  <label className="field-group">
                                    <span>URL del Servidor MCP</span>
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
                                    Bearer Token{' '}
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
                                    placeholder="Token opcional"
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

                          {/* Guía desplegable de 3 pasos en criollo */}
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
                              <span>Cómo conectarlo en 3 pasos simples</span>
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
