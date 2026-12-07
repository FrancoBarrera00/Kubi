import * as THREE from 'three';
import type { BotInfo, BotState } from '../types';
import {
  createPaletteForRecipe,
  disposeMaterialPalette,
  syncPaletteDynamicColor,
  type BotMaterialPalette,
} from './botMaterials';
import {
  buildCelebrationParticles,
  buildContactShadow,
  buildToyAccessory,
  buildToyBody,
  buildToyFace,
  type BuiltAccessoryParts,
  type BuiltBodyParts,
  type BuiltContactShadowParts,
  type BuiltFaceParts,
} from './botParts';
import { hashBotSlug, resolveBotRecipe, type BotToyRecipe } from './botRecipes';

export type KuboReactionKind =
  | 'curious'
  | 'wave'
  | 'celebrate'
  | 'nod'
  | 'surprise'
  | 'think';

export interface BotCompanionUpdateOpts {
  isDancing?: boolean;
  isListening?: boolean;
  voiceLevel?: number;
  isRelaxing?: boolean;
  isThinkingPreview?: boolean;
  lookTowardSide?: 'left' | 'right' | null;
}

export interface BotCharacterOptions {
  /** Mostrar sombra radial suave debajo (true en Modal y Baúl; false en Header y Compañero Libre) */
  showContactShadow?: boolean;
  /** Si es false, expone contactShadowGroup separado para no rotar con un trackball 360° */
  mountShadowInsideRoot?: boolean;
  /** Opacidad base de la sombra radial (rango 0.16–0.24) */
  shadowBaseOpacity?: number;
}

/**
 * Designer Toy 3D individual controller (60 FPS).
 * Combines sculpted multi-piece PBR studio vinyl/resin/metal anatomy, silhouette-anchored
 * facial & accessory rigs, shoulder-articulated arms, and zero-leak resource disposal.
 */
export class BotCharacter3D {
  public readonly slug: string;
  public info: BotInfo;
  public readonly recipe: BotToyRecipe;
  public readonly root: THREE.Group;
  public readonly contactShadowGroup: THREE.Group | null;
  public readonly hitMesh: THREE.Mesh;
  public readonly targetPosition = new THREE.Vector3();
  public gridRow = 0;
  public gridCol = 0;

  private readonly palette: BotMaterialPalette;
  private readonly characterRig: THREE.Group;
  private readonly bodyParts: BuiltBodyParts;
  private readonly faceParts: BuiltFaceParts;
  private readonly accessoryParts: BuiltAccessoryParts;
  private readonly shadowParts: BuiltContactShadowParts | null;
  private readonly shadowBaseOpacity: number;
  private readonly celebrationGroup: THREE.Group;
  private readonly celebrationParticles: THREE.Mesh[];
  private readonly listeningHaloMesh: THREE.Mesh;
  private readonly listeningHaloMat: THREE.MeshBasicMaterial;
  private readonly listeningOuterHaloMesh: THREE.Mesh;
  private readonly listeningOuterHaloMat: THREE.MeshBasicMaterial;

  private readonly phaseOffset: number;
  private blinkTimer: number;
  private prevState: BotState;
  private lastSyncedColorHex: string;
  private doneCelebrationTimer = 0;
  private curiousReactionTimer = 0;
  private waveReactionTimer = 0;
  private nodReactionTimer = 0;
  private surpriseReactionTimer = 0;
  private thinkReactionTimer = 0;
  private hoverJumpTimer = 0;
  private listeningBlend = 0;
  private wasHovered = false;
  private baseEmissiveColor: THREE.Color;

