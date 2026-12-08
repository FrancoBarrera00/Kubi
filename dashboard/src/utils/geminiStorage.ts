export const GEMINI_KEY_STORAGE = 'fabrica_bots_gemini_api_key';
export const GEMINI_MODEL_STORAGE = 'fabrica_bots_gemini_model';
export const GEMINI_QUOTA_SAVER_STORAGE = 'fabrica_bots_quota_saver';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export const GEMINI_MODEL_OPTIONS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Rápido / Ahorro)' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Razonamiento)' },
] as const;

export function normalizeGeminiModel(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (GEMINI_MODEL_OPTIONS.some((m) => m.id === trimmed)) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('pro') || lower.includes('neon')) {
    return 'gemini-2.5-pro';
  }
  return DEFAULT_GEMINI_MODEL;
}

export function formatModelDisplayName(modelId?: string): string {
  if (!modelId) return '';
  const match = GEMINI_MODEL_OPTIONS.find((m) => m.id === modelId);
  if (match) return match.label.replace(/\s*\([^)]*\)$/, '');
  return modelId;
}

export function formatShortModelName(modelId?: string): string {
  if (!modelId) return '';
  const lower = modelId.toLowerCase();
  if (lower.includes('2.5-flash')) return '2.5 Flash';
  if (lower.includes('2.5-pro')) return '2.5 Pro';
  return formatModelDisplayName(modelId);
}

export function formatModelBadgeLabel(
  modelId?: string,
  routingMode?: 'saver' | 'escalated' | 'fixed'
): string {
  const short = formatShortModelName(modelId);
  if (!short) return '';
  if (routingMode === 'saver') return `⚡ ${short} · Ahorro`;
  if (routingMode === 'escalated') return `✨ ${short} · Auto`;
  return short;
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
    return normalizeGeminiModel(raw);
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

export function getStoredQuotaSaver(): boolean {
  try {
    const raw = window.localStorage.getItem(GEMINI_QUOTA_SAVER_STORAGE);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveStoredQuotaSaver(enabled: boolean): void {
  try {
    window.localStorage.setItem(GEMINI_QUOTA_SAVER_STORAGE, enabled ? '1' : '0');
  } catch {
    // localStorage opcional
  }
}

export function saveStoredGeminiConfig(
  apiKey: string,
  model: string,
  quotaSaver?: boolean
): void {
  try {
    if (apiKey.trim()) {
      window.localStorage.setItem(GEMINI_KEY_STORAGE, apiKey.trim());
    }
    if (model.trim()) {
      window.localStorage.setItem(GEMINI_MODEL_STORAGE, normalizeGeminiModel(model));
    }
    if (typeof quotaSaver === 'boolean') {
      window.localStorage.setItem(GEMINI_QUOTA_SAVER_STORAGE, quotaSaver ? '1' : '0');
    }
  } catch {
    // localStorage opcional
  }
}

export function buildGeminiHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {};
  const key = getStoredGeminiKey();
  const model = getStoredGeminiModel();
  const quotaSaver = getStoredQuotaSaver();
  if (key) {
    headers['x-gemini-api-key'] = key;
  }
  if (model) {
    headers['x-gemini-model'] = model;
  }
  headers['x-gemini-quota-saver'] = quotaSaver ? '1' : '0';
  return { ...headers, ...(extra ?? {}) };
}
