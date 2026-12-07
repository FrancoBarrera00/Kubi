import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SILHOUETTE_ANCHORS, type SilhouetteAnchors, type ToyArmStyle } from './botAnchors';
import type { BotMaterialPalette } from './botMaterials';
import {
  createEmissiveCoreMaterial,
  createSatinMetalMaterial,
  createVinylMaterial,
} from './botMaterials';
import type {
  BotToyRecipe,
  ToyBodyType,
  ToyFaceStyle,
  ToyHeadAccessory,
} from './botRecipes';

export interface BuiltBodyParts {
  group: THREE.Group;
  anchors: SilhouetteAnchors;
  leftArmPivot: THREE.Group | null;
  rightArmPivot: THREE.Group | null;
}

export interface BuiltFaceParts {
  group: THREE.Group;
  pupilsGroup: THREE.Group;
  blinkTargets: THREE.Object3D[];
  leftBrow: THREE.Object3D | null;
  rightBrow: THREE.Object3D | null;
  ledNormalGroup: THREE.Group | null;
  ledBarsGroup: THREE.Group | null;
  ledHappyGroup: THREE.Group | null;
  scannerReticle: THREE.Object3D | null;
}

export interface BuiltAccessoryParts {
  group: THREE.Group;
  swayTarget: THREE.Object3D | null;
}

export interface BuiltContactShadowParts {
  group: THREE.Group;
  shadowMesh: THREE.Mesh;
  shadowMaterial: THREE.MeshBasicMaterial;
}

let sharedSoftShadowTex: THREE.CanvasTexture | null = null;

/**
 * Shared singleton procedural Gaussian-like radial shadow texture (zero hard rim, zero ring).
 * Excluded from per-bot texture disposal so switching silhouettes/colors allocates 0 textures.
 */
export function getSharedContactShadowTexture(): THREE.CanvasTexture {
  if (sharedSoftShadowTex) return sharedSoftShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(6, 10, 20, 0.92)');
    grad.addColorStop(0.38, 'rgba(6, 10, 20, 0.48)');
    grad.addColorStop(0.72, 'rgba(6, 10, 20, 0.12)');
    grad.addColorStop(1, 'rgba(6, 10, 20, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  sharedSoftShadowTex = new THREE.CanvasTexture(canvas);
  sharedSoftShadowTex.colorSpace = THREE.SRGBColorSpace;
  sharedSoftShadowTex.needsUpdate = true;
  return sharedSoftShadowTex;
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  const radius = Math.min(r, hw, hh);

  shape.moveTo(-hw + radius, -hh);
  shape.lineTo(hw - radius, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + radius);
  shape.lineTo(hw, hh - radius);
  shape.quadraticCurveTo(hw, hh, hw - radius, hh);
  shape.lineTo(-hw + radius, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - radius);
  shape.lineTo(-hw, -hh + radius);
  shape.quadraticCurveTo(-hw, -hh, -hw + radius, -hh);
  shape.closePath();
  return shape;
}

/**
 * Wraps facial elements smoothly around curved silhouettes (owlCapsule, kuboAstro)
 * while keeping them crisp and planar on flat-faceted silhouettes.
 */
function placeOnCurvedSurface(
  obj: THREE.Object3D,
  x: number,
  y: number,
  zOffset: number,
  surfaceRadiusX: number
): void {
  if (surfaceRadiusX >= 1.95) {
    obj.position.set(x, y, zOffset);
    return;
  }
  const safeR = Math.max(0.54, surfaceRadiusX);
  const dropZ = -(x * x) / (2 * safeR);
  const yaw = Math.asin(THREE.MathUtils.clamp(x / safeR, -0.62, 0.62)) * 0.72;
  obj.position.set(x, y, zOffset + dropZ);
  obj.rotation.y += yaw;
}

/**
 * Deforms a centered mesh along Z so flat extrusions (like ledVisor or front patches) hug curved bodies.
 */
function bendGeometryAlongX(
  geo: THREE.BufferGeometry,
  surfaceRadiusX: number,
  strength = 1.0
): void {
  const safeR = Math.max(0.55, surfaceRadiusX);
  if (safeR > 1.9) return;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const vx = pos.getX(i);
    const vz = pos.getZ(i);
    const drop = -((vx * vx) / (2 * safeR)) * strength;
    pos.setZ(i, vz + drop);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Builds anatomical shoulder-mounted arm pairs (left & right pivots) tailored to each silhouette.
 */
function buildSilhouetteArms(
  anchors: SilhouetteAnchors,
  palette: BotMaterialPalette
): { leftArmPivot: THREE.Group; rightArmPivot: THREE.Group } {
  const { x, y, z, restAngleZ, style, scale } = anchors.armAnchors;

  const createSingleArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * x, y, z);
    pivot.rotation.z = side * restAngleZ;

    if (style === 'owlWing') {
      // Plump curved mini-wing nestled flush against the owl's shoulder
      const wingGeo = new THREE.CapsuleGeometry(0.082 * scale, 0.24 * scale, 10, 18);
      wingGeo.scale(0.68, 1.0, 1.22);
      wingGeo.translate(side * 0.028, -0.13 * scale, 0);
      const wingMesh = new THREE.Mesh(wingGeo, palette.primaryVinyl);

      const tipGeo = new THREE.SphereGeometry(0.056 * scale, 12, 10);
      tipGeo.scale(0.62, 1.15, 1.1);
      const tipMesh = new THREE.Mesh(tipGeo, palette.secondaryVinyl);
      tipMesh.position.set(side * 0.032, -0.24 * scale, -0.01);
      pivot.add(wingMesh, tipMesh);
    } else if (style === 'tuckedNub') {
      const nubGeo = new THREE.CapsuleGeometry(0.072 * scale, 0.085 * scale, 10, 16);
      nubGeo.scale(0.88, 1.0, 0.96);
      nubGeo.translate(side * 0.032, -0.055 * scale, 0.01);
      const nubMesh = new THREE.Mesh(nubGeo, palette.primaryVinyl);
      pivot.add(nubMesh);
    } else if (style === 'retroClamp') {
      // Compact rounded vintage robot arm with brushed metallic shoulder cap
      const jointGeo = new THREE.SphereGeometry(0.068 * scale, 14, 12);
      const joint = new THREE.Mesh(jointGeo, palette.satinMetal);
      joint.position.set(side * 0.015, 0, 0);

      const armGeo = new THREE.CapsuleGeometry(0.072 * scale, 0.14 * scale, 10, 16);
      armGeo.translate(side * 0.04, -0.11 * scale, 0.015);
      const arm = new THREE.Mesh(armGeo, palette.secondaryVinyl);
      pivot.add(joint, arm);
    } else {
      // Standard chubby Designer Toy curved capsule arm rooted seamlessly at the shoulder
      const armGeo = new THREE.CapsuleGeometry(0.082 * scale, 0.16 * scale, 10, 18);
      armGeo.scale(0.92, 1.0, 0.95);
      armGeo.translate(side * 0.036, -0.105 * scale, 0.012);
      const armMesh = new THREE.Mesh(armGeo, palette.primaryVinyl);
      pivot.add(armMesh);
    }

    return pivot;
  };

  return {
    leftArmPivot: createSingleArm(-1),
    rightArmPivot: createSingleArm(1),
  };
}

