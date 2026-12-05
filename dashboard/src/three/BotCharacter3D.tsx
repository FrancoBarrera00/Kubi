import * as THREE from 'three';
import type { BotInfo, BotState } from '../types';
import {
  applyVinylColor,
  createPaletteForRecipe,
  disposeMaterialPalette,
  type BotMaterialPalette,
} from './botMaterials';
import { getReadableAccentColor, isDarkColor } from '../utils/colorContrast';
import {
  buildCelebrationParticles,
  buildFloatingProp,
  buildPedestal,
  buildToyAccessory,
  buildToyBody,
  buildToyFace,
  type BuiltAccessoryParts,
  type BuiltBodyParts,
  type BuiltFaceParts,
  type BuiltPedestalParts,
  type BuiltPropParts,
} from './botParts';
import { hashBotSlug, resolveBotRecipe, type BotToyRecipe } from './botRecipes';

const STATE_HALO_COLORS: Record<BotState, string> = {
  idle: '#64748B',
  thinking: '#38BDF8',
  working: '#A855F7',
  waiting_approval: '#F59E0B',
  done: '#10B981',
};

/**
 * Designer Toy 3D individual controller (60 FPS).
 * Combines multi-piece PBR vinyl/metal/glass anatomy, unique facial rig,
 * floating orbital prop, subtle ground pedestal, mouse gaze inertia, and state choreographies.
 */
export class BotCharacter3D {
  public readonly slug: string;
  public info: BotInfo;
  public readonly recipe: BotToyRecipe;
  public readonly root: THREE.Group;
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
  private readonly pedestalParts: BuiltPedestalParts;
  private readonly celebrationGroup: THREE.Group;
  private readonly celebrationParticles: THREE.Mesh[];

  private readonly phaseOffset: number;
  private blinkTimer: number;
  private prevState: BotState;
  private doneCelebrationTimer = 0;
  private curiousReactionTimer = 0;
  private waveReactionTimer = 0;
  private hoverJumpTimer = 0;
  private wasHovered = false;
  private propOrbitAngle: number;
  private baseEmissiveColor: THREE.Color;

