import * as THREE from 'three';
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
  leftHand: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  faceY: number;
  faceZ: number;
  headTopY: number;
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

export interface BuiltPedestalParts {
  group: THREE.Group;
  shadowMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
}

let sharedShadowTex: THREE.CanvasTexture | null = null;

function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedShadowTex) return sharedShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, 'rgba(3, 5, 10, 0.72)');
    grad.addColorStop(0.55, 'rgba(3, 5, 10, 0.30)');
    grad.addColorStop(1, 'rgba(3, 5, 10, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  sharedShadowTex = new THREE.CanvasTexture(canvas);
  sharedShadowTex.needsUpdate = true;
  return sharedShadowTex;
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

function createFourPointStarGeo(outer = 0.18, inner = 0.062, depth = 0.05): THREE.ExtrudeGeometry {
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
    bevelSize: 0.018,
    bevelThickness: 0.018,
    bevelSegments: 5,
  });
  geo.center();
  return geo;
}

function enableShadows(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

// ============================================================================
// 1. CUERPOS MULTIPIEZA (SILUETAS ÚNICAS)
// ============================================================================
export function buildToyBody(
  bodyType: ToyBodyType,
  palette: BotMaterialPalette
): BuiltBodyParts {
  const group = new THREE.Group();
  let leftHand: THREE.Object3D | null = null;
  let rightHand: THREE.Object3D | null = null;
  let faceY = 0.08;
  let faceZ = 0.54;
  let headTopY = 0.78;

  switch (bodyType) {
    case 'organicCube': {
      // Raúl: cubo orgánico inflado en verde esmeralda + panza verde bosque + manitos píldora
      const sq = createRoundedRectShape(1.06, 1.02, 0.34);
      const bodyGeo = new THREE.ExtrudeGeometry(sq, {
        depth: 0.44,
        bevelEnabled: true,
        bevelSegments: 14,
        steps: 1,
        bevelSize: 0.22,
        bevelThickness: 0.24,
        curveSegments: 28,
      });
      bodyGeo.center();
      const mainMesh = new THREE.Mesh(bodyGeo, palette.primaryVinyl);
      mainMesh.scale.set(0.95, 0.94, 0.92);
      group.add(mainMesh);

      // Panza / base frontal en verde bosque más oscuro
      const bellyShape = createRoundedRectShape(0.76, 0.36, 0.16);
      const bellyGeo = new THREE.ExtrudeGeometry(bellyShape, {
        depth: 0.08,
        bevelEnabled: true,
        bevelSegments: 6,
        bevelSize: 0.04,
        bevelThickness: 0.04,
      });
      bellyGeo.center();
      const bellyMesh = new THREE.Mesh(bellyGeo, palette.secondaryVinyl);
      bellyMesh.position.set(0, -0.32, 0.39);
      group.add(bellyMesh);

      // Base inferior bitono
      const baseFoot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.52, 0.44, 0.14, 28),
        palette.secondaryVinyl
      );
      baseFoot.position.set(0, -0.66, 0);
      group.add(baseFoot);

      // Dos pequeñas manitos flotantes tipo píldora a los costados
      const handGeo = new THREE.CapsuleGeometry(0.095, 0.15, 8, 16);
      leftHand = new THREE.Mesh(handGeo, palette.primaryVinyl);
      leftHand.position.set(-0.86, -0.12, 0.12);
      leftHand.rotation.z = 0.28;

      rightHand = new THREE.Mesh(handGeo, palette.primaryVinyl);
      rightHand.position.set(0.86, -0.12, 0.12);
      rightHand.rotation.z = -0.28;

      group.add(leftHand, rightHand);
      faceY = 0.14;
      faceZ = 0.44;
      headTopY = 0.72;
      break;
    }

    case 'owlCapsule': {
      // José: búho-cápsula estilizado ámbar + base/alas grafito obsidiana + orejas/plumas arriba
      const bodyGeo = new THREE.CapsuleGeometry(0.58, 0.34, 20, 32);
      const mainMesh = new THREE.Mesh(bodyGeo, palette.primaryVinyl);
      mainMesh.scale.set(1.02, 1.0, 0.88);
      group.add(mainMesh);

      // Base y pecho inferior en grafito obsidiana
      const lowerCup = new THREE.Mesh(
        new THREE.SphereGeometry(0.595, 28, 18, 0, Math.PI * 2, Math.PI * 0.56, Math.PI * 0.44),
        palette.secondaryVinyl
      );
      lowerCup.scale.set(1.03, 1.05, 0.9);
      lowerCup.position.set(0, -0.15, 0);
      group.add(lowerCup);

      // Alas laterales estilizadas pegadas/semi-flotantes en grafito obsidiana
      const wingGeo = new THREE.CapsuleGeometry(0.085, 0.32, 8, 16);
      wingGeo.scale(0.65, 1.0, 1.25);
      leftHand = new THREE.Mesh(wingGeo, palette.secondaryVinyl);
      leftHand.position.set(-0.66, -0.1, 0.05);
      leftHand.rotation.z = 0.18;

      rightHand = new THREE.Mesh(wingGeo, palette.secondaryVinyl);
      rightHand.position.set(0.66, -0.1, 0.05);
      rightHand.rotation.z = -0.18;
      group.add(leftHand, rightHand);

      // Orejas / plumas geométricas de búho arriba
      const earGeo = new THREE.ConeGeometry(0.16, 0.36, 4);
      earGeo.rotateY(Math.PI / 4);
      const leftEar = new THREE.Mesh(earGeo, palette.primaryVinyl);
      leftEar.position.set(-0.4, 0.74, 0.06);
      leftEar.rotation.set(0.08, 0, 0.38);

      const rightEar = new THREE.Mesh(earGeo, palette.primaryVinyl);
      rightEar.position.set(0.4, 0.74, 0.06);
      rightEar.rotation.set(0.08, 0, -0.38);

      // Puntas oscuras sutiles en las plumas
      const tipGeo = new THREE.ConeGeometry(0.09, 0.16, 4);
      tipGeo.rotateY(Math.PI / 4);
      const leftTip = new THREE.Mesh(tipGeo, palette.secondaryVinyl);
      leftTip.position.set(0, 0.11, 0);
      leftEar.add(leftTip);
      const rightTip = new THREE.Mesh(tipGeo, palette.secondaryVinyl);
      rightTip.position.set(0, 0.11, 0);
      rightEar.add(rightTip);

      group.add(leftEar, rightEar);
      faceY = 0.16;
      faceZ = 0.52;
      headTopY = 0.78;
      break;
    }

    case 'androidChubby': {
      // Asistente Personal: cápsula-androide chubby blanco porcelana + cintura celeste + pods laterales
      const headTorso = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.59, 0.3, 22, 32),
        palette.primaryVinyl
      );
      headTorso.scale.set(1.04, 0.98, 0.9);
      group.add(headTorso);

      // Cintura / faja en celeste cielo
      const belt = new THREE.Mesh(
        new THREE.TorusGeometry(0.565, 0.068, 14, 40),
        palette.secondaryVinyl
      );
      belt.rotation.x = Math.PI / 2;
      belt.scale.set(1.03, 0.9, 1.0);
      belt.position.set(0, -0.22, 0);
      group.add(belt);

      // Dos auriculares / anillos flotantes a los costados
      const podGroupL = new THREE.Group();
      const ringGeo = new THREE.TorusGeometry(0.155, 0.042, 12, 28);
      const podDiscGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.04, 20);
      podDiscGeo.rotateZ(Math.PI / 2);

      const ringL = new THREE.Mesh(ringGeo, palette.secondaryVinyl);
      ringL.rotation.y = Math.PI / 2;
      const coreL = new THREE.Mesh(podDiscGeo, palette.emissiveCore);
      podGroupL.add(ringL, coreL);
      podGroupL.position.set(-0.76, 0.14, 0.02);

      const podGroupR = podGroupL.clone();
      podGroupR.position.set(0.76, 0.14, 0.02);
      group.add(podGroupL, podGroupR);

      // Manitos chubby flotantes en porcelana
      const mittGeo = new THREE.SphereGeometry(0.115, 18, 16);
      mittGeo.scale(0.85, 1.25, 0.9);
      leftHand = new THREE.Mesh(mittGeo, palette.primaryVinyl);
      leftHand.position.set(-0.78, -0.26, 0.16);
      rightHand = new THREE.Mesh(mittGeo, palette.primaryVinyl);
      rightHand.position.set(0.78, -0.26, 0.16);
      group.add(leftHand, rightHand);

      faceY = 0.15;
      faceZ = 0.53;
      headTopY = 0.78;
      break;
    }

    case 'flameDrop': {
      // Creador de Contenido: gota-llama suave asimétrica en coral vibrante + base salmón cálido
      const points: THREE.Vector2[] = [];
      const segments = 24;
      for (let i = 0; i <= segments; i += 1) {
        const t = i / segments;
        const y = -0.68 + t * 1.54;
        // Perfil de gota regordeta abajo que se afina suavemente arriba
        const r =
          t < 0.35
            ? Math.sin((t / 0.35) * (Math.PI / 2)) * 0.65
            : Math.cos(((t - 0.35) / 0.65) * (Math.PI / 2)) * 0.65 * (1 - 0.18 * t);
        points.push(new THREE.Vector2(Math.max(0.001, r), y));
      }
      const latheGeo = new THREE.LatheGeometry(points, 36);
      const dropMesh = new THREE.Mesh(latheGeo, palette.primaryVinyl);
      dropMesh.scale.set(1.0, 1.0, 0.9);
      group.add(dropMesh);

      // Mechón / cresta de llama asimétrica arriba
      const tuftGeo = new THREE.ConeGeometry(0.2, 0.42, 20);
      const tuft = new THREE.Mesh(tuftGeo, palette.primaryVinyl);
      tuft.position.set(0.12, 0.78, -0.02);
      tuft.rotation.z = -0.36;
      group.add(tuft);

      // Base / pancita degradada en salmón cálido
      const warmBelly = new THREE.Mesh(
        new THREE.SphereGeometry(0.46, 24, 18),
        palette.secondaryVinyl
      );
      warmBelly.scale.set(1.05, 0.78, 0.52);
      warmBelly.position.set(0, -0.28, 0.37);
      group.add(warmBelly);

      // Manitos dinámicas flotantes
      const handGeo = new THREE.CapsuleGeometry(0.088, 0.13, 8, 16);
      leftHand = new THREE.Mesh(handGeo, palette.secondaryVinyl);
      leftHand.position.set(-0.78, -0.14, 0.14);
      leftHand.rotation.z = 0.35;

      rightHand = new THREE.Mesh(handGeo, palette.secondaryVinyl);
      rightHand.position.set(0.78, -0.14, 0.14);
      rightHand.rotation.z = -0.35;
      group.add(leftHand, rightHand);

      faceY = -0.02;
      faceZ = 0.56;
      headTopY = 0.88;
      break;
    }

    case 'hoodedSphere': {
      // Investigador GrokAR: esfera encapuchada / cápsula cuello alto violeta profundo + interior oscuro
      const hoodOuter = new THREE.Mesh(
        new THREE.SphereGeometry(0.66, 32, 28),
        palette.primaryVinyl
      );
      hoodOuter.scale.set(1.02, 1.06, 0.96);
      group.add(hoodOuter);

      // Pico sutil de capucha arriba al frente
      const hoodPeak = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.28, 20),
        palette.primaryVinyl
      );
      hoodPeak.position.set(0, 0.63, 0.16);
      hoodPeak.rotation.x = 0.55;
      group.add(hoodPeak);

      // Cavidad interior oscura del rostro bajo la capucha
      const innerFace = new THREE.Mesh(
        new THREE.SphereGeometry(0.5, 26, 22),
        palette.secondaryVinyl
      );
      innerFace.scale.set(0.98, 0.86, 0.65);
      innerFace.position.set(0, 0.08, 0.28);
      group.add(innerFace);

      // Cuello alto / capa inferior con reborde en lavanda neón
      const highCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.48, 0.58, 0.36, 28),
        palette.primaryVinyl
      );
      highCollar.position.set(0, -0.5, 0);
      group.add(highCollar);

      const collarTrim = new THREE.Mesh(
        new THREE.TorusGeometry(0.51, 0.042, 12, 36),
        palette.satinMetal
      );
      collarTrim.rotation.x = Math.PI / 2 + 0.12;
      collarTrim.position.set(0, -0.34, 0.04);
      group.add(collarTrim);

      faceY = 0.1;
      faceZ = 0.58;
      headTopY = 0.78;
      break;
    }

    case 'softCloud': {
      // Nube Suave: cuerpo esponjoso multi-lóbulo con base mullida
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.56, 28, 24),
        palette.primaryVinyl
      );
      core.scale.set(1.18, 0.9, 0.92);
      core.position.set(0, -0.02, 0);
      group.add(core);

      const puffSpecs: Array<[number, number, number, number]> = [
        [-0.42, 0.16, -0.02, 0.34],
        [0.42, 0.16, -0.02, 0.34],
        [0, 0.36, -0.04, 0.38],
        [-0.36, -0.26, 0.04, 0.3],
        [0.36, -0.26, 0.04, 0.3],
      ];
      for (const [x, y, z, r] of puffSpecs) {
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(r, 22, 18),
          palette.primaryVinyl
        );
        puff.position.set(x, y, z);
        group.add(puff);
      }

      const lowerMist = new THREE.Mesh(
        new THREE.SphereGeometry(0.42, 20, 16),
        palette.secondaryVinyl
      );
      lowerMist.scale.set(1.3, 0.45, 0.72);
      lowerMist.position.set(0, -0.44, 0.06);
      group.add(lowerMist);

      faceY = 0.04;
      faceZ = 0.54;
      headTopY = 0.76;
      break;
    }

    case 'cuteGhost': {
      // Fantasmita: domo suave con faldón ondulado flotante y manitos tiernas
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.58, 30, 22, 0, Math.PI * 2, 0, Math.PI * 0.55),
        palette.primaryVinyl
      );
      dome.position.set(0, 0.16, 0);
      group.add(dome);

      const skirt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.575, 0.62, 0.72, 32, 1, false),
        palette.primaryVinyl
      );
      skirt.position.set(0, -0.18, 0);
      group.add(skirt);

      // Onditas suaves en la base
      for (let i = 0; i < 6; i += 1) {
        const angle = (i / 6) * Math.PI * 2;
        const lobe = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 16, 14),
          i % 2 === 0 ? palette.primaryVinyl : palette.secondaryVinyl
        );
        lobe.position.set(Math.cos(angle) * 0.42, -0.54, Math.sin(angle) * 0.42);
        group.add(lobe);
      }

      const stubGeo = new THREE.CapsuleGeometry(0.085, 0.12, 8, 14);
      leftHand = new THREE.Mesh(stubGeo, palette.primaryVinyl);
      leftHand.position.set(-0.66, -0.06, 0.18);
      leftHand.rotation.z = 0.42;
      rightHand = new THREE.Mesh(stubGeo, palette.primaryVinyl);
      rightHand.position.set(0.66, -0.06, 0.18);
      rightHand.rotation.z = -0.42;
      group.add(leftHand, rightHand);

      faceY = 0.12;
      faceZ = 0.58;
      headTopY = 0.76;
      break;
    }

    case 'roundedDiamond': {
      // Diamante Redondeado: gema facetada suave con cintura metálica
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.74, 2),
        palette.primaryVinyl
      );
      gem.scale.set(0.95, 1.12, 0.85);
      group.add(gem);

      const facetBand = new THREE.Mesh(
        new THREE.TorusGeometry(0.6, 0.048, 14, 36),
        palette.secondaryVinyl
      );
      facetBand.rotation.x = Math.PI / 2;
      facetBand.scale.set(1.04, 0.9, 1);
      facetBand.position.set(0, -0.18, 0);
      group.add(facetBand);

      const shardGeo = new THREE.OctahedronGeometry(0.11, 1);
      leftHand = new THREE.Mesh(shardGeo, palette.accentMetal);
      leftHand.position.set(-0.82, -0.05, 0.12);
      rightHand = new THREE.Mesh(shardGeo, palette.accentMetal);
      rightHand.position.set(0.82, -0.05, 0.12);
      group.add(leftHand, rightHand);

      faceY = 0.1;
      faceZ = 0.58;
      headTopY = 0.84;
      break;
    }

    case 'retroRobot': {
      // Robot Retro: cabeza CRT biselada + orejeras metálicas + torso compacto
      const crtShape = createRoundedRectShape(1.12, 0.86, 0.22);
      const crtGeo = new THREE.ExtrudeGeometry(crtShape, {
        depth: 0.44,
        bevelEnabled: true,
        bevelSegments: 10,
        steps: 1,
        bevelSize: 0.14,
        bevelThickness: 0.16,
        curveSegments: 20,
      });
      crtGeo.center();
      const headMesh = new THREE.Mesh(crtGeo, palette.primaryVinyl);
      headMesh.position.set(0, 0.14, 0);
      group.add(headMesh);

      // Cuerpo retro compacto debajo
      const torso = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.48, 0.34, 24),
        palette.secondaryVinyl
      );
      torso.position.set(0, -0.52, 0);
      group.add(torso);

      // Orejeras / diales laterales metálicos
      const dialGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 20);
      dialGeo.rotateZ(Math.PI / 2);
      const dialL = new THREE.Mesh(dialGeo, palette.satinMetal);
      dialL.position.set(-0.74, 0.14, 0);
      const dialR = new THREE.Mesh(dialGeo, palette.satinMetal);
      dialR.position.set(0.74, 0.14, 0);
      group.add(dialL, dialR);

      // Manitos mecánicas redondeadas
      const clawGeo = new THREE.SphereGeometry(0.1, 14, 14);
      leftHand = new THREE.Mesh(clawGeo, palette.satinMetal);
      leftHand.position.set(-0.68, -0.44, 0.14);
      rightHand = new THREE.Mesh(clawGeo, palette.satinMetal);
      rightHand.position.set(0.68, -0.44, 0.14);
      group.add(leftHand, rightHand);

      faceY = 0.14;
      faceZ = 0.4;
      headTopY = 0.72;
      break;
    }

    case 'bentoFolder':
    default: {
      // Organizador de Descargas: cajita bento / carpeta redondeada rosa cuarzo + base crema-grisácea
      const bentoShape = createRoundedRectShape(1.18, 0.88, 0.26);
      const upperGeo = new THREE.ExtrudeGeometry(bentoShape, {
        depth: 0.46,
        bevelEnabled: true,
        bevelSegments: 12,
        steps: 1,
        bevelSize: 0.18,
        bevelThickness: 0.2,
        curveSegments: 24,
      });
      upperGeo.center();
      const upperBox = new THREE.Mesh(upperGeo, palette.primaryVinyl);
      upperBox.position.set(0, 0.06, 0);
      group.add(upperBox);

      // Base crema-grisácea limpia tipo bandeja bento inferior
      const trayShape = createRoundedRectShape(1.14, 0.28, 0.12);
      const trayGeo = new THREE.ExtrudeGeometry(trayShape, {
        depth: 0.44,
        bevelEnabled: true,
        bevelSegments: 8,
        steps: 1,
        bevelSize: 0.16,
        bevelThickness: 0.18,
      });
      trayGeo.center();
      const lowerTray = new THREE.Mesh(trayGeo, palette.secondaryVinyl);
      lowerTray.position.set(0, -0.46, 0);
      group.add(lowerTray);

      // Banda divisoria satinada limpia
      const divider = new THREE.Mesh(
        new THREE.BoxGeometry(1.36, 0.035, 0.78),
        palette.accentMetal
      );
      divider.position.set(0, -0.31, 0);
      group.add(divider);

      // Manitos prolijas redondeadas
      const nubGeo = new THREE.SphereGeometry(0.1, 16, 14);
      nubGeo.scale(0.9, 1.1, 0.9);
      leftHand = new THREE.Mesh(nubGeo, palette.secondaryVinyl);
      leftHand.position.set(-0.88, -0.1, 0.1);
      rightHand = new THREE.Mesh(nubGeo, palette.secondaryVinyl);
      rightHand.position.set(0.88, -0.1, 0.1);
      group.add(leftHand, rightHand);

      faceY = 0.08;
      faceZ = 0.44;
      headTopY = 0.56;
      break;
    }
  }

  enableShadows(group);
  return { group, leftHand, rightHand, faceY, faceZ, headTopY };
}

