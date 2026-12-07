import * as THREE from 'three';
import { isDarkColor } from '../utils/colorContrast';
import { deriveSoftAccentHex } from './botMaterials';

export type ToyBodyType =
  | 'organicCube' // Cubo Orgánico biselado con pancita suave
  | 'retroRobot'  // Robot Retro monitor/TV vintage con marco biselado y rejillas
  | 'bentoFolder' // Cajita Bento redondeada con tapa biselada y banda elástica
  | 'owlCapsule'  // Búho-Cápsula estilizado con pecho ovalado + orejas fundidas
  | 'miniCrt'     // Mini Monitor CRT: compu/monitor retro redondeado con marco suave y base integrada
  | 'kuboAstro'   // Kubo Astro: cilindro-cápsula minimalista companion bot limpio
  | 'kuboBoom';   // Kubo Boom: bloque vertical estilizado de esquinas biseladas con detalles laterales

export type ToyFaceStyle =
  | 'minimalDots'    // Minimalista | | cápsulas limpias verticales
  | 'sparkleBlush'   // Ojos grandes expresivos con catchlight + rubor cálido
  | 'ledVisor'       // Visor negro curvo brillante + 2 ojos LED mutables
  | 'owlAnalytical'  // Ojos afilados + cejas articuladas + lentes redondos metálicos
  | 'chillRelaxed'   // Chill / relajados con párpados suaves y media sonrisa
  | 'scannerMonocle' // 1 ojo expresivo + monóculo óptico luminoso con aro metálico
  | 'happyArcs'      // Felices ^ ^ arqueados + rubor sutil
  | 'curiousBento';  // Ojos chicos prolijos y curiosos con parpadeo rápido

export type ToyHeadAccessory =
  | 'none'             // Ninguno (Limpio)
  | 'streetCap'        // Gorra Street redondeada de vinilo con visera curva
  | 'chunkyHeadphones' // Auriculares Chunky abrazando los costados reales
  | 'miniCrown'        // Coronita Mini dorada mate inclinada de costado
  | 'beanieHat'        // Gorrito Beanie redondeado con borde doblado
  | 'retroAntenna'     // Antenita Retro corta y redondeada con puntita luminosa
  | 'leafSprout';      // Brote / Hojita minimalista verde con dos hojitas suaves

export interface BotToyRecipe {
  slug: string;
  isPreset: boolean;
  bodyType: ToyBodyType;
  faceStyle: ToyFaceStyle;
  headAccessory: ToyHeadAccessory;
  primaryColor: string;
  softAccentColor: string;
  secondaryColor: string;
  metalColor: string;
  accentMetalColor: string;
  glassTint: string;
  emissiveColor: string;
  breathSpeed: number;
}

export const BODY_POOL: readonly ToyBodyType[] = [
  'organicCube',
  'retroRobot',
  'bentoFolder',
  'owlCapsule',
  'miniCrt',
  'kuboAstro',
  'kuboBoom',
];

export const FACE_POOL: readonly ToyFaceStyle[] = [
  'minimalDots',
  'sparkleBlush',
  'ledVisor',
  'owlAnalytical',
  'chillRelaxed',
  'scannerMonocle',
  'happyArcs',
  'curiousBento',
];

export const ACCESSORY_POOL: readonly ToyHeadAccessory[] = [
  'none',
  'streetCap',
  'chunkyHeadphones',
  'miniCrown',
  'beanieHat',
  'retroAntenna',
  'leafSprout',
];

const VALID_BODY_SET = new Set<string>(BODY_POOL);
const VALID_FACE_SET = new Set<string>(FACE_POOL);
const VALID_ACCESSORY_SET = new Set<string>(ACCESSORY_POOL);

/** Normaliza siluetas heredadas o retiradas haciendo fallback automático seguro a Cubo Orgánico */
export function normalizeBodyType(raw?: string | null): ToyBodyType | undefined {
  if (!raw) return undefined;
  return VALID_BODY_SET.has(raw) ? (raw as ToyBodyType) : 'organicCube';
}

/** Normaliza estilos de cara retirados (como architectSpecs) a Curiosos Prolijos */
export function normalizeFaceStyle(raw?: string | null): ToyFaceStyle | undefined {
  if (!raw) return undefined;
  return VALID_FACE_SET.has(raw) ? (raw as ToyFaceStyle) : 'curiousBento';
}

