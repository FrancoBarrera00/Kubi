import * as THREE from 'three';

export interface BotMaterialPalette {
  primaryVinyl: THREE.MeshPhysicalMaterial;
  secondaryVinyl: THREE.MeshPhysicalMaterial;
  satinMetal: THREE.MeshStandardMaterial;
  accentMetal: THREE.MeshStandardMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  darkVisorGlass: THREE.MeshPhysicalMaterial;
  emissiveCore: THREE.MeshStandardMaterial;
  eyeDark: THREE.MeshPhysicalMaterial;
  eyeHighlight: THREE.MeshBasicMaterial;
  pedestalHalo: THREE.MeshBasicMaterial;
  pedestalDisc: THREE.MeshStandardMaterial;
}

/**
 * Soft-touch vinyl / matte clay material used on Designer Toy bodies.
 */
export function createVinylMaterial(
  colorHex: string,
  options: { roughness?: number; clearcoat?: number; sheenBoost?: number } = {}
): THREE.MeshPhysicalMaterial {
  const baseColor = new THREE.Color(colorHex);
  const sheenColor = baseColor.clone().lerp(new THREE.Color('#FFFFFF'), options.sheenBoost ?? 0.58);

  return new THREE.MeshPhysicalMaterial({
    color: baseColor,
    roughness: options.roughness ?? 0.65,
    metalness: 0.02,
    sheen: 0.6,
    sheenRoughness: 0.5,
    sheenColor,
    clearcoat: options.clearcoat ?? 0.08,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.55,
  });
}

/**
 * Brushed / satin anodized metal for glasses frames, antennas, rims, and headphones.
 */
export function createSatinMetalMaterial(
  colorHex: string,
  options: { metalness?: number; roughness?: number } = {}
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    metalness: options.metalness ?? 0.75,
    roughness: options.roughness ?? 0.25,
    envMapIntensity: 1.25,
  });
}

/**
 * Translucent / frosted studio glass for lenses, scanner monocle, and holographic slates.
 */
export function createGlassMaterial(
  tintHex: string,
  options: { opacity?: number; transmission?: number; roughness?: number } = {}
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(tintHex),
    transparent: true,
    opacity: options.opacity ?? 0.72,
    transmission: options.transmission ?? 0.42,
    roughness: options.roughness ?? 0.14,
    metalness: 0.05,
    ior: 1.48,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35,
    depthWrite: false,
  });
}

/**
 * Glossy curved dark crystal visor (e.g. Asistente Personal front faceplate).
 */
export function createDarkVisorMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#070B14'),
    roughness: 0.12,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    reflectivity: 0.95,
    envMapIntensity: 1.45,
  });
}

/**
 * Micro-emissive core material that pulses brighter when thinking/working.
 */
export function createEmissiveCoreMaterial(
  colorHex: string,
  initialIntensity = 0.65
): THREE.MeshStandardMaterial {
  const c = new THREE.Color(colorHex);
  return new THREE.MeshStandardMaterial({
    color: c.clone().lerp(new THREE.Color('#FFFFFF'), 0.35),
    emissive: c,
    emissiveIntensity: initialIntensity,
    roughness: 0.22,
    metalness: 0.1,
  });
}

export function createPaletteForRecipe(config: {
  primaryColor: string;
  secondaryColor: string;
  metalColor: string;
  accentMetalColor: string;
  glassTint: string;
  emissiveColor: string;
}): BotMaterialPalette {
  const primaryVinyl = createVinylMaterial(config.primaryColor);
  const secondaryVinyl = createVinylMaterial(config.secondaryColor, {
    roughness: 0.7,
    clearcoat: 0.05,
    sheenBoost: 0.42,
  });
  const satinMetal = createSatinMetalMaterial(config.metalColor);
  const accentMetal = createSatinMetalMaterial(config.accentMetalColor, {
    metalness: 0.82,
    roughness: 0.22,
  });
  const frostedGlass = createGlassMaterial(config.glassTint);
  const darkVisorGlass = createDarkVisorMaterial();
  const emissiveCore = createEmissiveCoreMaterial(config.emissiveColor, 0.7);

  const eyeDark = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0B0F19'),
    roughness: 0.18,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.1,
  });

  const eyeHighlight = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#FFFFFF'),
  });

  const pedestalHalo = new THREE.MeshBasicMaterial({
    color: new THREE.Color(config.emissiveColor),
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const pedestalDisc = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#131926'),
    roughness: 0.55,
    metalness: 0.35,
    transparent: true,
    opacity: 0.52,
  });

  return {
    primaryVinyl,
    secondaryVinyl,
    satinMetal,
    accentMetal,
    frostedGlass,
    darkVisorGlass,
    emissiveCore,
    eyeDark,
    eyeHighlight,
    pedestalHalo,
    pedestalDisc,
  };
}

export function disposeMaterialPalette(palette: BotMaterialPalette): void {
  Object.values(palette).forEach((mat) => {
    if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
  });
}
