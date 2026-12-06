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
  buildFloatingProp,
  buildToyAccessory,
  buildToyBody,
  buildToyFace,
  type BuiltAccessoryParts,
  type BuiltBodyParts,
  type BuiltContactShadowParts,
  type BuiltFaceParts,
  type BuiltPropParts,
} from './botParts';
import { hashBotSlug, resolveBotRecipe, type BotToyRecipe } from './botRecipes';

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
  private readonly propParts: BuiltPropParts;
  private readonly shadowParts: BuiltContactShadowParts | null;
  private readonly shadowBaseOpacity: number;
  private readonly celebrationGroup: THREE.Group;
  private readonly celebrationParticles: THREE.Mesh[];

  private readonly phaseOffset: number;
  private blinkTimer: number;
  private prevState: BotState;
  private lastSyncedColorHex: string;
  private doneCelebrationTimer = 0;
  private curiousReactionTimer = 0;
  private waveReactionTimer = 0;
  private hoverJumpTimer = 0;
  private wasHovered = false;
  private propOrbitAngle: number;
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
      floatingProp: info.status.floatingProp,
    });
    this.lastSyncedColorHex = (info.status.color || '').toUpperCase();
    this.baseEmissiveColor = new THREE.Color(this.recipe.emissiveColor);

    const hash = hashBotSlug(info.slug);
    this.phaseOffset = (hash % 628) / 100;
    this.propOrbitAngle = ((hash >>> 4) % 628) / 100;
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
      isPorcelain: this.recipe.bodyType === 'androidChubby',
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

    // 3. Prop flotante lateral cercano y armónico
    this.propParts = buildFloatingProp(
      this.recipe.floatingProp,
      this.palette,
      this.bodyParts.anchors
    );
    this.root.add(this.propParts.orbitPivot);

    // 4. Partículas de celebración al terminar o festejar
    this.celebrationGroup = new THREE.Group();
    this.celebrationParticles = buildCelebrationParticles(this.recipe);
    this.celebrationParticles.forEach((p) => this.celebrationGroup.add(p));
    this.root.add(this.celebrationGroup);

    // 5. Esfera invisible para selección por clic / hover (compartida, no se dispone acá)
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
        floatingProp: nextInfo.status.floatingProp,
      });
      syncPaletteDynamicColor(
        this.palette,
        updatedRecipe.primaryColor,
        this.recipe.bodyType === 'androidChubby'
      );
    }
  }

  public setShadowBaseOpacity(opacity: number): void {
    if (!this.shadowParts) return;
    (this as unknown as { shadowBaseOpacity: number }).shadowBaseOpacity = opacity;
    this.shadowParts.shadowMaterial.opacity = opacity;
  }

  public triggerReaction(kind: 'curious' | 'wave' | 'celebrate'): void {
    if (kind === 'curious') {
      this.curiousReactionTimer = 1.0;
    } else if (kind === 'wave') {
      this.waveReactionTimer = 1.0;
    } else if (kind === 'celebrate') {
      this.doneCelebrationTimer = 1.0;
    }
  }

  public update(
    dt: number,
    elapsed: number,
    pointerWorld: THREE.Vector3 | null,
    isHovered: boolean,
    isSelected: boolean,
    suppressGaze = false,
    companionOpts?: { isDancing?: boolean; lookTowardSide?: 'left' | 'right' | null }
  ): void {
    const state = this.info.status.state;
    const isActive = state === 'working' || state === 'thinking';
    const isWaiting = state === 'waiting_approval';
    const isDone = state === 'done';
    const isDancing = Boolean(companionOpts?.isDancing);
    const lookTowardSide = companionOpts?.lookTowardSide ?? null;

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
    let squashY = 1.0 + breathWave * 0.024;
    let squashXZ = 1.0 - breathWave * 0.013;
    let leanX = 0.0;
    let tiltZ = 0.0;
    let spinYaw = 0.0;

    if (isDancing) {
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
    } else if (isActive) {
      const workWave = Math.abs(Math.sin(elapsed * 5.6 + this.phaseOffset));
      floatY = 0.09 + workWave * 0.2;
      squashY = 0.96 + workWave * 0.08;
      squashXZ = 1.035 - workWave * 0.048;
      leanX = 0.1;
      tiltZ = Math.sin(elapsed * 5.6 + this.phaseOffset) * 0.06;
    } else if (isWaiting) {
      floatY = 0.07 + Math.sin(elapsed * 3.2 + this.phaseOffset) * 0.085;
      tiltZ = Math.sin(elapsed * 2.8 + this.phaseOffset) * 0.095;
    }

    if (this.hoverJumpTimer > 0) {
      this.hoverJumpTimer = Math.max(0, this.hoverJumpTimer - dt * 2.6);
      floatY += Math.sin(this.hoverJumpTimer * Math.PI) * 0.17;
    }
    if (isHovered && !suppressGaze && !isDancing) {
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

    let waveProgress = 0;
    if (this.waveReactionTimer > 0) {
      this.waveReactionTimer = Math.max(0, this.waveReactionTimer - dt * 0.85);
      waveProgress = 1.0 - this.waveReactionTimer;
      const env = Math.sin(waveProgress * Math.PI);
      floatY += env * 0.15;
      tiltZ += env * 0.18;
      leanX += env * 0.1;
      spinYaw += Math.sin(waveProgress * Math.PI * 2) * 0.15;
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
    this.characterRig.scale.set(
      THREE.MathUtils.lerp(this.characterRig.scale.x, squashXZ * scaleBoost, dt * 11),
      THREE.MathUtils.lerp(this.characterRig.scale.y, squashY * scaleBoost, dt * 11),
      THREE.MathUtils.lerp(this.characterRig.scale.z, squashXZ * scaleBoost, dt * 11)
    );

    // Oscilación orgánica sutil del faldón en Fantasmita al flotar
    if (this.bodyParts.ghostSkirtMesh) {
      this.bodyParts.ghostSkirtMesh.rotation.y =
        Math.sin(elapsed * 2.5 + this.phaseOffset) * 0.055;
    }

    // --- 2. Seguimiento suave del puntero ---
    let targetYaw = 0;
    let targetPitch = 0;
    let pupilOffsetX = 0;
    let pupilOffsetY = 0;

    if (pointerWorld && !suppressGaze) {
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
      dt * 7.5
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
    this.updateFaceAnimation(dt, elapsed, isActive, isDone || isDancing || waveProgress > 0);

    // --- 4. Articulación de hombros, accesorios y prop flotante ---
    this.updateLimbsAndProps(
      dt,
      elapsed,
      isActive,
      isWaiting,
      isDone,
      floatY,
      isDancing,
      waveProgress,
      celebrateEnv
    );
  }

  private updateFaceAnimation(
    dt: number,
    elapsed: number,
    isActive: boolean,
    isHappyState: boolean
  ): void {
    if (
      this.faceParts.ledNormalGroup &&
      this.faceParts.ledBarsGroup &&
      this.faceParts.ledHappyGroup
    ) {
      this.faceParts.ledNormalGroup.visible = !isActive && !isHappyState;
      this.faceParts.ledBarsGroup.visible = isActive;
      this.faceParts.ledHappyGroup.visible = isHappyState && !isActive;

      if (isActive) {
        this.faceParts.ledBarsGroup.children.forEach((bar, idx) => {
          bar.scale.y = 0.45 + 0.85 * Math.abs(Math.sin(elapsed * 8.5 + idx * 1.1));
        });
      }
    }

    const isCuriousFast = this.recipe.faceStyle === 'curiousBento';
    this.blinkTimer -= dt;
    let targetEyeScaleY = 1.0;
    if (this.blinkTimer <= 0) {
      if (this.blinkTimer > -0.1) {
        targetEyeScaleY = 0.1;
      } else {
        this.blinkTimer = isCuriousFast
          ? 1.4 + Math.random() * 2.4
          : 2.5 + Math.random() * 4.0;
      }
    }

    for (const eye of this.faceParts.blinkTargets) {
      eye.scale.y = THREE.MathUtils.lerp(eye.scale.y, targetEyeScaleY, dt * 28);
    }

    if (this.faceParts.leftBrow && this.faceParts.rightBrow) {
      const focusTilt = isActive ? 0.22 : isHappyState ? -0.1 : 0.07;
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
      const rotSpeed = isActive ? 4.2 : 0.9;
      this.faceParts.scannerReticle.rotation.z += dt * rotSpeed;
    }
  }

  private updateLimbsAndProps(
    dt: number,
    elapsed: number,
    isActive: boolean,
    isWaiting: boolean,
    isDone: boolean,
    floatY: number,
    isDancing: boolean,
    waveProgress: number,
    celebrateEnv: number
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
      } else if (waveProgress > 0) {
        // Saludo cordial levantando el brazo derecho desde el hombro
        const env = Math.sin(waveProgress * Math.PI);
        const wag = Math.sin(waveProgress * Math.PI * 6) * 0.34 * env;
        targetRightZ = restZ + env * 2.1 + wag;
        targetRightX = -env * 0.22;
        targetLeftZ = -restZ - env * 0.12;
      } else if (isDancing) {
        const beat = elapsed * 6.8 + this.phaseOffset;
        targetLeftZ = -restZ - 0.85 - Math.sin(beat) * 0.72;
        targetRightZ = restZ + 0.85 + Math.sin(beat + Math.PI * 0.65) * 0.72;
        targetLeftX = Math.cos(beat) * 0.28;
        targetRightX = -Math.cos(beat) * 0.28;
      } else if (isActive) {
        const workBeat = elapsed * 8.2 + this.phaseOffset;
        targetLeftZ = -restZ - 0.24 - Math.sin(workBeat) * 0.22;
        targetRightZ = restZ + 0.24 + Math.cos(workBeat) * 0.22;
        targetLeftX = -0.35 + Math.sin(workBeat) * 0.18;
        targetRightX = -0.35 + Math.cos(workBeat) * 0.18;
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

    if (this.accessoryParts.orbitRingA && this.accessoryParts.orbitRingB) {
      const ringSpeed = isDancing ? 3.4 : isActive ? 2.6 : 0.65;
      this.accessoryParts.orbitRingA.rotation.z += dt * ringSpeed;
      this.accessoryParts.orbitRingB.rotation.z -= dt * ringSpeed * 0.82;
    }

    if (this.accessoryParts.hingedLid) {
      const targetOpen =
        waveProgress > 0
          ? -0.42 * Math.sin(waveProgress * Math.PI)
          : isDancing
            ? -0.2 - Math.abs(Math.sin(elapsed * 6.8 + this.phaseOffset)) * 0.22
            : isActive
              ? -0.32 - Math.abs(Math.sin(elapsed * 5.0)) * 0.12
              : -0.02;
      this.accessoryParts.hingedLid.rotation.x = THREE.MathUtils.lerp(
        this.accessoryParts.hingedLid.rotation.x,
        targetOpen,
        dt * 10
      );
    }

    if (this.accessoryParts.floatingHalo) {
      this.accessoryParts.floatingHalo.rotation.z +=
        dt * (isDancing ? 4.2 : isActive ? 3.0 : 0.78);
    }

    // Oscilación orbital armónica del prop lateral
    const orbitSpeed = isDancing ? 2.2 : isActive ? 1.45 : 0.34;
    this.propOrbitAngle += dt * orbitSpeed;
    const swayYaw = Math.sin(this.propOrbitAngle) * (isDancing ? 0.45 : isActive ? 0.34 : 0.16);
    this.propParts.orbitPivot.rotation.y = swayYaw;
    this.propParts.orbitPivot.position.y =
      Math.sin(elapsed * (isDancing ? 6.8 : 2.5) + this.phaseOffset) * (isDancing ? 0.12 : 0.06) +
      floatY * 0.45;

    if (this.propParts.chartBars.length > 0) {
      this.propParts.chartBars.forEach((bar, idx) => {
        const baseH = 0.095 + idx * 0.058;
        const animH = isActive
          ? 0.08 + 0.16 * Math.abs(Math.sin(elapsed * 6.2 + idx * 1.15))
          : baseH + 0.018 * Math.sin(elapsed * 2.2 + idx);
        bar.scale.y = THREE.MathUtils.lerp(bar.scale.y, animH, dt * 12);
      });
    }

    if (this.propParts.spinningCoin) {
      const coinSpeed = isActive ? 6.2 : 1.25;
      this.propParts.spinningCoin.rotation.y += dt * coinSpeed;
      if (this.recipe.floatingProp === 'sparkStarTrail') {
        this.propParts.spinningCoin.rotation.z += dt * (isActive ? 3.0 : 0.75);
      }
    }

    if (this.propParts.trailParticles.length > 0) {
      this.propParts.trailParticles.forEach((p, idx) => {
        const pulse = isActive
          ? 0.65 + 0.5 * Math.abs(Math.sin(elapsed * 7.5 - idx * 0.9))
          : 0.48;
        p.scale.setScalar((1 - idx * 0.2) * pulse);
        p.position.y = Math.sin(elapsed * 5.2 + idx * 1.3) * (isActive ? 0.09 : 0.035);
      });
    }

    if (this.propParts.sortedCubes.length > 0) {
      this.propParts.sortedCubes.forEach((cube, idx) => {
        cube.rotation.y += dt * (isActive ? 3.2 : 0.85);
        cube.rotation.x = Math.sin(elapsed * 3.0 + idx) * 0.2;
        const stepOffset = isActive ? Math.sin(elapsed * 6.0 + idx * 1.2) * 0.05 : 0;
        cube.position.y = (idx - 1) * 0.2 + stepOffset;
      });
    }

    // Pulso emisivo de detalles técnicos
    if (isWaiting) {
      this.palette.emissiveCore.emissive.set('#F59E0B');
      this.palette.emissiveCore.emissiveIntensity = 0.85 + 0.5 * Math.sin(elapsed * 5.0);
    } else if (isActive) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity =
        1.3 + 0.4 * Math.sin(elapsed * 6.5 + this.phaseOffset);
    } else if (isDone) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity = 1.1;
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
