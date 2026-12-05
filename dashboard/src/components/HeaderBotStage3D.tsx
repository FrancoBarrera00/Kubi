import { memo, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { BotInfo } from '../types';
import { BotCharacter3D } from '../three/BotCharacter3D';
import { isDarkColor, type ThemeMode } from '../utils/colorContrast';

export interface KuboReactionSignal {
  kind: 'curious' | 'wave' | 'celebrate';
  nonce: number;
}

interface HeaderBotStage3DProps {
  bots: BotInfo[];
  isTeam?: boolean;
  isBusy?: boolean;
  isDancing?: boolean;
  lookTowardSide?: 'left' | 'right' | null;
  theme?: ThemeMode;
  reactionSignal?: KuboReactionSignal | null;
  size?: number;
}

interface StageRuntime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  pivotGroup: THREE.Group;
  hemiLight: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  backRimLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  envTarget: THREE.WebGLRenderTarget;
  sharedHitGeo: THREE.SphereGeometry;
  characters: Map<string, BotCharacter3D>;
  pointerWorld: THREE.Vector3;
  pointerActive: boolean;
  isHovered: boolean;
  isDancing: boolean;
  lookTowardSide: 'left' | 'right' | null;
  // Trackball 360° physics
  isDragging: boolean;
  activePointerId: number | null;
  lastPointerX: number;
  lastPointerY: number;
  userQuat: THREE.Quaternion;
  velYaw: number;
  velPitch: number;
  coastTimer: number;
  clock: THREE.Clock;
  rafId: number;
  disposed: boolean;
}

const IDENTITY_QUAT = new THREE.Quaternion();
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const TEMP_QUAT_Y = new THREE.Quaternion();
const TEMP_QUAT_X = new THREE.Quaternion();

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
 * Soporta giro libre 360° interactivo estilo trackball con inercia y retorno elástico al frente,
 * reacciones en tiempo real al chatear e iluminación adaptada a Modo Claro/Oscuro.
 */