// ============================================================================
// 1. CUERPOS ESCULPIDOS — FAMILIA COHERENTE DE 7 SILUETAS KUBO / DESIGNER BOT
// ============================================================================
export function buildToyBody(
  bodyType: ToyBodyType,
  palette: BotMaterialPalette
): BuiltBodyParts {
  const group = new THREE.Group();
  const anchors = SILHOUETTE_ANCHORS[bodyType] ?? SILHOUETTE_ANCHORS.organicCube;

  switch (bodyType) {
    case 'organicCube': {
      // 1. Cubo Orgánico: esquinas generosamente biseladas, ligero estrechamiento superior y pancita suave
      const bodyGeo = new RoundedBoxGeometry(1.12, 1.08, 0.96, 8, 0.28);
      const pos = bodyGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 1) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const ny = (vy + 0.54) / 1.08;
        const taper = 1.032 - ny * 0.068;
        const radial = Math.min(1, Math.hypot(vx / 0.56, (vy + 0.06) / 0.54));
        const frontPuff = Math.cos(radial * Math.PI * 0.5) * 0.036;
        pos.setXYZ(
          i,
          vx * taper,
          vy,
          vz * taper + (vz > 0 ? frontPuff : -frontPuff * 0.3)
        );
      }
      bodyGeo.computeVertexNormals();
      group.add(new THREE.Mesh(bodyGeo, palette.primaryVinyl));

      // Pancita frontal suave integrada en tono más cálido/claro
      const bellyGeo = new RoundedBoxGeometry(0.66, 0.3, 0.08, 5, 0.04);
      bendGeometryAlongX(bellyGeo, 1.5, 1.0);
      const bellyMesh = new THREE.Mesh(bellyGeo, palette.softAccentVinyl);
      bellyMesh.position.set(0, -0.24, 0.485);
      group.add(bellyMesh);
      break;
    }

    case 'retroRobot': {
      // 2. Robot Retro: carcasa monitor/TV vintage con marco biselado, rejillas laterales y base estable
      const housingGeo = new RoundedBoxGeometry(1.18, 0.9, 0.86, 8, 0.17);
      const hPos = housingGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < hPos.count; i += 1) {
        let vx = hPos.getX(i);
        let vy = hPos.getY(i);
        const vz = hPos.getZ(i);
        if (vz < 0) {
          const backT = -vz / 0.43;
          vx *= 1 - backT * 0.11;
          vy *= 1 - backT * 0.08;
        }
        hPos.setXYZ(i, vx, vy, vz);
      }
      housingGeo.computeVertexNormals();
      const housingMesh = new THREE.Mesh(housingGeo, palette.primaryVinyl);
      housingMesh.position.set(0, 0.11, 0);
      group.add(housingMesh);

      // Marco frontal biselado tipo pantalla CRT
      const bezelGeo = new RoundedBoxGeometry(0.98, 0.66, 0.05, 6, 0.11);
      const bezelMesh = new THREE.Mesh(bezelGeo, palette.softAccentVinyl);
      bezelMesh.position.set(0, 0.13, 0.415);
      group.add(bezelMesh);

      // Detalles vintage discretos en el mentón inferior (perilla + LED de encendido)
      const dialKnob = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.04, 0.028, 18),
        palette.satinMetal
      );
      dialKnob.rotation.x = Math.PI / 2;
      dialKnob.position.set(0.36, -0.24, 0.435);

      const powerPill = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.015, 0.045, 6, 10),
        palette.emissiveCore
      );
      powerPill.rotation.z = Math.PI / 2;
      powerPill.position.set(-0.35, -0.24, 0.435);
      group.add(dialKnob, powerPill);

      // Rejillas laterales discretas (3 ranuras por lado)
      const ventGeo = new THREE.CapsuleGeometry(0.012, 0.18, 6, 10);
      ventGeo.rotateX(Math.PI / 2);
      for (const side of [-1, 1] as const) {
        for (let vIdx = -1; vIdx <= 1; vIdx += 1) {
          const vent = new THREE.Mesh(ventGeo, palette.secondaryVinyl);
          vent.position.set(side * 0.585, 0.18 + vIdx * 0.055, -0.04);
          group.add(vent);
        }
      }

      // Cuello corto y base pedestal vintage estable debajo
      const standNeck = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.28, 0.1, 22),
        palette.satinMetal
      );
      standNeck.position.set(0, -0.36, -0.02);

      const standBase = new THREE.Mesh(
        new RoundedBoxGeometry(0.76, 0.18, 0.58, 6, 0.075),
        palette.secondaryVinyl
      );
      standBase.position.set(0, -0.47, 0);
      group.add(standNeck, standBase);
      break;
    }

    case 'bentoFolder': {
      // 3. Cajita Bento: bordes muy redondeados, tapa superior biselada y banda elástica inferior limpia
      const lowerBoxGeo = new RoundedBoxGeometry(1.24, 0.68, 0.86, 8, 0.19);
      const lowerBox = new THREE.Mesh(lowerBoxGeo, palette.primaryVinyl);
      lowerBox.position.set(0, -0.14, 0);
      group.add(lowerBox);

      const gasketGeo = new RoundedBoxGeometry(1.21, 0.045, 0.83, 6, 0.02);
      const gasket = new THREE.Mesh(gasketGeo, palette.secondaryVinyl);
      gasket.position.set(0, 0.2, 0);
      group.add(gasket);

      const upperLidGeo = new RoundedBoxGeometry(1.26, 0.29, 0.88, 8, 0.13);
      const upperLid = new THREE.Mesh(upperLidGeo, palette.softAccentVinyl);
      upperLid.position.set(0, 0.34, 0);
      group.add(upperLid);

      const strapGeo = new RoundedBoxGeometry(1.265, 0.075, 0.885, 6, 0.032);
      const strap = new THREE.Mesh(strapGeo, palette.secondaryVinyl);
      strap.position.set(0, -0.33, 0);

      const claspGeo = new RoundedBoxGeometry(0.18, 0.095, 0.036, 4, 0.018);
      const clasp = new THREE.Mesh(claspGeo, palette.satinMetal);
      clasp.position.set(0, -0.33, 0.442);
      group.add(strap, clasp);
      break;
    }

    case 'owlCapsule': {
      // 4. Búho-Cápsula: cápsula continua sin corte horizontal duro + pecho ovalado suave + orejitas fundidas
      const pts: THREE.Vector2[] = [];
      const segs = 36;
      for (let i = 0; i <= segs; i += 1) {
        const t = i / segs;
        const u = 2 * t - 1;
        const y = 0.015 + u * 0.635;
        const baseCircle = Math.sqrt(Math.max(0, 1 - u * u));
        const r = 0.585 * baseCircle * (1 - 0.075 * u);
        pts.push(new THREE.Vector2(Math.max(0.0005, r), y));
      }
      const bodyGeo = new THREE.LatheGeometry(pts, 40);
      const bodyMesh = new THREE.Mesh(bodyGeo, palette.primaryVinyl);
      bodyMesh.scale.set(1.0, 1.0, 0.89);
      group.add(bodyMesh);

      const chestGeo = new THREE.SphereGeometry(0.41, 28, 22);
      chestGeo.scale(0.92, 0.88, 0.35);
      const chestMesh = new THREE.Mesh(chestGeo, palette.softAccentVinyl);
      chestMesh.position.set(0, -0.2, 0.39);
      group.add(chestMesh);

      const earPts: THREE.Vector2[] = [];
      for (let i = 0; i <= 14; i += 1) {
        const t = i / 14;
        const y = t * 0.28;
        const r = 0.145 * Math.pow(Math.cos(t * Math.PI * 0.5), 0.78);
        earPts.push(new THREE.Vector2(Math.max(0.001, r), y));
      }
      const earGeo = new THREE.LatheGeometry(earPts, 24);
      earGeo.scale(1.0, 1.0, 0.76);

      const innerEarGeo = new THREE.SphereGeometry(0.075, 14, 12);
      innerEarGeo.scale(0.75, 1.25, 0.32);

      for (const side of [-1, 1] as const) {
        const earGroup = new THREE.Group();
        earGroup.position.set(side * 0.34, 0.52, 0.02);
        earGroup.rotation.set(0.05, 0, side * -0.38);
        const earMesh = new THREE.Mesh(earGeo, palette.primaryVinyl);
        const innerPatch = new THREE.Mesh(innerEarGeo, palette.softAccentVinyl);
        innerPatch.position.set(0, 0.1, 0.068);
        earGroup.add(earMesh, innerPatch);
        group.add(earGroup);
      }

      const footGeo = new THREE.SphereGeometry(0.078, 14, 12);
      footGeo.scale(1.15, 0.62, 1.3);
      const footL = new THREE.Mesh(footGeo, palette.softAccentVinyl);
      footL.position.set(-0.19, -0.585, 0.16);
      const footR = new THREE.Mesh(footGeo, palette.softAccentVinyl);
      footR.position.set(0.19, -0.585, 0.16);
      group.add(footL, footR);
      break;
    }

    case 'miniCrt': {
      // 5. Mini Monitor CRT: compu/monitor retro redondeado con marco frontal biselado suave y base integrada
      const monitorGeo = new RoundedBoxGeometry(1.16, 0.86, 0.88, 10, 0.22);
      const mPos = monitorGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < mPos.count; i += 1) {
        let vx = mPos.getX(i);
        let vy = mPos.getY(i);
        const vz = mPos.getZ(i);
        // Leve afinamiento trasero clásico de compu retro (Macintosh/CRT adorable)
        if (vz < -0.05) {
          const backT = (-0.05 - vz) / 0.39;
          vx *= 1 - backT * 0.14;
          vy *= 1 - backT * 0.12;
        }
        mPos.setXYZ(i, vx, vy, vz);
      }
      monitorGeo.computeVertexNormals();
      const monitorMesh = new THREE.Mesh(monitorGeo, palette.primaryVinyl);
      monitorMesh.position.set(0, 0.1, 0);
      group.add(monitorMesh);

      // Marco frontal biselado suave (pantalla limpia)
      const frameGeo = new RoundedBoxGeometry(0.94, 0.62, 0.055, 6, 0.13);
      const frameMesh = new THREE.Mesh(frameGeo, palette.softAccentVinyl);
      frameMesh.position.set(0, 0.12, 0.422);
      group.add(frameMesh);

      // Base integrada continua con ranura de disquete + botoncito luminoso
      const baseGeo = new RoundedBoxGeometry(0.96, 0.24, 0.72, 8, 0.1);
      const baseMesh = new THREE.Mesh(baseGeo, palette.secondaryVinyl);
      baseMesh.position.set(0, -0.39, 0.04);
      group.add(baseMesh);

      const floppySlot = new THREE.Mesh(
        new RoundedBoxGeometry(0.32, 0.028, 0.03, 3, 0.012),
        palette.satinMetal
      );
      floppySlot.position.set(0.18, -0.38, 0.395);

      const ledDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.026, 12, 12),
        palette.emissiveCore
      );
      ledDot.position.set(-0.28, -0.38, 0.395);
      group.add(floppySlot, ledDot);
      break;
    }

    case 'kuboAstro': {
      // 6. Kubo Astro: cilindro-cápsula minimalista de bordes muy redondeados estilo companion bot limpio
      const capsuleGeo = new THREE.CapsuleGeometry(0.51, 0.34, 14, 34);
      capsuleGeo.scale(1.0, 1.0, 0.92);
      const bodyMesh = new THREE.Mesh(capsuleGeo, palette.primaryVinyl);
      bodyMesh.position.set(0, -0.02, 0);
      group.add(bodyMesh);

      // Banda minimalista limpia en la cintura estilo companion bot
      const beltRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.495, 0.026, 14, 42),
        palette.secondaryVinyl
      );
      beltRing.rotation.x = Math.PI / 2;
      beltRing.scale.set(1.0, 0.92, 1.0);
      beltRing.position.set(0, -0.2, 0);
      group.add(beltRing);

      // Panel frontal suave inferior en tono armónico
      const chestPadGeo = new THREE.SphereGeometry(0.3, 24, 18);
      chestPadGeo.scale(1.0, 0.62, 0.24);
      const chestPad = new THREE.Mesh(chestPadGeo, palette.softAccentVinyl);
      chestPad.position.set(0, -0.36, 0.415);
      group.add(chestPad);

      // Nodos laterales discretos al ras
      const earDotGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.036, 20);
      earDotGeo.rotateZ(Math.PI / 2);
      for (const side of [-1, 1] as const) {
        const earDot = new THREE.Mesh(earDotGeo, palette.satinMetal);
        earDot.position.set(side * 0.505, 0.14, 0);
        group.add(earDot);
      }
      break;
    }

    case 'kuboBoom':
    default: {
      // 7. Kubo Boom: bloque vertical estilizado de esquinas biseladas con detalles geométricos sutiles en costados
      const blockGeo = new RoundedBoxGeometry(0.96, 1.24, 0.84, 8, 0.19);
      const blockMesh = new THREE.Mesh(blockGeo, palette.primaryVinyl);
      group.add(blockMesh);

      // Panel inferior geométrico suave (efecto boombox / designer block limpio)
      const lowerPlateGeo = new RoundedBoxGeometry(0.72, 0.34, 0.045, 6, 0.08);
      const lowerPlate = new THREE.Mesh(lowerPlateGeo, palette.softAccentVinyl);
      lowerPlate.position.set(0, -0.32, 0.412);
      group.add(lowerPlate);

      // Dos micro-barritas limpias en el panel inferior
      const barGeo = new THREE.CapsuleGeometry(0.014, 0.16, 6, 10);
      barGeo.rotateZ(Math.PI / 2);
      for (const dy of [-0.28, -0.36]) {
        const bar = new THREE.Mesh(barGeo, palette.secondaryVinyl);
        bar.position.set(0, dy, 0.436);
        group.add(bar);
      }

      // Detalles geométricos sutiles en los costados (placas biseladas + aro minimalista)
      const sidePadGeo = new RoundedBoxGeometry(0.04, 0.44, 0.38, 5, 0.05);
      const sideRingGeo = new THREE.TorusGeometry(0.11, 0.018, 12, 26);
      sideRingGeo.rotateY(Math.PI / 2);
      for (const side of [-1, 1] as const) {
        const sidePad = new THREE.Mesh(sidePadGeo, palette.secondaryVinyl);
        sidePad.position.set(side * 0.478, -0.02, 0);
        const sideRing = new THREE.Mesh(sideRingGeo, palette.satinMetal);
        sideRing.position.set(side * 0.498, 0.12, 0);
        group.add(sidePad, sideRing);
      }
      break;
    }
  }

  // Brazos anatómicos proporcionados montados en los pivotes de hombro reales
  const { leftArmPivot, rightArmPivot } = buildSilhouetteArms(anchors, palette);
  group.add(leftArmPivot, rightArmPivot);

  group.scale.setScalar(anchors.scaleFactor);

  return {
    group,
    anchors,
    leftArmPivot,
    rightArmPivot,
  };
}