/** Normaliza accesorios retirados haciendo fallback seguro a Ninguno (Limpio) */
export function normalizeHeadAccessory(raw?: string | null): ToyHeadAccessory | undefined {
  if (!raw) return undefined;
  return VALID_ACCESSORY_SET.has(raw) ? (raw as ToyHeadAccessory) : 'none';
}

export function hashBotSlug(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i += 1) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shiftHexColor(
  hex: string,
  lightnessDelta: number,
  mixHex?: string,
  mixRatio = 0.25
): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  hsl.l = THREE.MathUtils.clamp(hsl.l + lightnessDelta, 0.12, 0.92);
  c.setHSL(hsl.h, hsl.s, hsl.l);
  if (mixHex) {
    c.lerp(new THREE.Color(mixHex), mixRatio);
  }
  return `#${c.getHexString()}`;
}

/** Default status.json colors shipped with base bots so we know if user customized them */
const PRESET_DEFAULT_STATUS_HEX: Record<string, string> = {
  raul: '#10B981',
  jose: '#F59E0B',
  'asistente-personal': '#38BDF8',
  'creador-contenido': '#F43F5E',
  'investigador-grokar': '#8B5CF6',
  'organizador-descargas': '#EC4899',
};

const PRESET_RECIPES: Record<string, Omit<BotToyRecipe, 'slug' | 'isPreset'>> = {
  // 1. Raúl — Excel & Panel de Gastos
  raul: {
    bodyType: 'organicCube',
    faceStyle: 'curiousBento',
    headAccessory: 'streetCap',
    primaryColor: '#10B981',     // Verde esmeralda mate
    softAccentColor: '#A7F3D0',  // Pancita verde menta cálida suave
    secondaryColor: '#065F46',   // Acento verde bosque profundo
    metalColor: '#334155',       // Titanio oscuro
    accentMetalColor: '#94A3B8', // Detalle satinado
    glassTint: '#A7F3D0',        // Cristal verde agua
    emissiveColor: '#34D399',    // Detalles luminosos esmeralda
    breathSpeed: 1.82,
  },

  // 2. José — Estratega de Inversiones Argentina 2027
  jose: {
    bodyType: 'owlCapsule',
    faceStyle: 'owlAnalytical',
    headAccessory: 'miniCrown',
    primaryColor: '#F59E0B',     // Ámbar dorado mate
    softAccentColor: '#FDE68A',  // Pecho ovalado crema-ámbar suave
    secondaryColor: '#1E293B',   // Puntas de plumas y detalles grafito obsidiana
    metalColor: '#FBBF24',       // Marco dorado fino
    accentMetalColor: '#475569', // Acero grafito secundario
    glassTint: '#FDE68A',        // Reflejo cálido en lentes
    emissiveColor: '#FCD34D',    // Acento dorado luminoso
    breathSpeed: 1.68,
  },

  // 3. Asistente Personal
  'asistente-personal': {
    bodyType: 'kuboAstro',
    faceStyle: 'ledVisor',
    headAccessory: 'retroAntenna',
    primaryColor: '#E2E8F0',     // Blanco porcelana satinada
    softAccentColor: '#F8FAFC',  // Blanco puro de relieve superior
    secondaryColor: '#38BDF8',   // Detalles celeste cielo
    metalColor: '#CBD5E1',       // Aluminio anodizado claro
    accentMetalColor: '#0284C7', // Aros celeste metálico
    glassTint: '#7DD3FC',        // Cristal cian suave
    emissiveColor: '#22D3EE',    // LEDs cian + puntita luminosa
    breathSpeed: 1.95,
  },

  // 4. Creador de Contenido
  'creador-contenido': {
    bodyType: 'kuboBoom',
    faceStyle: 'sparkleBlush',
    headAccessory: 'chunkyHeadphones',
    primaryColor: '#F43F5E',     // Coral vibrante
    softAccentColor: '#FECDD3',  // Acento coral-crema suave
    secondaryColor: '#BE123C',   // Contraste carmesí profundo
    metalColor: '#3F3F46',       // Diadema auriculares gunmetal
    accentMetalColor: '#FB7185', // Copas auriculares coral satinado
    glassTint: '#FECDD3',        // Cristal rosado suave
    emissiveColor: '#FDE047',    // Acento cálido luminoso
    breathSpeed: 2.12,
  },

  // 5. Investigador GrokAR
  'investigador-grokar': {
    bodyType: 'miniCrt',
    faceStyle: 'scannerMonocle',
    headAccessory: 'beanieHat',
    primaryColor: '#7C3AED',     // Violeta profundo
    softAccentColor: '#C4B5FD',  // Marco / acento lavanda suave
    secondaryColor: '#1E1B4B',   // Base y contraste índigo oscuro
    metalColor: '#C084FC',       // Lavanda metálica
    accentMetalColor: '#94A3B8', // Aro metálico fino del monóculo
    glassTint: '#22D3EE',        // Lente óptico escáner cian
    emissiveColor: '#22D3EE',    // Escáner cian luminoso
    breathSpeed: 1.62,
  },

  // 6. Organizador de Descargas
  'organizador-descargas': {
    bodyType: 'bentoFolder',
    faceStyle: 'curiousBento',
    headAccessory: 'leafSprout',
    primaryColor: '#EC4899',     // Rosa cuarzo mate
    softAccentColor: '#FBCFE8',  // Tapa/acento rosa pastel suave
    secondaryColor: '#E2E8F0',   // Base crema-grisácea limpia tipo bento
    metalColor: '#F472B6',       // Detalle satinado
    accentMetalColor: '#94A3B8', // Detalle metálico limpio
    glassTint: '#FBCFE8',        // Translúcido cuarzo
    emissiveColor: '#F9A8D4',    // Luz suave
    breathSpeed: 2.04,
  },
};

