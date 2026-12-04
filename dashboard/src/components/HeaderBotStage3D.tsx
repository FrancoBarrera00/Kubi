import { memo, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { BotInfo } from '../types';
import { BotCharacter3D } from '../three/BotCharacter3D';
import { isDarkColor } from '../utils/colorContrast';

interface HeaderBotStage3DProps {
  bots: BotInfo[];
  isTeam?: boolean;
  isBusy?: boolean;
  size?: number;
}

interface StageRuntime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  rimLight: THREE.DirectionalLight;
  backRimLight: THREE.DirectionalLight;
  envTarget: THREE.WebGLRenderTarget;
  sharedHitGeo: THREE.SphereGeometry;
  characters: Map<string, BotCharacter3D>;
  pointerWorld: THREE.Vector3;
  pointerActive: boolean;
  isHovered: boolean;
  clock: THREE.Clock;
  rafId: number;
  disposed: boolean;
}

function characterSignature(bot: BotInfo): string {
  return [
    bot.slug,
    bot.status.bodyType ?? '',
    bot.status.faceStyle ?? '',
    bot.status.headAccessory ?? '',
    bot.status.floatingProp ?? '',
  ].join('|');
}

/**
 * Mini-visor 3D transparente (alpha: true) sin recorte circular para la cabecera del chat.
 * Renderiza el Designer Toy 3D de cuerpo completo (brazos, accesorios y prop orbital)
 * con respiración/flotación viva, seguimiento sutil del cursor y animación energética al pensar.
 */