  constructor(
    info: BotInfo,
    sharedHitGeo: THREE.BufferGeometry,
    options: BotCharacterOptions = {}
  ) {
    this.slug = info.slug;
    this.info = info;
    this.recipe = resolveBotRecipe(info.slug, info.status.color, {
      bodyType: info.status.bodyType,
      faceStyle: info.status.faceStyle,
      headAccessory: info.status.headAccessory,
    });
    this.lastSyncedColorHex = (info.status.color || '').toUpperCase();
    this.baseEmissiveColor = new THREE.Color(this.recipe.emissiveColor);

    const hash = hashBotSlug(info.slug);
    this.phaseOffset = (hash % 628) / 100;
    this.blinkTimer = 1.6 + (hash % 30) / 10;
    this.prevState = info.status.state;
    if (info.status.state === 'done') {
      this.doneCelebrationTimer = 0.85;
    }

    this.palette = createPaletteForRecipe({
      primaryColor: this.recipe.primaryColor,
      softAccentColor: this.recipe.softAccentColor,
      secondaryColor: this.recipe.secondaryColor,
      metalColor: this.recipe.metalColor,
      accentMetalColor: this.recipe.accentMetalColor,
      glassTint: this.recipe.glassTint,
      emissiveColor: this.recipe.emissiveColor,
      isPorcelain: this.recipe.bodyType === 'kuboAstro' && this.recipe.isPreset,
    });

    this.root = new THREE.Group();

    // 1. Sombra radial ultra suave opcional (cero disco de cristal, cero aro metálico)
    const showShadow = Boolean(options.showContactShadow);
    const mountInside = options.mountShadowInsideRoot ?? true;
    this.shadowBaseOpacity = options.shadowBaseOpacity ?? 0.2;

    if (showShadow) {
      this.shadowParts = buildContactShadow(this.shadowBaseOpacity);
      this.contactShadowGroup = this.shadowParts.group;
      if (mountInside) {
        this.root.add(this.shadowParts.group);
      }
    } else {
      this.shadowParts = null;
      this.contactShadowGroup = null;
    }

    // 2. Rig animado flotante del personaje
    this.characterRig = new THREE.Group();
    this.root.add(this.characterRig);

    this.bodyParts = buildToyBody(this.recipe.bodyType, this.palette);
    this.characterRig.add(this.bodyParts.group);

    this.faceParts = buildToyFace(
      this.recipe.faceStyle,
      this.palette,
      this.bodyParts.anchors
    );
    this.characterRig.add(this.faceParts.group);

    this.accessoryParts = buildToyAccessory(
      this.recipe.headAccessory,
      this.palette,
      this.bodyParts.anchors
    );
    this.characterRig.add(this.accessoryParts.group);

    // 3. Partículas de celebración al terminar o festejar
    this.celebrationGroup = new THREE.Group();
    this.celebrationParticles = buildCelebrationParticles(this.recipe);
    this.celebrationParticles.forEach((p) => this.celebrationGroup.add(p));
    this.root.add(this.celebrationGroup);

    // 3b. Halo reactivo de escucha atenta (invisible en reposo, pulsa con el volumen de la voz)
    const haloColor = new THREE.Color(this.recipe.primaryColor);
    const innerRingGeo = new THREE.RingGeometry(0.92, 1.08, 48);
    this.listeningHaloMat = new THREE.MeshBasicMaterial({
      color: haloColor,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.listeningHaloMesh = new THREE.Mesh(innerRingGeo, this.listeningHaloMat);
    this.listeningHaloMesh.position.set(0, 0.04, -0.35);
    this.listeningHaloMesh.visible = false;
    this.root.add(this.listeningHaloMesh);

    const outerRingGeo = new THREE.RingGeometry(1.16, 1.24, 48);
    this.listeningOuterHaloMat = new THREE.MeshBasicMaterial({
      color: haloColor,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.listeningOuterHaloMesh = new THREE.Mesh(outerRingGeo, this.listeningOuterHaloMat);
    this.listeningOuterHaloMesh.position.set(0, 0.04, -0.42);
    this.listeningOuterHaloMesh.visible = false;
    this.root.add(this.listeningOuterHaloMesh);

    // 4. Esfera invisible para selección por clic / hover (compartida, no se dispone acá)
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.hitMesh = new THREE.Mesh(sharedHitGeo, hitMat);
    this.hitMesh.position.y = 0.05;
    this.hitMesh.userData.botSlug = info.slug;
    this.root.add(this.hitMesh);
  }

  public syncInfo(nextInfo: BotInfo): void {
    if (this.prevState !== 'done' && nextInfo.status.state === 'done') {
      this.doneCelebrationTimer = 1.0;
    }
    this.prevState = nextInfo.status.state;
    this.info = nextInfo;

    const incomingHex = (nextInfo.status.color || '').toUpperCase();
    if (
      /^#[0-9A-Fa-f]{6}$/.test(incomingHex) &&
      incomingHex !== this.lastSyncedColorHex
    ) {
      this.lastSyncedColorHex = incomingHex;
      const updatedRecipe = resolveBotRecipe(nextInfo.slug, incomingHex, {
        bodyType: nextInfo.status.bodyType,
        faceStyle: nextInfo.status.faceStyle,
        headAccessory: nextInfo.status.headAccessory,
      });
      syncPaletteDynamicColor(
        this.palette,
        updatedRecipe.primaryColor,
        this.recipe.bodyType === 'kuboAstro' && this.recipe.isPreset,
        updatedRecipe.secondaryColor
      );
      this.baseEmissiveColor.set(updatedRecipe.emissiveColor);
      this.listeningHaloMat.color.set(updatedRecipe.primaryColor);
      this.listeningOuterHaloMat.color.set(updatedRecipe.primaryColor);
    }
  }

  public setShadowBaseOpacity(opacity: number): void {
    if (!this.shadowParts) return;
    (this as unknown as { shadowBaseOpacity: number }).shadowBaseOpacity = opacity;
    this.shadowParts.shadowMaterial.opacity = opacity;
  }

  public triggerReaction(kind: KuboReactionKind): void {
    if (kind === 'curious') {
      this.curiousReactionTimer = 1.0;
    } else if (kind === 'wave') {
      this.waveReactionTimer = 1.0;
    } else if (kind === 'celebrate') {
      this.doneCelebrationTimer = 1.0;
    } else if (kind === 'nod') {
      this.nodReactionTimer = 1.0;
    } else if (kind === 'surprise') {
      this.surpriseReactionTimer = 1.0;
    } else if (kind === 'think') {
      this.thinkReactionTimer = 1.0;
    }
  }

  public update(
    dt: number,
    elapsed: number,
    pointerWorld: THREE.Vector3 | null,
    isHovered: boolean,
    isSelected: boolean,
    suppressGaze = false,
    companionOpts?: BotCompanionUpdateOpts
  ): void {
    const state = this.info.status.state;
    const isListening = Boolean(companionOpts?.isListening);
    const voiceLevel = THREE.MathUtils.clamp(companionOpts?.voiceLevel ?? 0, 0, 1);
    const isWorking = state === 'working';
    const isThinking =
      !isListening &&
      (state === 'thinking' ||
        Boolean(companionOpts?.isThinkingPreview) ||
        this.thinkReactionTimer > 0);
    const isActive = isWorking || isThinking;
    const isWaiting = state === 'waiting_approval';
    const isDone = state === 'done';
    const isDancing = !isListening && Boolean(companionOpts?.isDancing);
    const isRelaxing =
      !isListening && !isActive && !isDancing && Boolean(companionOpts?.isRelaxing);
    const lookTowardSide = companionOpts?.lookTowardSide ?? null;

    if (this.thinkReactionTimer > 0) {
      this.thinkReactionTimer = Math.max(0, this.thinkReactionTimer - dt * 0.32);
    }

    if (isHovered && !this.wasHovered) {
      this.hoverJumpTimer = 1.0;
    }
    this.wasHovered = isHovered;

    this.root.position.lerp(this.targetPosition, Math.min(1, dt * 6.5));

    // --- 1. Squash & Stretch + Flotación suave ---
    const breathPhase = elapsed * this.recipe.breathSpeed + this.phaseOffset;
    const breathWave = Math.sin(breathPhase);

    let floatY = 0.05 + breathWave * 0.06;
    let grooveX = 0.0;
    let forwardZ = 0.0;
    let squashY = 1.0 + breathWave * 0.024;
    let squashXZ = 1.0 - breathWave * 0.013;
    let leanX = 0.0;
    let tiltZ = 0.0;
    let spinYaw = 0.0;

    if (isListening) {
      // Escucha atenta: se inclina hacia la cámara, ladea con curiosidad y pulsa con la voz
      const attentiveWave = Math.sin(elapsed * 2.4 + this.phaseOffset);
      floatY = 0.075 + attentiveWave * 0.04 + voiceLevel * 0.095;
      forwardZ = 0.16 + voiceLevel * 0.09;
      squashY = 1.0 + attentiveWave * 0.018 + voiceLevel * 0.055;
      squashXZ = 1.0 - attentiveWave * 0.01 - voiceLevel * 0.026;
      leanX = 0.145 + voiceLevel * 0.065;
      tiltZ = 0.095 + Math.sin(elapsed * 1.9 + this.phaseOffset) * 0.045;
      spinYaw += Math.sin(elapsed * 1.3 + this.phaseOffset) * 0.04;
    } else if (isDancing) {
      const beat = elapsed * 6.8 + this.phaseOffset;
      const bounce = Math.abs(Math.sin(beat));
      const sway = Math.sin(beat * 0.5);
      floatY = 0.07 + bounce * 0.22;
      grooveX = sway * 0.11;
      squashY = 0.93 + bounce * 0.13;
      squashXZ = 1.05 - bounce * 0.075;
      tiltZ = sway * 0.18;
      spinYaw += sway * 0.35;
      leanX = Math.sin(beat) * 0.07;
    } else if (isWorking) {
      const workWave = Math.abs(Math.sin(elapsed * 5.6 + this.phaseOffset));
      floatY = 0.09 + workWave * 0.2;
      squashY = 0.96 + workWave * 0.08;
      squashXZ = 1.035 - workWave * 0.048;
      leanX = 0.1;
      tiltZ = Math.sin(elapsed * 5.6 + this.phaseOffset) * 0.06;
    } else if (isThinking) {
      // Pensando: flotación más pausada, mirada hacia arriba y balanceo reflexivo
      const thinkFloat = Math.sin(elapsed * 1.85 + this.phaseOffset);
      const thinkSway = Math.sin(elapsed * 1.35 + this.phaseOffset);
      floatY = 0.12 + thinkFloat * 0.075;
      grooveX = thinkSway * 0.035;
      squashY = 1.0 + thinkFloat * 0.02;
      squashXZ = 1.0 - thinkFloat * 0.011;
      leanX = -0.115 + Math.sin(elapsed * 1.1) * 0.025;
      tiltZ = thinkSway * 0.095;
      spinYaw += Math.cos(elapsed * 0.9 + this.phaseOffset) * 0.08;
    } else if (isWaiting) {
      floatY = 0.07 + Math.sin(elapsed * 3.2 + this.phaseOffset) * 0.085;
      tiltZ = Math.sin(elapsed * 2.8 + this.phaseOffset) * 0.095;
    } else if (isRelaxing) {
      // Siesta / Relax: baja suavemente la altura y respira lento y profundo
      const slowBreath = Math.sin(elapsed * 1.1 + this.phaseOffset);
      floatY = -0.12 + slowBreath * 0.034;
      squashY = 0.97 + slowBreath * 0.034;
      squashXZ = 1.02 - slowBreath * 0.018;
      leanX = 0.065;
      tiltZ = Math.sin(elapsed * 0.72 + this.phaseOffset) * 0.045;
    }

    if (this.hoverJumpTimer > 0 && !isListening && !isRelaxing) {
      this.hoverJumpTimer = Math.max(0, this.hoverJumpTimer - dt * 2.6);
      floatY += Math.sin(this.hoverJumpTimer * Math.PI) * 0.17;
    }
    if (isHovered && !suppressGaze && !isDancing && !isListening && !isRelaxing) {
      tiltZ += 0.1;
    }

    if (this.curiousReactionTimer > 0) {
      this.curiousReactionTimer = Math.max(0, this.curiousReactionTimer - dt * 1.45);
      const wave = Math.sin(this.curiousReactionTimer * Math.PI);
      floatY += wave * 0.2;
      tiltZ += wave * 0.14;
      leanX += wave * 0.11;
      squashY += wave * 0.05;
      squashXZ -= wave * 0.025;
      if (lookTowardSide === 'left') {
        spinYaw += wave * 0.46;
      } else if (lookTowardSide === 'right') {
        spinYaw -= wave * 0.46;
      }
    }

    let nodProgress = 0;
    if (this.nodReactionTimer > 0) {
      this.nodReactionTimer = Math.max(0, this.nodReactionTimer - dt * 1.15);
      nodProgress = 1.0 - this.nodReactionTimer;
      const env = Math.sin(nodProgress * Math.PI);
      const doubleNod = Math.sin(nodProgress * Math.PI * 4);
      leanX += (0.08 + doubleNod * 0.24) * env;
      floatY += Math.max(0, -doubleNod) * 0.06 * env;
      squashY -= Math.max(0, doubleNod) * 0.035 * env;
    }

    let surpriseProgress = 0;
    if (this.surpriseReactionTimer > 0) {
      this.surpriseReactionTimer = Math.max(0, this.surpriseReactionTimer - dt * 1.25);
      surpriseProgress = 1.0 - this.surpriseReactionTimer;
      const env = Math.sin(surpriseProgress * Math.PI);
      const hop = Math.sin(Math.min(1, surpriseProgress * 1.45) * Math.PI);
      floatY += hop * 0.3;
      squashY += hop * 0.11;
      squashXZ -= hop * 0.05;
      spinYaw += Math.sin(surpriseProgress * Math.PI * 2) * 0.36 * env;
      tiltZ += Math.cos(surpriseProgress * Math.PI * 2) * 0.14 * env;
      leanX -= hop * 0.09;
    }

    let waveProgress = 0;
    if (this.waveReactionTimer > 0) {
      this.waveReactionTimer = Math.max(0, this.waveReactionTimer - dt * 0.85);
      waveProgress = 1.0 - this.waveReactionTimer;
      const env = Math.sin(waveProgress * Math.PI);
      const hop = Math.sin(Math.min(1, waveProgress * 1.8) * Math.PI);
      floatY += env * 0.14 + hop * 0.12;
      tiltZ += env * 0.18;
      leanX += env * 0.08;
      spinYaw += Math.sin(waveProgress * Math.PI * 2) * 0.16;
    }

    let celebrateEnv = 0;
    if (this.doneCelebrationTimer > 0) {
      this.doneCelebrationTimer = Math.max(0, this.doneCelebrationTimer - dt * 0.85);
      const t = 1.0 - this.doneCelebrationTimer;
      celebrateEnv = Math.sin(t * Math.PI);
      const smooth = t * t * (3 - 2 * t);
      floatY += celebrateEnv * 0.36;
      squashY += celebrateEnv * 0.075;
      squashXZ -= celebrateEnv * 0.038;
      spinYaw += smooth * Math.PI * 2;
      this.updateCelebrationParticles(t);
    } else {
      this.hideCelebrationParticles();
    }

    const scaleBoost = isHovered ? 1.06 : isSelected ? 1.03 : 1.0;
    this.characterRig.position.x = THREE.MathUtils.lerp(
      this.characterRig.position.x,
      grooveX,
      dt * 10
    );
    this.characterRig.position.y = THREE.MathUtils.lerp(
      this.characterRig.position.y,
      floatY,
      dt * 11
    );
    this.characterRig.position.z = THREE.MathUtils.lerp(
      this.characterRig.position.z,
      forwardZ,
      dt * 9
    );
    this.characterRig.scale.set(
      THREE.MathUtils.lerp(this.characterRig.scale.x, squashXZ * scaleBoost, dt * 11),
      THREE.MathUtils.lerp(this.characterRig.scale.y, squashY * scaleBoost, dt * 11),
      THREE.MathUtils.lerp(this.characterRig.scale.z, squashXZ * scaleBoost, dt * 11)
    );

    // --- 2. Seguimiento suave del puntero ---
    let targetYaw = 0;
    let targetPitch = 0;
    let pupilOffsetX = 0;
    let pupilOffsetY = 0;

    if (isListening) {
      // Mirada directa y atenta al usuario
      targetYaw = 0;
      targetPitch = 0.04;
      pupilOffsetX = Math.sin(elapsed * 2.2) * 0.008;
      pupilOffsetY = 0.006;
    } else if (isThinking) {
      // Mirada reflexiva ligeramente hacia arriba
      targetYaw = Math.sin(elapsed * 1.05 + this.phaseOffset) * 0.14;
      targetPitch = -0.1;
      pupilOffsetX = Math.sin(elapsed * 1.2 + this.phaseOffset) * 0.022;
      pupilOffsetY = 0.022;
    } else if (isRelaxing) {
      targetYaw = 0;
      targetPitch = 0.06;
      pupilOffsetX = 0;
      pupilOffsetY = -0.012;
    } else if (pointerWorld && !suppressGaze) {
      const dx = pointerWorld.x - this.root.position.x;
      const dy = pointerWorld.y - this.root.position.y;
      targetYaw = THREE.MathUtils.clamp(dx * 0.115, -0.42, 0.42);
      targetPitch = THREE.MathUtils.clamp(-dy * 0.085, -0.22, 0.22);
      pupilOffsetX = THREE.MathUtils.clamp(dx * 0.012, -0.034, 0.034);
      pupilOffsetY = THREE.MathUtils.clamp(dy * 0.01, -0.024, 0.024);
    }

    if (this.doneCelebrationTimer > 0) {
      this.characterRig.rotation.y = targetYaw + spinYaw;
    } else {
      this.characterRig.rotation.y = THREE.MathUtils.lerp(
        this.characterRig.rotation.y,
        targetYaw + spinYaw,
        dt * 7.5
      );
    }
    this.characterRig.rotation.x = THREE.MathUtils.lerp(
      this.characterRig.rotation.x,
      targetPitch + leanX,
      dt * 8.5
    );
    this.characterRig.rotation.z = THREE.MathUtils.lerp(
      this.characterRig.rotation.z,
      tiltZ,
      dt * 7.5
    );

    this.faceParts.pupilsGroup.position.x = THREE.MathUtils.lerp(
      this.faceParts.pupilsGroup.position.x,
      pupilOffsetX,
      dt * 12
    );
    this.faceParts.pupilsGroup.position.y = THREE.MathUtils.lerp(
      this.faceParts.pupilsGroup.position.y,
      pupilOffsetY,
      dt * 12
    );

    // --- 3. Expresión facial, parpadeo y modos LED ---
    this.updateFaceAnimation(
      dt,
      elapsed,
      isActive,
      isDone || isDancing || waveProgress > 0 || nodProgress > 0,
      isListening,
      voiceLevel,
      isRelaxing,
      surpriseProgress > 0
    );

    // --- 4. Articulación de hombros, accesorios, halo de escucha y prop flotante ---
    this.updateLimbsAndProps(
      dt,
      elapsed,
      isWorking,
      isThinking,
      isWaiting,
      isDone,
      isListening,
      voiceLevel,
      isRelaxing,
      floatY,
      isDancing,
      waveProgress,
      celebrateEnv,
      surpriseProgress
    );
  }

  private updateFaceAnimation(
    dt: number,
    elapsed: number,
    isActive: boolean,
    isHappyState: boolean,
    isListening: boolean,
    voiceLevel: number,
    isRelaxing: boolean,
    isSurprised: boolean
  ): void {
    if (
      this.faceParts.ledNormalGroup &&
      this.faceParts.ledBarsGroup &&
      this.faceParts.ledHappyGroup
    ) {
      const showBars = isActive || isListening;
      this.faceParts.ledNormalGroup.visible = !showBars && !isHappyState;
      this.faceParts.ledBarsGroup.visible = showBars;
      this.faceParts.ledHappyGroup.visible = isHappyState && !showBars;

      if (isListening) {
        this.faceParts.ledBarsGroup.children.forEach((bar, idx) => {
          const wave = Math.abs(Math.sin(elapsed * 7.5 + idx * 1.15));
          bar.scale.y = 0.35 + (0.25 + voiceLevel * 1.05) * wave;
        });
      } else if (isActive) {
        this.faceParts.ledBarsGroup.children.forEach((bar, idx) => {
          bar.scale.y = 0.45 + 0.85 * Math.abs(Math.sin(elapsed * 8.5 + idx * 1.1));
        });
      }
    }

    const isCuriousFast = this.recipe.faceStyle === 'curiousBento';
    this.blinkTimer -= dt;
    let targetEyeScaleY = isRelaxing ? 0.22 : isSurprised ? 1.18 : 1.0;
    if (this.blinkTimer <= 0) {
      if (this.blinkTimer > -0.1) {
        targetEyeScaleY = 0.1;
      } else {
        this.blinkTimer = isListening
          ? 1.5 + Math.random() * 2.0
          : isRelaxing
            ? 3.8 + Math.random() * 3.0
            : isCuriousFast
              ? 1.4 + Math.random() * 2.4
              : 2.5 + Math.random() * 4.0;
      }
    }

    for (const eye of this.faceParts.blinkTargets) {
      eye.scale.y = THREE.MathUtils.lerp(eye.scale.y, targetEyeScaleY, dt * (isRelaxing ? 8 : 26));
    }

    if (this.faceParts.leftBrow && this.faceParts.rightBrow) {
      const focusTilt = isListening
        ? -0.06
        : isSurprised
          ? -0.16
          : isActive
            ? 0.22
            : isHappyState
              ? -0.1
              : isRelaxing
                ? 0.02
                : 0.07;
      this.faceParts.leftBrow.rotation.z = THREE.MathUtils.lerp(
        this.faceParts.leftBrow.rotation.z,
        -focusTilt,
        dt * 9
      );
      this.faceParts.rightBrow.rotation.z = THREE.MathUtils.lerp(
        this.faceParts.rightBrow.rotation.z,
        focusTilt,
        dt * 9
      );
    }

    if (this.faceParts.scannerReticle) {
      const rotSpeed = isListening ? 2.6 + voiceLevel * 3.5 : isActive ? 4.2 : isRelaxing ? 0.25 : 0.9;
      this.faceParts.scannerReticle.rotation.z += dt * rotSpeed;
    }
  }

  private updateLimbsAndProps(
    dt: number,
    elapsed: number,
    isWorking: boolean,
    isThinking: boolean,
    isWaiting: boolean,
    isDone: boolean,
    isListening: boolean,
    voiceLevel: number,
    isRelaxing: boolean,
    floatY: number,
    isDancing: boolean,
    waveProgress: number,
    celebrateEnv: number,
    surpriseProgress: number
  ): void {
    // Articulación natural en el pivote del hombro
    const { leftArmPivot, rightArmPivot } = this.bodyParts;
    if (leftArmPivot && rightArmPivot) {
      const restZ = this.bodyParts.anchors.armAnchors.restAngleZ;
      let targetLeftZ = -restZ;
      let targetRightZ = restZ;
      let targetLeftX = 0;
      let targetRightX = 0;

      if (celebrateEnv > 0.01) {
        // Ambos brazos arriba en "V" alegre al festejar
        targetLeftZ = -restZ - celebrateEnv * 2.05;
        targetRightZ = restZ + celebrateEnv * 2.05;
        targetLeftX = -celebrateEnv * 0.25;
        targetRightX = -celebrateEnv * 0.25;
      } else if (surpriseProgress > 0) {
        // Brazos se abren brevemente por sorpresa
        const env = Math.sin(surpriseProgress * Math.PI);
        targetLeftZ = -restZ - env * 0.85;
        targetRightZ = restZ + env * 0.85;
        targetLeftX = -env * 0.2;
        targetRightX = -env * 0.2;
      } else if (waveProgress > 0) {
        // Saludo cordial levantando el brazo derecho desde el hombro
        const env = Math.sin(waveProgress * Math.PI);
        const wag = Math.sin(waveProgress * Math.PI * 6) * 0.34 * env;
        targetRightZ = restZ + env * 2.1 + wag;
        targetRightX = -env * 0.22;
        targetLeftZ = -restZ - env * 0.12;
      } else if (isListening) {
        // Postura atenta con suave reacción al volumen de voz
        const pulse = voiceLevel * 0.28;
        targetLeftZ = -restZ - 0.16 - pulse;
        targetRightZ = restZ + 0.16 + pulse;
        targetLeftX = -0.22 - voiceLevel * 0.15;
        targetRightX = -0.22 - voiceLevel * 0.15;
      } else if (isDancing) {
        const beat = elapsed * 6.8 + this.phaseOffset;
        targetLeftZ = -restZ - 0.85 - Math.sin(beat) * 0.72;
        targetRightZ = restZ + 0.85 + Math.sin(beat + Math.PI * 0.65) * 0.72;
        targetLeftX = Math.cos(beat) * 0.28;
        targetRightX = -Math.cos(beat) * 0.28;
      } else if (isWorking) {
        const workBeat = elapsed * 8.2 + this.phaseOffset;
        targetLeftZ = -restZ - 0.24 - Math.sin(workBeat) * 0.22;
        targetRightZ = restZ + 0.24 + Math.cos(workBeat) * 0.22;
        targetLeftX = -0.35 + Math.sin(workBeat) * 0.18;
        targetRightX = -0.35 + Math.cos(workBeat) * 0.18;
      } else if (isThinking) {
        // Postura reflexiva: brazo derecho ligeramente al frente/arriba
        const sway = Math.sin(elapsed * 1.8 + this.phaseOffset) * 0.08;
        targetLeftZ = -restZ - 0.08 + sway * 0.5;
        targetRightZ = restZ + 0.52 + sway;
        targetLeftX = -0.1;
        targetRightX = -0.62 + sway * 0.4;
      } else if (isRelaxing) {
        const slowBreath = Math.sin(elapsed * 1.1 + this.phaseOffset) * 0.03;
        targetLeftZ = -restZ * 0.75 - slowBreath;
        targetRightZ = restZ * 0.75 + slowBreath;
        targetLeftX = 0.08;
        targetRightX = 0.08;
      } else {
        const idleBreath = Math.sin(elapsed * 2.1 + this.phaseOffset) * 0.055;
        targetLeftZ = -restZ - idleBreath;
        targetRightZ = restZ + idleBreath;
      }

      leftArmPivot.rotation.z = THREE.MathUtils.lerp(leftArmPivot.rotation.z, targetLeftZ, dt * 14);
      rightArmPivot.rotation.z = THREE.MathUtils.lerp(rightArmPivot.rotation.z, targetRightZ, dt * 14);
      leftArmPivot.rotation.x = THREE.MathUtils.lerp(leftArmPivot.rotation.x, targetLeftX, dt * 14);
      rightArmPivot.rotation.x = THREE.MathUtils.lerp(rightArmPivot.rotation.x, targetRightX, dt * 14);
    }

    // Balanceo orgánico sutil para Antenita Retro y Brote / Hojita
    if (this.accessoryParts.swayTarget) {
      const swaySpeed = isDancing ? 6.8 : isListening ? 4.2 : isWorking ? 5.2 : isThinking ? 1.8 : isRelaxing ? 1.0 : 2.3;
      const swayAmp = isDancing ? 0.22 : isListening ? 0.08 + voiceLevel * 0.16 : isWorking ? 0.14 : isRelaxing ? 0.035 : 0.065;
      const targetSwayZ = Math.sin(elapsed * swaySpeed + this.phaseOffset) * swayAmp;
      const targetSwayX = Math.cos(elapsed * swaySpeed * 0.7 + this.phaseOffset) * swayAmp * 0.5;
      this.accessoryParts.swayTarget.rotation.z = THREE.MathUtils.lerp(
        this.accessoryParts.swayTarget.rotation.z,
        targetSwayZ,
        dt * 10
      );
      this.accessoryParts.swayTarget.rotation.x = THREE.MathUtils.lerp(
        this.accessoryParts.swayTarget.rotation.x,
        targetSwayX,
        dt * 10
      );
    }

    // Halo reactivo de escucha atenta
    this.listeningBlend = THREE.MathUtils.lerp(
      this.listeningBlend,
      isListening ? 1 : 0,
      Math.min(1, dt * 10)
    );
    if (this.listeningBlend > 0.01) {
      this.listeningHaloMesh.visible = true;
      this.listeningOuterHaloMesh.visible = true;
      const pulse = 1 + 0.045 * Math.sin(elapsed * 4.2) + voiceLevel * 0.22;
      const outerPulse = 1 + 0.06 * Math.sin(elapsed * 3.1 + 1.2) + voiceLevel * 0.34;
      this.listeningHaloMesh.scale.setScalar(pulse * (0.9 + this.listeningBlend * 0.1));
      this.listeningOuterHaloMesh.scale.setScalar(outerPulse * (0.9 + this.listeningBlend * 0.1));
      this.listeningHaloMesh.position.y = floatY + 0.04;
      this.listeningOuterHaloMesh.position.y = floatY + 0.04;
      this.listeningHaloMat.opacity = this.listeningBlend * (0.26 + voiceLevel * 0.42);
      this.listeningOuterHaloMat.opacity = this.listeningBlend * (0.14 + voiceLevel * 0.28);
    } else {
      this.listeningHaloMesh.visible = false;
      this.listeningOuterHaloMesh.visible = false;
      this.listeningHaloMat.opacity = 0;
      this.listeningOuterHaloMat.opacity = 0;
    }

    // Pulso emisivo de detalles técnicos
    if (isListening) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity =
        1.05 + 0.25 * Math.sin(elapsed * 4.5) + voiceLevel * 1.15;
    } else if (isWaiting) {
      this.palette.emissiveCore.emissive.set('#F59E0B');
      this.palette.emissiveCore.emissiveIntensity = 0.85 + 0.5 * Math.sin(elapsed * 5.0);
    } else if (isWorking) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity =
        1.3 + 0.4 * Math.sin(elapsed * 6.5 + this.phaseOffset);
    } else if (isThinking) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity =
        0.95 + 0.35 * Math.sin(elapsed * 2.8 + this.phaseOffset);
    } else if (isDone) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity = 1.1;
    } else if (isRelaxing) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity =
        0.3 + 0.1 * Math.sin(elapsed * 1.1 + this.phaseOffset);
    } else {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity = 0.65;
    }

