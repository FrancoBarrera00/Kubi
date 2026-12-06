import * as THREE from 'three';
import { isDarkColor } from '../utils/colorContrast';
import { deriveSoftAccentHex } from './botMaterials';

export type ToyBodyType =
  | 'organicCube'    // Raúl: cubo orgánico biselado con pancita suave
  | 'owlCapsule'     // José: búho-cápsula estilizado con pecho ovalado + orejas fundidas
  | 'androidChubby'  // Asistente: cápsula-androide porcelana con cuello biselado estilo EVE/Astro
  | 'flameDrop'      // Creador: gota-llama orgánica continua con punta fluida curvada
  | 'hoodedSphere'   // Investigador: esfera con capucha envolvente real y rostro interior hundido
  | 'bentoFolder'    // Organizador: cajita bento redondeada con tapa biselada y banda elástica
  | 'softCloud'      // Nube cúmulo asimétrica de base plana-curva y domos fundidos
  | 'cuteGhost'      // Fantasmita continuo con falda de ondas reales
  | 'roundedDiamond' // Gema facetada con aristas biseladas y faceta frontal limpia
  | 'retroRobot';    // Robot retro monitor/TV vintage con marco biselado y rejillas

export type ToyFaceStyle =
  | 'architectSpecs' // Ojos redondeados con párpados + anteojos rectangulares titanio
  | 'owlAnalytical'  // Ojos afilados + cejas articuladas + lentes redondos dorados
  | 'ledVisor'       // Visor negro curvo brillante + 2 ojos LED cian mutables
  | 'sparkleBlush'   // Ojos grandes expresivos con catchlight + rubor cálido
  | 'scannerMonocle' // 1 ojo expresivo + monóculo óptico luminoso cian con aro metálico
  | 'curiousBento'   // Ojos chicos prolijos y curiosos con parpadeo rápido
  | 'minimalDots'    // Minimalista | | cápsulas limpias verticales
  | 'chillRelaxed'   // Chill / relajados con párpados suaves y media sonrisa
  | 'happyArcs';     // Felices ^ ^ arqueados + rubor sutil

export type ToyHeadAccessory =
  | 'techVisorBadge'   // Mini visera técnica curva + insignia geométrica en pecho
  | 'compassAntenna'   // Antena/brújula minimalista con punta dorada luminosa
  | 'chestCoreHalo'    // Núcleo luminoso en el pecho + halo orbital superior calibrado
  | 'studioHeadphones' // Auriculares de estudio adaptados a earAnchors reales
  | 'twinAtomRings'    // 2 anillos orbitales finos calibrados al ancho de cada silueta
  | 'articulatedTab';  // Pestaña / tapita superior articulada con acople adaptable

export type ToyFloatingProp =
  | 'holoBarChart'     // Mini tablita satinada flotante con 3 barritas 3D
  | 'holoCoinRing'     // Medallón/moneda metálica dorada biselada con gema central
  | 'orbitalDataPod'   // Cristal/nodo orbital de asistencia
  | 'sparkStarTrail'   // Estrella/chispa 3D flotante con micro-partículas
  | 'scannerProbe'     // Sonda óptica compacta sobre órbita cercana
  | 'sortedMicroCubes';// 3 micro-cubitos de vinilo orbitando en fila ordenada

export interface BotToyRecipe {
  slug: string;
  isPreset: boolean;
  bodyType: ToyBodyType;
  faceStyle: ToyFaceStyle;
  headAccessory: ToyHeadAccessory;
  floatingProp: ToyFloatingProp;
  primaryColor: string;
  softAccentColor: string;
  secondaryColor: string;
  metalColor: string;
  accentMetalColor: string;
  glassTint: string;
  emissiveColor: string;
  breathSpeed: number;
}

const BODY_POOL: ToyBodyType[] = [
  'organicCube',
  'owlCapsule',
  'androidChubby',
  'flameDrop',
  'hoodedSphere',
  'bentoFolder',
  'softCloud',
  'cuteGhost',
  'roundedDiamond',
  'retroRobot',
];

const FACE_POOL: ToyFaceStyle[] = [
  'architectSpecs',
  'owlAnalytical',
  'ledVisor',
  'sparkleBlush',
  'scannerMonocle',
  'curiousBento',
  'minimalDots',
  'chillRelaxed',
  'happyArcs',
];

const ACCESSORY_POOL: ToyHeadAccessory[] = [
  'techVisorBadge',
  'compassAntenna',
  'chestCoreHalo',
  'studioHeadphones',
  'twinAtomRings',
  'articulatedTab',
];