// ============================================================================
// 2. CARAS Y EXPRESIONES ÚNICAS (CERO MOLDES REPETIDOS)
// ============================================================================
export function buildToyFace(
  faceStyle: ToyFaceStyle,
  palette: BotMaterialPalette,
  faceY: number,
  faceZ: number
): BuiltFaceParts {
  const group = new THREE.Group();
  group.position.set(0, faceY, faceZ);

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
      // Raúl: ojos redondeados expresivos con párpados sutiles + anteojos rectangulares titanio
      const eyeGeo = new THREE.SphereGeometry(0.088, 18, 16);
      eyeGeo.scale(0.95, 1.12, 0.5);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      leftEye.position.set(-0.21, 0, 0.02);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      rightEye.position.set(0.21, 0, 0.02);

      // Brillo especular en cada ojo
      const glintGeo = new THREE.SphereGeometry(0.026, 10, 10);
      const glintL = new THREE.Mesh(glintGeo, palette.eyeHighlight);
      glintL.position.set(0.028, 0.034, 0.042);
      leftEye.add(glintL);
      const glintR = glintL.clone();
      rightEye.add(glintR);

      // Párpados superiores sutiles
      const lidGeo = new THREE.CapsuleGeometry(0.022, 0.13, 6, 12);
      lidGeo.rotateZ(Math.PI / 2);
      const lidL = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      lidL.position.set(-0.21, 0.105, 0.035);
      const lidR = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      lidR.position.set(0.21, 0.105, 0.035);
      leftBrow = lidL;
      rightBrow = lidR;

      pupilsGroup.add(leftEye, rightEye);
      group.add(lidL, lidR);
      blinkTargets.push(leftEye, rightEye);

      // Anteojos rectangulares finos de arquitecto en titanio oscuro + cristal
      const specsGroup = new THREE.Group();
      specsGroup.position.set(0, 0, 0.068);

      const buildRectFrame = (xOffset: number) => {
        const frame = new THREE.Group();
        frame.position.x = xOffset;
        const w = 0.31;
        const h = 0.22;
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
        lens.position.z = 0.004;

        frame.add(topBar, botBar, lBar, rBar, lens);
        return frame;
      };

      const bridge = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.022, 0.024),
        palette.satinMetal
      );
      bridge.position.y = 0.03;

      specsGroup.add(buildRectFrame(-0.21), buildRectFrame(0.21), bridge);
      group.add(specsGroup);
      break;
    }

    case 'owlAnalytical': {
      // José: ojos afilados analíticos + cejas sutiles articuladas + lentes redondos dorados + piquito
      const eyeGeo = new THREE.CapsuleGeometry(0.056, 0.085, 8, 16);
      eyeGeo.scale(1.0, 1.0, 0.55);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      leftEye.position.set(-0.205, 0, 0.02);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      rightEye.position.set(0.205, 0, 0.02);

      const glintGeo = new THREE.SphereGeometry(0.022, 10, 10);
      const glintL = new THREE.Mesh(glintGeo, palette.eyeHighlight);
      glintL.position.set(0.02, 0.035, 0.035);
      leftEye.add(glintL);
      rightEye.add(glintL.clone());

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);

      // Cejas analíticas articuladas
      const browGeo = new THREE.CapsuleGeometry(0.022, 0.16, 6, 12);
      browGeo.rotateZ(Math.PI / 2);
      leftBrow = new THREE.Mesh(browGeo, palette.secondaryVinyl);
      leftBrow.position.set(-0.21, 0.17, 0.05);
      leftBrow.rotation.z = -0.12;

      rightBrow = new THREE.Mesh(browGeo, palette.secondaryVinyl);
      rightBrow.position.set(0.21, 0.17, 0.05);
      rightBrow.rotation.z = 0.12;
      group.add(leftBrow, rightBrow);

      // Mini pico geométrico de búho
      const beakGeo = new THREE.ConeGeometry(0.058, 0.11, 4);
      beakGeo.rotateX(Math.PI);
      beakGeo.rotateY(Math.PI / 4);
      const beak = new THREE.Mesh(beakGeo, palette.satinMetal);
      beak.position.set(0, -0.12, 0.06);
      group.add(beak);

      // Lentes redondos con marco dorado fino
      const specsGroup = new THREE.Group();
      specsGroup.position.set(0, 0, 0.062);
      const rimGeo = new THREE.TorusGeometry(0.165, 0.017, 14, 36);
      const lensGeo = new THREE.CircleGeometry(0.155, 28);

      const rimL = new THREE.Mesh(rimGeo, palette.satinMetal);
      rimL.position.x = -0.205;
      const lensL = new THREE.Mesh(lensGeo, palette.frostedGlass);
      lensL.position.set(-0.205, 0, 0.003);

      const rimR = new THREE.Mesh(rimGeo, palette.satinMetal);
      rimR.position.x = 0.205;
      const lensR = new THREE.Mesh(lensGeo, palette.frostedGlass);
      lensR.position.set(0.205, 0, 0.003);

      const bridge = new THREE.Mesh(
        new THREE.TorusGeometry(0.055, 0.014, 10, 20, Math.PI),
        palette.satinMetal
      );
      bridge.position.set(0, 0.02, 0);

      specsGroup.add(rimL, lensL, rimR, lensR, bridge);
      group.add(specsGroup);
      break;
    }

    case 'ledVisor': {
      // Asistente Personal: visor frontal negro brillante curvo + 2 ojos LED cian que cambian de forma
      const visorShape = createRoundedRectShape(0.84, 0.42, 0.18);
      const visorGeo = new THREE.ExtrudeGeometry(visorShape, {
        depth: 0.06,
        bevelEnabled: true,
        bevelSegments: 10,
        bevelSize: 0.035,
        bevelThickness: 0.04,
      });
      visorGeo.center();
      const visorMesh = new THREE.Mesh(visorGeo, palette.darkVisorGlass);
      visorMesh.position.set(0, 0, 0.01);
      // Leve curvatura envolvente
      visorMesh.scale.set(1.0, 1.0, 0.85);
      group.add(visorMesh);

      // Marco fino metálico alrededor del visor
      const bezelShape = createRoundedRectShape(0.89, 0.47, 0.2);
      const holePath = createRoundedRectShape(0.83, 0.41, 0.17);
      bezelShape.holes.push(holePath);
      const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
        depth: 0.03,
        bevelEnabled: true,
        bevelSize: 0.01,
        bevelThickness: 0.01,
        bevelSegments: 4,
      });
      bezelGeo.center();
      const bezelMesh = new THREE.Mesh(bezelGeo, palette.satinMetal);
      bezelMesh.position.set(0, 0, 0.015);
      group.add(bezelMesh);

      // Modo 1: Ojos LED cian cápsula en reposo
      ledNormalGroup = new THREE.Group();
      const ledPillGeo = new THREE.CapsuleGeometry(0.048, 0.11, 8, 16);
      ledPillGeo.scale(1, 1, 0.35);
      const ledL = new THREE.Mesh(ledPillGeo, palette.emissiveCore);
      ledL.position.set(-0.2, 0, 0.068);
      const ledR = new THREE.Mesh(ledPillGeo, palette.emissiveCore);
      ledR.position.set(0.2, 0, 0.068);
      ledNormalGroup.add(ledL, ledR);
      blinkTargets.push(ledL, ledR);
      pupilsGroup.add(ledNormalGroup);

      // Modo 2: Barras ecualizadoras animadas al pensar/trabajar
      ledBarsGroup = new THREE.Group();
      const barGeo = new THREE.BoxGeometry(0.036, 0.14, 0.02);
      for (const side of [-0.2, 0.2]) {
        for (let b = -1; b <= 1; b += 1) {
          const bar = new THREE.Mesh(barGeo, palette.emissiveCore);
          bar.position.set(side + b * 0.055, 0, 0.068);
          ledBarsGroup.add(bar);
        }
      }
      ledBarsGroup.visible = false;
      pupilsGroup.add(ledBarsGroup);

      // Modo 3: Ojos felices ^ ^ al terminar (done)
      ledHappyGroup = new THREE.Group();
      const happyArcGeo = new THREE.TorusGeometry(0.085, 0.024, 10, 24, Math.PI * 0.85);
      const happyL = new THREE.Mesh(happyArcGeo, palette.emissiveCore);
      happyL.rotation.z = Math.PI * 0.075;
      happyL.position.set(-0.2, -0.02, 0.068);
      const happyR = happyL.clone();
      happyR.position.set(0.2, -0.02, 0.068);
      ledHappyGroup.add(happyL, happyR);
      ledHappyGroup.visible = false;
      pupilsGroup.add(ledHappyGroup);
      break;
    }

    case 'sparkleBlush': {
      // Creador de Contenido: ojos grandes vivaces con doble catchlight + mejillas con rubor cálido
      const bigEyeGeo = new THREE.SphereGeometry(0.115, 22, 18);
      bigEyeGeo.scale(0.94, 1.14, 0.52);

      const leftEye = new THREE.Mesh(bigEyeGeo, palette.eyeDark);
      leftEye.position.set(-0.205, 0.02, 0.02);
      const rightEye = new THREE.Mesh(bigEyeGeo, palette.eyeDark);
      rightEye.position.set(0.205, 0.02, 0.02);

      const mainSparkleGeo = new THREE.SphereGeometry(0.036, 12, 12);
      const subSparkleGeo = new THREE.SphereGeometry(0.018, 8, 8);

      for (const eye of [leftEye, rightEye]) {
        const s1 = new THREE.Mesh(mainSparkleGeo, palette.eyeHighlight);
        s1.position.set(0.034, 0.045, 0.052);
        const s2 = new THREE.Mesh(subSparkleGeo, palette.eyeHighlight);
        s2.position.set(-0.032, -0.036, 0.05);
        eye.add(s1, s2);
      }

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);

      // Rubor cálido en las mejillas
      const blushMat = createVinylMaterial('#FB7185', { roughness: 0.75, clearcoat: 0 });
      blushMat.emissive = new THREE.Color('#F43F5E');
      blushMat.emissiveIntensity = 0.28;
      const blushGeo = new THREE.SphereGeometry(0.075, 14, 12);
      blushGeo.scale(1.35, 0.72, 0.25);

      const blushL = new THREE.Mesh(blushGeo, blushMat);
      blushL.position.set(-0.33, -0.12, 0.01);
      const blushR = new THREE.Mesh(blushGeo, blushMat);
      blushR.position.set(0.33, -0.12, 0.01);
      group.add(blushL, blushR);

      // Pequeña sonrisa expresiva
      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.055, 0.014, 8, 20, Math.PI * 0.85),
        palette.eyeDark
      );
      smile.rotation.z = Math.PI + Math.PI * 0.075;
      smile.position.set(0, -0.09, 0.04);
      group.add(smile);
      break;
    }

    case 'scannerMonocle': {
      // Investigador GrokAR: 1 ojo expresivo + 1 monóculo/lente óptico luminoso tipo escáner cian
      const leftEyeGeo = new THREE.CapsuleGeometry(0.052, 0.09, 8, 16);
      leftEyeGeo.scale(1, 1, 0.45);
      const leftEyeMat = createEmissiveCoreMaterial('#E9D5FF', 0.9);
      const leftEye = new THREE.Mesh(leftEyeGeo, leftEyeMat);
      leftEye.position.set(-0.19, 0, 0.02);
      pupilsGroup.add(leftEye);
      blinkTargets.push(leftEye);

      // Ceja aguda sobre ojo izquierdo
      const browGeo = new THREE.BoxGeometry(0.16, 0.028, 0.025);
      leftBrow = new THREE.Mesh(browGeo, palette.satinMetal);
      leftBrow.position.set(-0.19, 0.13, 0.035);
      leftBrow.rotation.z = -0.18;
      group.add(leftBrow);

      // Monóculo / Escáner óptico en el ojo derecho
      const monocleGroup = new THREE.Group();
      monocleGroup.position.set(0.19, 0.01, 0.045);

      const outerRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.165, 0.028, 16, 36),
        palette.accentMetal
      );
      const sideLug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.07, 12),
        palette.satinMetal
      );
      sideLug.rotation.z = Math.PI / 2;
      sideLug.position.set(0.18, 0.03, 0);

      const scannerLens = new THREE.Mesh(
        new THREE.CircleGeometry(0.148, 28),
        palette.frostedGlass
      );
      scannerLens.position.z = 0.005;

      // Retícula interior cian luminosa que gira al investigar
      const reticleGroup = new THREE.Group();
      const innerRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.082, 0.014, 10, 28, Math.PI * 1.45),
        palette.emissiveCore
      );
      const centerDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.034, 12, 12),
        palette.emissiveCore
      );
      reticleGroup.add(innerRing, centerDot);
      reticleGroup.position.z = 0.014;
      scannerReticle = reticleGroup;

      monocleGroup.add(outerRing, sideLug, scannerLens, reticleGroup);
      group.add(monocleGroup);
      break;
    }

    case 'minimalDots': {
      // Minimalista | | : dos ojos cápsula limpios verticales
      const pillGeo = new THREE.CapsuleGeometry(0.044, 0.14, 8, 16);
      pillGeo.scale(1, 1, 0.52);

      const leftEye = new THREE.Mesh(pillGeo, palette.eyeDark);
      leftEye.position.set(-0.185, 0.02, 0.028);
      const rightEye = new THREE.Mesh(pillGeo, palette.eyeDark);
      rightEye.position.set(0.185, 0.02, 0.028);

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);
      break;
    }

    case 'chillRelaxed': {
      // Chill / relajados: ojos semi-entrecerrados con párpados suaves y media sonrisa
      const eyeGeo = new THREE.SphereGeometry(0.082, 18, 16);
      eyeGeo.scale(1.05, 0.85, 0.5);

      const leftEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      leftEye.position.set(-0.195, -0.01, 0.022);
      const rightEye = new THREE.Mesh(eyeGeo, palette.eyeDark);
      rightEye.position.set(0.195, -0.01, 0.022);

      const lidGeo = new THREE.BoxGeometry(0.2, 0.068, 0.05);
      leftBrow = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      leftBrow.position.set(-0.195, 0.055, 0.045);
      rightBrow = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      rightBrow.position.set(0.195, 0.055, 0.045);

      const smirk = new THREE.Mesh(
        new THREE.TorusGeometry(0.06, 0.014, 8, 18, Math.PI * 0.7),
        palette.eyeDark
      );
      smirk.rotation.z = Math.PI + 0.32;
      smirk.position.set(0.02, -0.11, 0.035);

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);
      group.add(leftBrow, rightBrow, smirk);
      break;
    }

    case 'happyArcs': {
      // Felices ^ ^ : arcos sonrientes + rubor cálido sutil
      const arcGeo = new THREE.TorusGeometry(0.09, 0.024, 10, 24, Math.PI * 0.86);
      const arcL = new THREE.Mesh(arcGeo, palette.eyeDark);
      arcL.rotation.z = Math.PI * 0.07;
      arcL.position.set(-0.195, -0.02, 0.032);
      const arcR = arcL.clone();
      arcR.position.set(0.195, -0.02, 0.032);

      pupilsGroup.add(arcL, arcR);
      blinkTargets.push(arcL, arcR);

      const blushMat = createVinylMaterial('#FB7185', { roughness: 0.72, clearcoat: 0 });
      const blushGeo = new THREE.SphereGeometry(0.062, 12, 10);
      blushGeo.scale(1.3, 0.65, 0.25);
      const blushL = new THREE.Mesh(blushGeo, blushMat);
      blushL.position.set(-0.31, -0.1, 0.02);
      const blushR = new THREE.Mesh(blushGeo, blushMat);
      blushR.position.set(0.31, -0.1, 0.02);

      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.055, 0.015, 8, 20, Math.PI * 0.85),
        palette.eyeDark
      );
      smile.rotation.z = Math.PI + Math.PI * 0.075;
      smile.position.set(0, -0.1, 0.035);
      group.add(blushL, blushR, smile);
      break;
    }

    case 'curiousBento':
    default: {
      // Organizador de Descargas: ojos chicos, prolijos y súper expresivos (parpadeo rápido)
      const neatEyeGeo = new THREE.SphereGeometry(0.068, 18, 16);
      neatEyeGeo.scale(0.92, 1.18, 0.55);

      const leftEye = new THREE.Mesh(neatEyeGeo, palette.eyeDark);
      leftEye.position.set(-0.175, 0.02, 0.025);
      const rightEye = new THREE.Mesh(neatEyeGeo, palette.eyeDark);
      rightEye.position.set(0.175, 0.02, 0.025);

      const glintGeo = new THREE.SphereGeometry(0.022, 10, 10);
      for (const eye of [leftEye, rightEye]) {
        const g = new THREE.Mesh(glintGeo, palette.eyeHighlight);
        g.position.set(0.022, 0.03, 0.035);
        eye.add(g);
      }

      pupilsGroup.add(leftEye, rightEye);
      blinkTargets.push(leftEye, rightEye);

      // Cejas chiquitas curiosas
      const tinyBrowGeo = new THREE.CapsuleGeometry(0.016, 0.075, 6, 10);
      tinyBrowGeo.rotateZ(Math.PI / 2);
      leftBrow = new THREE.Mesh(tinyBrowGeo, palette.eyeDark);
      leftBrow.position.set(-0.175, 0.135, 0.025);
      leftBrow.rotation.z = 0.1;

      rightBrow = new THREE.Mesh(tinyBrowGeo, palette.eyeDark);
      rightBrow.position.set(0.175, 0.135, 0.025);
      rightBrow.rotation.z = -0.1;

      // Boquita prolija minimalista
      const neatMouth = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.014, 0.05, 6, 10),
        palette.eyeDark
      );
      neatMouth.rotation.z = Math.PI / 2;
      neatMouth.position.set(0, -0.085, 0.025);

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
// 3. ACCESORIOS CARACTERÍSTICOS EN CABEZA / CUERPO
// ============================================================================
export function buildToyAccessory(
  accessory: ToyHeadAccessory,
  palette: BotMaterialPalette,
  headTopY: number,
  faceZ: number
): BuiltAccessoryParts {
  const group = new THREE.Group();
  let orbitRingA: THREE.Object3D | null = null;
  let orbitRingB: THREE.Object3D | null = null;
  let hingedLid: THREE.Object3D | null = null;
  let floatingHalo: THREE.Object3D | null = null;

  switch (accessory) {
    case 'techVisorBadge': {
      // Raúl: mini visera/gorra técnica arriba + insignia geométrica en el pecho
      const capGroup = new THREE.Group();
      capGroup.position.set(0, headTopY - 0.03, 0.05);

      const crown = new THREE.Mesh(
        new THREE.CylinderGeometry(0.36, 0.44, 0.15, 28),
        palette.secondaryVinyl
      );
      const brimShape = createRoundedRectShape(0.68, 0.34, 0.14);
      const brimGeo = new THREE.ExtrudeGeometry(brimShape, {
        depth: 0.035,
        bevelEnabled: true,
        bevelSize: 0.012,
        bevelThickness: 0.012,
        bevelSegments: 4,
      });
      brimGeo.center();
      const brim = new THREE.Mesh(brimGeo, palette.satinMetal);
      brim.rotation.x = Math.PI / 2 + 0.16;
      brim.position.set(0, -0.05, 0.34);

      const capPip = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.04, 0.04),
        palette.emissiveCore
      );
      capPip.position.set(0, 0.01, 0.41);

      capGroup.add(crown, brim, capPip);
      group.add(capGroup);

      // Insignia geométrica en el pecho
      const badgeGroup = new THREE.Group();
      badgeGroup.position.set(0.28, -0.28, faceZ + 0.035);
      const hexFrame = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.095, 0.026, 6),
        palette.accentMetal
      );
      hexFrame.rotation.x = Math.PI / 2;
      const badgeCore = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.055, 0),
        palette.emissiveCore
      );
      badgeCore.position.z = 0.02;
      badgeGroup.add(hexFrame, badgeCore);
      group.add(badgeGroup);
      break;
    }

    case 'compassAntenna': {
      // José: antena/brújula minimalista con punta dorada luminosa arriba de la cabeza
      const mastGroup = new THREE.Group();
      mastGroup.position.set(0, headTopY, 0);

      const baseCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.15, 0.07, 20),
        palette.secondaryVinyl
      );
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.03, 0.24, 14),
        palette.satinMetal
      );
      stem.position.y = 0.14;

      const compassRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.095, 0.014, 10, 28),
        palette.satinMetal
      );
      compassRing.position.y = 0.27;

      const glowingTip = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.068, 0),
        palette.emissiveCore
      );
      glowingTip.scale.set(0.85, 1.35, 0.85);
      glowingTip.position.y = 0.27;
      floatingHalo = compassRing;

      mastGroup.add(baseCollar, stem, compassRing, glowingTip);
      group.add(mastGroup);
      break;
    }

    case 'chestCoreHalo': {
      // Asistente Personal: pequeño núcleo luminoso en el pecho + micro-halo orbital sobre la cabeza
      const coreGroup = new THREE.Group();
      coreGroup.position.set(0, -0.22, faceZ + 0.025);
      const bezel = new THREE.Mesh(
        new THREE.TorusGeometry(0.105, 0.022, 12, 28),
        palette.satinMetal
      );
      const coreGem = new THREE.Mesh(
        new THREE.SphereGeometry(0.082, 18, 16),
        palette.emissiveCore
      );
      coreGem.scale.set(1, 1, 0.55);
      coreGroup.add(bezel, coreGem);
      group.add(coreGroup);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.34, 0.024, 12, 42),
        palette.emissiveCore
      );
      halo.rotation.x = Math.PI / 2 - 0.15;
      halo.position.set(0, headTopY + 0.18, 0);
      floatingHalo = halo;
      group.add(halo);
      break;
    }

    case 'studioHeadphones': {
      // Creador de Contenido: auriculares de estudio minimalistas
      const hpGroup = new THREE.Group();
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.034, 14, 42, Math.PI * 1.06),
        palette.satinMetal
      );
      band.rotation.z = -0.03 * Math.PI;
      band.position.set(0, 0.08, 0);
      hpGroup.add(band);

      const buildEarCup = (dir: -1 | 1) => {
        const cup = new THREE.Group();
        cup.position.set(dir * 0.63, 0.04, 0.02);
        const cushion = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.18, 0.09, 24),
          palette.satinMetal
        );
        cushion.rotation.z = Math.PI / 2;
        const shell = new THREE.Mesh(
          new THREE.CylinderGeometry(0.15, 0.17, 0.09, 24),
          palette.accentMetal
        );
        shell.rotation.z = Math.PI / 2;
        shell.position.x = dir * 0.06;
        const accentRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.12, 0.015, 10, 24),
          palette.emissiveCore
        );
        accentRing.rotation.y = Math.PI / 2;
        accentRing.position.x = dir * 0.108;
        cup.add(cushion, shell, accentRing);
        return cup;
      };

      hpGroup.add(buildEarCup(-1), buildEarCup(1));
      group.add(hpGroup);
      break;
    }

    case 'twinAtomRings': {
      // Investigador GrokAR: 2 anillos orbitales finos inclinados estilo átomo/satélite
      const ringA = new THREE.Group();
      const torusA = new THREE.Mesh(
        new THREE.TorusGeometry(0.98, 0.016, 12, 64),
        palette.satinMetal
      );
      const nodeA = new THREE.Mesh(
        new THREE.SphereGeometry(0.052, 14, 14),
        palette.emissiveCore
      );
      nodeA.position.set(0.98, 0, 0);
      ringA.add(torusA, nodeA);
      ringA.rotation.set(1.12, 0.42, 0.28);

      const ringB = new THREE.Group();
      const torusB = new THREE.Mesh(
        new THREE.TorusGeometry(1.08, 0.013, 12, 64),
        palette.accentMetal
      );
      const nodeB = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 14, 14),
        palette.emissiveCore
      );
      nodeB.position.set(-1.08, 0, 0);
      ringB.add(torusB, nodeB);
      ringB.rotation.set(1.25, -0.52, -0.35);

      orbitRingA = ringA;
      orbitRingB = ringB;
      group.add(ringA, ringB);
      break;
    }

    case 'articulatedTab':
    default: {
      // Organizador de Descargas: pestaña de carpeta / tapita superior articulada
      // Brillo interno suave visible cuando la tapita se entreabre
      const innerSlotGlow = new THREE.Mesh(
        new THREE.PlaneGeometry(0.82, 0.36),
        palette.emissiveCore
      );
      innerSlotGlow.rotation.x = -Math.PI / 2;
      innerSlotGlow.position.set(0, headTopY + 0.01, 0);
      group.add(innerSlotGlow);

      // Pivote trasero para articular la apertura
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, headTopY + 0.02, -0.28);

      const lidShape = createRoundedRectShape(1.08, 0.62, 0.16);
      const lidGeo = new THREE.ExtrudeGeometry(lidShape, {
        depth: 0.065,
        bevelEnabled: true,
        bevelSize: 0.025,
        bevelThickness: 0.025,
        bevelSegments: 6,
      });
      lidGeo.center();
      const lidMesh = new THREE.Mesh(lidGeo, palette.secondaryVinyl);
      lidMesh.rotation.x = Math.PI / 2;
      lidMesh.position.set(0, 0.03, 0.28);

      // Solapa / pestaña de carpeta sobresaliendo arriba a la izquierda
      const tabShape = createRoundedRectShape(0.38, 0.16, 0.06);
      const tabGeo = new THREE.ExtrudeGeometry(tabShape, {
        depth: 0.045,
        bevelEnabled: true,
        bevelSize: 0.015,
        bevelThickness: 0.015,
        bevelSegments: 4,
      });
      tabGeo.center();
      const folderTab = new THREE.Mesh(tabGeo, palette.primaryVinyl);
      folderTab.position.set(-0.28, 0.09, 0.14);

      lidPivot.add(lidMesh, folderTab);
      hingedLid = lidPivot;
      group.add(lidPivot);
      break;
    }
  }

  enableShadows(group);
  return { group, orbitRingA, orbitRingB, hingedLid, floatingHalo };
}