    // Sombra radial suave (si está habilitada en la vista actual)
    if (this.shadowParts) {
      const shadowScale = THREE.MathUtils.clamp(1.04 - floatY * 0.42, 0.72, 1.06);
      this.shadowParts.shadowMesh.scale.setScalar(shadowScale);
      const dynamicOpacity = THREE.MathUtils.clamp(
        this.shadowBaseOpacity * (1.06 - floatY * 0.55),
        0.1,
        0.24
      );
      this.shadowParts.shadowMaterial.opacity = dynamicOpacity;
      if (this.contactShadowGroup && this.contactShadowGroup.parent !== this.root) {
        this.contactShadowGroup.position.x = this.root.position.x;
        this.contactShadowGroup.position.z = this.root.position.z;
      }
    }
  }

  private updateCelebrationParticles(progress: number): void {
    const fade = Math.sin(progress * Math.PI);
    this.celebrationParticles.forEach((mesh, idx) => {
      mesh.visible = true;
      const angle = (idx / this.celebrationParticles.length) * Math.PI * 2 + progress * 1.6;
      const radius = 0.55 + progress * 0.65;
      mesh.position.set(
        Math.cos(angle) * radius,
        0.55 + progress * 0.75 + (idx % 2) * 0.12,
        Math.sin(angle) * radius * 0.6
      );
      mesh.rotation.x += 0.08;
      mesh.rotation.y += 0.11;
      mesh.scale.setScalar(0.65 + fade * 0.6);
      (mesh.material as THREE.MeshBasicMaterial).opacity = fade * 0.92;
    });
  }

  private hideCelebrationParticles(): void {
    for (const mesh of this.celebrationParticles) {
      if (mesh.visible) {
        mesh.visible = false;
      }
    }
  }

  public dispose(): void {
    const uniqueGeos = new Set<THREE.BufferGeometry>();
    const uniqueMats = new Set<THREE.Material>();

    const collectFrom = (container: THREE.Object3D | null) => {
      if (!container) return;
      container.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj !== this.hitMesh && obj.geometry) {
            uniqueGeos.add(obj.geometry);
          }
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => uniqueMats.add(m));
          } else if (obj.material) {
            uniqueMats.add(obj.material);
          }
        }
      });
    };

    collectFrom(this.root);
    if (this.contactShadowGroup && this.contactShadowGroup.parent !== this.root) {
      collectFrom(this.contactShadowGroup);
    }

    uniqueGeos.forEach((g) => g.dispose());
    uniqueMats.forEach((m) => m.dispose());
    disposeMaterialPalette(this.palette);
  }
}
