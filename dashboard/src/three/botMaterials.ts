import * as THREE from 'three';
import { isDarkColor } from '../utils/colorContrast';

export interface BotMaterialPalette {
  primaryVinyl: THREE.MeshPhysicalMaterial;
  softAccentVinyl: THREE.MeshPhysicalMaterial;
  secondaryVinyl: THREE.MeshPhysicalMaterial;
  satinMetal: THREE.MeshStandardMaterial;
  accentMetal: THREE.MeshStandardMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  darkVisorGlass: THREE.MeshPhysicalMaterial;
  emissiveCore: THREE.MeshStandardMaterial;
  eyeDark: THREE.MeshPhysicalMaterial;
  eyeHighlight: THREE.MeshBasicMaterial;
  blushVinyl: THREE.MeshPhysicalMaterial;
}

/**
 * Derives a subtle warmer/lighter Designer Toy vinyl companion shade (for bellies, inner rims,
 * and two-tone sculpting) that harmonizes with any primary hex, including pure black (#000000).
 */
export function deriveSoftAccentHex(primaryHex: string): string {
  if (isDarkColor(primaryHex)) {
    return '#334155';
  }
  const base = new THREE.Color(primaryHex);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  // If already very light (like porcelain #E2E8F0), shift gently toward warm cream-sky
  if (hsl.l > 0.8) {
    return `#${base.clone().lerp(new THREE.Color('#FFFBEB'), 0.55).getHexString()}`;
  }
  const lifted = base.clone();
  lifted.setHSL(
    (hsl.h + 0.015) % 1,
    THREE.MathUtils.clamp(hsl.s * 0.78, 0.12, 0.82),
    THREE.MathUtils.clamp(hsl.l + 0.22, 0.32, 0.88)
  );
  lifted.lerp(new THREE.Color('#FFF8ED'), 0.34);
  return `#${lifted.getHexString()}`;
}

/**
 * Applies calibrated Pop Mart studio matte vinyl properties with velvety sheen on curved edges,
 * plus automatic obsidian rim-catching lift for very dark/black Kubos (e.g. Joseluis #000000).
 */
export function applyVinylColor(
  material: THREE.MeshPhysicalMaterial,
  colorHex: string,
  options: {
    roughness?: number;
    clearcoat?: number;
    sheen?: number;
    sheenBoost?: number;
  } = {}
): void {
  const baseColor = new THREE.Color(colorHex);
  const dark = isDarkColor(colorHex);

  if (dark) {
    // Lift pure #000 slightly into deep studio obsidian so 3-point PBR lights sculpt volume
    const displayColor = baseColor.clone().lerp(new THREE.Color('#192132'), 0.28);
    material.color.copy(displayColor);
    material.roughness = options.roughness ?? 0.44;
    material.metalness = 0.02;
    material.sheen = Math.max(options.sheen ?? 0.56, 0.52);
    material.sheenRoughness = 0.38;
    material.sheenColor.set('#CBD5E1');
    material.clearcoat = Math.max(options.clearcoat ?? 0.18, 0.16);
    material.clearcoatRoughness = 0.38;
    material.envMapIntensity = 0.96;
  } else {
    const sheenColor = baseColor
      .clone()
      .lerp(new THREE.Color('#FFFDF7'), options.sheenBoost ?? 0.62);
    material.color.copy(baseColor);
    material.roughness = options.roughness ?? 0.46;
    material.metalness = 0.02;
    material.sheen = options.sheen ?? 0.35;
    material.sheenRoughness = 0.48;
    material.sheenColor.copy(sheenColor);
    material.clearcoat = options.clearcoat ?? 0.12;
    material.clearcoatRoughness = 0.45;
    material.envMapIntensity = 0.68;
  }
  material.needsUpdate = true;
}

/**
 * Studio matte soft-touch vinyl material used on Designer Toy bodies (roughness 0.42–0.52,
 * clearcoat 0.12, sheen 0.35).
 */
export function createVinylMaterial(
  colorHex: string,
  options: {
    roughness?: number;
    clearcoat?: number;
    sheen?: number;
    sheenBoost?: number;
  } = {}
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colorHex),
    roughness: options.roughness ?? 0.46,
    metalness: 0.02,
    sheen: options.sheen ?? 0.35,
    sheenRoughness: 0.48,
    sheenColor: new THREE.Color('#FFFDF7'),
    clearcoat: options.clearcoat ?? 0.12,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.68,
  });
  applyVinylColor(material, colorHex, options);
  return material;
}

/**
 * Brushed / satin anodized metal for antennas, rings, headphones, frames, and badges
 * (metalness 0.65–0.80, roughness 0.25–0.32).
 */
export function createSatinMetalMaterial(
  colorHex: string,
  options: { metalness?: number; roughness?: number } = {}
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    metalness: options.metalness ?? 0.72,
    roughness: options.roughness ?? 0.28,
    envMapIntensity: 1.28,
  });
}

