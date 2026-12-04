import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface StudioRig {
  envTexture: THREE.Texture;
  floorMesh: THREE.Mesh;
  floorTexture: THREE.CanvasTexture;
  rimLight: THREE.DirectionalLight;
  backAccentLight: THREE.DirectionalLight;
  setDarkSilhouetteBoost: (enabled: boolean) => void;
  dispose: () => void;
}

function createStudioFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 256, 28, 256, 256, 256);
    grad.addColorStop(0, '#161D2C');
    grad.addColorStop(0.52, '#0F131E');
    grad.addColorStop(1, '#0B0D13');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Configures a photographic 3-point PBR studio setup with procedural PMREM RoomEnvironment
 * reflections, soft contact shadows, cool rim light, and subtle floor bounce.
 */
export function setupStudioLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): StudioRig {
  // 1. Mapa de entorno procedural liviano (sin HDRI externo)
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.045);
  const envTexture = envRenderTarget.texture;

  scene.environment = envTexture;
  scene.environmentIntensity = 0.62;

  roomEnv.dispose();
  pmremGenerator.dispose();

  // Luz hemisférica base sutil para suavizar transiciones
  const hemiLight = new THREE.HemisphereLight('#F1F5F9', '#161E2E', 0.62);
  scene.add(hemiLight);

  // 2a. Key Light cálida-neutra suave desde arriba a la izquierda (proyecta sombras blandas)
  const keyLight = new THREE.DirectionalLight('#FFF7ED', 2.05);
  keyLight.position.set(-4.8, 8.8, 7.2);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 1.5;
  keyLight.shadow.camera.far = 28;
  keyLight.shadow.camera.left = -11;
  keyLight.shadow.camera.right = 11;
  keyLight.shadow.camera.top = 8;
  keyLight.shadow.camera.bottom = -8;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.radius = 5.5;
  scene.add(keyLight);

  // 2b. Rim Light fría/celeste desde atrás para despegar siluetas y encender el sheen del vinilo
  const rimLight = new THREE.DirectionalLight('#38BDF8', 1.55);
  rimLight.position.set(3.8, 5.4, -7.2);
  scene.add(rimLight);

  // Contraluz secundaria lavanda suave del lado opuesto trasero
  const backAccentLight = new THREE.DirectionalLight('#A5B4FC', 0.72);
  backAccentLight.position.set(-5.2, 3.6, -5.8);
  scene.add(backAccentLight);

  // 2c. Fill Light sutil desde abajo (rebote del suelo para evitar zonas negras muertas)
  const bounceFillLight = new THREE.DirectionalLight('#475569', 0.78);
  bounceFillLight.position.set(0.8, -4.6, 4.2);
  scene.add(bounceFillLight);

  // Suelo mate de estudio con caída suave hacia el fondo #0B0D13
  const floorTexture = createStudioFloorTexture();
  const floorGeo = new THREE.PlaneGeometry(38, 26);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTexture,
    roughness: 0.94,
    metalness: 0.02,
    envMapIntensity: 0.18,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -1.65;
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);

  return {
    envTexture,
    floorMesh,
    floorTexture,
    rimLight,
    backAccentLight,
    setDarkSilhouetteBoost: (enabled: boolean) => {
      rimLight.intensity = enabled ? 2.35 : 1.55;
      rimLight.color.set(enabled ? '#BAE6FD' : '#38BDF8');
      backAccentLight.intensity = enabled ? 1.2 : 0.72;
      scene.environmentIntensity = enabled ? 0.78 : 0.62;
    },
    dispose: () => {
      scene.environment = null;
      envRenderTarget.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      floorTexture.dispose();
    },
  };
}
