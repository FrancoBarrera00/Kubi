import * as THREE from 'three';

export type ToyBodyType =
  | 'organicCube'    // Raúl: cubo orgánico inflado + panza + manitos píldora
  | 'owlCapsule'     // José: búho-cápsula estilizado + orejas/plumas geométricas
  | 'androidChubby'  // Asistente: cápsula-androide chubby porcelana + cintura + pods laterales
  | 'flameDrop'      // Creador: gota-llama suave asimétrica + base degradada + manitos
  | 'hoodedSphere'   // Investigador: esfera encapuchada / cuello alto misterioso
  | 'bentoFolder'    // Organizador: cajita bento / carpeta redondeada con tapa articulada
  | 'softCloud'      // Nube suave mullida multi-lóbulo
  | 'cuteGhost'      // Fantasmita flotante con ondas inferiores suaves
  | 'roundedDiamond' // Diamante redondeado biselado estilo gema futurista
  | 'retroRobot';    // Robot retro CRT redondeado con antenas laterales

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
  | 'techVisorBadge'   // Mini visera/gorra técnica + insignia geométrica en pecho
  | 'compassAntenna'   // Antena/brújula minimalista con punta dorada luminosa
  | 'chestCoreHalo'    // Núcleo luminoso en el pecho + micro-halo orbital superior
  | 'studioHeadphones' // Auriculares de estudio minimalistas
  | 'twinAtomRings'    // 2 anillos orbitales finos inclinados estilo átomo/satélite
  | 'articulatedTab';  // Pestaña de carpeta / tapita superior articulada

export type ToyFloatingProp =
  | 'holoBarChart'     // Mini tablita holográfica flotante con 3 barritas 3D
  | 'holoCoinRing'     // Anillo/moneda holográfica dorada que gira rápido
  | 'orbitalDataPod'   // Esfera/nodo de asistencia cristalino sutil
  | 'sparkStarTrail'   // Estrella/chispa 3D flotante con micro-partículas
  | 'scannerProbe'     // Satélite/lente auxiliar sobre la órbita
  | 'sortedMicroCubes';// 3 micro-cubitos de colores orbitando en fila ordenada

export interface BotToyRecipe {
  slug: string;
  isPreset: boolean;
  bodyType: ToyBodyType;
  faceStyle: ToyFaceStyle;
  headAccessory: ToyHeadAccessory;
  floatingProp: ToyFloatingProp;
  primaryColor: string;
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

function shiftHexColor(hex: string, lightnessDelta: number, mixHex?: string, mixRatio = 0.25): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  hsl.l = THREE.MathUtils.clamp(hsl.l + lightnessDelta, 0.1, 0.92);
  c.setHSL(hsl.h, hsl.s, hsl.l);
  if (mixHex) {
    c.lerp(new THREE.Color(mixHex), mixRatio);
  }
  return `#${c.getHexString()}`;
}

const PRESET_RECIPES: Record<string, Omit<BotToyRecipe, 'slug' | 'isPreset'>> = {
  // 1. Raúl — Excel & Panel de Gastos
  raul: {
    bodyType: 'organicCube',
    faceStyle: 'architectSpecs',
    headAccessory: 'techVisorBadge',
    floatingProp: 'holoBarChart',
    primaryColor: '#10B981',     // Verde esmeralda mate
    secondaryColor: '#065F46',   // Panza/base verde bosque oscuro
    metalColor: '#334155',       // Titanio oscuro (anteojos de arquitecto)
    accentMetalColor: '#94A3B8', // Detalle satinado insignia
    glassTint: '#A7F3D0',        // Cristal esmerilado verde agua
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
    secondaryColor: '#1E293B',   // Base y detalles grafito obsidiana
    metalColor: '#FBBF24',       // Marco dorado fino & brújula
    accentMetalColor: '#475569', // Acero grafito secundario
    glassTint: '#FDE68A',        // Reflejo cálido en lentes y moneda
    emissiveColor: '#FCD34D',    // Punta dorada luminosa y anillo holográfico
    breathSpeed: 1.68,
  },

  // 3. Asistente Personal
  'asistente-personal': {
    bodyType: 'androidChubby',
    faceStyle: 'ledVisor',
    headAccessory: 'chestCoreHalo',
    floatingProp: 'orbitalDataPod',
    primaryColor: '#E2E8F0',     // Blanco porcelana mate
    secondaryColor: '#38BDF8',   // Laterales y cintura celeste cielo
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
    secondaryColor: '#FDA4AF',   // Base degradada a salmón/coral cálido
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
    primaryColor: '#7C3AED',     // Violeta profundo
    secondaryColor: '#1E1B4B',   // Interior oscuro de capucha / cuello alto
    metalColor: '#C084FC',       // Lavanda metálica / anillos orbitales
    accentMetalColor: '#94A3B8', // Aro metálico fino del monóculo
    glassTint: '#22D3EE',        // Lente óptico escáner cian
    emissiveColor: '#22D3EE',    // Escáner cian luminoso + nodos lavanda
    breathSpeed: 1.62,
  },

  // 6. Organizador de Descargas
  'organizador-descargas': {
    bodyType: 'bentoFolder',
    faceStyle: 'curiousBento',
    headAccessory: 'articulatedTab',
    floatingProp: 'sortedMicroCubes',
    primaryColor: '#EC4899',     // Rosa cuarzo mate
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
 * Devuelve la receta única para cualquiera de los 6 bots principales o genera
 * determinísticamente un Designer Toy irrepetible para futuros bots (`bots/<nuevo>`).
 */
export function resolveBotRecipe(
  slug: string,
  statusColorHex?: string,
  overrides?: BotRecipeOverrides
): BotToyRecipe {
  const normalized = slug.trim().toLowerCase();
  const preset = PRESET_RECIPES[normalized];

  if (preset) {
    return {
      slug: normalized,
      isPreset: true,
      ...preset,
    };
  }

  // Generador determinista para bots nuevos creados desde la Fábrica (respetando overrides de status.json)
  const h = hashBotSlug(normalized);
  const bodyType = overrides?.bodyType ?? BODY_POOL[h % BODY_POOL.length];
  // Desplazar primos para evitar combinaciones alineadas repetidas
  const faceStyle = overrides?.faceStyle ?? FACE_POOL[((h >>> 3) + 1) % FACE_POOL.length];
  const headAccessory =
    overrides?.headAccessory ?? ACCESSORY_POOL[((h >>> 6) + 3) % ACCESSORY_POOL.length];
  const floatingProp =
    overrides?.floatingProp ?? PROP_POOL[((h >>> 9) + 5) % PROP_POOL.length];

  const validHex =
    statusColorHex && /^#[0-9A-Fa-f]{6}$/.test(statusColorHex) ? statusColorHex : '#6366F1';

  const secondaryColor = shiftHexColor(validHex, -0.22, '#0F172A', 0.35);
  const emissiveColor = shiftHexColor(validHex, 0.18, '#FFFFFF', 0.25);
  const glassTint = shiftHexColor(validHex, 0.24, '#E0F2FE', 0.35);

  return {
    slug: normalized,
    isPreset: false,
    bodyType,
    faceStyle,
    headAccessory,
    floatingProp,
    primaryColor: validHex,
    secondaryColor,
    metalColor: (h & 1) === 0 ? '#475569' : '#CBD5E1',
    accentMetalColor: shiftHexColor(validHex, 0.08),
    glassTint,
    emissiveColor,
    breathSpeed: 1.7 + ((h % 45) / 100),
  };
}