// ============================================================================
// 2. CARAS Y EXPRESIONES (8 ESTILOS — VISOR LED CALIBRADO SIN HUNDIRSE)
// ============================================================================
export function buildToyFace(
  faceStyle: ToyFaceStyle,
  palette: BotMaterialPalette,
  anchors: SilhouetteAnchors
): BuiltFaceParts {
  const { y, z, tiltX, scale, surfaceRadiusX } = anchors.faceAnchor;

  const group = new THREE.Group();
  group.position.set(0, y, z);
  group.rotation.x = tiltX;
  group.scale.setScalar(scale);

  const pupilsGroup = new THREE.Group();
  group.add(pupilsGroup);

  const blinkTargets: THREE.Object3D[] = [];
  let leftBrow: THREE.Object3D | null = null;
  let rightBrow: THREE.Object3D | null = null;
  let ledNormalGroup: THREE.Group | null = null;
  let ledBarsGroup: THREE.Group | null = null;
  let ledHappyGroup: THREE.Group | null = null;
  let scannerReticle: THREE.Object3D | null = null;

  switch (faceStyle) {
    case 'owlAnalytical': {
      // Analíticos con Cejas: ojos resina + cejas articuladas + lentes redondos metálicos + piquito sutil
      const eyeGeo = new THREE.CapsuleGeometry(0.055, 0.082, 8, 16);
      eyeGeo.scale(1.0, 1.0, 0.5);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.2, 0, 0.018, surfaceRadiusX);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.2, 0, 0.018, surfaceRadiusX);

      const glintGeo = new THREE.SphereGeometry(0.022, 10, 10);
      for (const eye of [leftEye, rightEye]) {
        const glint = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        glint.position.set(0.02, 0.034, 0.034);
        eye.add(glint);
      }

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);

      const browGeo = new THREE.CapsuleGeometry(0.021, 0.15, 6, 12);
      browGeo.rotateZ(Math.PI / 2);
      leftBrow = new THREE.Mesh(browGeo, palette.secondaryVinyl);
      placeOnCurvedSurface(leftBrow, -0.205, 0.165, 0.04, surfaceRadiusX);
      leftBrow.rotation.z = -0.12;

      rightBrow = new THREE.Mesh(browGeo, palette.secondaryVinyl);
      placeOnCurvedSurface(rightBrow, 0.205, 0.165, 0.04, surfaceRadiusX);
      rightBrow.rotation.z = 0.12;
      group.add(leftBrow, rightBrow);

      const beakGeo = new THREE.ConeGeometry(0.052, 0.1, 16);
      beakGeo.rotateX(Math.PI * 0.85);
      const beak = new THREE.Mesh(beakGeo, palette.satinMetal);
      beak.position.set(0, -0.115, 0.05);
      group.add(beak);

      const specsGroup = new THREE.Group();
      const rimGeo = new THREE.TorusGeometry(0.16, 0.017, 14, 36);
      const lensGeo = new THREE.CircleGeometry(0.15, 28);

      for (const side of [-1, 1] as const) {
        const frameWrap = new THREE.Group();
        const rim = new THREE.Mesh(rimGeo, palette.satinMetal);
        const lens = new THREE.Mesh(lensGeo, palette.frostedGlass);
        lens.position.z = 0.003;
        frameWrap.add(rim, lens);
        placeOnCurvedSurface(frameWrap, side * 0.2, 0, 0.054, surfaceRadiusX);
        specsGroup.add(frameWrap);
      }

      const bridge = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.014, 10, 20, Math.PI),
        palette.satinMetal
      );
      bridge.position.set(0, 0.02, 0.056);
      specsGroup.add(bridge);
      group.add(specsGroup);
      break;
    }

    case 'ledVisor': {
      // Visor LED: placa negra cristalina adelantada y curvada con precisión para no hundirse en ninguna silueta
      const bendStrength = surfaceRadiusX > 1.9 ? 0 : surfaceRadiusX > 1.2 ? 0.65 : 0.82;
      const visorBaseZ = 0.036;

      const visorShape = createRoundedRectShape(0.74, 0.36, 0.155);
      const visorGeo = new THREE.ExtrudeGeometry(visorShape, {
        depth: 0.036,
        bevelEnabled: true,
        bevelSegments: 8,
        bevelSize: 0.022,
        bevelThickness: 0.024,
        curveSegments: 20,
      });
      visorGeo.center();
      if (bendStrength > 0) {
        bendGeometryAlongX(visorGeo, surfaceRadiusX, bendStrength);
      }
      const visorMesh = new THREE.Mesh(visorGeo, palette.darkVisorGlass);
      visorMesh.position.set(0, 0, visorBaseZ);
      group.add(visorMesh);

      const bezelShape = createRoundedRectShape(0.79, 0.41, 0.175);
      const holePath = createRoundedRectShape(0.73, 0.35, 0.148);
      bezelShape.holes.push(holePath);
      const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
        depth: 0.026,
        bevelEnabled: true,
        bevelSize: 0.008,
        bevelThickness: 0.008,
        bevelSegments: 4,
        curveSegments: 20,
      });
      bezelGeo.center();
      if (bendStrength > 0) {
        bendGeometryAlongX(bezelGeo, surfaceRadiusX, bendStrength);
      }
      const bezelMesh = new THREE.Mesh(bezelGeo, palette.satinMetal);
      bezelMesh.position.set(0, 0, visorBaseZ + 0.004);
      group.add(bezelMesh);

      // Ojos LED claramente por delante del cristal del visor (sin z-fighting ni recorte)
      const ledZ = visorBaseZ + 0.052;
      const placeLed = (obj: THREE.Object3D, lx: number, ly: number) => {
        if (bendStrength > 0) {
          const safeR = Math.max(0.55, surfaceRadiusX);
          const dropZ = -((lx * lx) / (2 * safeR)) * bendStrength;
          const yaw = Math.asin(THREE.MathUtils.clamp(lx / safeR, -0.58, 0.58)) * 0.68;
          obj.position.set(lx, ly, ledZ + dropZ);
          obj.rotation.y += yaw;
        } else {
          obj.position.set(lx, ly, ledZ);
        }
      };

      ledNormalGroup = new THREE.Group();
      const ledPillGeo = new THREE.CapsuleGeometry(0.044, 0.098, 8, 16);
      ledPillGeo.scale(1, 1, 0.34);
      const ledL = new THREE.Mesh(ledPillGeo, palette.emissiveCore);
      placeLed(ledL, -0.175, 0);
      const ledR = new THREE.Mesh(ledPillGeo, palette.emissiveCore);
      placeLed(ledR, 0.175, 0);
      ledNormalGroup.add(ledL, ledR);
      blinkTargets.push(ledL, ledR);
      pupilsGroup.add(ledNormalGroup);

      ledBarsGroup = new THREE.Group();
      const barGeo = new THREE.BoxGeometry(0.032, 0.128, 0.018);
      for (const side of [-0.175, 0.175]) {
        for (let b = -1; b <= 1; b += 1) {
          const bar = new THREE.Mesh(barGeo, palette.emissiveCore);
          placeLed(bar, side + b * 0.048, 0);
          ledBarsGroup.add(bar);
        }
      }
      ledBarsGroup.visible = false;
      pupilsGroup.add(ledBarsGroup);

      ledHappyGroup = new THREE.Group();
      const happyArcGeo = new THREE.TorusGeometry(0.074, 0.021, 10, 24, Math.PI * 0.85);
      for (const side of [-0.175, 0.175]) {
        const happy = new THREE.Mesh(happyArcGeo, palette.emissiveCore);
        happy.rotation.z = Math.PI * 0.075;
        placeLed(happy, side, -0.02);
        ledHappyGroup.add(happy);
      }
      ledHappyGroup.visible = false;
      pupilsGroup.add(ledHappyGroup);
      break;
    }

    case 'sparkleBlush': {
      // Brillantes Expresivos: ojos grandes de resina + doble catchlight + mejillas suaves adheridas al contorno
      const bigEyeGeo = new THREE.SphereGeometry(0.112, 22, 18);
      bigEyeGeo.scale(0.94, 1.14, 0.48);

      const leftEye = new THREE.Mesh(bigEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.2, 0.02, 0.018, surfaceRadiusX);
      const rightEye = new THREE.Mesh(bigEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.2, 0.02, 0.018, surfaceRadiusX);

      const mainSparkleGeo = new THREE.SphereGeometry(0.036, 12, 12);
      const subSparkleGeo = new THREE.SphereGeometry(0.018, 8, 8);
      for (const eye of [leftEye, rightEye]) {
        const s1 = new THREE.Mesh(mainSparkleGeo, palette.eyeHighlight);
        s1.position.set(0.032, 0.044, 0.05);
        const s2 = new THREE.Mesh(subSparkleGeo, palette.eyeHighlight);
        s2.position.set(-0.03, -0.034, 0.048);
        eye.add(s1, s2);
      }

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);

      const blushGeo = new THREE.SphereGeometry(0.072, 14, 12);
      blushGeo.scale(1.3, 0.7, 0.22);
      const blushL = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushL, -0.32, -0.11, 0.01, surfaceRadiusX);
      const blushR = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushR, 0.32, -0.11, 0.01, surfaceRadiusX);
      group.add(blushL, blushR);

      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.014, 8, 20, Math.PI * 0.85),
        palette.eyeDark
      );
      smile.rotation.z = Math.PI + Math.PI * 0.075;
      smile.position.set(0, -0.088, 0.03);
      group.add(smile);
      break;
    }

    case 'scannerMonocle': {
      // Monóculo Escáner: 1 ojo luminoso + monóculo óptico envuelto limpiamente sobre el pómulo derecho
      const leftEyeGeo = new THREE.CapsuleGeometry(0.05, 0.088, 8, 16);
      leftEyeGeo.scale(1, 1, 0.44);
      const leftEyeMat = createEmissiveCoreMaterial('#E9D5FF', 0.9);
      const leftEye = new THREE.Mesh(leftEyeGeo, leftEyeMat);
      placeOnCurvedSurface(leftEye, -0.185, 0, 0.018, surfaceRadiusX);
      pupilsGroup.add(leftEye);
      blinkTargets.push(leftEye);

      const browGeo = new THREE.CapsuleGeometry(0.018, 0.13, 6, 10);
      browGeo.rotateZ(Math.PI / 2);
      leftBrow = new THREE.Mesh(browGeo, palette.satinMetal);
      placeOnCurvedSurface(leftBrow, -0.185, 0.13, 0.03, surfaceRadiusX);
      leftBrow.rotation.z = -0.18;
      group.add(leftBrow);

      const monocleGroup = new THREE.Group();
      const outerRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.158, 0.026, 16, 36),
        palette.accentMetal
      );
      const sideLug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, 0.06, 12),
        palette.satinMetal
      );
      sideLug.rotation.z = Math.PI / 2;
      sideLug.position.set(0.17, 0.025, 0);

      const scannerLens = new THREE.Mesh(
        new THREE.CircleGeometry(0.142, 28),
        palette.frostedGlass
      );
      scannerLens.position.z = 0.004;

      const reticleGroup = new THREE.Group();
      const innerRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.078, 0.013, 10, 28, Math.PI * 1.45),
        palette.emissiveCore
      );
      const centerDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.032, 12, 12),
        palette.emissiveCore
      );
      reticleGroup.add(innerRing, centerDot);
      reticleGroup.position.z = 0.012;
      scannerReticle = reticleGroup;

      monocleGroup.add(outerRing, sideLug, scannerLens, reticleGroup);
      placeOnCurvedSurface(monocleGroup, 0.185, 0.01, 0.04, surfaceRadiusX);
      group.add(monocleGroup);
      break;
    }

    case 'minimalDots': {
      // Minimalista | | : dos cápsulas de resina brillante al ras
      const pillGeo = new THREE.CapsuleGeometry(0.044, 0.135, 10, 16);
      pillGeo.scale(1, 1, 0.48);

      const leftEye = new THREE.Mesh(pillGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.185, 0.02, 0.02, surfaceRadiusX);
      const rightEye = new THREE.Mesh(pillGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.185, 0.02, 0.02, surfaceRadiusX);

      const glintGeo = new THREE.SphereGeometry(0.018, 8, 8);
      for (const eye of [leftEye, rightEye]) {
        const g = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        g.position.set(0.014, 0.048, 0.022);
        eye.add(g);
      }

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);
      break;
    }

    case 'chillRelaxed': {
      // Chill / Relajados: ojos semi-entrecerrados con párpados redondeados suaves y media sonrisa
      const eyeGeo = new THREE.SphereGeometry(0.08, 18, 16);
      eyeGeo.scale(1.05, 0.85, 0.46);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.19, -0.01, 0.018, surfaceRadiusX);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.19, -0.01, 0.018, surfaceRadiusX);

      const glintGeo = new THREE.SphereGeometry(0.02, 8, 8);
      for (const eye of [leftEye, rightEye]) {
        const g = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        g.position.set(0.022, 0.01, 0.036);
        eye.add(g);
      }

      const lidGeo = new RoundedBoxGeometry(0.195, 0.064, 0.044, 4, 0.022);
      leftBrow = new THREE.Mesh(lidGeo, palette.softAccentVinyl);
      placeOnCurvedSurface(leftBrow, -0.19, 0.052, 0.034, surfaceRadiusX);
      rightBrow = new THREE.Mesh(lidGeo, palette.softAccentVinyl);
      placeOnCurvedSurface(rightBrow, 0.19, 0.052, 0.034, surfaceRadiusX);

      const smirk = new THREE.Mesh(
        new THREE.TorusGeometry(0.056, 0.014, 8, 18, Math.PI * 0.7),
        palette.eyeDark
      );
      smirk.rotation.z = Math.PI + 0.32;
      smirk.position.set(0.02, -0.105, 0.028);

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);
      group.add(leftBrow, rightBrow, smirk);
      break;
    }

    case 'happyArcs': {
      // Felices ^ ^ : arcos sonrientes de resina + rubor adherido al contorno
      const arcGeo = new THREE.TorusGeometry(0.088, 0.024, 10, 24, Math.PI * 0.86);
      const arcL = new THREE.Mesh(arcGeo, palette.eyeDark);
      arcL.rotation.z = Math.PI * 0.07;
      placeOnCurvedSurface(arcL, -0.19, -0.02, 0.024, surfaceRadiusX);

      const arcR = new THREE.Mesh(arcGeo, palette.eyeDark);
      arcR.rotation.z = Math.PI * 0.07;
      placeOnCurvedSurface(arcR, 0.19, -0.02, 0.024, surfaceRadiusX);

      pupilsGroup.add(arcL, arcR);
      blinkTargets.push(arcL, arcR);

      const blushGeo = new THREE.SphereGeometry(0.06, 12, 10);
      blushGeo.scale(1.3, 0.65, 0.22);
      const blushL = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushL, -0.305, -0.098, 0.012, surfaceRadiusX);
      const blushR = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushR, 0.305, -0.098, 0.012, surfaceRadiusX);

      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.014, 8, 20, Math.PI * 0.85),
        palette.eyeDark
      );
      smile.rotation.z = Math.PI + Math.PI * 0.075;
      smile.position.set(0, -0.095, 0.028);
      group.add(blushL, blushR, smile);
      break;
    }

    case 'curiousBento':
    default: {
      // Curiosos Prolijos: ojos de resina brillante + cejas pequeñas expresivas
      const neatEyeGeo = new THREE.SphereGeometry(0.068, 18, 16);
      neatEyeGeo.scale(0.92, 1.18, 0.5);

      const leftEye = new THREE.Mesh(neatEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.175, 0.02, 0.02, surfaceRadiusX);
      const rightEye = new THREE.Mesh(neatEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.175, 0.02, 0.02, surfaceRadiusX);

      const glintGeo = new THREE.SphereGeometry(0.022, 10, 10);
      for (const eye of [leftEye, rightEye]) {
        const g = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        g.position.set(0.02, 0.03, 0.033);
        eye.add(g);
      }

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);

      const tinyBrowGeo = new THREE.CapsuleGeometry(0.015, 0.072, 6, 10);
      tinyBrowGeo.rotateZ(Math.PI / 2);
      leftBrow = new THREE.Mesh(tinyBrowGeo, palette.eyeDark);
      placeOnCurvedSurface(leftBrow, -0.175, 0.132, 0.022, surfaceRadiusX);
      leftBrow.rotation.z = 0.1;

      rightBrow = new THREE.Mesh(tinyBrowGeo, palette.eyeDark);
      placeOnCurvedSurface(rightBrow, 0.175, 0.132, 0.022, surfaceRadiusX);
      rightBrow.rotation.z = -0.1;

      const neatMouth = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.013, 0.048, 6, 10),
        palette.eyeDark
      );
      neatMouth.rotation.z = Math.PI / 2;
      neatMouth.position.set(0, -0.082, 0.022);

      group.add(leftBrow, rightBrow, neatMouth);
      break;
    }
  }

  return {
    group,
    pupilsGroup,
    blinkTargets,
    leftBrow,
    rightBrow,
    ledNormalGroup,
    ledBarsGroup,
    ledHappyGroup,
    scannerReticle,
  };
}

