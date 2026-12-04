import { useState } from 'react';
import { KeyRound, X, Check, PlugZap, Loader2, AlertCircle } from 'lucide-react';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  buildGeminiHeaders,
  formatModelDisplayName,
  getStoredGeminiKey,
  getStoredGeminiModel,
  saveStoredGeminiConfig,
} from '../utils/geminiStorage';

interface ApiKeyModalProps {
  configured: boolean;
  currentModel: string;
  onSaved: (model: string) => void;
  onClose: () => void;
}

export function ApiKeyModal({
  configured,
  currentModel,
  onSaved,
  onClose,
}: ApiKeyModalProps) {
  const initialModel = GEMINI_MODEL_OPTIONS.some((m) => m.id === currentModel)
    ? currentModel
    : GEMINI_MODEL_OPTIONS.some((m) => m.id === getStoredGeminiModel())
      ? getStoredGeminiModel()
      : DEFAULT_GEMINI_MODEL;

  const [apiKey, setApiKey] = useState(() => getStoredGeminiKey());
  const [model, setModel] = useState(initialModel);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleTestConnection = async () => {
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

  const handleSubmit = async (e: React.FormEvent) => {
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
        // Solo actualizar el modelo seleccionado si ya hay una clave activa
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

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-panel modal-panel-sm" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div className="modal-title-group">
            <KeyRound size={18} color="#38BDF8" />
            <div>
              <h2>Configurar Gemini API Key</h2>
              <p className="modal-slug">
                Se guarda en localStorage y en .env local (ignorado por Git)
              </p>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </header>

        <form className="modal-body" onSubmit={(e) => void handleSubmit(e)}>
          {configured && (
            <div className="config-ok-banner">
              <Check size={14} />
              <span>Tenés una GEMINI_API_KEY activa. Podés probarla o cambiar el modelo abajo.</span>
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
              placeholder={configured ? 'Dejá vacío para mantener la clave actual' : 'AIza...'}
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
              onClick={() => void handleTestConnection()}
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
      </div>
    </div>
  );
}