/**
 * Translucent / studio optical glass for spectacle lenses, monocles, and accent crystals.
 */
export function createGlassMaterial(
  tintHex: string,
  options: { opacity?: number; transmission?: number; roughness?: number } = {}
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(tintHex),
    transparent: true,
    opacity: options.opacity ?? 0.68,
    transmission: options.transmission ?? 0.45,
    roughness: options.roughness ?? 0.08,
    metalness: 0.04,
    ior: 1.5,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.4,
    depthWrite: false,
  });
}

/**
 * Glossy curved dark resin/crystal visor (roughness 0.08, clearcoat 1.0).
 */
export function createDarkVisorMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#060913'),
    roughness: 0.08,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    ior: 1.52,
    reflectivity: 0.96,
    envMapIntensity: 1.48,
  });
}

/**
 * Micro-emissive core material that pulses brighter when thinking/working.
 */
export function createEmissiveCoreMaterial(
  colorHex: string,
  initialIntensity = 0.68
): THREE.MeshStandardMaterial {
  const c = new THREE.Color(colorHex);
  return new THREE.MeshStandardMaterial({
    color: c.clone().lerp(new THREE.Color('#FFFFFF'), 0.35),
    emissive: c,
    emissiveIntensity: initialIntensity,
    roughness: 0.2,
    metalness: 0.08,
  });
}

export function createPaletteForRecipe(config: {
  primaryColor: string;
  softAccentColor?: string;
  secondaryColor: string;
  metalColor: string;
  accentMetalColor: string;
  glassTint: string;
  emissiveColor: string;
  isPorcelain?: boolean;
}): BotMaterialPalette {
  const primaryVinyl = createVinylMaterial(config.primaryColor, {
    roughness: config.isPorcelain ? 0.38 : 0.46,
    clearcoat: config.isPorcelain ? 0.24 : 0.12,
    sheen: 0.35,
  });

  const softHex = config.softAccentColor ?? deriveSoftAccentHex(config.primaryColor);
  const softAccentVinyl = createVinylMaterial(softHex, {
    roughness: 0.48,
    clearcoat: 0.1,
    sheen: 0.35,
    sheenBoost: 0.5,
  });

  const secondaryVinyl = createVinylMaterial(config.secondaryColor, {
    roughness: 0.5,
    clearcoat: 0.1,
    sheen: 0.34,
    sheenBoost: 0.45,
  });

  const satinMetal = createSatinMetalMaterial(config.metalColor, {
    metalness: 0.72,
    roughness: 0.28,
  });

  const accentMetal = createSatinMetalMaterial(config.accentMetalColor, {
    metalness: 0.78,
    roughness: 0.26,
  });

  const frostedGlass = createGlassMaterial(config.glassTint);
  const darkVisorGlass = createDarkVisorMaterial();
  const emissiveCore = createEmissiveCoreMaterial(config.emissiveColor, 0.7);

  // High-gloss resin eye finish (roughness 0.08, clearcoat 1.0)
  const eyeDark = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#070A12'),
    roughness: 0.08,
    metalness: 0.02,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.52,
    reflectivity: 0.96,
    envMapIntensity: 1.38,
  });

  const eyeHighlight = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#FFFFFF'),
  });

  const blushVinyl = createVinylMaterial('#FB7185', {
    roughness: 0.52,
    clearcoat: 0.08,
    sheen: 0.3,
  });
  blushVinyl.emissive = new THREE.Color('#F43F5E');
  blushVinyl.emissiveIntensity = 0.22;

  return {
    primaryVinyl,
    softAccentVinyl,
    secondaryVinyl,
    satinMetal,
    accentMetal,
    frostedGlass,
    darkVisorGlass,
    emissiveCore,
    eyeDark,
    eyeHighlight,
    blushVinyl,
  };
}

/**
 * Live-updates vinyl & accent materials in-place at 60 FPS when dragging the color picker.
 */
export function syncPaletteDynamicColor(
  palette: BotMaterialPalette,
  nextPrimaryHex: string,
  isPorcelain = false,
  nextSecondaryHex?: string
): void {
  applyVinylColor(palette.primaryVinyl, nextPrimaryHex, {
    roughness: isPorcelain ? 0.38 : 0.46,
    clearcoat: isPorcelain ? 0.24 : 0.12,
    sheen: 0.35,
  });
  applyVinylColor(palette.softAccentVinyl, deriveSoftAccentHex(nextPrimaryHex), {
    roughness: 0.48,
    clearcoat: 0.1,
    sheen: 0.35,
  });
  if (nextSecondaryHex) {
    applyVinylColor(palette.secondaryVinyl, nextSecondaryHex, {
      roughness: 0.5,
      clearcoat: 0.1,
      sheen: 0.34,
      sheenBoost: 0.45,
    });
  }
}

export function disposeMaterialPalette(palette: BotMaterialPalette): void {
  Object.values(palette).forEach((mat) => {
    if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
  });
}
