import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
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
    renderer.toneMappingExposure = 1.14;

    const scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.045);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight('#F8FAFC', '#1E293B', 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBEB', 2.25);
    keyLight.position.set(-2.8, 3.8, 4.6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#7DD3FC', 1.55);
    rimLight.position.set(3.2, 2.8, -3.6);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight('#C4B5FD', 0.85);
    fillLight.position.set(2.4, -1.6, 3.2);
    scene.add(fillLight);

    const camera = new THREE.PerspectiveCamera(29, 1, 0.1, 20);
    camera.position.set(0.24, 0.2, 3.32);
    camera.lookAt(0, 0.14, 0);

    const mountGroup = new THREE.Group();
    scene.add(mountGroup);

    sharedStudio = { renderer, scene, camera, mountGroup };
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
    recipe.bodyType,
    recipe.faceStyle,
    recipe.headAccessory,
    recipe.primaryColor,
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

  const palette = createPaletteForRecipe({
    primaryColor: recipe.primaryColor,
    secondaryColor: recipe.secondaryColor,
    metalColor: recipe.metalColor,
    accentMetalColor: recipe.accentMetalColor,
    glassTint: recipe.glassTint,
    emissiveColor: recipe.emissiveColor,
  });

  const rig = new THREE.Group();
  const body = buildToyBody(recipe.bodyType, palette);
  const face = buildToyFace(recipe.faceStyle, palette, body.faceY, body.faceZ);
  const acc = buildToyAccessory(
    recipe.headAccessory,
    palette,
    body.headTopY,
    body.faceZ
  );

  rig.add(body.group, face.group, acc.group);
  // Ángulo de retrato 3/4 expresivo para lucir silueta, gafas/visor y accesorio superior
  rig.rotation.set(0.03, -0.14, 0.015);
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
    rig.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else if (obj.material) {
          obj.material.dispose();
        }
      }
    });
    disposeMaterialPalette(palette);
  }

  return dataUrl;
}