// ============================================================================
// 3. ACCESORIOS 3D CURADOS (7 OPCIONES LIMPIAS Y COHERENTES)
// ============================================================================
export function buildToyAccessory(
  accessory: ToyHeadAccessory,
  palette: BotMaterialPalette,
  anchors: SilhouetteAnchors
): BuiltAccessoryParts {
  const group = new THREE.Group();
  let swayTarget: THREE.Object3D | null = null;

  const { topAnchor, earAnchors } = anchors;

  switch (accessory) {
    case 'none': {
      // 1. Ninguno (Limpio)
      break;
    }

    case 'streetCap': {
      // 2. Gorra Street: gorra redondeada de vinilo con visera curva apoyada prolija arriba
      const capGroup = new THREE.Group();
      capGroup.position.set(topAnchor.x, topAnchor.y - 0.04, topAnchor.z);
      capGroup.rotation.set(-0.08 + topAnchor.tiltX, 0, topAnchor.tiltZ);
      capGroup.scale.set(topAnchor.headScaleX, 1.0, topAnchor.headScaleZ);

      // Copa hemisférica mullida de vinilo
      const crownGeo = new THREE.SphereGeometry(
        0.39,
        32,
        20,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.56
      );
      crownGeo.scale(1.06, 0.72, 1.04);
      const crown = new THREE.Mesh(crownGeo, palette.secondaryVinyl);
      crown.position.y = -0.02;

      // Banda inferior sutil de terminación
      const sweatBand = new THREE.Mesh(
        new THREE.TorusGeometry(0.4, 0.028, 12, 36),
        palette.softAccentVinyl
      );
      sweatBand.rotation.x = Math.PI / 2;
      sweatBand.scale.set(1.04, 1.02, 1.0);
      sweatBand.position.y = 0.01;

      // Botoncito superior clásico de gorra
      const topButton = new THREE.Mesh(
        new THREE.SphereGeometry(0.044, 14, 12),
        palette.softAccentVinyl
      );
      topButton.scale.set(1.0, 0.58, 1.0);
      topButton.position.set(0, 0.265, 0);

      // Visera curva hacia adelante
      const brimShape = createRoundedRectShape(0.62, 0.34, 0.16);
      const brimGeo = new THREE.ExtrudeGeometry(brimShape, {
        depth: 0.036,
        bevelEnabled: true,
        bevelSize: 0.014,
        bevelThickness: 0.014,
        bevelSegments: 5,
        curveSegments: 20,
      });
      brimGeo.center();
      bendGeometryAlongX(brimGeo, 0.95, 0.55);
      const brim = new THREE.Mesh(brimGeo, palette.secondaryVinyl);
      brim.rotation.x = Math.PI / 2 + 0.14;
      brim.position.set(0, 0.02, 0.39);

      // Parche frontal minimalista sobre la gorra
      const patch = new THREE.Mesh(
        new RoundedBoxGeometry(0.14, 0.075, 0.028, 3, 0.014),
        palette.emissiveCore
      );
      patch.position.set(0, 0.115, 0.365);
      patch.rotation.x = -0.28;

      capGroup.add(crown, sweatBand, topButton, brim, patch);
      group.add(capGroup);
      break;
    }

    case 'chunkyHeadphones': {
      // 3. Auriculares Chunky: vincha gruesa y copas acolchadas abrazando los costados reales
      const hpGroup = new THREE.Group();
      const hw = earAnchors.halfWidthX;
      const ey = earAnchors.y;
      const ez = earAnchors.z;
      const topY = ey + earAnchors.archHeight + 0.04;

      const archPoints = [
        new THREE.Vector3(-hw - 0.03, ey + 0.05, ez),
        new THREE.Vector3(-hw - 0.02, ey + earAnchors.archHeight * 0.5, ez * 0.6),
        new THREE.Vector3(-hw * 0.68, ey + earAnchors.archHeight * 0.92, ez * 0.25),
        new THREE.Vector3(0, topY, ez * 0.1),
        new THREE.Vector3(hw * 0.68, ey + earAnchors.archHeight * 0.92, ez * 0.25),
        new THREE.Vector3(hw + 0.02, ey + earAnchors.archHeight * 0.5, ez * 0.6),
        new THREE.Vector3(hw + 0.03, ey + 0.05, ez),
      ];
      const archCurve = new THREE.CatmullRomCurve3(archPoints);
      const bandGeo = new THREE.TubeGeometry(archCurve, 48, 0.044, 14, false);
      hpGroup.add(new THREE.Mesh(bandGeo, palette.secondaryVinyl));

      // Almohadilla chunky superior en el centro de la diadema
      const padPoints = archPoints.slice(2, 5);
      const padCurve = new THREE.CatmullRomCurve3(padPoints);
      const padGeo = new THREE.TubeGeometry(padCurve, 24, 0.058, 14, false);
      hpGroup.add(new THREE.Mesh(padGeo, palette.softAccentVinyl));

      const buildEarCup = (dir: -1 | 1) => {
        const cup = new THREE.Group();
        cup.position.set(dir * hw, ey, ez + 0.01);
        cup.rotation.z = dir * earAnchors.cupTiltZ;

        // Almohadilla chunky mullida apoyada contra el costado
        const cushion = new THREE.Mesh(
          new THREE.TorusGeometry(0.14, 0.056, 16, 30),
          palette.secondaryVinyl
        );
        cushion.rotation.y = Math.PI / 2;
        cushion.position.x = dir * 0.036;

        // Copa exterior redondeada tipo vinilo/estudio
        const shellGeo = new THREE.SphereGeometry(0.165, 24, 18);
        shellGeo.scale(0.54, 1.0, 1.0);
        const shell = new THREE.Mesh(shellGeo, palette.accentMetal);
        shell.position.x = dir * 0.095;

        // Arito exterior luminoso sutil
        const accentRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.105, 0.015, 10, 26),
          palette.emissiveCore
        );
        accentRing.rotation.y = Math.PI / 2;
        accentRing.position.x = dir * 0.168;

        cup.add(cushion, shell, accentRing);
        return cup;
      };

      hpGroup.add(buildEarCup(-1), buildEarCup(1));
      group.add(hpGroup);
      break;
    }

    case 'miniCrown': {
      // 4. Coronita Mini: pequeña corona dorada mate inclinada suavemente de costado arriba
      const crownGroup = new THREE.Group();
      crownGroup.position.set(topAnchor.x + 0.14, topAnchor.y + 0.015, topAnchor.z + 0.03);
      crownGroup.rotation.set(0.06 + topAnchor.tiltX, -0.15, -0.22 + topAnchor.tiltZ);

      const goldMat = createSatinMetalMaterial('#F5B82E', {
        metalness: 0.52,
        roughness: 0.34,
      });
      const pearlMat = createVinylMaterial('#FEF3C7', {
        roughness: 0.36,
        clearcoat: 0.25,
      });

      // Aro base redondeado
      const baseBand = new THREE.Mesh(
        new THREE.CylinderGeometry(0.175, 0.155, 0.085, 28, 1, false),
        goldMat
      );
      baseBand.position.y = 0.04;

      const lowerRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.158, 0.022, 12, 30),
        goldMat
      );
      lowerRim.rotation.x = Math.PI / 2;
      lowerRim.position.y = 0.01;
      crownGroup.add(baseBand, lowerRim);

      // 5 puntitas redondeadas con perlitas arriba
      const pointCount = 5;
      const spikeGeo = new THREE.ConeGeometry(0.056, 0.125, 14);
      const pearlGeo = new THREE.SphereGeometry(0.024, 12, 10);
      for (let i = 0; i < pointCount; i += 1) {
        const ang = (i / pointCount) * Math.PI * 2;
        const px = Math.cos(ang) * 0.15;
        const pz = Math.sin(ang) * 0.15;

        const spike = new THREE.Mesh(spikeGeo, goldMat);
        spike.position.set(px, 0.125, pz);
        spike.rotation.z = -Math.cos(ang) * 0.14;
        spike.rotation.x = Math.sin(ang) * 0.14;

        const pearl = new THREE.Mesh(pearlGeo, pearlMat);
        pearl.position.set(px * 1.07, 0.19, pz * 1.07);

        crownGroup.add(spike, pearl);
      }

      group.add(crownGroup);
      break;
    }

    case 'beanieHat': {
      // 5. Gorrito Beanie: gorro redondeado suave con borde doblado y pompón arriba
      const beanieGroup = new THREE.Group();
      beanieGroup.position.set(topAnchor.x, topAnchor.y - 0.045, topAnchor.z - 0.01);
      beanieGroup.rotation.set(-0.08 + topAnchor.tiltX, 0, topAnchor.tiltZ);
      beanieGroup.scale.set(topAnchor.headScaleX, 1.0, topAnchor.headScaleZ);

      // Domo mullido del gorrito
      const domeGeo = new THREE.SphereGeometry(
        0.38,
        32,
        22,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.58
      );
      domeGeo.scale(1.04, 0.92, 1.02);
      const dome = new THREE.Mesh(domeGeo, palette.secondaryVinyl);
      dome.position.y = -0.01;

      // Borde doblado (cuff) grueso y suave
      const cuff = new THREE.Mesh(
        new THREE.TorusGeometry(0.375, 0.072, 16, 40),
        palette.softAccentVinyl
      );
      cuff.rotation.x = Math.PI / 2;
      cuff.scale.set(1.04, 1.02, 1.0);
      cuff.position.y = 0.035;

      // Pequeño pompón redondeado arriba
      const pom = new THREE.Mesh(
        new THREE.SphereGeometry(0.085, 18, 16),
        palette.softAccentVinyl
      );
      pom.position.set(0, 0.365, -0.01);

      beanieGroup.add(dome, cuff, pom);
      group.add(beanieGroup);
      break;
    }

    case 'retroAntenna': {
      // 6. Antenita Retro: una sola antena corta, simpática y redondeada con puntita luminosa sutil
      const antGroup = new THREE.Group();
      antGroup.position.set(topAnchor.x, topAnchor.y - 0.01, topAnchor.z);
      antGroup.rotation.set(topAnchor.tiltX, 0, topAnchor.tiltZ);

      const baseCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.115, 0.055, 22),
        palette.secondaryVinyl
      );
      baseCollar.position.y = 0.02;

      const swayPivot = new THREE.Group();
      swayPivot.position.y = 0.04;

      const stem = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.024, 0.16, 8, 16),
        palette.satinMetal
      );
      stem.position.y = 0.095;

      const ringDetail = new THREE.Mesh(
        new THREE.TorusGeometry(0.044, 0.012, 10, 22),
        palette.accentMetal
      );
      ringDetail.rotation.x = Math.PI / 2;
      ringDetail.position.y = 0.115;

      const tipBall = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 20, 18),
        palette.emissiveCore
      );
      tipBall.position.y = 0.215;

      swayPivot.add(stem, ringDetail, tipBall);
      swayTarget = swayPivot;

      antGroup.add(baseCollar, swayPivot);
      group.add(antGroup);
      break;
    }

    case 'leafSprout': {
      // 7. Brote / Hojita: pequeño brote minimalista verde con dos hojitas suaves saliendo desde arriba
      const sproutGroup = new THREE.Group();
      sproutGroup.position.set(topAnchor.x, topAnchor.y - 0.015, topAnchor.z);
      sproutGroup.rotation.set(topAnchor.tiltX, 0, topAnchor.tiltZ);

      const stemMat = createVinylMaterial('#10B981', {
        roughness: 0.44,
        clearcoat: 0.14,
      });
      const leafMat = createVinylMaterial('#34D399', {
        roughness: 0.42,
        clearcoat: 0.16,
      });

      const swayPivot = new THREE.Group();

      // Tallito suave ligeramente curvo
      const stemCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.012, 0.095, 0.006),
        new THREE.Vector3(0, 0.19, 0),
      ]);
      const stemGeo = new THREE.TubeGeometry(stemCurve, 18, 0.022, 10, false);
      const stemMesh = new THREE.Mesh(stemGeo, stemMat);

      // Dos hojitas redondeadas suaves tipo Designer Toy
      const leafGeo = new THREE.SphereGeometry(0.095, 18, 14);
      leafGeo.scale(1.48, 0.44, 0.82);

      const leftLeaf = new THREE.Mesh(leafGeo, leafMat);
      leftLeaf.position.set(-0.115, 0.215, 0.01);
      leftLeaf.rotation.set(0.18, 0.12, 0.42);

      const rightLeaf = new THREE.Mesh(leafGeo, leafMat);
      rightLeaf.position.set(0.115, 0.205, -0.01);
      rightLeaf.rotation.set(-0.14, -0.12, -0.36);

      swayPivot.add(stemMesh, leftLeaf, rightLeaf);
      swayTarget = swayPivot;

      sproutGroup.add(swayPivot);
      group.add(sproutGroup);
      break;
    }
  }

  return { group, swayTarget };
}