  constructor(info: BotInfo, sharedHitGeo: THREE.BufferGeometry) {
    this.slug = info.slug;
    this.info = info;
    this.recipe = resolveBotRecipe(info.slug, info.status.color, {
      bodyType: info.status.bodyType,
      faceStyle: info.status.faceStyle,
      headAccessory: info.status.headAccessory,
      floatingProp: info.status.floatingProp,
    });
    this.baseEmissiveColor = new THREE.Color(this.recipe.emissiveColor);

    const hash = hashBotSlug(info.slug);
    this.phaseOffset = ((hash % 628) / 100);
    this.propOrbitAngle = ((hash >>> 4) % 628) / 100;
    this.blinkTimer = 1.6 + ((hash % 30) / 10);
    this.prevState = info.status.state;
    if (info.status.state === 'done') {
      this.doneCelebrationTimer = 0.85;
    }

    this.palette = createPaletteForRecipe({
      primaryColor: this.recipe.primaryColor,
      secondaryColor: this.recipe.secondaryColor,
      metalColor: this.recipe.metalColor,
      accentMetalColor: this.recipe.accentMetalColor,
      glassTint: this.recipe.glassTint,
      emissiveColor: this.recipe.emissiveColor,
    });

    this.root = new THREE.Group();

    // 1. Pedestal fijo abajo (no rebota con el personaje)
    this.pedestalParts = buildPedestal(this.palette);
    this.root.add(this.pedestalParts.group);

    // 2. Rig animado flotante del personaje
    this.characterRig = new THREE.Group();
    this.root.add(this.characterRig);

    this.bodyParts = buildToyBody(this.recipe.bodyType, this.palette);
    this.characterRig.add(this.bodyParts.group);

    this.faceParts = buildToyFace(
      this.recipe.faceStyle,
      this.palette,
      this.bodyParts.faceY,
      this.bodyParts.faceZ
    );
    this.characterRig.add(this.faceParts.group);

    this.accessoryParts = buildToyAccessory(
      this.recipe.headAccessory,
      this.palette,
      this.bodyParts.headTopY,
      this.bodyParts.faceZ
    );
    this.characterRig.add(this.accessoryParts.group);

    // 3. Prop flotante orbital independiente alrededor del personaje
    this.propParts = buildFloatingProp(this.recipe.floatingProp, this.palette);
    this.root.add(this.propParts.orbitPivot);

    // 4. Partículas sutiles de celebración (4–5 chispas al pasar a done)
    this.celebrationGroup = new THREE.Group();
    this.celebrationParticles = buildCelebrationParticles(this.recipe);
    this.celebrationParticles.forEach((p) => this.celebrationGroup.add(p));
    this.root.add(this.celebrationGroup);

    // 5. Esfera invisible para selección por clic / hover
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

    // Si es un bot dinámico nuevo y cambió su color en status.json, refrescar vinilo primario
    if (!this.recipe.isPreset && /^#[0-9A-Fa-f]{6}$/.test(nextInfo.status.color)) {
      applyVinylColor(this.palette.primaryVinyl, nextInfo.status.color);
    }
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

    // Disparo de micro-salto curioso al entrar en hover
    if (isHovered && !this.wasHovered) {
      this.hoverJumpTimer = 1.0;
    }
    this.wasHovered = isHovered;

    // Lerp de posición en grilla
    this.root.position.lerp(this.targetPosition, Math.min(1, dt * 6.5));

    // --- 1. Squash & Stretch + Flotación con desfase individual ---
    const breathPhase = elapsed * this.recipe.breathSpeed + this.phaseOffset;
    const breathWave = Math.sin(breathPhase);

    let floatY = 0.06 + breathWave * 0.065;
    let grooveX = 0.0;
    // Conservación sutil de volumen (2.5% stretch vertical <-> -1.4% compresión XZ)
    let squashY = 1.0 + breathWave * 0.025;
    let squashXZ = 1.0 - breathWave * 0.014;
    let leanX = 0.0;
    let tiltZ = 0.0;
    let spinYaw = 0.0;

    if (isDancing) {
      const beat = elapsed * 6.8 + this.phaseOffset;
      const bounce = Math.abs(Math.sin(beat));
      const sway = Math.sin(beat * 0.5);
      floatY = 0.08 + bounce * 0.24;
      grooveX = sway * 0.11;
      squashY = 0.92 + bounce * 0.14;
      squashXZ = 1.055 - bounce * 0.08;
      tiltZ = sway * 0.19;
      spinYaw += sway * 0.36;
      leanX = Math.sin(beat) * 0.075;
    } else if (isActive) {
      const workWave = Math.abs(Math.sin(elapsed * 5.6 + this.phaseOffset));
      floatY = 0.1 + workWave * 0.22;
      squashY = 0.96 + workWave * 0.085;
      squashXZ = 1.035 - workWave * 0.05;
      leanX = 0.11;
      tiltZ = Math.sin(elapsed * 5.6 + this.phaseOffset) * 0.065;
    } else if (isWaiting) {
      floatY = 0.08 + Math.sin(elapsed * 3.2 + this.phaseOffset) * 0.09;
      tiltZ = Math.sin(elapsed * 2.8 + this.phaseOffset) * 0.1;
    }

    // Salto curioso en hover
    if (this.hoverJumpTimer > 0) {
      this.hoverJumpTimer = Math.max(0, this.hoverJumpTimer - dt * 2.6);
      floatY += Math.sin(this.hoverJumpTimer * Math.PI) * 0.18;
    }
    if (isHovered && !suppressGaze && !isDancing) {
      tiltZ += 0.11;
    }

    // Reacción atenta al recibir un mensaje del usuario (gira hacia el chat si está al costado)
    if (this.curiousReactionTimer > 0) {
      this.curiousReactionTimer = Math.max(0, this.curiousReactionTimer - dt * 1.45);
      const wave = Math.sin(this.curiousReactionTimer * Math.PI);
      floatY += wave * 0.22;
      tiltZ += wave * 0.14;
      leanX += wave * 0.12;
      squashY += wave * 0.055;
      squashXZ -= wave * 0.028;
      if (lookTowardSide === 'left') {
        spinYaw += wave * 0.48;
      } else if (lookTowardSide === 'right') {
        spinYaw -= wave * 0.48;
      }
    }

    // Saludo cordial (inclinación simpática + brazo saludando)
    let waveProgress = 0;
    if (this.waveReactionTimer > 0) {
      this.waveReactionTimer = Math.max(0, this.waveReactionTimer - dt * 0.85);
      waveProgress = 1.0 - this.waveReactionTimer;
      const env = Math.sin(waveProgress * Math.PI);
      floatY += env * 0.16;
      tiltZ += env * 0.21;
      leanX += env * 0.11;
      spinYaw += Math.sin(waveProgress * Math.PI * 2) * 0.16;
    }

    // Festejo alegre 360° + micro-estallido de confeti
    if (this.doneCelebrationTimer > 0) {
      this.doneCelebrationTimer = Math.max(0, this.doneCelebrationTimer - dt * 0.85);
      const t = 1.0 - this.doneCelebrationTimer;
      const smooth = t * t * (3 - 2 * t);
      floatY += Math.sin(t * Math.PI) * 0.38;
      squashY += Math.sin(t * Math.PI) * 0.08;
      squashXZ -= Math.sin(t * Math.PI) * 0.04;
      spinYaw += smooth * Math.PI * 2;
      this.updateCelebrationParticles(t);
    } else {
      this.hideCelebrationParticles();
    }

    const scaleBoost = isHovered ? 1.065 : isSelected ? 1.03 : 1.0;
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

    // --- 2. Seguimiento natural del mouse con inercia suave (damping) ---
    let targetYaw = 0;
    let targetPitch = 0;
    let pupilOffsetX = 0;
    let pupilOffsetY = 0;

    if (pointerWorld && !suppressGaze) {
      const dx = pointerWorld.x - this.root.position.x;
      const dy = pointerWorld.y - this.root.position.y;
      targetYaw = THREE.MathUtils.clamp(dx * 0.115, -0.44, 0.44);
      targetPitch = THREE.MathUtils.clamp(-dy * 0.085, -0.24, 0.24);
      pupilOffsetX = THREE.MathUtils.clamp(dx * 0.012, -0.036, 0.036);
      pupilOffsetY = THREE.MathUtils.clamp(dy * 0.01, -0.026, 0.026);
    }

    // Al festejar 360°, aplicar el giro completo directo para no quedarse atrapado en lerp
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

    // --- 4. Manitos, accesorios articulados y prop flotante ---
    this.updateLimbsAndProps(
      dt,
      elapsed,
      isActive,
      isWaiting,
      isDone,
      floatY,
      isDancing,
      waveProgress
    );
  }

