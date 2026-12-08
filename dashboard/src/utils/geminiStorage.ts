export const GEMINI_KEY_STORAGE = 'fabrica_bots_gemini_api_key';
export const GEMINI_MODEL_STORAGE = 'fabrica_bots_gemini_model';
export const GEMINI_QUOTA_SAVER_STORAGE = 'fabrica_bots_quota_saver';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export type GeminiModelBadgeTone = 'free' | 'fast' | 'balanced' | 'pro' | 'power' | 'extended';

export interface GeminiModelOption {
  id: string;
  name: string;
  shortName: string;
  badge: string;
  badgeTone: GeminiModelBadgeTone;
  subtitle: string;
  color: string;
  label: string;
}

export const GEMINI_MODEL_OPTIONS: readonly GeminiModelOption[] = [
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    shortName: '3.5 Flash-Lite',
    badge: 'Gratis',
    badgeTone: 'free',
    subtitle: 'Ultra rápido · Ahorro máximo',
    color: '#10B981',
    label: 'Gemini 3.5 Flash-Lite (Gratis)',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    shortName: '4 Hydrogen',
    badge: 'Rápido',
    badgeTone: 'fast',
    subtitle: 'Uso diario y voz',
    color: '#38BDF8',
    label: 'Gemini 4 Hydrogen (Rápido)',
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    shortName: '3.8 Flash',
    badge: 'Equilibrado',
    badgeTone: 'balanced',
    subtitle: 'Multimodal general',
    color: '#06B6D4',
    label: 'Gemini 3.8 Flash (Equilibrado)',
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    shortName: '4 Neon',
    badge: 'Pro',
    badgeTone: 'pro',
    subtitle: 'Código, planillas y análisis',
    color: '#A855F7',
    label: 'Gemini 4 Neon (Pro)',
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    shortName: '4 Carbon',
    badge: 'Potencia',
    badgeTone: 'power',
    subtitle: 'Razonamiento profundo · API paga',
    color: '#F59E0B',
    label: 'Gemini 4 Carbon (Potencia)',
  },
  {
    id: 'gemini-4-argon',
    name: 'Gemini 4 Argon',
    shortName: '4 Argon',
    badge: 'Extenso',
    badgeTone: 'extended',
    subtitle: 'Documentos y salidas largas',
    color: '#EC4899',
    label: 'Gemini 4 Argon (Extenso)',
  },
] as const;

export function getGeminiModelOption(modelId?: string): GeminiModelOption {
  const normalized = normalizeGeminiModel(modelId);
  return (
    GEMINI_MODEL_OPTIONS.find((m) => m.id === normalized) ?? GEMINI_MODEL_OPTIONS[0]
  );
}

export function normalizeGeminiModel(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (GEMINI_MODEL_OPTIONS.some((m) => m.id === trimmed)) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('argon')) return 'gemini-4-argon';
  if (lower.includes('carbon')) return 'gemini-4-carbon';
  if (lower.includes('neon') || lower.includes('2.5-pro') || lower.includes('pro')) {
    return 'gemini-4-neon';
  }
  if (lower.includes('3.8-flash')) return 'gemini-3.8-flash';
  if (lower.includes('hydrogen')) return 'gemini-4-hydrogen';
  return DEFAULT_GEMINI_MODEL;
}

export function formatModelDisplayName(modelId?: string): string {
  if (!modelId) return '';
  const match = GEMINI_MODEL_OPTIONS.find((m) => m.id === modelId);
  if (match) return match.name;
  return modelId;
}

export function formatShortModelName(modelId?: string): string {
  if (!modelId) return '';
  const match = GEMINI_MODEL_OPTIONS.find((m) => m.id === modelId);
  if (match) return match.shortName;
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
