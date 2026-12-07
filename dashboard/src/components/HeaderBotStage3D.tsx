import { memo, useEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { BotInfo } from '../types';
import { BotCharacter3D, type KuboReactionKind } from '../three/BotCharacter3D';
import { isDarkColor, type ThemeMode } from '../utils/colorContrast';

export interface KuboReactionSignal {
  kind: KuboReactionKind;
  nonce: number;
}

interface HeaderBotStage3DProps {
  bots: BotInfo[];
  isTeam?: boolean;
  isBusy?: boolean;
  isDancing?: boolean;
  isListening?: boolean;
  voiceLevelRef?: MutableRefObject<number>;
  isRelaxing?: boolean;
  isThinkingPreview?: boolean;
  lookTowardSide?: 'left' | 'right' | null;
  theme?: ThemeMode;
  /** Muestra una sombra de contacto radial ultra suave debajo (true en Modal; false en Header y Compañero Libre) */
  showContactShadow?: boolean;
  reactionSignal?: KuboReactionSignal | null;
  size?: number;
  onDragStateChange?: (dragging: boolean) => void;
  onQuickTap?: () => void;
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
  isListening: boolean;
  voiceLevelRef?: MutableRefObject<number>;
  isRelaxing: boolean;
  isThinkingPreview: boolean;
  lookTowardSide: 'left' | 'right' | null;
  // Trackball 360° physics
  isDragging: boolean;
  activePointerId: number | null;
  downPointerX: number;
  downPointerY: number;
  dragMovedPx: number;
  notifiedDragStart: boolean;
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

function characterSignature(bot: BotInfo, showShadow: boolean): string {
  return [
    bot.slug,
    bot.status.bodyType ?? '',
    bot.status.faceStyle ?? '',
    bot.status.headAccessory ?? '',
    showShadow ? 'sh1' : 'sh0',
  ].join('|');
}

/**
 * Visor 3D transparente (alpha: true) sin pedestal ni recorte circular.
 * Soporta giro libre 360° interactivo estilo trackball con inercia y retorno elástico al frente,
 * reacciones en tiempo real e iluminación PBR de estudio de 3 puntos adaptada a Modo Claro/Oscuro.
 */
export const HeaderBotStage3D = memo(function HeaderBotStage3D({
  bots,
  isTeam = false,
  isBusy = false,
  isDancing = false,
  isListening = false,
  voiceLevelRef,
  isRelaxing = false,
  isThinkingPreview = false,
  lookTowardSide = null,
  theme = 'dark',
  showContactShadow = false,
  reactionSignal = null,
  size = 104,
  onDragStateChange,
  onQuickTap,
}: HeaderBotStage3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<StageRuntime | null>(null);
  const [dragging, setDragging] = useState(false);
  const onDragStateChangeRef = useRef(onDragStateChange);
  const onQuickTapRef = useRef(onQuickTap);
  onDragStateChangeRef.current = onDragStateChange;
  onQuickTapRef.current = onQuickTap;

  const width = isTeam ? Math.round(size * 1.85) : size;
  const height = size;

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
      renderer.clear();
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
      scene.environmentIntensity = 0.68;
      roomEnv.dispose();
      pmrem.dispose();
      container.appendChild(renderer.domElement);
    } catch {
      return;
    }

    // Iluminación de estudio de 3 puntos + hemisférica suave
    const hemiLight = new THREE.HemisphereLight('#F8FAFC', '#1E293B', 0.8);
    scene.add(hemiLight);

    // Key Light cálida desde arriba-frente-izquierda
    const keyLight = new THREE.DirectionalLight('#FFF6E8', 2.12);
    keyLight.position.set(-3.4, 5.0, 5.6);
    scene.add(keyLight);

    // Fill Light fría/neutra suave desde el lado opuesto
    const fillLight = new THREE.DirectionalLight('#DBEAFE', 0.92);
    fillLight.position.set(3.8, 1.4, 4.4);
    scene.add(fillLight);

    // Rim Light trasera marcada para recortar el sheen del vinilo
    const rimLight = new THREE.DirectionalLight('#7DD3FC', 1.65);
    rimLight.position.set(3.6, 3.8, -4.8);
    scene.add(rimLight);

    const backRimLight = new THREE.DirectionalLight('#E0E7FF', 0.72);
    backRimLight.position.set(-3.4, 2.8, -4.6);
    scene.add(backRimLight);

    const pivotGroup = new THREE.Group();
    scene.add(pivotGroup);

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.08, isTeam ? 6.45 : 5.85);
    camera.lookAt(0, 0.04, 0);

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
      isListening,
      voiceLevelRef,
      isRelaxing,
      isThinkingPreview,
      lookTowardSide,
      isDragging: false,
      activePointerId: null,
      downPointerX: 0,
      downPointerY: 0,
      dragMovedPx: 0,
      notifiedDragStart: false,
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
        runtime.dragMovedPx += Math.hypot(dx, dy);

        if (!runtime.notifiedDragStart && runtime.dragMovedPx > 3) {
          runtime.notifiedDragStart = true;
          setDragging(true);
          onDragStateChangeRef.current?.(true);
        }

        const sensitivity = 0.0145;
        const dYaw = dx * sensitivity;
        const dPitch = dy * sensitivity;

        TEMP_QUAT_Y.setFromAxisAngle(AXIS_Y, dYaw);
        TEMP_QUAT_X.setFromAxisAngle(AXIS_X, dPitch);
        runtime.userQuat.premultiply(TEMP_QUAT_Y);
        runtime.userQuat.premultiply(TEMP_QUAT_X);
        runtime.userQuat.normalize();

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
      runtime.downPointerX = ev.clientX;
      runtime.downPointerY = ev.clientY;
      runtime.dragMovedPx = 0;
      runtime.notifiedDragStart = false;
      runtime.lastPointerX = ev.clientX;
      runtime.lastPointerY = ev.clientY;
      runtime.velYaw = 0;
      runtime.velPitch = 0;
      runtime.coastTimer = 0;
      try {
        container.setPointerCapture(ev.pointerId);
      } catch {
        // Ignorar si no soporta capture
      }
    };

    const endDrag = (ev: PointerEvent) => {
      if (!runtime.isDragging || ev.pointerId !== runtime.activePointerId) return;
      const wasQuickTap =
        runtime.dragMovedPx <= 5 &&
        Math.hypot(ev.clientX - runtime.downPointerX, ev.clientY - runtime.downPointerY) <= 5;
      const hadNotifiedDrag = runtime.notifiedDragStart;
      runtime.isDragging = false;
      runtime.activePointerId = null;
      runtime.notifiedDragStart = false;
      runtime.coastTimer = wasQuickTap ? 0 : 0.42;
      setDragging(false);
      if (hadNotifiedDrag) {
        onDragStateChangeRef.current?.(false);
      }
      if (wasQuickTap) {
        onQuickTapRef.current?.();
      }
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
          isListening: runtime.isListening,
          voiceLevel: runtime.isListening ? runtime.voiceLevelRef?.current ?? 0 : 0,
          isRelaxing: runtime.isRelaxing,
          isThinkingPreview: runtime.isThinkingPreview,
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
        if (character.contactShadowGroup) {
          runtime.scene.remove(character.contactShadowGroup);
        }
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

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.disposed) return;

    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (
      runtime.renderer.domElement.width !== targetW ||
      runtime.renderer.domElement.height !== targetH
    ) {
      runtime.renderer.setPixelRatio(dpr);
      runtime.renderer.setSize(width, height, false);
    }
    runtime.camera.aspect = width / height;
    runtime.camera.position.set(0, 0.08, isTeam ? 6.45 : 5.85);
    runtime.camera.lookAt(0, 0.04, 0);
    runtime.camera.updateProjectionMatrix();

    const visibleBots = isTeam ? bots.slice(0, 2) : bots.slice(0, 1);
    const hasDarkBot = visibleBots.some((b) => isDarkColor(b.status.color));
    const shadowBaseOpacity = theme === 'light' ? 0.17 : 0.22;

    if (theme === 'light') {
      runtime.hemiLight.color.set('#FFFFFF');
      runtime.hemiLight.groundColor.set('#CBD5E1');
      runtime.hemiLight.intensity = 1.06;
      runtime.keyLight.color.set('#FFFDF7');
      runtime.keyLight.intensity = 1.88;
      runtime.fillLight.color.set('#E0F2FE');
      runtime.fillLight.intensity = 0.95;
      runtime.rimLight.color.set(hasDarkBot ? '#60A5FA' : '#93C5FD');
      runtime.rimLight.intensity = hasDarkBot ? 1.85 : 1.05;
      runtime.backRimLight.color.set('#E2E8F0');
      runtime.backRimLight.intensity = hasDarkBot ? 1.15 : 0.65;
      runtime.scene.environmentIntensity = hasDarkBot ? 0.82 : 0.62;
      runtime.renderer.toneMappingExposure = 1.05;
    } else {
      runtime.hemiLight.color.set('#F8FAFC');
      runtime.hemiLight.groundColor.set('#1E293B');
      runtime.hemiLight.intensity = 0.8;
      runtime.keyLight.color.set('#FFF6E8');
      runtime.keyLight.intensity = 2.15;
      runtime.fillLight.color.set('#DBEAFE');
      runtime.fillLight.intensity = 0.92;
      runtime.rimLight.color.set(hasDarkBot ? '#E0F2FE' : '#7DD3FC');
      runtime.rimLight.intensity = hasDarkBot ? 2.9 : 1.65;
      runtime.backRimLight.color.set('#E0E7FF');
      runtime.backRimLight.intensity = hasDarkBot ? 1.85 : 0.72;
      runtime.scene.environmentIntensity = hasDarkBot ? 0.94 : 0.68;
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

      const sig = characterSignature(effectiveBot, showContactShadow);
      activeKeys.add(sig);

      const xPos = visibleBots.length >= 2 ? (idx === 0 ? -1.24 : 1.24) : 0;

      let character = runtime.characters.get(sig);
      if (!character) {
        character = new BotCharacter3D(effectiveBot, runtime.sharedHitGeo, {
          showContactShadow,
          mountShadowInsideRoot: false,
          shadowBaseOpacity,
        });
        character.targetPosition.set(xPos, 0, 0);
        character.root.position.set(xPos, 0, 0);
        runtime.pivotGroup.add(character.root);
        if (character.contactShadowGroup) {
          character.contactShadowGroup.position.x = xPos;
          runtime.scene.add(character.contactShadowGroup);
        }
        runtime.characters.set(sig, character);
      } else {
        character.syncInfo(effectiveBot);
        character.setShadowBaseOpacity(shadowBaseOpacity);
        character.targetPosition.set(xPos, 0, 0);
      }
    });

    for (const [sig, character] of runtime.characters.entries()) {
      if (!activeKeys.has(sig)) {
        runtime.pivotGroup.remove(character.root);
        if (character.contactShadowGroup) {
          runtime.scene.remove(character.contactShadowGroup);
        }
        character.dispose();
        runtime.characters.delete(sig);
      }
    }

    // Renderizar primer frame sincrónicamente tras montar/actualizar para evitar parpadeo de 16ms
    for (const character of runtime.characters.values()) {
      character.update(0.016, runtime.clock.elapsedTime, null, runtime.isHovered, false, false, {
        isDancing: runtime.isDancing,
        isListening: runtime.isListening,
        voiceLevel: runtime.isListening ? runtime.voiceLevelRef?.current ?? 0 : 0,
        isRelaxing: runtime.isRelaxing,
        isThinkingPreview: runtime.isThinkingPreview,
        lookTowardSide: runtime.lookTowardSide,
      });
    }
    runtime.renderer.render(runtime.scene, runtime.camera);
  }, [bots, isTeam, isBusy, theme, showContactShadow, width, height]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.disposed) return;
    runtime.isDancing = isDancing;
    runtime.isListening = isListening;
    runtime.voiceLevelRef = voiceLevelRef;
    runtime.isRelaxing = isRelaxing;
    runtime.isThinkingPreview = isThinkingPreview;
    runtime.lookTowardSide = lookTowardSide;
  }, [isDancing, isListening, voiceLevelRef, isRelaxing, isThinkingPreview, lookTowardSide]);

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
      } ${isBusy ? 'is-busy' : ''} ${isListening ? 'is-listening' : ''}`}
      style={{ width: `${width}px`, height: `${height}px` }}
      role="img"
      aria-label={ariaLabel}
    />
  );
});