export interface BotRecipeOverrides {
  bodyType?: string;
  faceStyle?: string;
  headAccessory?: string;
}

/**
 * Devuelve la receta única para cualquiera de los 6 bots principales (respetando ediciones
 * opcionales desde el modal y aplicando fallbacks seguros para IDs retirados) o genera
 * determinísticamente un Kubo para bots creados.
 */
export function resolveBotRecipe(
  slug: string,
  statusColorHex?: string,
  overrides?: BotRecipeOverrides
): BotToyRecipe {
  const normalized = slug.trim().toLowerCase();
  const preset = PRESET_RECIPES[normalized];

  const validStatusHex =
    statusColorHex && /^#[0-9A-Fa-f]{6}$/.test(statusColorHex)
      ? statusColorHex.toUpperCase()
      : undefined;

  const safeBody = normalizeBodyType(overrides?.bodyType);
  const safeFace = normalizeFaceStyle(overrides?.faceStyle);
  const safeAcc = normalizeHeadAccessory(overrides?.headAccessory);

  if (preset) {
    const defaultStatusHex = PRESET_DEFAULT_STATUS_HEX[normalized];
    const hasCustomColor =
      validStatusHex !== undefined &&
      defaultStatusHex !== undefined &&
      validStatusHex !== defaultStatusHex.toUpperCase();

    const primaryColor = hasCustomColor ? validStatusHex : preset.primaryColor;
    const softAccentColor = hasCustomColor
      ? deriveSoftAccentHex(primaryColor)
      : preset.softAccentColor;

    return {
      slug: normalized,
      isPreset: true,
      ...preset,
      primaryColor,
      softAccentColor,
      bodyType: safeBody ?? preset.bodyType,
      faceStyle: safeFace ?? preset.faceStyle,
      headAccessory: safeAcc ?? preset.headAccessory,
    };
  }

  // Generador determinista para bots personalizados
  const h = hashBotSlug(normalized);
  const bodyType = safeBody ?? BODY_POOL[h % BODY_POOL.length];
  const faceStyle = safeFace ?? FACE_POOL[((h >>> 3) + 1) % FACE_POOL.length];
  const headAccessory =
    safeAcc ?? ACCESSORY_POOL[((h >>> 6) + 2) % ACCESSORY_POOL.length];

  const validHex = validStatusHex ?? '#6366F1';
  const dark = isDarkColor(validHex);

  const softAccentColor = deriveSoftAccentHex(validHex);
  const secondaryColor = dark
    ? '#334155'
    : shiftHexColor(validHex, -0.2, '#0F172A', 0.32);
  const emissiveColor = dark
    ? '#38BDF8'
    : shiftHexColor(validHex, 0.18, '#FFFFFF', 0.25);
  const glassTint = dark
    ? '#BAE6FD'
    : shiftHexColor(validHex, 0.24, '#E0F2FE', 0.35);

  return {
    slug: normalized,
    isPreset: false,
    bodyType,
    faceStyle,
    headAccessory,
    primaryColor: validHex,
    softAccentColor,
    secondaryColor,
    metalColor: dark ? '#94A3B8' : (h & 1) === 0 ? '#475569' : '#CBD5E1',
    accentMetalColor: dark ? '#E2E8F0' : shiftHexColor(validHex, 0.08),
    glassTint,
    emissiveColor,
    breathSpeed: 1.7 + ((h % 45) / 100),
  };
}
