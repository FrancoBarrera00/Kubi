import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { isDarkColor } from '../utils/colorContrast';
import { createPaletteForRecipe, disposeMaterialPalette } from './botMaterials';
import { buildToyAccessory, buildToyBody, buildToyFace } from './botParts';
import {
  resolveBotRecipe,
  type BotRecipeOverrides,
  type BotToyRecipe,
} from './botRecipes';

const PORTRAIT_CACHE = new Map<string, string>();
const MAX_PORTRAIT_CACHE = 80;
let webglUnavailable = false;

interface PortraitStudio {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  mountGroup: THREE.Group;
  rimLight: THREE.DirectionalLight;
  backRimLight: THREE.DirectionalLight;
}

let sharedStudio: PortraitStudio | null = null;

function getOrCreateStudio(): PortraitStudio | null {
  if (webglUnavailable || typeof document === 'undefined') return null;
  if (sharedStudio) return sharedStudio;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'low-power',
    });
    renderer.setPixelRatio(1);
    renderer.setSize(256, 256, false);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.045);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.68;
    roomEnv.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight('#F8FAFC', '#1E293B', 0.82);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFF6E8', 2.15);
    keyLight.position.set(-3.0, 4.2, 4.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#DBEAFE', 0.92);
    fillLight.position.set(3.2, 1.0, 3.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight('#7DD3FC', 1.65);
    rimLight.position.set(3.2, 3.2, -4.0);
    scene.add(rimLight);

    const backRimLight = new THREE.DirectionalLight('#E0E7FF', 0.75);
    backRimLight.position.set(-3.0, 2.4, -3.8);
    scene.add(backRimLight);

    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
    camera.position.set(0.22, 0.16, 3.25);
    camera.lookAt(0, 0.08, 0);

    const mountGroup = new THREE.Group();
    scene.add(mountGroup);

    sharedStudio = { renderer, scene, camera, mountGroup, rimLight, backRimLight };
    return sharedStudio;
  } catch {
    webglUnavailable = true;
    return null;
  }
}

export function buildPortraitSignature(
  slug: string,
  colorHex?: string,
  overrides?: BotRecipeOverrides
): { key: string; recipe: BotToyRecipe } {
  const recipe = resolveBotRecipe(slug || 'bot', colorHex, overrides);
  const key = [
    'v4',
    recipe.bodyType,
    recipe.faceStyle,
    recipe.headAccessory,
    recipe.primaryColor,
    recipe.softAccentColor,
    recipe.secondaryColor,
    recipe.metalColor,
    recipe.emissiveColor,
  ].join('|');
  return { key, recipe };
}

export function getCachedBotPortrait(key: string): string | undefined {
  return PORTRAIT_CACHE.get(key);
}

/**
 * Renderiza una sola vez por combinación visual el busto 3D real del Designer Toy
 * y devuelve un Data URL PNG transparente de 256×256 cacheado en memoria.
 */
export function renderBotPortraitDataUrl(
  slug: string,
  colorHex?: string,
  overrides?: BotRecipeOverrides
): string | null {
  const { key, recipe } = buildPortraitSignature(slug, colorHex, overrides);
  const hit = PORTRAIT_CACHE.get(key);
  if (hit) return hit;

  const studio = getOrCreateStudio();
  if (!studio) return null;

  const dark = isDarkColor(recipe.primaryColor);
  studio.rimLight.intensity = dark ? 2.85 : 1.65;
  studio.backRimLight.intensity = dark ? 1.65 : 0.75;
  studio.scene.environmentIntensity = dark ? 0.9 : 0.68;

  const palette = createPaletteForRecipe({
    primaryColor: recipe.primaryColor,
    softAccentColor: recipe.softAccentColor,
    secondaryColor: recipe.secondaryColor,
    metalColor: recipe.metalColor,
    accentMetalColor: recipe.accentMetalColor,
    glassTint: recipe.glassTint,
    emissiveColor: recipe.emissiveColor,
    isPorcelain: recipe.bodyType === 'kuboAstro' && recipe.isPreset,
  });

  const rig = new THREE.Group();
  const body = buildToyBody(recipe.bodyType, palette);
  const face = buildToyFace(recipe.faceStyle, palette, body.anchors);
  const acc = buildToyAccessory(recipe.headAccessory, palette, body.anchors);

  rig.add(body.group, face.group, acc.group);
  rig.rotation.set(0.03, -0.15, 0.012);
  rig.position.set(0, -0.02, 0);

  studio.mountGroup.add(rig);

  let dataUrl: string | null = null;
  try {
    studio.renderer.render(studio.scene, studio.camera);
    dataUrl = studio.renderer.domElement.toDataURL('image/png');
    if (dataUrl && dataUrl.startsWith('data:image/png')) {
      if (PORTRAIT_CACHE.size >= MAX_PORTRAIT_CACHE) {
        const oldestKey = PORTRAIT_CACHE.keys().next().value;
        if (oldestKey) PORTRAIT_CACHE.delete(oldestKey);
      }
      PORTRAIT_CACHE.set(key, dataUrl);
    }
  } catch {
    dataUrl = null;
  } finally {
    studio.mountGroup.remove(rig);
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    rig.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry) geos.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => mats.add(m));
        } else if (obj.material) {
          mats.add(obj.material);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    disposeMaterialPalette(palette);
  }

  return dataUrl;
}