const PROP_POOL: ToyFloatingProp[] = [
  'holoBarChart',
  'holoCoinRing',
  'orbitalDataPod',
  'sparkStarTrail',
  'scannerProbe',
  'sortedMicroCubes',
];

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
    faceStyle: 'architectSpecs',
    headAccessory: 'techVisorBadge',
    floatingProp: 'holoBarChart',
    primaryColor: '#10B981',     // Verde esmeralda mate
    softAccentColor: '#A7F3D0',  // Pancita verde menta cálida suave
    secondaryColor: '#065F46',   // Acento verde bosque profundo
    metalColor: '#334155',       // Titanio oscuro (anteojos de arquitecto)
    accentMetalColor: '#94A3B8', // Detalle satinado insignia
    glassTint: '#A7F3D0',        // Cristal verde agua
    emissiveColor: '#34D399',    // Barras 3D luminosas
    breathSpeed: 1.82,
  },

  // 2. José — Estratega de Inversiones Argentina 2027
  jose: {
    bodyType: 'owlCapsule',
    faceStyle: 'owlAnalytical',
    headAccessory: 'compassAntenna',
    floatingProp: 'holoCoinRing',
    primaryColor: '#F59E0B',     // Ámbar dorado mate
    softAccentColor: '#FDE68A',  // Pecho ovalado crema-ámbar suave
    secondaryColor: '#1E293B',   // Puntas de plumas y detalles grafito obsidiana
    metalColor: '#FBBF24',       // Marco dorado fino & brújula
    accentMetalColor: '#475569', // Acero grafito secundario
    glassTint: '#FDE68A',        // Reflejo cálido en lentes
    emissiveColor: '#FCD34D',    // Punta dorada luminosa y gema de moneda
    breathSpeed: 1.68,
  },

  // 3. Asistente Personal
  'asistente-personal': {
    bodyType: 'androidChubby',
    faceStyle: 'ledVisor',
    headAccessory: 'chestCoreHalo',
    floatingProp: 'orbitalDataPod',
    primaryColor: '#E2E8F0',     // Blanco porcelana satinada
    softAccentColor: '#F8FAFC',  // Blanco puro de relieve superior
    secondaryColor: '#38BDF8',   // Cuello y detalles celeste cielo
    metalColor: '#CBD5E1',       // Aluminio anodizado claro
    accentMetalColor: '#0284C7', // Aros celeste metálico
    glassTint: '#7DD3FC',        // Cristal cian suave
    emissiveColor: '#22D3EE',    // LEDs cian + núcleo en el pecho
    breathSpeed: 1.95,
  },

  // 4. Creador de Contenido
  'creador-contenido': {
    bodyType: 'flameDrop',
    faceStyle: 'sparkleBlush',
    headAccessory: 'studioHeadphones',
    floatingProp: 'sparkStarTrail',
    primaryColor: '#F43F5E',     // Coral vibrante
    softAccentColor: '#FECDD3',  // Pancita coral-crema suave
    secondaryColor: '#BE123C',   // Contraste carmesí profundo
    metalColor: '#3F3F46',       // Diadema auriculares gunmetal
    accentMetalColor: '#FB7185', // Copas auriculares coral satinado
    glassTint: '#FECDD3',        // Cristal rosado suave
    emissiveColor: '#FDE047',    // Estrella/chispa cálida luminosa
    breathSpeed: 2.12,
  },

  // 5. Investigador GrokAR
  'investigador-grokar': {
    bodyType: 'hoodedSphere',
    faceStyle: 'scannerMonocle',
    headAccessory: 'twinAtomRings',
    floatingProp: 'scannerProbe',
    primaryColor: '#7C3AED',     // Capucha violeta profundo
    softAccentColor: '#C4B5FD',  // Cordones / ribete lavanda suave
    secondaryColor: '#1E1B4B',   // Interior oscuro acogedor bajo la capucha
    metalColor: '#C084FC',       // Lavanda metálica / anillos orbitales
    accentMetalColor: '#94A3B8', // Aro metálico fino del monóculo
    glassTint: '#22D3EE',        // Lente óptico escáner cian
    emissiveColor: '#22D3EE',    // Escáner cian luminoso + nodos
    breathSpeed: 1.62,
  },

  // 6. Organizador de Descargas
  'organizador-descargas': {
    bodyType: 'bentoFolder',
    faceStyle: 'curiousBento',
    headAccessory: 'articulatedTab',
    floatingProp: 'sortedMicroCubes',
    primaryColor: '#EC4899',     // Rosa cuarzo mate
    softAccentColor: '#FBCFE8',  // Tapa/acento rosa pastel suave
    secondaryColor: '#E2E8F0',   // Base crema-grisácea limpia tipo bento
    metalColor: '#F472B6',       // Bisagra/pestaña satinada
    accentMetalColor: '#94A3B8', // Detalle metálico limpio
    glassTint: '#FBCFE8',        // Translúcido cuarzo
    emissiveColor: '#F9A8D4',    // Luz suave interior al abrir la tapita
    breathSpeed: 2.04,
  },
};

export interface BotRecipeOverrides {
  bodyType?: ToyBodyType;
  faceStyle?: ToyFaceStyle;
  headAccessory?: ToyHeadAccessory;
  floatingProp?: ToyFloatingProp;
}

/**
 * Devuelve la receta única para cualquiera de los 6 bots principales (respetando ediciones
 * opcionales desde el modal) o genera determinísticamente un Designer Toy para bots creados.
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
      bodyType: overrides?.bodyType ?? preset.bodyType,
      faceStyle: overrides?.faceStyle ?? preset.faceStyle,
      headAccessory: overrides?.headAccessory ?? preset.headAccessory,
      floatingProp: overrides?.floatingProp ?? preset.floatingProp,
    };
  }

  // Generador determinista para bots personalizados (Sofía, Joseluis y cualquier bot futuro)
  const h = hashBotSlug(normalized);
  const bodyType = overrides?.bodyType ?? BODY_POOL[h % BODY_POOL.length];
  const faceStyle = overrides?.faceStyle ?? FACE_POOL[((h >>> 3) + 1) % FACE_POOL.length];
  const headAccessory =
    overrides?.headAccessory ?? ACCESSORY_POOL[((h >>> 6) + 3) % ACCESSORY_POOL.length];
  const floatingProp =
    overrides?.floatingProp ?? PROP_POOL[((h >>> 9) + 5) % PROP_POOL.length];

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
    floatingProp,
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
