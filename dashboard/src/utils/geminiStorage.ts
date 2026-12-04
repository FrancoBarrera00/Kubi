export const GEMINI_KEY_STORAGE = 'fabrica_bots_gemini_api_key';
export const GEMINI_MODEL_STORAGE = 'fabrica_bots_gemini_model';
export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export const GEMINI_MODEL_OPTIONS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Recomendado)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
] as const;

export function formatModelDisplayName(modelId?: string): string {
  if (!modelId) return '';
  const match = GEMINI_MODEL_OPTIONS.find((m) => m.id === modelId);
  if (match) return match.label.replace(' (Recomendado)', '');
  return modelId;
}

export function getStoredGeminiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_KEY_STORAGE) ?? '').trim();
  } catch {
    return '';
  }
}

export function getStoredGeminiModel(): string {
  try {
    const raw = (window.localStorage.getItem(GEMINI_MODEL_STORAGE) ?? '').trim();
    return raw || DEFAULT_GEMINI_MODEL;
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

export function saveStoredGeminiConfig(apiKey: string, model: string): void {
  try {
    if (apiKey.trim()) {
      window.localStorage.setItem(GEMINI_KEY_STORAGE, apiKey.trim());
    }
    if (model.trim()) {
      window.localStorage.setItem(GEMINI_MODEL_STORAGE, model.trim());
    }
  } catch {
    // localStorage opcional
  }
}

export function buildGeminiHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const key = getStoredGeminiKey();
  const model = getStoredGeminiModel();
  if (key) {
    headers['x-gemini-api-key'] = key;
  }
  if (model) {
    headers['x-gemini-model'] = model;
  }
  return headers;
}