export const HeaderBotStage3D = memo(function HeaderBotStage3D({
  bots,
  isTeam = false,
  isBusy = false,
  isDancing = false,
  lookTowardSide = null,
  theme = 'dark',
  reactionSignal = null,
  size = 104,
}: HeaderBotStage3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<StageRuntime | null>(null);
  const [dragging, setDragging] = useState(false);

  const width = isTeam ? Math.round(size * 1.85) : size;
  const height = size;

  // Inicializar un único WebGLRenderer transparente persistente mientras el header esté montado
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    let scene: THREE.Scene;
    let envTarget: THREE.WebGLRenderTarget;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });

      const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';

      scene = new THREE.Scene();

      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.045);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.72;
      roomEnv.dispose();
      pmrem.dispose();
      container.appendChild(renderer.domElement);
    } catch {
      return;
    }

    const hemiLight = new THREE.HemisphereLight('#F8FAFC', '#1E293B', 0.82);
    scene.add(hemiLight);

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

    const pivotGroup = new THREE.Group();
    scene.add(pivotGroup);

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.18, isTeam ? 6.65 : 6.25);
    camera.lookAt(0, 0.1, 0);

    const sharedHitGeo = new THREE.SphereGeometry(1.0, 8, 6);

    const runtime: StageRuntime = {
      renderer,
      scene,
      camera,
      pivotGroup,
      hemiLight,
      keyLight,
      rimLight,
      backRimLight,
      fillLight,
      envTarget,
      sharedHitGeo,
      characters: new Map(),
      pointerWorld: new THREE.Vector3(0, 0, 5),
      pointerActive: false,
      isHovered: false,
      isDancing,
      lookTowardSide,
      isDragging: false,
      activePointerId: null,
      lastPointerX: 0,
      lastPointerY: 0,
      userQuat: new THREE.Quaternion(),
      velYaw: 0,
      velPitch: 0,
      coastTimer: 0,
      clock: new THREE.Clock(),
      rafId: 0,
      disposed: false,
    };
    runtimeRef.current = runtime;

    const handleGlobalPointerMove = (ev: PointerEvent) => {
      if (runtime.isDragging && ev.pointerId === runtime.activePointerId) {
        const dx = ev.clientX - runtime.lastPointerX;
        const dy = ev.clientY - runtime.lastPointerY;
        runtime.lastPointerX = ev.clientX;
        runtime.lastPointerY = ev.clientY;

        const sensitivity = 0.0145;
        const dYaw = dx * sensitivity;
        const dPitch = dy * sensitivity;

        TEMP_QUAT_Y.setFromAxisAngle(AXIS_Y, dYaw);
        TEMP_QUAT_X.setFromAxisAngle(AXIS_X, dPitch);
        runtime.userQuat.premultiply(TEMP_QUAT_Y);
        runtime.userQuat.premultiply(TEMP_QUAT_X);
        runtime.userQuat.normalize();

        // Velocidad suavizada para inercia al soltar
        runtime.velYaw = THREE.MathUtils.lerp(runtime.velYaw, dYaw * 55, 0.45);
        runtime.velPitch = THREE.MathUtils.lerp(runtime.velPitch, dPitch * 55, 0.45);
        return;
      }

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const nx = THREE.MathUtils.clamp((ev.clientX - cx) / 360, -1.6, 1.6);
      const ny = THREE.MathUtils.clamp((cy - ev.clientY) / 320, -1.2, 1.2);
      runtime.pointerWorld.set(nx * 2.2, ny * 1.8, 4.5);
      runtime.pointerActive = true;
    };

    const handlePointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      runtime.isDragging = true;
      runtime.activePointerId = ev.pointerId;
      runtime.lastPointerX = ev.clientX;
      runtime.lastPointerY = ev.clientY;
      runtime.velYaw = 0;
      runtime.velPitch = 0;
      runtime.coastTimer = 0;
      setDragging(true);
      try {
        container.setPointerCapture(ev.pointerId);
      } catch {
        // Ignorar si no soporta capture
      }
    };

    const endDrag = (ev: PointerEvent) => {
      if (!runtime.isDragging || ev.pointerId !== runtime.activePointerId) return;
      runtime.isDragging = false;
      runtime.activePointerId = null;
      runtime.coastTimer = 0.42;
      setDragging(false);
      try {
        if (container.hasPointerCapture(ev.pointerId)) {
          container.releasePointerCapture(ev.pointerId);
        }
      } catch {
        // Ignorar
      }
    };

    const handlePointerEnter = () => {
      runtime.isHovered = true;
    };

    const handlePointerLeave = () => {
      runtime.isHovered = false;
    };

    window.addEventListener('pointermove', handleGlobalPointerMove, { passive: true });
    container.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    container.addEventListener('pointerenter', handlePointerEnter);
    container.addEventListener('pointerleave', handlePointerLeave);

    const tick = () => {
      if (runtime.disposed) return;
      runtime.rafId = window.requestAnimationFrame(tick);

      const dt = Math.min(runtime.clock.getDelta(), 0.05);
      const elapsed = runtime.clock.elapsedTime;

      // Actualizar inercia y retorno elástico suave al frente
      if (!runtime.isDragging) {
        if (runtime.coastTimer > 0) {
          runtime.coastTimer = Math.max(0, runtime.coastTimer - dt);
          const damp = Math.exp(-4.8 * dt);
          runtime.velYaw *= damp;
          runtime.velPitch *= damp;

          if (Math.abs(runtime.velYaw) > 0.001 || Math.abs(runtime.velPitch) > 0.001) {
            TEMP_QUAT_Y.setFromAxisAngle(AXIS_Y, runtime.velYaw * dt);
            TEMP_QUAT_X.setFromAxisAngle(AXIS_X, runtime.velPitch * dt);
            runtime.userQuat.premultiply(TEMP_QUAT_Y);
            runtime.userQuat.premultiply(TEMP_QUAT_X);
            runtime.userQuat.normalize();
          }
        } else {
          // Retorno elástico suave hacia la orientación frontal
          const angleToFront = runtime.userQuat.angleTo(IDENTITY_QUAT);
          if (angleToFront > 0.0015) {
            const returnAlpha = 1 - Math.exp(-5.4 * dt);
            runtime.userQuat.slerp(IDENTITY_QUAT, returnAlpha);
          } else {
            runtime.userQuat.copy(IDENTITY_QUAT);
          }
          runtime.velYaw = 0;
          runtime.velPitch = 0;
        }
      }

      runtime.pivotGroup.quaternion.copy(runtime.userQuat);

      const userRotating =
        runtime.isDragging ||
        runtime.coastTimer > 0 ||
        runtime.userQuat.angleTo(IDENTITY_QUAT) > 0.06;
      const gazeTarget = runtime.pointerActive ? runtime.pointerWorld : null;

      for (const character of runtime.characters.values()) {
        character.update(dt, elapsed, gazeTarget, runtime.isHovered, false, userRotating, {
          isDancing: runtime.isDancing,
          lookTowardSide: runtime.lookTowardSide,
        });
      }

      runtime.renderer.render(runtime.scene, runtime.camera);
    };

    tick();

    return () => {
      runtime.disposed = true;
      window.cancelAnimationFrame(runtime.rafId);
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      container.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      container.removeEventListener('pointerenter', handlePointerEnter);
      container.removeEventListener('pointerleave', handlePointerLeave);

      for (const character of runtime.characters.values()) {
        runtime.pivotGroup.remove(character.root);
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

  // Sincronizar tamaño de canvas, cámara, iluminación por tema y personajes 3D
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.disposed) return;

    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    runtime.renderer.setPixelRatio(dpr);
    runtime.renderer.setSize(width, height, false);
    runtime.camera.aspect = width / height;
    runtime.camera.position.set(0, 0.18, isTeam ? 6.65 : 6.25);
    runtime.camera.lookAt(0, 0.1, 0);
    runtime.camera.updateProjectionMatrix();

    const visibleBots = isTeam ? bots.slice(0, 2) : bots.slice(0, 1);
    const hasDarkBot = visibleBots.some((b) => isDarkColor(b.status.color));

    if (theme === 'light') {
      runtime.hemiLight.color.set('#FFFFFF');
      runtime.hemiLight.groundColor.set('#CBD5E1');
      runtime.hemiLight.intensity = 1.05;
      runtime.keyLight.color.set('#FFFDF9');
      runtime.keyLight.intensity = 1.95;
      runtime.rimLight.color.set('#93C5FD');
      runtime.rimLight.intensity = hasDarkBot ? 1.55 : 0.95;
      runtime.backRimLight.color.set('#E2E8F0');
      runtime.backRimLight.intensity = hasDarkBot ? 0.95 : 0.55;
      runtime.fillLight.color.set('#E2E8F0');
      runtime.fillLight.intensity = 0.85;
      runtime.scene.environmentIntensity = hasDarkBot ? 0.82 : 0.62;
      runtime.renderer.toneMappingExposure = 1.05;
    } else {
      runtime.hemiLight.color.set('#F8FAFC');
      runtime.hemiLight.groundColor.set('#1E293B');
      runtime.hemiLight.intensity = 0.82;
      runtime.keyLight.color.set('#FFFBEB');
      runtime.keyLight.intensity = 2.2;
      runtime.rimLight.color.set(hasDarkBot ? '#E0F2FE' : '#7DD3FC');
      runtime.rimLight.intensity = hasDarkBot ? 2.85 : 1.6;
      runtime.backRimLight.color.set('#E0F2FE');
      runtime.backRimLight.intensity = hasDarkBot ? 1.85 : 0.6;
      runtime.fillLight.color.set('#C4B5FD');
      runtime.fillLight.intensity = 0.85;
      runtime.scene.environmentIntensity = hasDarkBot ? 0.96 : 0.72;
      runtime.renderer.toneMappingExposure = 1.12;
    }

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

      const xPos = visibleBots.length >= 2 ? (idx === 0 ? -1.26 : 1.26) : 0;

      let character = runtime.characters.get(sig);
      if (!character) {
        character = new BotCharacter3D(effectiveBot, runtime.sharedHitGeo);
        character.targetPosition.set(xPos, 0, 0);
        character.root.position.set(xPos, 0, 0);
        runtime.pivotGroup.add(character.root);
        runtime.characters.set(sig, character);
      } else {
        character.syncInfo(effectiveBot);
        character.targetPosition.set(xPos, 0, 0);
      }
    });

    for (const [sig, character] of runtime.characters.entries()) {
      if (!activeKeys.has(sig)) {
        runtime.pivotGroup.remove(character.root);
        character.dispose();
        runtime.characters.delete(sig);
      }
    }
  }, [bots, isTeam, isBusy, theme, width, height]);

  // Sincronizar estado de baile y orientación hacia el chat sin recrear el canvas
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.disposed) return;
    runtime.isDancing = isDancing;
    runtime.lookTowardSide = lookTowardSide;
  }, [isDancing, lookTowardSide]);

  // Disparar reacciones vivas al enviar mensaje o terminar de responder
  useEffect(() => {
    if (!reactionSignal) return;
    const runtime = runtimeRef.current;
    if (!runtime || runtime.disposed) return;
    for (const character of runtime.characters.values()) {
      character.triggerReaction(reactionSignal.kind);
    }
  }, [reactionSignal]);

  const ariaLabel = isTeam
    ? `Avatares 3D interactivos del equipo ${bots.slice(0, 2).map((b) => b.name).join(' y ')} (arrastrá para girar 360°)`
    : `Avatar 3D interactivo de ${bots[0]?.name ?? 'Bot'} (arrastrá para girar 360°)`;

  return (
    <div
      ref={hostRef}
      className={`kubo-header-3d-stage ${isTeam ? 'is-team' : 'is-single'} ${
        dragging ? 'is-dragging' : ''
      } ${isBusy ? 'is-busy' : ''}`}
      style={{ width: `${width}px`, height: `${height}px` }}
      role="img"
      aria-label={ariaLabel}
    />
  );
});