export const HeaderBotStage3D = memo(function HeaderBotStage3D({
  bots,
  isTeam = false,
  isBusy = false,
  size = 84,
}: HeaderBotStage3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<StageRuntime | null>(null);

  const width = isTeam ? Math.round(size * 1.81) : size;
  const height = size;

  // Inicializar un único WebGLRenderer transparente persistente mientras el header esté montado
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.045);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight('#F8FAFC', '#1E293B', 0.82);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBEB', 2.2);
    keyLight.position.set(-3.2, 4.8, 5.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#7DD3FC', 1.6);
    rimLight.position.set(3.6, 3.4, -4.4);
    scene.add(rimLight);

    const backRimLight = new THREE.DirectionalLight('#E0F2FE', 0.6);
    backRimLight.position.set(-3.4, 2.8, -4.6);
    scene.add(backRimLight);

    const fillLight = new THREE.DirectionalLight('#C4B5FD', 0.85);
    fillLight.position.set(2.4, -2.0, 3.6);
    scene.add(fillLight);

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.2, isTeam ? 6.45 : 6.1);
    camera.lookAt(0, 0.12, 0);

    const sharedHitGeo = new THREE.SphereGeometry(1.0, 8, 6);

    const runtime: StageRuntime = {
      renderer,
      scene,
      camera,
      rimLight,
      backRimLight,
      envTarget,
      sharedHitGeo,
      characters: new Map(),
      pointerWorld: new THREE.Vector3(0, 0, 5),
      pointerActive: false,
      isHovered: false,
      clock: new THREE.Clock(),
      rafId: 0,
      disposed: false,
    };
    runtimeRef.current = runtime;

    const handlePointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      // Normalizar suavemente respecto a toda la ventana para seguimiento natural de mirada
      const nx = THREE.MathUtils.clamp((ev.clientX - cx) / 360, -1.6, 1.6);
      const ny = THREE.MathUtils.clamp((cy - ev.clientY) / 320, -1.2, 1.2);
      runtime.pointerWorld.set(nx * 2.2, ny * 1.8, 4.5);
      runtime.pointerActive = true;
    };

    const handlePointerEnter = () => {
      runtime.isHovered = true;
    };

    const handlePointerLeave = () => {
      runtime.isHovered = false;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerenter', handlePointerEnter);
    container.addEventListener('pointerleave', handlePointerLeave);

    const tick = () => {
      if (runtime.disposed) return;
      runtime.rafId = window.requestAnimationFrame(tick);

      const dt = Math.min(runtime.clock.getDelta(), 0.05);
      const elapsed = runtime.clock.elapsedTime;
      const gazeTarget = runtime.pointerActive ? runtime.pointerWorld : null;

      for (const character of runtime.characters.values()) {
        character.update(dt, elapsed, gazeTarget, runtime.isHovered, false);
      }

      runtime.renderer.render(runtime.scene, runtime.camera);
    };

    tick();

    return () => {
      runtime.disposed = true;
      window.cancelAnimationFrame(runtime.rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerenter', handlePointerEnter);
      container.removeEventListener('pointerleave', handlePointerLeave);

      for (const character of runtime.characters.values()) {
        runtime.scene.remove(character.root);
        character.dispose();
      }
      runtime.characters.clear();
      runtime.sharedHitGeo.dispose();
      runtime.scene.environment = null;
      runtime.envTarget.dispose();
      runtime.renderer.dispose();
      if (runtime.renderer.domElement.parentNode === container) {
        container.removeChild(runtime.renderer.domElement);
      }
      runtimeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sincronizar tamaño de canvas, cámara y personajes 3D al cambiar de bot, equipo o estado
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.disposed) return;

    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    runtime.renderer.setPixelRatio(dpr);
    runtime.renderer.setSize(width, height, false);
    runtime.camera.aspect = width / height;
    runtime.camera.position.set(0, 0.2, isTeam ? 6.45 : 6.1);
    runtime.camera.lookAt(0, 0.12, 0);
    runtime.camera.updateProjectionMatrix();

    const visibleBots = isTeam ? bots.slice(0, 2) : bots.slice(0, 1);
    const hasDarkBot = visibleBots.some((b) => isDarkColor(b.status.color));
    runtime.rimLight.intensity = hasDarkBot ? 2.85 : 1.6;
    runtime.rimLight.color.set(hasDarkBot ? '#E0F2FE' : '#7DD3FC');
    runtime.backRimLight.intensity = hasDarkBot ? 1.85 : 0.6;
    runtime.scene.environmentIntensity = hasDarkBot ? 0.96 : 0.72;

    const activeKeys = new Set<string>();

    visibleBots.forEach((rawBot, idx) => {
      const effectiveBot: BotInfo =
        isBusy && rawBot.status.state === 'idle'
          ? {
              ...rawBot,
              status: {
                ...rawBot.status,
                state: 'thinking',
              },
            }
          : rawBot;

      const sig = characterSignature(effectiveBot);
      activeKeys.add(sig);

      const xPos =
        visibleBots.length >= 2 ? (idx === 0 ? -1.24 : 1.24) : 0;

      let character = runtime.characters.get(sig);
      if (!character) {
        character = new BotCharacter3D(effectiveBot, runtime.sharedHitGeo);
        character.targetPosition.set(xPos, 0, 0);
        character.root.position.set(xPos, 0, 0);
        runtime.scene.add(character.root);
        runtime.characters.set(sig, character);
      } else {
        character.syncInfo(effectiveBot);
        character.targetPosition.set(xPos, 0, 0);
      }
    });

    for (const [sig, character] of runtime.characters.entries()) {
      if (!activeKeys.has(sig)) {
        runtime.scene.remove(character.root);
        character.dispose();
        runtime.characters.delete(sig);
      }
    }
  }, [bots, isTeam, isBusy, width, height]);

  const ariaLabel = isTeam
    ? `Avatares 3D del equipo ${bots.slice(0, 2).map((b) => b.name).join(' y ')}`
    : `Avatar 3D de ${bots[0]?.name ?? 'Bot'}`;

  return (
    <div
      ref={hostRef}
      className={`kubo-header-3d-stage ${isTeam ? 'is-team' : 'is-single'}`}
      style={{ width: `${width}px`, height: `${height}px` }}
      role="img"
      aria-label={ariaLabel}
    />
  );
});