// ============================================================================
// 4. PROPS FLOTANTES ORBITALES ÚNICOS
// ============================================================================
export function buildFloatingProp(
  propType: ToyFloatingProp,
  palette: BotMaterialPalette
): BuiltPropParts {
  const orbitPivot = new THREE.Group();
  const propRoot = new THREE.Group();
  propRoot.position.set(1.12, 0.24, 0.34);
  orbitPivot.add(propRoot);

  const chartBars: THREE.Mesh[] = [];
  let spinningCoin: THREE.Object3D | null = null;
  const trailParticles: THREE.Mesh[] = [];
  const sortedCubes: THREE.Mesh[] = [];

  switch (propType) {
    case 'holoBarChart': {
      // Raúl: mini tablita holográfica flotante con 3 barritas 3D que se iluminan
      const slateShape = createRoundedRectShape(0.44, 0.34, 0.07);
      const slateGeo = new THREE.ExtrudeGeometry(slateShape, {
        depth: 0.022,
        bevelEnabled: true,
        bevelSize: 0.01,
        bevelThickness: 0.01,
        bevelSegments: 4,
      });
      slateGeo.center();
      const slate = new THREE.Mesh(slateGeo, palette.frostedGlass);
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.028, 0.036),
        palette.satinMetal
      );
      frame.position.y = -0.175;
      propRoot.add(slate, frame);

      const heights = [0.11, 0.17, 0.23];
      heights.forEach((h, idx) => {
        const barGeo = new THREE.BoxGeometry(0.068, 1, 0.048);
        barGeo.translate(0, 0.5, 0);
        const bar = new THREE.Mesh(barGeo, palette.emissiveCore);
        bar.scale.y = h;
        bar.position.set((idx - 1) * 0.105, -0.12, 0.032);
        propRoot.add(bar);
        chartBars.push(bar);
      });
      propRoot.rotation.y = -0.32;
      break;
    }

    case 'holoCoinRing': {
      // José: anillo/moneda holográfica dorada que gira rápido al analizar inversiones
      const coinGroup = new THREE.Group();
      const outerRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.21, 0.032, 14, 36),
        palette.satinMetal
      );
      const holoDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.018, 28),
        palette.frostedGlass
      );
      holoDisc.rotation.x = Math.PI / 2;

      const innerDiamond = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.085, 0),
        palette.emissiveCore
      );
      innerDiamond.scale.set(0.85, 1.25, 0.45);

      coinGroup.add(outerRing, holoDisc, innerDiamond);
      spinningCoin = coinGroup;
      propRoot.add(coinGroup);
      break;
    }

    case 'orbitalDataPod': {
      // Asistente: cápsula/cristal orbital de asistencia
      const pod = new THREE.Group();
      const crystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.13, 0),
        palette.emissiveCore
      );
      const gyroRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.19, 0.018, 10, 28),
        palette.satinMetal
      );
      gyroRing.rotation.x = 0.9;
      pod.add(crystal, gyroRing);
      spinningCoin = pod;
      propRoot.add(pod);
      break;
    }

    case 'sparkStarTrail': {
      // Creador de Contenido: estrella/chispa 3D flotante + micro-partículas de estela
      const starGeo = createFourPointStarGeo(0.2, 0.068, 0.048);
      const starMesh = new THREE.Mesh(starGeo, palette.emissiveCore);
      spinningCoin = starMesh;
      propRoot.add(starMesh);

      const dotGeo = new THREE.SphereGeometry(0.032, 10, 10);
      for (let i = 0; i < 4; i += 1) {
        const dot = new THREE.Mesh(dotGeo, palette.emissiveCore);
        dot.position.set(-0.14 - i * 0.1, (i % 2 === 0 ? 1 : -1) * 0.06, -0.05 * i);
        dot.scale.setScalar(1 - i * 0.18);
        propRoot.add(dot);
        trailParticles.push(dot);
      }
      break;
    }

    case 'scannerProbe': {
      // Investigador: micro-sonda óptica sobre su campo orbital
      propRoot.position.set(-1.08, 0.34, 0.28);
      const probe = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 18, 16),
        palette.secondaryVinyl
      );
      const lensRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.075, 0.016, 10, 24),
        palette.accentMetal
      );
      lensRing.position.z = 0.085;
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 12, 12),
        palette.emissiveCore
      );
      eye.position.z = 0.085;
      probe.add(body, lensRing, eye);
      spinningCoin = probe;
      propRoot.add(probe);
      break;
    }

    case 'sortedMicroCubes':
    default: {
      // Organizador de Descargas: 3 micro-cubitos de colores orbitando en fila ordenada
      propRoot.position.set(1.06, 0.16, 0.32);
      const cubeColors = ['#38BDF8', '#FBBF24', '#34D399'];
      const cubeShape = createRoundedRectShape(0.14, 0.14, 0.035);
      const cubeGeo = new THREE.ExtrudeGeometry(cubeShape, {
        depth: 0.1,
        bevelEnabled: true,
        bevelSize: 0.02,
        bevelThickness: 0.02,
        bevelSegments: 4,
      });
      cubeGeo.center();

      cubeColors.forEach((hex, idx) => {
        const mat = createVinylMaterial(hex, { roughness: 0.45, clearcoat: 0.25 });
        const cube = new THREE.Mesh(cubeGeo, mat);
        cube.position.set(0, (idx - 1) * 0.24, -idx * 0.06);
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
// 5. PEDESTAL SUTIL + SOMBRA DE CONTACTO + HALO DE ESTADO
// ============================================================================
export function buildPedestal(palette: BotMaterialPalette): BuiltPedestalParts {
  const group = new THREE.Group();
  group.position.set(0, -1.04, 0);

  // Sombra suave proyectada debajo
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.85), shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = -0.025;
  group.add(shadowMesh);

  // Disco/base circular minimalista casi invisible
  const discMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.74, 0.028, 40),
    palette.pedestalDisc
  );
  discMesh.receiveShadow = true;
  group.add(discMesh);

  // Halo luminoso tenue del color de su estado
  const haloMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.67, 0.75, 48),
    palette.pedestalHalo
  );
  haloMesh.rotation.x = -Math.PI / 2;
  haloMesh.position.y = 0.018;
  group.add(haloMesh);

  return { group, shadowMesh, haloMesh };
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
  const sparkGeo = new THREE.OctahedronGeometry(0.058, 0);
  const confettiGeo = new THREE.BoxGeometry(0.095, 0.045, 0.018);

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
