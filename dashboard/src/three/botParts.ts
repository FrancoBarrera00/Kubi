import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SILHOUETTE_ANCHORS, type SilhouetteAnchors, type ToyArmStyle } from './botAnchors';
import type { BotMaterialPalette } from './botMaterials';
import { createEmissiveCoreMaterial, createVinylMaterial } from './botMaterials';
import type {
  BotToyRecipe,
  ToyBodyType,
  ToyFaceStyle,
  ToyFloatingProp,
  ToyHeadAccessory,
} from './botRecipes';

export interface BuiltBodyParts {
  group: THREE.Group;
  anchors: SilhouetteAnchors;
  leftArmPivot: THREE.Group | null;
  rightArmPivot: THREE.Group | null;
  ghostSkirtMesh: THREE.Mesh | null;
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
  orbitRingA: THREE.Object3D | null;
  orbitRingB: THREE.Object3D | null;
  hingedLid: THREE.Object3D | null;
  floatingHalo: THREE.Object3D | null;
}

export interface BuiltPropParts {
  orbitPivot: THREE.Group;
  propRoot: THREE.Group;
  chartBars: THREE.Mesh[];
  spinningCoin: THREE.Object3D | null;
  trailParticles: THREE.Mesh[];
  sortedCubes: THREE.Mesh[];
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

function createFourPointStarGeo(outer = 0.17, inner = 0.058, depth = 0.044): THREE.ExtrudeGeometry {
  const star = new THREE.Shape();
  for (let i = 0; i < 8; i += 1) {
    const rad = i % 2 === 0 ? outer : inner;
    const angle = (i * Math.PI) / 4;
    const x = Math.cos(angle) * rad;
    const y = Math.sin(angle) * rad;
    if (i === 0) star.moveTo(x, y);
    else star.lineTo(x, y);
  }
  star.closePath();
  const geo = new THREE.ExtrudeGeometry(star, {
    depth,
    bevelEnabled: true,
    bevelSize: 0.016,
    bevelThickness: 0.016,
    bevelSegments: 4,
  });
  geo.center();
  return geo;
}

/**
 * Wraps facial elements smoothly around curved silhouettes (owlCapsule, androidChubby, flameDrop,
 * cuteGhost, hoodedSphere) while keeping them crisp and planar on flat-faceted silhouettes.
 */
function placeOnCurvedSurface(
  obj: THREE.Object3D,
  x: number,
  y: number,
  zOffset: number,
  surfaceRadiusX: number
): void {
  const safeR = Math.max(0.54, surfaceRadiusX);
  const dropZ = -(x * x) / (2 * safeR);
  const yaw = Math.asin(THREE.MathUtils.clamp(x / safeR, -0.62, 0.62)) * 0.72;
  obj.position.set(x, y, zOffset + dropZ);
  obj.rotation.y += yaw;
}

/**
 * Deforms a centered mesh along Z so flat extrusions (like ledVisor or front patches) hug curved bodies.
 */
function bendGeometryAlongX(geo: THREE.BufferGeometry, surfaceRadiusX: number, strength = 1.0): void {
  const safeR = Math.max(0.55, surfaceRadiusX);
  if (safeR > 1.8) return;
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
      // Adorable mini-paw/flipper hugging the contour of softCloud, cuteGhost, flameDrop, roundedDiamond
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

/**
 * Procedural single-piece wavy-skirt ghost geometry (smooth dome + 5 sinusoidal drapery waves
 * + closed inner hem so 360° bottom views are 100% clean).
 */
function createSculptedGhostGeometry(): THREE.BufferGeometry {
  const radialSegs = 52;
  const heightSegs = 30;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy += 1) {
    const v = iy / heightSegs; // 0 = top crown, 1 = inner closed hem
    for (let ix = 0; ix <= radialSegs; ix += 1) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;

      const wave =
        Math.sin(theta * 5 + 0.35) * 0.72 + Math.cos(theta * 3 - 0.4) * 0.28;

      let r = 0;
      let y = 0;

      if (v <= 0.38) {
        // Hemispherical smooth head dome (y: 0.68 down to 0.14)
        const phi = (v / 0.38) * (Math.PI * 0.5);
        r = Math.sin(phi) * 0.545;
        y = 0.14 + Math.cos(phi) * 0.54;
      } else if (v <= 0.88) {
        // Flared wavy sheet skirt (y: 0.14 down to ~ -0.56)
        const s = (v - 0.38) / 0.5;
        const flare = s * s * 0.095;
        const foldR = Math.pow(s, 1.55) * wave * 0.036;
        const foldY = Math.pow(s, 1.85) * wave * 0.058;
        r = 0.545 + flare + foldR;
        y = 0.14 - s * 0.69 + foldY;
      } else {
        // Rolled hem curling cleanly inward to close the underside smoothly
        const h = (v - 0.88) / 0.12;
        const edgeR = 0.64 + wave * 0.036;
        const edgeY = -0.55 + wave * 0.058;
        r = edgeR * Math.cos(h * Math.PI * 0.5);
        y = edgeY + Math.sin(h * Math.PI * 0.5) * 0.08 * (1 - h * 0.3);
      }

      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r * 0.92;
      positions.push(x, y, z);
      uvs.push(u, 1 - v);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy += 1) {
    for (let ix = 0; ix < radialSegs; ix += 1) {
      const a = iy * stride + ix;
      const b = (iy + 1) * stride + ix;
      const c = (iy + 1) * stride + (ix + 1);
      const d = iy * stride + (ix + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Procedural beveled crystal gem geometry: 8 crisp octagonal facets (with a wide flat front facet
 * facing +Z for the face) separated by smooth tactile Designer Toy bevels that catch studio highlights.
 */
function createBeveledGemGeometry(): THREE.BufferGeometry {
  const sides = 8;
  const bevelAngle = 0.062; // Narrow smooth chamfer at each vertical ridge

  // Vertical profile rings: [y, rx, rz] with paired bevel transitions
  const profile: Array<[number, number, number]> = [
    [0.69, 0.001, 0.001],
    [0.68, 0.19, 0.16],
    [0.645, 0.235, 0.198],
    [0.305, 0.595, 0.495],
    [0.255, 0.625, 0.52],
    [-0.145, 0.625, 0.52],
    [-0.195, 0.595, 0.495],
    [-0.62, 0.18, 0.15],
    [-0.665, 0.08, 0.07],
    [-0.675, 0.001, 0.001],
  ];

  // 16 angular samples around circumference (paired around each of the 8 octagon corners)
  const angles: number[] = [];
  for (let k = 0; k < sides; k += 1) {
    // Corner k at (k + 0.5) * PI/4 so flat facet 0 is centered at angle = PI/2 (+Z)
    const corner = (k + 0.5) * (Math.PI / 4);
    angles.push(corner - bevelAngle, corner + bevelAngle);
  }
  angles.push(angles[0] + Math.PI * 2);

  const ringCols = angles.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let rIdx = 0; rIdx < profile.length; rIdx += 1) {
    const [y, rx, rz] = profile[rIdx];
    for (let aIdx = 0; aIdx < ringCols; aIdx += 1) {
      const ang = angles[aIdx];
      // sin(PI/2) = +1 -> +Z front facet!
      const x = Math.cos(ang) * rx;
      const z = Math.sin(ang) * rz;
      positions.push(x, y, z);
    }
  }

  for (let rIdx = 0; rIdx < profile.length - 1; rIdx += 1) {
    for (let aIdx = 0; aIdx < ringCols - 1; aIdx += 1) {
      const a = rIdx * ringCols + aIdx;
      const b = (rIdx + 1) * ringCols + aIdx;
      const c = (rIdx + 1) * ringCols + (aIdx + 1);
      const d = rIdx * ringCols + (aIdx + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ============================================================================
// 1. CUERPOS ESCULPIDOS (10 SILUETAS DESIGNER TOY + BRAZOS ANATÓMICOS)
// ============================================================================
export function buildToyBody(
  bodyType: ToyBodyType,
  palette: BotMaterialPalette
): BuiltBodyParts {
  const group = new THREE.Group();
  const anchors = SILHOUETTE_ANCHORS[bodyType] ?? SILHOUETTE_ANCHORS.bentoFolder;
  let ghostSkirtMesh: THREE.Mesh | null = null;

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

    case 'owlCapsule': {
      // 2. Búho-Cápsula: cápsula continua sin corte horizontal duro + pecho ovalado suave + orejitas fundidas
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

      // Pecho/panza ovalado integrado en relieve sutil (tono más claro/cálido)
      const chestGeo = new THREE.SphereGeometry(0.41, 28, 22);
      chestGeo.scale(0.92, 0.88, 0.35);
      const chestMesh = new THREE.Mesh(chestGeo, palette.softAccentVinyl);
      chestMesh.position.set(0, -0.2, 0.39);
      group.add(chestMesh);

      // Orejitas / mechones redondeados fundidos con la curva superior de la cabeza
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

      // Patitas diminutas redondeadas asomando suavemente en la base
      const footGeo = new THREE.SphereGeometry(0.078, 14, 12);
      footGeo.scale(1.15, 0.62, 1.3);
      const footL = new THREE.Mesh(footGeo, palette.softAccentVinyl);
      footL.position.set(-0.19, -0.585, 0.16);
      const footR = new THREE.Mesh(footGeo, palette.softAccentVinyl);
      footR.position.set(0.19, -0.585, 0.16);
      group.add(footL, footR);
      break;
    }

    case 'androidChubby': {
      // 3. Androide Porcelana (estilo EVE / Astro Bot): cabeza abovedada + cuello biselado + torso ergonómico
      const headPts: THREE.Vector2[] = [];
      for (let i = 0; i <= 28; i += 1) {
        const t = i / 28;
        const u = 2 * t - 1;
        const y = 0.365 + u * 0.355;
        const r = 0.55 * Math.sqrt(Math.max(0, 1 - u * u)) * (1 - 0.055 * u);
        headPts.push(new THREE.Vector2(Math.max(0.0005, r), y));
      }
      const headGeo = new THREE.LatheGeometry(headPts, 38);
      const headMesh = new THREE.Mesh(headGeo, palette.primaryVinyl);
      headMesh.scale.set(1.0, 1.0, 0.9);
      group.add(headMesh);

      // Cuello / bisel cóncavo sutil separando cabeza y torso
      const neckCollar = new THREE.Mesh(
        new THREE.TorusGeometry(0.32, 0.036, 14, 36),
        palette.secondaryVinyl
      );
      neckCollar.rotation.x = Math.PI / 2;
      neckCollar.scale.set(1.0, 0.9, 1.0);
      neckCollar.position.set(0, 0.01, 0);
      group.add(neckCollar);

      // Torso cápsula estilizado hacia la base
      const torsoPts: THREE.Vector2[] = [];
      for (let i = 0; i <= 28; i += 1) {
        const t = i / 28;
        const u = 2 * t - 1;
        const y = -0.31 + u * 0.31;
        const r = 0.48 * Math.sqrt(Math.max(0, 1 - u * u)) * (1 + 0.13 * u);
        torsoPts.push(new THREE.Vector2(Math.max(0.0005, r), y));
      }
      const torsoGeo = new THREE.LatheGeometry(torsoPts, 36);
      const torsoMesh = new THREE.Mesh(torsoGeo, palette.primaryVinyl);
      torsoMesh.scale.set(1.0, 1.0, 0.9);
      group.add(torsoMesh);

      // Detalle frontal ergonómico de porcelana en el torso
      const chestPlateGeo = new THREE.SphereGeometry(0.31, 22, 18);
      chestPlateGeo.scale(0.95, 0.78, 0.25);
      const chestPlate = new THREE.Mesh(chestPlateGeo, palette.softAccentVinyl);
      chestPlate.position.set(0, -0.24, 0.365);
      group.add(chestPlate);

      // Nodos auriculares al ras en las sienes (integrados, no flotando lejos)
      const templeCapGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.038, 22);
      templeCapGeo.rotateZ(Math.PI / 2);
      const templeDotGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.044, 18);
      templeDotGeo.rotateZ(Math.PI / 2);
      for (const side of [-1, 1] as const) {
        const cap = new THREE.Mesh(templeCapGeo, palette.secondaryVinyl);
        cap.position.set(side * 0.535, 0.3, 0);
        const dot = new THREE.Mesh(templeDotGeo, palette.emissiveCore);
        dot.position.set(side * 0.54, 0.3, 0);
        group.add(cap, dot);
      }
      break;
    }

    case 'flameDrop': {
      // 4. Gota Creativa: lágrima/flama continua de una sola pieza con LatheGeometry + curva orgánica suave
      const pts: THREE.Vector2[] = [];
      const segs = 42;
      for (let i = 0; i <= segs; i += 1) {
        const t = i / segs;
        const y = -0.64 + t * 1.46;
        let r: number;
        if (t <= 0.3) {
          const theta = (t / 0.3) * (Math.PI * 0.5);
          r = Math.sin(theta) * 0.615;
        } else {
          const s = (t - 0.3) / 0.7;
          r = 0.615 * Math.pow(Math.cos(s * Math.PI * 0.5), 1.35);
        }
        pts.push(new THREE.Vector2(Math.max(0.001, r), y));
      }
      const dropGeo = new THREE.LatheGeometry(pts, 44);
      const pos = dropGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 1) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const t = THREE.MathUtils.clamp((vy + 0.64) / 1.46, 0, 1);
        const bend = t > 0.28 ? Math.pow((t - 0.28) / 0.72, 1.85) * 0.135 : 0;
        pos.setXYZ(i, vx + bend, vy, vz * 0.9);
      }
      dropGeo.computeVertexNormals();
      group.add(new THREE.Mesh(dropGeo, palette.primaryVinyl));

      // Pancita cálida integrada en la base frontal
      const bellyGeo = new THREE.SphereGeometry(0.42, 26, 20);
      bellyGeo.scale(0.95, 0.72, 0.4);
      const belly = new THREE.Mesh(bellyGeo, palette.softAccentVinyl);
      belly.position.set(0, -0.31, 0.395);
      group.add(belly);
      break;
    }

    case 'hoodedSphere': {
      // 5. Esfera Encapuchada: capucha envolvente real con cavidad frontal, reborde mullido y cordoncitos
      const hoodGeo = new THREE.SphereGeometry(0.64, 40, 34);
      const pos = hoodGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 1) {
        let vx = pos.getX(i);
        let vy = pos.getY(i);
        let vz = pos.getZ(i);

        // Leve pico acogedor en la coronilla superior de la capucha
        if (vy > 0.32) {
          const crownT = (vy - 0.32) / 0.32;
          vy += crownT * crownT * 0.045;
          vz -= crownT * 0.02;
        }
        // Base inferior redondeada y estable (sin anillo plano)
        if (vy < -0.35) {
          const baseT = (-0.35 - vy) / 0.29;
          vy += baseT * baseT * 0.045;
          vx *= 1 + baseT * 0.04;
        }
        // Cavidad frontal cóncava donde se asienta el rostro interior en sombra
        if (vz > 0.18) {
          const winDist = Math.hypot(vx / 0.45, (vy - 0.07) / 0.36);
          if (winDist < 1.08) {
            const indent = Math.cos(Math.min(1, winDist / 1.08) * Math.PI * 0.5);
            vz -= indent * 0.28;
          }
        }
        pos.setXYZ(i, vx, vy, vz * 0.95);
      }
      hoodGeo.computeVertexNormals();
      group.add(new THREE.Mesh(hoodGeo, palette.primaryVinyl));

      // Rostro interior suavemente hundido bajo la sombra de la capucha
      const innerFaceGeo = new THREE.SphereGeometry(0.47, 30, 24);
      innerFaceGeo.scale(1.02, 0.88, 0.62);
      const innerFace = new THREE.Mesh(innerFaceGeo, palette.secondaryVinyl);
      innerFace.position.set(0, 0.07, 0.182);
      group.add(innerFace);

      // Reborde/costura mullida envolvente alrededor de la abertura de la capucha
      const rimPoints: THREE.Vector3[] = [];
      const rimSamples = 36;
      for (let i = 0; i < rimSamples; i += 1) {
        const a = (i / rimSamples) * Math.PI * 2;
        const rx = Math.cos(a) * 0.455;
        const ry = 0.07 + Math.sin(a) * 0.355;
        const rz = 0.49 - (rx * rx) * 0.38 + (Math.sin(a) > 0 ? 0.03 : -0.01);
        rimPoints.push(new THREE.Vector3(rx, ry, rz));
      }
      const rimCurve = new THREE.CatmullRomCurve3(rimPoints, true);
      const rimGeo = new THREE.TubeGeometry(rimCurve, 56, 0.046, 14, true);
      group.add(new THREE.Mesh(rimGeo, palette.primaryVinyl));

      // Dos pequeños cordones de capucha con puntera metálica bajo el mentón
      const cordGeo = new THREE.CapsuleGeometry(0.022, 0.11, 8, 12);
      const agletGeo = new THREE.CylinderGeometry(0.024, 0.021, 0.042, 12);
      for (const side of [-1, 1] as const) {
        const cordGroup = new THREE.Group();
        cordGroup.position.set(side * 0.155, -0.34, 0.515);
        cordGroup.rotation.set(-0.22, 0, side * 0.08);
        const cord = new THREE.Mesh(cordGeo, palette.softAccentVinyl);
        const aglet = new THREE.Mesh(agletGeo, palette.satinMetal);
        aglet.position.y = -0.075;
        cordGroup.add(cord, aglet);
        group.add(cordGroup);
      }
      break;
    }

    case 'softCloud': {
      // 7. Nube Suave: base horizontal plana-curva + domos cúmulo superiores asimétricos bien fundidos
      const cushionGeo = new RoundedBoxGeometry(1.3, 0.54, 0.9, 10, 0.26);
      const cPos = cushionGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < cPos.count; i += 1) {
        const vx = cPos.getX(i);
        let vy = cPos.getY(i);
        let vz = cPos.getZ(i);
        // Base inferior suave y estable, frente ligeramente mullido continuo
        if (vy < -0.14) {
          vy = -0.14 + (vy + 0.14) * 0.72;
        }
        const centerPuff = Math.cos(Math.min(1, Math.abs(vx) / 0.65) * Math.PI * 0.5) * 0.03;
        vz += vz > 0 ? centerPuff : -centerPuff * 0.5;
        cPos.setXYZ(i, vx, vy, vz);
      }
      cushionGeo.computeVertexNormals();
      const baseCushion = new THREE.Mesh(cushionGeo, palette.primaryVinyl);
      baseCushion.position.set(0, -0.17, 0);
      group.add(baseCushion);

      // Lóbulos superiores asimétricos profundamente fundidos (domo central-izq más alto + pompones laterales)
      const cloudDomes: Array<[number, number, number, number, number, number]> = [
        [-0.08, 0.22, -0.01, 0.41, 1.06, 0.94], // Domo principal alto
        [0.33, 0.11, 0.0, 0.34, 1.06, 0.93],    // Domo mediano derecho
        [-0.44, 0.02, 0.01, 0.28, 1.04, 0.92],  // Pompón lateral izquierdo
        [0.12, 0.15, -0.03, 0.34, 1.08, 0.9],   // Puente central suave sin costuras
      ];
      for (const [dx, dy, dz, r, sx, sz] of cloudDomes) {
        const domeGeo = new THREE.SphereGeometry(r, 28, 22);
        domeGeo.scale(sx, 1.0, sz);
        const dome = new THREE.Mesh(domeGeo, palette.primaryVinyl);
        dome.position.set(dx, dy, dz);
        group.add(dome);
      }

      // Sombra cálida/clara sutil en la panza inferior de la nube
      const liningGeo = new RoundedBoxGeometry(0.98, 0.14, 0.66, 6, 0.068);
      const lining = new THREE.Mesh(liningGeo, palette.softAccentVinyl);
      lining.position.set(0, -0.37, 0.04);
      group.add(lining);
      break;
    }

    case 'cuteGhost': {
      // 8. Fantasmita: malla continua con domo abovedado + falda con ondas reales (sin pelotitas pegadas)
      const ghostGeo = createSculptedGhostGeometry();
      ghostSkirtMesh = new THREE.Mesh(ghostGeo, palette.primaryVinyl);
      group.add(ghostSkirtMesh);

      // Sombra interior oscura suave bajo el faldón por si se gira desde abajo en 360°
      const innerShadowCap = new THREE.Mesh(
        new THREE.CircleGeometry(0.46, 28),
        palette.secondaryVinyl
      );
      innerShadowCap.rotation.x = Math.PI / 2;
      innerShadowCap.position.set(0, -0.46, 0);
      group.add(innerShadowCap);
      break;
    }

    case 'roundedDiamond': {
      // 9. Diamante Redondeado: gema facetada octogonal con aristas biseladas y faceta frontal limpia
      const gemGeo = createBeveledGemGeometry();
      const gemMesh = new THREE.Mesh(gemGeo, palette.primaryVinyl);
      group.add(gemMesh);

      // Reflejo interno sutil en la punta inferior biselada (culet bitono)
      const culetCapGeo = new THREE.CylinderGeometry(0.24, 0.06, 0.14, 8);
      culetCapGeo.rotateY(Math.PI / 8);
      const culetCap = new THREE.Mesh(culetCapGeo, palette.softAccentVinyl);
      culetCap.scale.set(1.0, 1.0, 0.84);
      culetCap.position.set(0, -0.59, 0);
      group.add(culetCap);
      break;
    }

    case 'retroRobot': {
      // 10. Robot Retro: carcasa monitor/TV vintage con marco biselado, rejillas laterales y base estable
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

    case 'bentoFolder':
    default: {
      // 6. Cajita Bento: bordes muy redondeados, tapa superior biselada y banda elástica inferior limpia
      const lowerBoxGeo = new RoundedBoxGeometry(1.24, 0.68, 0.86, 8, 0.19);
      const lowerBox = new THREE.Mesh(lowerBoxGeo, palette.primaryVinyl);
      lowerBox.position.set(0, -0.14, 0);
      group.add(lowerBox);

      // Ranura/junta biselada interna limpia entre tapa y cuerpo
      const gasketGeo = new RoundedBoxGeometry(1.21, 0.045, 0.83, 6, 0.02);
      const gasket = new THREE.Mesh(gasketGeo, palette.secondaryVinyl);
      gasket.position.set(0, 0.2, 0);
      group.add(gasket);

      // Tapa superior redondeada con borde biselado
      const upperLidGeo = new RoundedBoxGeometry(1.26, 0.29, 0.88, 8, 0.13);
      const upperLid = new THREE.Mesh(upperLidGeo, palette.softAccentVinyl);
      upperLid.position.set(0, 0.34, 0);
      group.add(upperLid);

      // Banda perimetral inferior suave con broche minimalista estilo Bento
      const strapGeo = new RoundedBoxGeometry(1.265, 0.075, 0.885, 6, 0.032);
      const strap = new THREE.Mesh(strapGeo, palette.secondaryVinyl);
      strap.position.set(0, -0.33, 0);

      const claspGeo = new RoundedBoxGeometry(0.18, 0.095, 0.036, 4, 0.018);
      const clasp = new THREE.Mesh(claspGeo, palette.satinMetal);
      clasp.position.set(0, -0.33, 0.442);
      group.add(strap, clasp);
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
    ghostSkirtMesh,
  };
}

// ============================================================================
// 2. CARAS Y EXPRESIONES CON APOYO MILIMÉTRICO SOBRE LA CURVATURA FRONTAL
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
    case 'architectSpecs': {
      // Anteojos Arquitecto: ojos brillantes + anteojos rectangulares titanio que abrazan la curvatura
      const eyeGeo = new THREE.SphereGeometry(0.086, 20, 16);
      eyeGeo.scale(0.95, 1.12, 0.48);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.205, 0, 0.015, surfaceRadiusX);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.205, 0, 0.015, surfaceRadiusX);

      const glintGeo = new THREE.SphereGeometry(0.026, 10, 10);
      for (const eye of [leftEye, rightEye]) {
        const glint = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        glint.position.set(0.026, 0.034, 0.042);
        eye.add(glint);
      }

      const lidGeo = new THREE.CapsuleGeometry(0.02, 0.125, 6, 12);
      lidGeo.rotateZ(Math.PI / 2);
      const lidL = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      placeOnCurvedSurface(lidL, -0.205, 0.105, 0.026, surfaceRadiusX);
      const lidR = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      placeOnCurvedSurface(lidR, 0.205, 0.105, 0.026, surfaceRadiusX);
      leftBrow = lidL;
      rightBrow = lidR;

      pupilsGroup.add(leftEye, rightEye);
      group.add(lidL, lidR);
      blinkTargets.push(leftEye, rightEye);

      const specsGroup = new THREE.Group();
      const buildRectFrame = (xOffset: number) => {
        const frame = new THREE.Group();
        const w = 0.3;
        const h = 0.215;
        const t = 0.022;

        const topBar = new THREE.Mesh(new THREE.BoxGeometry(w, t, t), palette.satinMetal);
        topBar.position.y = h / 2;
        const botBar = new THREE.Mesh(new THREE.BoxGeometry(w, t * 0.85, t), palette.satinMetal);
        botBar.position.y = -h / 2;
        const lBar = new THREE.Mesh(new THREE.BoxGeometry(t, h, t), palette.satinMetal);
        lBar.position.x = -w / 2;
        const rBar = new THREE.Mesh(new THREE.BoxGeometry(t, h, t), palette.satinMetal);
        rBar.position.x = w / 2;

        const lens = new THREE.Mesh(
          new THREE.PlaneGeometry(w - 0.02, h - 0.02),
          palette.frostedGlass
        );
        lens.position.z = 0.003;

        frame.add(topBar, botBar, lBar, rBar, lens);
        placeOnCurvedSurface(frame, xOffset, 0, 0.056, surfaceRadiusX);
        return frame;
      };

      const bridge = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.022, 0.024),
        palette.satinMetal
      );
      bridge.position.set(0, 0.03, 0.058);

      specsGroup.add(buildRectFrame(-0.205), buildRectFrame(0.205), bridge);
      group.add(specsGroup);
      break;
    }

    case 'owlAnalytical': {
      // Analíticos con Cejas: ojos resina + cejas articuladas + lentes redondos metálicos + piquito sutil
      const eyeGeo = new THREE.CapsuleGeometry(0.055, 0.082, 8, 16);
      eyeGeo.scale(1.0, 1.0, 0.5);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.2, 0, 0.016, surfaceRadiusX);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.2, 0, 0.016, surfaceRadiusX);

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
      placeOnCurvedSurface(leftBrow, -0.205, 0.165, 0.038, surfaceRadiusX);
      leftBrow.rotation.z = -0.12;

      rightBrow = new THREE.Mesh(browGeo, palette.secondaryVinyl);
      placeOnCurvedSurface(rightBrow, 0.205, 0.165, 0.038, surfaceRadiusX);
      rightBrow.rotation.z = 0.12;
      group.add(leftBrow, rightBrow);

      const beakGeo = new THREE.ConeGeometry(0.052, 0.1, 16);
      beakGeo.rotateX(Math.PI * 0.85);
      const beak = new THREE.Mesh(beakGeo, palette.satinMetal);
      beak.position.set(0, -0.115, 0.048);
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
        placeOnCurvedSurface(frameWrap, side * 0.2, 0, 0.052, surfaceRadiusX);
        specsGroup.add(frameWrap);
      }

      const bridge = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.014, 10, 20, Math.PI),
        palette.satinMetal
      );
      bridge.position.set(0, 0.02, 0.054);
      specsGroup.add(bridge);
      group.add(specsGroup);
      break;
    }

    case 'ledVisor': {
      // Visor LED: placa negra cristalina curvada exactamente según el radio frontal de la silueta
      const visorShape = createRoundedRectShape(0.8, 0.39, 0.17);
      const visorGeo = new THREE.ExtrudeGeometry(visorShape, {
        depth: 0.044,
        bevelEnabled: true,
        bevelSegments: 8,
        bevelSize: 0.028,
        bevelThickness: 0.03,
        curveSegments: 20,
      });
      visorGeo.center();
      bendGeometryAlongX(visorGeo, surfaceRadiusX, 0.92);
      const visorMesh = new THREE.Mesh(visorGeo, palette.darkVisorGlass);
      visorMesh.position.set(0, 0, 0.006);
      group.add(visorMesh);

      const bezelShape = createRoundedRectShape(0.85, 0.44, 0.19);
      const holePath = createRoundedRectShape(0.79, 0.38, 0.16);
      bezelShape.holes.push(holePath);
      const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
        depth: 0.024,
        bevelEnabled: true,
        bevelSize: 0.009,
        bevelThickness: 0.009,
        bevelSegments: 4,
        curveSegments: 20,
      });
      bezelGeo.center();
      bendGeometryAlongX(bezelGeo, surfaceRadiusX, 0.92);
      const bezelMesh = new THREE.Mesh(bezelGeo, palette.satinMetal);
      bezelMesh.position.set(0, 0, 0.012);
      group.add(bezelMesh);

      const ledZ = 0.048;

      ledNormalGroup = new THREE.Group();
      const ledPillGeo = new THREE.CapsuleGeometry(0.046, 0.105, 8, 16);
      ledPillGeo.scale(1, 1, 0.32);
      const ledL = new THREE.Mesh(ledPillGeo, palette.emissiveCore);
      placeOnCurvedSurface(ledL, -0.19, 0, ledZ, surfaceRadiusX);
      const ledR = new THREE.Mesh(ledPillGeo, palette.emissiveCore);
      placeOnCurvedSurface(ledR, 0.19, 0, ledZ, surfaceRadiusX);
      ledNormalGroup.add(ledL, ledR);
      blinkTargets.push(ledL, ledR);
      pupilsGroup.add(ledNormalGroup);

      ledBarsGroup = new THREE.Group();
      const barGeo = new THREE.BoxGeometry(0.034, 0.135, 0.018);
      for (const side of [-0.19, 0.19]) {
        for (let b = -1; b <= 1; b += 1) {
          const bar = new THREE.Mesh(barGeo, palette.emissiveCore);
          placeOnCurvedSurface(bar, side + b * 0.052, 0, ledZ, surfaceRadiusX);
          ledBarsGroup.add(bar);
        }
      }
      ledBarsGroup.visible = false;
      pupilsGroup.add(ledBarsGroup);

      ledHappyGroup = new THREE.Group();
      const happyArcGeo = new THREE.TorusGeometry(0.08, 0.022, 10, 24, Math.PI * 0.85);
      for (const side of [-0.19, 0.19]) {
        const happy = new THREE.Mesh(happyArcGeo, palette.emissiveCore);
        happy.rotation.z = Math.PI * 0.075;
        placeOnCurvedSurface(happy, side, -0.02, ledZ, surfaceRadiusX);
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
      placeOnCurvedSurface(leftEye, -0.2, 0.02, 0.016, surfaceRadiusX);
      const rightEye = new THREE.Mesh(bigEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.2, 0.02, 0.016, surfaceRadiusX);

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
      placeOnCurvedSurface(blushL, -0.32, -0.11, 0.008, surfaceRadiusX);
      const blushR = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushR, 0.32, -0.11, 0.008, surfaceRadiusX);
      group.add(blushL, blushR);

      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.014, 8, 20, Math.PI * 0.85),
        palette.eyeDark
      );
      smile.rotation.z = Math.PI + Math.PI * 0.075;
      smile.position.set(0, -0.088, 0.028);
      group.add(smile);
      break;
    }

    case 'scannerMonocle': {
      // Monóculo Escáner: 1 ojo luminoso + monóculo óptico envuelto limpiamente sobre el pómulo derecho
      const leftEyeGeo = new THREE.CapsuleGeometry(0.05, 0.088, 8, 16);
      leftEyeGeo.scale(1, 1, 0.44);
      const leftEyeMat = createEmissiveCoreMaterial('#E9D5FF', 0.9);
      const leftEye = new THREE.Mesh(leftEyeGeo, leftEyeMat);
      placeOnCurvedSurface(leftEye, -0.185, 0, 0.016, surfaceRadiusX);
      pupilsGroup.add(leftEye);
      blinkTargets.push(leftEye);

      const browGeo = new THREE.CapsuleGeometry(0.018, 0.13, 6, 10);
      browGeo.rotateZ(Math.PI / 2);
      leftBrow = new THREE.Mesh(browGeo, palette.satinMetal);
      placeOnCurvedSurface(leftBrow, -0.185, 0.13, 0.028, surfaceRadiusX);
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
      placeOnCurvedSurface(monocleGroup, 0.185, 0.01, 0.038, surfaceRadiusX);
      group.add(monocleGroup);
      break;
    }

    case 'minimalDots': {
      // Minimalista | | : dos cápsulas de resina brillante al ras
      const pillGeo = new THREE.CapsuleGeometry(0.044, 0.135, 10, 16);
      pillGeo.scale(1, 1, 0.48);

      const leftEye = new THREE.Mesh(pillGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.185, 0.02, 0.018, surfaceRadiusX);
      const rightEye = new THREE.Mesh(pillGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.185, 0.02, 0.018, surfaceRadiusX);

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
      placeOnCurvedSurface(leftEye, -0.19, -0.01, 0.016, surfaceRadiusX);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.19, -0.01, 0.016, surfaceRadiusX);

      const glintGeo = new THREE.SphereGeometry(0.02, 8, 8);
      for (const eye of [leftEye, rightEye]) {
        const g = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        g.position.set(0.022, 0.01, 0.036);
        eye.add(g);
      }

      const lidGeo = new RoundedBoxGeometry(0.195, 0.064, 0.044, 4, 0.022);
      leftBrow = new THREE.Mesh(lidGeo, palette.softAccentVinyl);
      placeOnCurvedSurface(leftBrow, -0.19, 0.052, 0.032, surfaceRadiusX);
      rightBrow = new THREE.Mesh(lidGeo, palette.softAccentVinyl);
      placeOnCurvedSurface(rightBrow, 0.19, 0.052, 0.032, surfaceRadiusX);

      const smirk = new THREE.Mesh(
        new THREE.TorusGeometry(0.056, 0.014, 8, 18, Math.PI * 0.7),
        palette.eyeDark
      );
      smirk.rotation.z = Math.PI + 0.32;
      smirk.position.set(0.02, -0.105, 0.026);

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
      placeOnCurvedSurface(arcL, -0.19, -0.02, 0.022, surfaceRadiusX);

      const arcR = new THREE.Mesh(arcGeo, palette.eyeDark);
      arcR.rotation.z = Math.PI * 0.07;
      placeOnCurvedSurface(arcR, 0.19, -0.02, 0.022, surfaceRadiusX);

      pupilsGroup.add(arcL, arcR);
      blinkTargets.push(arcL, arcR);

      const blushGeo = new THREE.SphereGeometry(0.06, 12, 10);
      blushGeo.scale(1.3, 0.65, 0.22);
      const blushL = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushL, -0.305, -0.098, 0.01, surfaceRadiusX);
      const blushR = new THREE.Mesh(blushGeo, palette.blushVinyl);
      placeOnCurvedSurface(blushR, 0.305, -0.098, 0.01, surfaceRadiusX);

      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.014, 8, 20, Math.PI * 0.85),
        palette.eyeDark
      );
      smile.rotation.z = Math.PI + Math.PI * 0.075;
      smile.position.set(0, -0.095, 0.026);
      group.add(blushL, blushR, smile);
      break;
    }

    case 'curiousBento':
    default: {
      // Curiosos Prolijos: ojos de resina brillante + cejas pequeñas expresivas
      const neatEyeGeo = new THREE.SphereGeometry(0.068, 18, 16);
      neatEyeGeo.scale(0.92, 1.18, 0.5);

      const leftEye = new THREE.Mesh(neatEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(leftEye, -0.175, 0.02, 0.018, surfaceRadiusX);
      const rightEye = new THREE.Mesh(neatEyeGeo, palette.eyeDark);
      placeOnCurvedSurface(rightEye, 0.175, 0.02, 0.018, surfaceRadiusX);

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
      placeOnCurvedSurface(leftBrow, -0.175, 0.132, 0.02, surfaceRadiusX);
      leftBrow.rotation.z = 0.1;

      rightBrow = new THREE.Mesh(tinyBrowGeo, palette.eyeDark);
      placeOnCurvedSurface(rightBrow, 0.175, 0.132, 0.02, surfaceRadiusX);
      rightBrow.rotation.z = -0.1;

      const neatMouth = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.013, 0.048, 6, 10),
        palette.eyeDark
      );
      neatMouth.rotation.z = Math.PI / 2;
      neatMouth.position.set(0, -0.082, 0.02);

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
// 3. ACCESORIOS 3D CALIBRADOS CON ANCHORPOINTS POR SILUETA
// ============================================================================
export function buildToyAccessory(
  accessory: ToyHeadAccessory,
  palette: BotMaterialPalette,
  anchors: SilhouetteAnchors
): BuiltAccessoryParts {
  const group = new THREE.Group();
  let orbitRingA: THREE.Object3D | null = null;
  let orbitRingB: THREE.Object3D | null = null;
  let hingedLid: THREE.Object3D | null = null;
  let floatingHalo: THREE.Object3D | null = null;

  const { topAnchor, earAnchors, chestAnchor, orbitRadii, faceAnchor } = anchors;

  switch (accessory) {
    case 'techVisorBadge': {
      // Visera Técnica curva asentada limpiamente sobre la frente (nunca un tubo clavado en una punta)
      const visorGroup = new THREE.Group();
      visorGroup.position.set(0, topAnchor.foreheadY, topAnchor.foreheadZ);
      visorGroup.scale.setScalar(topAnchor.capScale);

      // Banda frontal ergonómica que abraza la frente
      const bandPoints = [
        new THREE.Vector3(-0.34, -0.01, -0.14),
        new THREE.Vector3(-0.2, 0.015, -0.03),
        new THREE.Vector3(0, 0.025, 0.01),
        new THREE.Vector3(0.2, 0.015, -0.03),
        new THREE.Vector3(0.34, -0.01, -0.14),
      ];
      const bandCurve = new THREE.CatmullRomCurve3(bandPoints);
      const bandGeo = new THREE.TubeGeometry(bandCurve, 28, 0.042, 12, false);
      const browBand = new THREE.Mesh(bandGeo, palette.secondaryVinyl);

      // Ala metálica satinada curva hacia adelante
      const brimShape = createRoundedRectShape(0.66, 0.24, 0.11);
      const brimGeo = new THREE.ExtrudeGeometry(brimShape, {
        depth: 0.028,
        bevelEnabled: true,
        bevelSize: 0.01,
        bevelThickness: 0.01,
        bevelSegments: 4,
        curveSegments: 18,
      });
      brimGeo.center();
      bendGeometryAlongX(brimGeo, Math.min(1.1, faceAnchor.surfaceRadiusX), 0.75);
      const brim = new THREE.Mesh(brimGeo, palette.satinMetal);
      brim.rotation.x = Math.PI / 2 + 0.18;
      brim.position.set(0, -0.012, 0.095);

      const capPip = new THREE.Mesh(
        new RoundedBoxGeometry(0.14, 0.034, 0.034, 3, 0.012),
        palette.emissiveCore
      );
      capPip.position.set(0, 0.022, 0.055);

      visorGroup.add(browBand, brim, capPip);
      group.add(visorGroup);

      // Insignia geométrica apoyada al ras sobre chestAnchor real
      const badgeGroup = new THREE.Group();
      badgeGroup.position.set(chestAnchor.xOffsetBadge, chestAnchor.y, chestAnchor.z);
      badgeGroup.rotation.x = chestAnchor.tiltX;

      const hexFrame = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.088, 0.024, 6),
        palette.accentMetal
      );
      hexFrame.rotation.x = Math.PI / 2;
      const badgeCore = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.05, 0),
        palette.emissiveCore
      );
      badgeCore.position.z = 0.018;
      badgeGroup.add(hexFrame, badgeCore);
      group.add(badgeGroup);
      break;
    }

    case 'compassAntenna': {
      // Antena Brújula: si la silueta termina en punta, usa base acoplada en el lateral curvo
      const mastGroup = new THREE.Group();
      mastGroup.position.set(topAnchor.x, topAnchor.y, topAnchor.z);
      mastGroup.rotation.set(topAnchor.tiltX, 0, topAnchor.tiltZ);

      const saddleGeo = topAnchor.isPointedApex
        ? new THREE.SphereGeometry(0.105, 20, 14)
        : new THREE.CylinderGeometry(0.095, 0.135, 0.065, 22);
      if (topAnchor.isPointedApex) {
        saddleGeo.scale(1.12, 0.62, 1.05);
      }
      const baseCollar = new THREE.Mesh(saddleGeo, palette.secondaryVinyl);
      baseCollar.position.y = topAnchor.isPointedApex ? -0.015 : 0.01;

      const trimRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.075, 0.014, 10, 24),
        palette.accentMetal
      );
      trimRing.rotation.x = Math.PI / 2;
      trimRing.position.y = 0.032;

      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.028, 0.22, 16),
        palette.satinMetal
      );
      stem.position.y = 0.135;

      const compassRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.09, 0.014, 12, 28),
        palette.satinMetal
      );
      compassRing.position.y = 0.255;

      const glowingTip = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.062, 0),
        palette.emissiveCore
      );
      glowingTip.scale.set(0.85, 1.32, 0.85);
      glowingTip.position.y = 0.255;
      floatingHalo = compassRing;

      mastGroup.add(baseCollar, trimRing, stem, compassRing, glowingTip);
      group.add(mastGroup);
      break;
    }

    case 'chestCoreHalo': {
      // Halo Orbital + Núcleo apoyado exactamente sobre chestAnchor y orbitRadii
      const coreGroup = new THREE.Group();
      coreGroup.position.set(0, chestAnchor.y, chestAnchor.z);
      coreGroup.rotation.x = chestAnchor.tiltX;

      const bezel = new THREE.Mesh(
        new THREE.TorusGeometry(0.098, 0.02, 14, 30),
        palette.satinMetal
      );
      const coreGem = new THREE.Mesh(
        new THREE.SphereGeometry(0.078, 20, 16),
        palette.emissiveCore
      );
      coreGem.scale.set(1, 1, 0.5);
      coreGroup.add(bezel, coreGem);
      group.add(coreGroup);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(orbitRadii.haloRadius, 0.024, 14, 48),
        palette.emissiveCore
      );
      halo.rotation.x = Math.PI / 2 - 0.14;
      halo.position.set(0, orbitRadii.haloY, 0);
      floatingHalo = halo;
      group.add(halo);
      break;
    }

    case 'studioHeadphones': {
      // Auriculares de Estudio: vincha generada a medida sobre earAnchors reales (sin atravesar ni flotar)
      const hpGroup = new THREE.Group();
      const hw = earAnchors.halfWidthX;
      const ey = earAnchors.y;
      const ez = earAnchors.z;
      const topY = ey + earAnchors.archHeight;
      // En siluetas en punta (flameDrop / roundedDiamond), inclinar sutilmente el arco hacia atrás para rodear la punta sin atravesarla
      const crownZ = topAnchor.isPointedApex ? -0.14 : ez * 0.15;

      const archPoints = [
        new THREE.Vector3(-hw - 0.02, ey + 0.04, ez),
        new THREE.Vector3(-hw - 0.01, ey + earAnchors.archHeight * 0.46, ez * 0.7 + crownZ * 0.3),
        new THREE.Vector3(-hw * 0.66, ey + earAnchors.archHeight * 0.88, crownZ * 0.85),
        new THREE.Vector3(0, topY, crownZ),
        new THREE.Vector3(hw * 0.66, ey + earAnchors.archHeight * 0.88, crownZ * 0.85),
        new THREE.Vector3(hw + 0.01, ey + earAnchors.archHeight * 0.46, ez * 0.7 + crownZ * 0.3),
        new THREE.Vector3(hw + 0.02, ey + 0.04, ez),
      ];
      const archCurve = new THREE.CatmullRomCurve3(archPoints);
      const bandGeo = new THREE.TubeGeometry(archCurve, 44, 0.026, 12, false);
      hpGroup.add(new THREE.Mesh(bandGeo, palette.satinMetal));

      // Almohadilla superior acolchada en el centro de la diadema
      const padPoints = archPoints.slice(2, 5);
      const padCurve = new THREE.CatmullRomCurve3(padPoints);
      const padGeo = new THREE.TubeGeometry(padCurve, 22, 0.038, 12, false);
      hpGroup.add(new THREE.Mesh(padGeo, palette.secondaryVinyl));

      const buildEarCup = (dir: -1 | 1) => {
        const cup = new THREE.Group();
        cup.position.set(dir * hw, ey, ez + 0.01);
        cup.rotation.z = dir * earAnchors.cupTiltZ;

        // Almohadilla de vinilo suave apoyada directamente contra el costado (hacia afuera)
        const cushion = new THREE.Mesh(
          new THREE.TorusGeometry(0.125, 0.044, 14, 28),
          palette.secondaryVinyl
        );
        cushion.rotation.y = Math.PI / 2;
        cushion.position.x = dir * 0.032;

        // Copa exterior metálica satinada
        const shell = new THREE.Mesh(
          new THREE.CylinderGeometry(0.135, 0.155, 0.078, 26),
          palette.accentMetal
        );
        shell.rotation.z = Math.PI / 2;
        shell.position.x = dir * 0.075;

        // Arito luminoso exterior
        const accentRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.105, 0.013, 10, 26),
          palette.emissiveCore
        );
        accentRing.rotation.y = Math.PI / 2;
        accentRing.position.x = dir * 0.116;

        cup.add(cushion, shell, accentRing);
        return cup;
      };

      hpGroup.add(buildEarCup(-1), buildEarCup(1));
      group.add(hpGroup);
      break;
    }

    case 'twinAtomRings': {
      // Anillos Orbitales calibrados dinámicamente al ancho real de cada silueta
      const rA = orbitRadii.atomRingA;
      const rB = orbitRadii.atomRingB;

      const ringA = new THREE.Group();
      const torusA = new THREE.Mesh(
        new THREE.TorusGeometry(rA, 0.016, 12, 64),
        palette.satinMetal
      );
      const nodeA = new THREE.Mesh(
        new THREE.SphereGeometry(0.05, 14, 14),
        palette.emissiveCore
      );
      nodeA.position.set(rA, 0, 0);
      ringA.add(torusA, nodeA);
      ringA.rotation.set(1.12, 0.42, 0.28);

      const ringB = new THREE.Group();
      const torusB = new THREE.Mesh(
        new THREE.TorusGeometry(rB, 0.013, 12, 64),
        palette.accentMetal
      );
      const nodeB = new THREE.Mesh(
        new THREE.SphereGeometry(0.04, 14, 14),
        palette.emissiveCore
      );
      nodeB.position.set(-rB, 0, 0);
      ringB.add(torusB, nodeB);
      ringB.rotation.set(1.25, -0.52, -0.35);

      orbitRingA = ringA;
      orbitRingB = ringB;
      group.add(ringA, ringB);
      break;
    }

    case 'articulatedTab':
    default: {
      // Pestaña Articulada: en siluetas en punta se acopla como mini-compuerta lateral redondeada
      const mountGroup = new THREE.Group();
      mountGroup.position.set(topAnchor.x, topAnchor.y, topAnchor.z);
      mountGroup.rotation.set(topAnchor.tiltX, 0, topAnchor.tiltZ);

      const tabScale = topAnchor.isPointedApex ? 0.62 : topAnchor.capScale * 0.84;
      mountGroup.scale.setScalar(tabScale);

      if (topAnchor.isPointedApex) {
        mountGroup.position.add(
          new THREE.Vector3(-Math.sin(topAnchor.tiltZ) * 0.035, Math.cos(topAnchor.tiltZ) * 0.035, 0)
        );
        const collarPad = new THREE.Mesh(
          new RoundedBoxGeometry(0.76, 0.09, 0.46, 4, 0.038),
          palette.secondaryVinyl
        );
        collarPad.position.set(0, -0.02, 0);
        mountGroup.add(collarPad);
      }

      const innerSlotGlow = new THREE.Mesh(
        new THREE.PlaneGeometry(0.68, 0.28),
        palette.emissiveCore
      );
      innerSlotGlow.rotation.x = -Math.PI / 2;
      innerSlotGlow.position.set(0, 0.012, 0);
      mountGroup.add(innerSlotGlow);

      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.018, -0.22);

      const lidMesh = new THREE.Mesh(
        new RoundedBoxGeometry(0.86, 0.065, 0.48, 5, 0.026),
        palette.softAccentVinyl
      );
      lidMesh.position.set(0, 0.022, 0.22);

      const folderTab = new THREE.Mesh(
        new RoundedBoxGeometry(0.32, 0.055, 0.14, 4, 0.022),
        palette.satinMetal
      );
      folderTab.position.set(-0.2, 0.052, 0.38);

      lidPivot.add(lidMesh, folderTab);
      hingedLid = lidPivot;
      mountGroup.add(lidPivot);
      group.add(mountGroup);
      break;
    }
  }

  return { group, orbitRingA, orbitRingB, hingedLid, floatingHalo };
}

