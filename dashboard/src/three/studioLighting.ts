import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ThemeMode } from '../utils/colorContrast';

export interface StudioRig {
  envTexture: THREE.Texture;
  floorMesh: THREE.Mesh;
  floorTexture: THREE.CanvasTexture;
  rimLight: THREE.DirectionalLight;
  backAccentLight: THREE.DirectionalLight;
  setDarkSilhouetteBoost: (enabled: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  dispose: () => void;
}

function createStudioFloorTexture(theme: ThemeMode): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 256, 28, 256, 256, 256);
    if (theme === 'light') {
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.56, '#F4F6FA');
      grad.addColorStop(1, '#E6ECF4');
    } else {
      grad.addColorStop(0, '#161D2C');
      grad.addColorStop(0.52, '#0F1420');
      grad.addColorStop(1, '#0B0D13');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Configures a photographic 3-point PBR Designer Toy studio setup with lightweight PMREM
 * RoomEnvironment, warm top-front-left Key Light, cool/neutral opposite Fill Light, and
 * adaptive Rim Light that boosts automatically for dark Kubos (e.g. Joseluis) in Light & Dark modes.
 */
export function setupStudioLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  initialTheme: ThemeMode = 'dark'
): StudioRig {
  // 1. Lightweight procedural PMREM studio environment (zero external HDRI overhead)
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.045);
  const envTexture = envRenderTarget.texture;

  scene.environment = envTexture;
  scene.environmentIntensity = 0.66;

  roomEnv.dispose();
  pmremGenerator.dispose();

  // Soft hemisphere ambient base
  const hemiLight = new THREE.HemisphereLight('#F8FAFC', '#1E293B', 0.72);
  scene.add(hemiLight);

  // 2a. Key Light: warm studio softbox from top-front-left
  const keyLight = new THREE.DirectionalLight('#FFF6E8', 2.05);
  keyLight.position.set(-4.4, 8.2, 7.4);
  keyLight.castShadow = false; // Contact shadows use smooth procedural radial planes without shadow acne
  scene.add(keyLight);

  // 2b. Fill Light: cool/neutral soft fill from opposite front-right to avoid crushed black shadows
  const fillLight = new THREE.DirectionalLight('#DBEAFE', 0.92);
  fillLight.position.set(4.8, 2.2, 5.6);
  scene.add(fillLight);

  // 2c. Rim Light: crisp rear kicker to carve vinyl sheen & silhouette contour
  const rimLight = new THREE.DirectionalLight('#7DD3FC', 1.65);
  rimLight.position.set(3.8, 5.4, -7.0);
  scene.add(rimLight);

  // Secondary rear-left kicker + soft floor bounce
  const backAccentLight = new THREE.DirectionalLight('#C7D2FE', 0.78);
  backAccentLight.position.set(-5.0, 3.8, -6.0);
  scene.add(backAccentLight);

  const bounceFillLight = new THREE.DirectionalLight('#64748B', 0.55);
  bounceFillLight.position.set(0, -4.8, 3.6);
  scene.add(bounceFillLight);

  // Matte cyclorama studio floor
  const darkFloorTexture = createStudioFloorTexture('dark');
  const lightFloorTexture = createStudioFloorTexture('light');
  const floorGeo = new THREE.PlaneGeometry(44, 32);
  const floorMat = new THREE.MeshStandardMaterial({
    map: initialTheme === 'light' ? lightFloorTexture : darkFloorTexture,
    roughness: 0.95,
    metalness: 0.01,
    envMapIntensity: 0.14,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -1.65;
  scene.add(floorMesh);

  let currentTheme: ThemeMode = initialTheme;
  let darkSilhouetteBoost = false;

  const applyLighting = () => {
    if (currentTheme === 'light') {
      hemiLight.color.set('#FFFFFF');
      hemiLight.groundColor.set('#CBD5E1');
      hemiLight.intensity = 1.06;

      keyLight.color.set('#FFFDF7');
      keyLight.intensity = 1.82;

      fillLight.color.set('#E0F2FE');
      fillLight.intensity = 0.95;

      rimLight.color.set(darkSilhouetteBoost ? '#60A5FA' : '#93C5FD');
      rimLight.intensity = darkSilhouetteBoost ? 1.85 : 1.05;

      backAccentLight.color.set('#E2E8F0');
      backAccentLight.intensity = darkSilhouetteBoost ? 1.15 : 0.7;

      bounceFillLight.color.set('#E2E8F0');
      bounceFillLight.intensity = 0.72;

      scene.environmentIntensity = darkSilhouetteBoost ? 0.78 : 0.6;
      floorMat.map = lightFloorTexture;
      floorMat.envMapIntensity = 0.1;
      floorMat.needsUpdate = true;
    } else {
      hemiLight.color.set('#F8FAFC');
      hemiLight.groundColor.set('#182132');
      hemiLight.intensity = 0.72;

      keyLight.color.set('#FFF6E8');
      keyLight.intensity = 2.08;

      fillLight.color.set('#DBEAFE');
      fillLight.intensity = 0.92;

      rimLight.color.set(darkSilhouetteBoost ? '#E0F2FE' : '#7DD3FC');
      rimLight.intensity = darkSilhouetteBoost ? 2.85 : 1.68;

      backAccentLight.color.set('#C7D2FE');
      backAccentLight.intensity = darkSilhouetteBoost ? 1.55 : 0.78;

      bounceFillLight.color.set('#64748B');
      bounceFillLight.intensity = 0.58;

      scene.environmentIntensity = darkSilhouetteBoost ? 0.88 : 0.66;
      floorMat.map = darkFloorTexture;
      floorMat.envMapIntensity = 0.16;
      floorMat.needsUpdate = true;
    }
  };

  applyLighting();

  return {
    envTexture,
    floorMesh,
    floorTexture: darkFloorTexture,
    rimLight,
    backAccentLight,
    setDarkSilhouetteBoost: (enabled: boolean) => {
      darkSilhouetteBoost = enabled;
      applyLighting();
    },
    setTheme: (theme: ThemeMode) => {
      if (currentTheme === theme) return;
      currentTheme = theme;
      applyLighting();
    },
    dispose: () => {
      scene.environment = null;
      envRenderTarget.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      darkFloorTexture.dispose();
      lightFloorTexture.dispose();
    },
  };
}