// ============================================================================
// 4. SOMBRA RADIAL SUAVE OPCIONAL (CERO DISCO DE CRISTAL, CERO ARO)
// ============================================================================
export function buildContactShadow(baseOpacity = 0.2): BuiltContactShadowParts {
  const group = new THREE.Group();
  group.position.set(0, -0.92, 0);

  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: getSharedContactShadowTexture(),
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
  });

  const shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 1.65), shadowMaterial);
  shadowMesh.rotation.x = -Math.PI / 2;
  group.add(shadowMesh);

  return { group, shadowMesh, shadowMaterial };
}

export function buildCelebrationParticles(recipe: BotToyRecipe): THREE.Mesh[] {
  const particles: THREE.Mesh[] = [];
  const colors = [
    recipe.primaryColor,
    recipe.emissiveColor,
    recipe.primaryColor,
    '#FDE047',
    '#38BDF8',
    '#F472B6',
    '#6EE7B7',
    recipe.emissiveColor,
  ];
  const sparkGeo = new THREE.OctahedronGeometry(0.056, 0);
  const confettiGeo = new THREE.BoxGeometry(0.09, 0.042, 0.016);

  for (let i = 0; i < 10; i += 1) {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colors[i % colors.length]),
      transparent: true,
      opacity: 0,
    });
    const mesh = new THREE.Mesh(i % 2 === 0 ? sparkGeo : confettiGeo, mat);
    mesh.visible = false;
    particles.push(mesh);
  }
  return particles;
}

export type { ToyArmStyle };
