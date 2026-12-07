import type { ToyBodyType } from './botRecipes';

export type ToyArmStyle = 'chubbyCapsule' | 'owlWing' | 'tuckedNub' | 'retroClamp';

export interface SilhouetteAnchors {
  /** Posición, inclinación y radio frontal donde apoyan las 8 expresiones de ojos/visor */
  faceAnchor: {
    y: number;
    z: number;
    tiltX: number;
    scale: number;
    /** Radio horizontal de la cara (menor = más curva; mayor = faceta/pantalla plana) */
    surfaceRadiusX: number;
  };
  /** Anclaje superior exacto para Gorra Street, Beanie, Coronita Mini, Antenita Retro y Brote */
  topAnchor: {
    x: number;
    y: number;
    z: number;
    tiltZ: number;
    tiltX: number;
    /** Escala horizontal relativa para gorras y gorritos */
    headScaleX: number;
    /** Escala en profundidad relativa para gorras y gorritos */
    headScaleZ: number;
  };
  /** Coordenadas laterales reales donde apoyan las copas y la vincha de Auriculares Chunky */
  earAnchors: {
    halfWidthX: number;
    y: number;
    z: number;
    archHeight: number;
    cupTiltZ: number;
  };
  /** Pivotes de hombros al ras del contorno lateral para articular Bailar, Saludar y Festejar */
  armAnchors: {
    x: number;
    y: number;
    z: number;
    restAngleZ: number;
    style: ToyArmStyle;
    scale: number;
  };
  /** Escala global de la silueta para proporción uniforme de colección */
  scaleFactor: number;
}

export const SILHOUETTE_ANCHORS: Record<ToyBodyType, SilhouetteAnchors> = {
  organicCube: {
    faceAnchor: {
      y: 0.11,
      z: 0.515,
      tiltX: -0.02,
      scale: 0.98,
      surfaceRadiusX: 1.65,
    },
    topAnchor: {
      x: 0,
      y: 0.535,
      z: 0.01,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 1.0,
      headScaleZ: 0.95,
    },
    earAnchors: {
      halfWidthX: 0.56,
      y: 0.11,
      z: 0.02,
      archHeight: 0.49,
      cupTiltZ: -0.04,
    },
    armAnchors: {
      x: 0.555,
      y: -0.06,
      z: 0.05,
      restAngleZ: 0.3,
      style: 'chubbyCapsule',
      scale: 1.0,
    },
    scaleFactor: 1.0,
  },

  retroRobot: {
    faceAnchor: {
      y: 0.13,
      z: 0.45,
      tiltX: 0,
      scale: 0.94,
      surfaceRadiusX: 2.4,
    },
    topAnchor: {
      x: 0,
      y: 0.555,
      z: 0.01,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 1.04,
      headScaleZ: 0.9,
    },
    earAnchors: {
      halfWidthX: 0.595,
      y: 0.12,
      z: 0.02,
      archHeight: 0.5,
      cupTiltZ: 0,
    },
    armAnchors: {
      x: 0.585,
      y: -0.14,
      z: 0.04,
      restAngleZ: 0.26,
      style: 'retroClamp',
      scale: 0.95,
    },
    scaleFactor: 1.0,
  },

  bentoFolder: {
    faceAnchor: {
      y: 0.01,
      z: 0.445,
      tiltX: 0,
      scale: 0.96,
      surfaceRadiusX: 2.2,
    },
    topAnchor: {
      x: 0,
      y: 0.485,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 1.08,
      headScaleZ: 0.92,
    },
    earAnchors: {
      halfWidthX: 0.635,
      y: 0.03,
      z: 0,
      archHeight: 0.52,
      cupTiltZ: 0,
    },
    armAnchors: {
      x: 0.625,
      y: -0.11,
      z: 0.04,
      restAngleZ: 0.28,
      style: 'chubbyCapsule',
      scale: 0.94,
    },
    scaleFactor: 1.0,
  },

  owlCapsule: {
    faceAnchor: {
      y: 0.14,
      z: 0.51,
      tiltX: -0.03,
      scale: 0.96,
      surfaceRadiusX: 0.64,
    },
    topAnchor: {
      x: 0,
      y: 0.64,
      z: 0.01,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 0.88,
      headScaleZ: 0.86,
    },
    earAnchors: {
      halfWidthX: 0.565,
      y: 0.1,
      z: 0.02,
      archHeight: 0.62,
      cupTiltZ: 0.08,
    },
    armAnchors: {
      x: 0.565,
      y: -0.04,
      z: 0.04,
      restAngleZ: 0.22,
      style: 'owlWing',
      scale: 1.0,
    },
    scaleFactor: 1.0,
  },

  miniCrt: {
    faceAnchor: {
      y: 0.12,
      z: 0.456,
      tiltX: 0,
      scale: 0.94,
      surfaceRadiusX: 2.2,
    },
    topAnchor: {
      x: 0,
      y: 0.53,
      z: 0.01,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 1.02,
      headScaleZ: 0.92,
    },
    earAnchors: {
      halfWidthX: 0.585,
      y: 0.11,
      z: 0.01,
      archHeight: 0.49,
      cupTiltZ: 0,
    },
    armAnchors: {
      x: 0.575,
      y: -0.12,
      z: 0.04,
      restAngleZ: 0.28,
      style: 'retroClamp',
      scale: 0.94,
    },
    scaleFactor: 1.0,
  },

  kuboAstro: {
    faceAnchor: {
      y: 0.15,
      z: 0.478,
      tiltX: -0.02,
      scale: 0.93,
      surfaceRadiusX: 0.62,
    },
    topAnchor: {
      x: 0,
      y: 0.655,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 0.9,
      headScaleZ: 0.88,
    },
    earAnchors: {
      halfWidthX: 0.515,
      y: 0.14,
      z: 0,
      archHeight: 0.58,
      cupTiltZ: -0.02,
    },
    armAnchors: {
      x: 0.51,
      y: -0.08,
      z: 0.04,
      restAngleZ: 0.28,
      style: 'chubbyCapsule',
      scale: 0.95,
    },
    scaleFactor: 1.0,
  },

  kuboBoom: {
    faceAnchor: {
      y: 0.13,
      z: 0.436,
      tiltX: 0,
      scale: 0.92,
      surfaceRadiusX: 2.2,
    },
    topAnchor: {
      x: 0,
      y: 0.615,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      headScaleX: 0.88,
      headScaleZ: 0.84,
    },
    earAnchors: {
      halfWidthX: 0.505,
      y: 0.12,
      z: 0.01,
      archHeight: 0.56,
      cupTiltZ: 0,
    },
    armAnchors: {
      x: 0.505,
      y: -0.1,
      z: 0.04,
      restAngleZ: 0.28,
      style: 'chubbyCapsule',
      scale: 0.94,
    },
    scaleFactor: 1.0,
  },
};