// ============================================================================
// 4. PROPS FLOTANTES ARMÓNICOS Y COMPACTOS (SIN DISCOS GRISES VACÍOS)
// ============================================================================
export function buildFloatingProp(
  propType: ToyFloatingProp,
  palette: BotMaterialPalette,
  anchors: SilhouetteAnchors
): BuiltPropParts {
  const orbitPivot = new THREE.Group();
  const propRoot = new THREE.Group();
  const { x, y, z, scale } = anchors.sidePropAnchor;

  propRoot.position.set(x, y, z);
  propRoot.scale.setScalar(scale);
  // Orientación acogedora mirando suavemente hacia cámara y hacia el Kubo
  propRoot.rotation.set(0.08, -0.28, 0);
  orbitPivot.add(propRoot);

  const chartBars: THREE.Mesh[] = [];
  let spinningCoin: THREE.Object3D | null = null;
  const trailParticles: THREE.Mesh[] = [];
  const sortedCubes: THREE.Mesh[] = [];

  switch (propType) {
    case 'holoBarChart': {
      // Mini tarjeta sólida satinada con 3 barritas redondeadas luminosas
      const cardBack = new THREE.Mesh(
        new RoundedBoxGeometry(0.38, 0.3, 0.036, 5, 0.016),
        palette.secondaryVinyl
      );
      const cardRim = new THREE.Mesh(
        new RoundedBoxGeometry(0.4, 0.03, 0.044, 4, 0.012),
        palette.satinMetal
      );
      cardRim.position.y = -0.15;
      propRoot.add(cardBack, cardRim);

      const heights = [0.1, 0.16, 0.21];
      heights.forEach((h, idx) => {
        const barGeo = new RoundedBoxGeometry(0.062, 1, 0.044, 3, 0.015);
        barGeo.translate(0, 0.5, 0);
        const bar = new THREE.Mesh(barGeo, palette.emissiveCore);
        bar.scale.y = h;
        bar.position.set((idx - 1) * 0.095, -0.11, 0.03);
        propRoot.add(bar);
        chartBars.push(bar);
      });
      break;
    }

    case 'holoCoinRing': {
      // Medallón/moneda coleccionable sólida dorada/metálica con gema central en relieve (sin aro vacío)
      const coinGroup = new THREE.Group();
      const coinBody = new THREE.Mesh(
        new THREE.CylinderGeometry(0.17, 0.17, 0.042, 32),
        palette.satinMetal
      );
      coinBody.rotation.x = Math.PI / 2;

      const coinRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.17, 0.024, 14, 36),
        palette.accentMetal
      );

      const emblemGem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.078, 0),
        palette.emissiveCore
      );
      emblemGem.scale.set(0.85, 1.18, 0.55);

      coinGroup.add(coinBody, coinRim, emblemGem);
      spinningCoin = coinGroup;
      propRoot.add(coinGroup);
      break;
    }

    case 'orbitalDataPod': {
      const pod = new THREE.Group();
      const crystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.12, 0),
        palette.emissiveCore
      );
      const gyroRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.17, 0.018, 12, 30),
        palette.satinMetal
      );
      gyroRing.rotation.x = 0.85;
      pod.add(crystal, gyroRing);
      spinningCoin = pod;
      propRoot.add(pod);
      break;
    }

    case 'sparkStarTrail': {
      const starGeo = createFourPointStarGeo(0.18, 0.062, 0.044);
      const starMesh = new THREE.Mesh(starGeo, palette.emissiveCore);
      spinningCoin = starMesh;
      propRoot.add(starMesh);

      const dotGeo = new THREE.SphereGeometry(0.028, 10, 10);
      for (let i = 0; i < 3; i += 1) {
        const dot = new THREE.Mesh(dotGeo, palette.emissiveCore);
        dot.position.set(-0.13 - i * 0.085, (i % 2 === 0 ? 1 : -1) * 0.05, -0.04 * i);
        dot.scale.setScalar(1 - i * 0.2);
        propRoot.add(dot);
        trailParticles.push(dot);
      }
      break;
    }

    case 'scannerProbe': {
      propRoot.position.set(-x * 0.96, y + 0.08, z);
      propRoot.rotation.set(0.08, 0.28, 0);
      const probe = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.105, 20, 16),
        palette.secondaryVinyl
      );
      const lensRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.072, 0.016, 12, 24),
        palette.accentMetal
      );
      lensRing.position.z = 0.082;
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.052, 12, 12),
        palette.emissiveCore
      );
      eye.position.z = 0.082;
      probe.add(body, lensRing, eye);
      spinningCoin = probe;
      propRoot.add(probe);
      break;
    }

    case 'sortedMicroCubes':
    default: {
      const cubeColors = ['#38BDF8', '#FBBF24', '#34D399'];
      const cubeGeo = new RoundedBoxGeometry(0.135, 0.135, 0.135, 4, 0.032);

      cubeColors.forEach((hex, idx) => {
        const mat = createVinylMaterial(hex, { roughness: 0.44, clearcoat: 0.16 });
        const cube = new THREE.Mesh(cubeGeo, mat);
        cube.position.set(0, (idx - 1) * 0.2, -idx * 0.04);
        propRoot.add(cube);
        sortedCubes.push(cube);
      });
      break;
    }
  }

  return {
    orbitPivot,
    propRoot,
    chartBars,
    spinningCoin,
    trailParticles,
    sortedCubes,
  };
}

// ============================================================================
// 5. SOMBRA RADIAL SUAVE OPCIONAL (CERO DISCO DE CRISTAL, CERO ARO)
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