  private updateFaceAnimation(
    dt: number,
    elapsed: number,
    isActive: boolean,
    isDone: boolean
  ): void {
    // Visor LED del Asistente Personal (barras al pensar, ^ ^ al terminar, cápsulas en reposo)
    if (
      this.faceParts.ledNormalGroup &&
      this.faceParts.ledBarsGroup &&
      this.faceParts.ledHappyGroup
    ) {
      this.faceParts.ledNormalGroup.visible = !isActive && !isDone;
      this.faceParts.ledBarsGroup.visible = isActive;
      this.faceParts.ledHappyGroup.visible = isDone && !isActive;

      if (isActive) {
        this.faceParts.ledBarsGroup.children.forEach((bar, idx) => {
          bar.scale.y = 0.45 + 0.85 * Math.abs(Math.sin(elapsed * 8.5 + idx * 1.1));
        });
      }
    }

    // Parpadeo natural (más rápido y curioso en Organizador de Descargas)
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

    // Cejas articuladas (José inclina cejas al calcular; otros expresan foco)
    if (this.faceParts.leftBrow && this.faceParts.rightBrow) {
      const focusTilt = isActive ? 0.24 : isDone ? -0.12 : 0.08;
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

    // Monóculo escáner del Investigador GrokAR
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
    isDancing = false,
    waveProgress = 0
  ): void {
    // Manitos flotantes
    if (this.bodyParts.leftHand && this.bodyParts.rightHand) {
      if (waveProgress > 0) {
        const env = Math.sin(waveProgress * Math.PI);
        const wag = Math.sin(waveProgress * Math.PI * 6);
        this.bodyParts.rightHand.position.y = -0.14 + env * 0.42 + wag * 0.08 * env;
        this.bodyParts.leftHand.position.y = -0.14 + Math.sin(elapsed * 3.0) * 0.04;
      } else if (isDancing) {
        const beat = elapsed * 6.8 + this.phaseOffset;
        this.bodyParts.leftHand.position.y = -0.06 + Math.sin(beat) * 0.22;
        this.bodyParts.rightHand.position.y = -0.06 + Math.sin(beat + Math.PI) * 0.22;
      } else {
        const handSpeed = isActive ? 8.0 : 2.2;
        const handAmp = isActive ? 0.12 : 0.035;
        this.bodyParts.leftHand.position.y =
          -0.14 + Math.sin(elapsed * handSpeed + this.phaseOffset) * handAmp;
        this.bodyParts.rightHand.position.y =
          -0.14 + Math.cos(elapsed * handSpeed + this.phaseOffset) * handAmp;
      }
    }

    // Anillos atómicos del Investigador
    if (this.accessoryParts.orbitRingA && this.accessoryParts.orbitRingB) {
      const ringSpeed = isDancing ? 3.4 : isActive ? 2.6 : 0.65;
      this.accessoryParts.orbitRingA.rotation.z += dt * ringSpeed;
      this.accessoryParts.orbitRingB.rotation.z -= dt * ringSpeed * 0.82;
    }

    // Tapita superior articulada del Organizador de Descargas
    if (this.accessoryParts.hingedLid) {
      const targetOpen =
        waveProgress > 0
          ? -0.45 * Math.sin(waveProgress * Math.PI)
          : isDancing
            ? -0.22 - Math.abs(Math.sin(elapsed * 6.8 + this.phaseOffset)) * 0.24
            : isActive
              ? -0.34 - Math.abs(Math.sin(elapsed * 5.0)) * 0.12
              : -0.03;
      this.accessoryParts.hingedLid.rotation.x = THREE.MathUtils.lerp(
        this.accessoryParts.hingedLid.rotation.x,
        targetOpen,
        dt * 10
      );
    }

    // Halo / brújula superior
    if (this.accessoryParts.floatingHalo) {
      this.accessoryParts.floatingHalo.rotation.z +=
        dt * (isDancing ? 4.4 : isActive ? 3.2 : 0.8);
    }

    // Órbita suave del prop flotante (acelera al pensar/trabajar o bailar)
    const orbitSpeed = isDancing ? 2.4 : isActive ? 1.55 : 0.36;
    this.propOrbitAngle += dt * orbitSpeed;
    // Oscilación orbital controlada al costado/frente para que siempre sea bien visible
    const swayYaw = Math.sin(this.propOrbitAngle) * (isDancing ? 0.62 : isActive ? 0.48 : 0.22);
    this.propParts.orbitPivot.rotation.y = swayYaw;
    this.propParts.orbitPivot.position.y =
      Math.sin(elapsed * (isDancing ? 6.8 : 2.7) + this.phaseOffset) * (isDancing ? 0.15 : 0.08) +
      floatY * 0.45;

    // Animación específica de cada prop
    if (this.propParts.chartBars.length > 0) {
      this.propParts.chartBars.forEach((bar, idx) => {
        const baseH = 0.1 + idx * 0.065;
        const animH = isActive
          ? 0.08 + 0.18 * Math.abs(Math.sin(elapsed * 6.2 + idx * 1.15))
          : baseH + 0.02 * Math.sin(elapsed * 2.2 + idx);
        bar.scale.y = THREE.MathUtils.lerp(bar.scale.y, animH, dt * 12);
      });
    }

    if (this.propParts.spinningCoin) {
      const coinSpeed = isActive ? 6.8 : 1.35;
      this.propParts.spinningCoin.rotation.y += dt * coinSpeed;
      if (this.recipe.floatingProp === 'sparkStarTrail') {
        this.propParts.spinningCoin.rotation.z += dt * (isActive ? 3.2 : 0.8);
      }
    }

    if (this.propParts.trailParticles.length > 0) {
      this.propParts.trailParticles.forEach((p, idx) => {
        const pulse = isActive
          ? 0.65 + 0.55 * Math.abs(Math.sin(elapsed * 7.5 - idx * 0.9))
          : 0.45;
        p.scale.setScalar((1 - idx * 0.18) * pulse);
        p.position.y = Math.sin(elapsed * 5.2 + idx * 1.3) * (isActive ? 0.11 : 0.04);
      });
    }

    if (this.propParts.sortedCubes.length > 0) {
      this.propParts.sortedCubes.forEach((cube, idx) => {
        cube.rotation.y += dt * (isActive ? 3.5 : 0.9);
        cube.rotation.x = Math.sin(elapsed * 3.0 + idx) * 0.22;
        const stepOffset = isActive ? Math.sin(elapsed * 6.0 + idx * 1.2) * 0.06 : 0;
        cube.position.y = (idx - 1) * 0.23 + stepOffset;
      });
    }

    // Intensidad emisiva de los micro-detalles PBR
    if (isWaiting) {
      this.palette.emissiveCore.emissive.set('#F59E0B');
      this.palette.emissiveCore.emissiveIntensity = 0.85 + 0.55 * Math.sin(elapsed * 5.0);
    } else if (isActive) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity =
        1.35 + 0.42 * Math.sin(elapsed * 6.5 + this.phaseOffset);
    } else if (isDone) {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity = 1.15;
    } else {
      this.palette.emissiveCore.emissive.copy(this.baseEmissiveColor);
      this.palette.emissiveCore.emissiveIntensity = 0.62;
    }

    // Halo del pedestal y sombra de contacto reactiva a la altura
    const idleBaseHex = !this.recipe.isPreset && /^#[0-9A-Fa-f]{6}$/.test(this.info.status.color)
      ? this.info.status.color
      : this.recipe.primaryColor;
    const readableIdleHalo = isDarkColor(idleBaseHex)
      ? getReadableAccentColor(idleBaseHex).activeBar
      : idleBaseHex;
    const haloHex =
      this.info.status.state === 'idle'
        ? readableIdleHalo
        : STATE_HALO_COLORS[this.info.status.state];
    this.palette.pedestalHalo.color.set(haloHex);

    const haloTargetOpacity = isActive
      ? 0.48 + 0.24 * Math.sin(elapsed * 5.5)
      : isWaiting
        ? 0.45 + 0.25 * Math.sin(elapsed * 4.5)
        : isDone
          ? this.doneCelebrationTimer > 0
            ? 0.82
            : 0.36
          : 0.18;
    this.palette.pedestalHalo.opacity = THREE.MathUtils.lerp(
      this.palette.pedestalHalo.opacity,
      haloTargetOpacity,
      dt * 10
    );

    const shadowScale = THREE.MathUtils.clamp(1.06 - floatY * 0.45, 0.72, 1.08);
    this.pedestalParts.shadowMesh.scale.setScalar(shadowScale);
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
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else if (obj.material) {
          obj.material.dispose();
        }
      }
    });
    disposeMaterialPalette(this.palette);
  }
}
