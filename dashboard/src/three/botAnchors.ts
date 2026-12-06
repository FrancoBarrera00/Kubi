import type { ToyBodyType } from './botRecipes';

export type ToyArmStyle = 'chubbyCapsule' | 'owlWing' | 'tuckedNub' | 'retroClamp';

export interface SilhouetteAnchors {
  /** Posición, inclinación y radio frontal donde apoyan las 9 expresiones de ojos/gafas/visor */
  faceAnchor: {
    y: number;
    z: number;
    tiltX: number;
    scale: number;
    /** Radio horizontal de la cara (menor = más curva; mayor = faceta/pantalla plana) */
    surfaceRadiusX: number;
  };
  /** Anclaje superior para visera, antena brújula y pestaña articulada */
  topAnchor: {
    x: number;
    y: number;
    z: number;
    tiltZ: number;
    tiltX: number;
    /** Si termina en punta (flameDrop / roundedDiamond), monta un acople curvo lateral sin clavar la punta */
    isPointedApex: boolean;
    /** Ancho relativo de la frente para visera técnica */
    capScale: number;
    /** Posición Y/Z de la frente para asentar la visera técnica limpiamente */
    foreheadY: number;
    foreheadZ: number;
  };
  /** Coordenadas laterales reales donde apoyan las copas y el arco de Auriculares de Estudio */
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
  /** Superficie del pecho para insignia geométrica o núcleo luminoso */
  chestAnchor: {
    xOffsetBadge: number;
    y: number;
    z: number;
    tiltX: number;
  };
  /** Radios calibrados al ancho real de la silueta para Halo Orbital y Anillos Orbitales */
  orbitRadii: {
    haloRadius: number;
    haloY: number;
    atomRingA: number;
    atomRingB: number;
  };
  /** Ubicación cercana y armónica del prop flotante lateral mirando hacia cámara */
  sidePropAnchor: {
    x: number;
    y: number;
    z: number;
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
      tiltX: -0.03,
      scale: 0.98,
      surfaceRadiusX: 1.65,
    },
    topAnchor: {
      x: 0,
      y: 0.54,
      z: 0.02,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 1.02,
      foreheadY: 0.42,
      foreheadZ: 0.46,
    },
    earAnchors: {
      halfWidthX: 0.56,
      y: 0.11,
      z: 0.02,
      archHeight: 0.48,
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
    chestAnchor: {
      xOffsetBadge: 0.25,
      y: -0.23,
      z: 0.525,
      tiltX: 0.04,
    },
    orbitRadii: {
      haloRadius: 0.34,
      haloY: 0.72,
      atomRingA: 0.94,
      atomRingB: 1.04,
    },
    sidePropAnchor: {
      x: 0.86,
      y: 0.18,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  owlCapsule: {
    faceAnchor: {
      y: 0.14,
      z: 0.505,
      tiltX: -0.04,
      scale: 0.96,
      surfaceRadiusX: 0.64,
    },
    topAnchor: {
      x: 0,
      y: 0.65,
      z: 0.02,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 0.94,
      foreheadY: 0.46,
      foreheadZ: 0.44,
    },
    earAnchors: {
      halfWidthX: 0.565,
      y: 0.1,
      z: 0.02,
      archHeight: 0.61,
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
    chestAnchor: {
      xOffsetBadge: 0.23,
      y: -0.22,
      z: 0.535,
      tiltX: 0.05,
    },
    orbitRadii: {
      haloRadius: 0.35,
      haloY: 0.86,
      atomRingA: 0.96,
      atomRingB: 1.06,
    },
    sidePropAnchor: {
      x: 0.84,
      y: 0.2,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  androidChubby: {
    faceAnchor: {
      y: 0.29,
      z: 0.495,
      tiltX: -0.02,
      scale: 0.91,
      surfaceRadiusX: 0.6,
    },
    topAnchor: {
      x: 0,
      y: 0.72,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 0.92,
      foreheadY: 0.55,
      foreheadZ: 0.42,
    },
    earAnchors: {
      halfWidthX: 0.545,
      y: 0.3,
      z: 0,
      archHeight: 0.47,
      cupTiltZ: -0.03,
    },
    armAnchors: {
      x: 0.465,
      y: -0.12,
      z: 0.04,
      restAngleZ: 0.28,
      style: 'chubbyCapsule',
      scale: 0.96,
    },
    chestAnchor: {
      xOffsetBadge: 0.2,
      y: -0.22,
      z: 0.44,
      tiltX: 0.02,
    },
    orbitRadii: {
      haloRadius: 0.33,
      haloY: 0.88,
      atomRingA: 0.92,
      atomRingB: 1.02,
    },
    sidePropAnchor: {
      x: 0.82,
      y: 0.2,
      z: 0.28,
      scale: 0.86,
    },
    scaleFactor: 1.0,
  },

  flameDrop: {
    faceAnchor: {
      y: -0.06,
      z: 0.535,
      tiltX: -0.13,
      scale: 0.96,
      surfaceRadiusX: 0.62,
    },
    topAnchor: {
      x: -0.22,
      y: 0.53,
      z: 0.03,
      tiltZ: 0.5,
      tiltX: 0,
      isPointedApex: true,
      capScale: 0.9,
      foreheadY: 0.24,
      foreheadZ: 0.44,
    },
    earAnchors: {
      halfWidthX: 0.565,
      y: -0.08,
      z: 0.02,
      archHeight: 0.74,
      cupTiltZ: 0.22,
    },
    armAnchors: {
      x: 0.585,
      y: -0.18,
      z: 0.06,
      restAngleZ: 0.36,
      style: 'tuckedNub',
      scale: 0.92,
    },
    chestAnchor: {
      xOffsetBadge: 0.23,
      y: -0.32,
      z: 0.555,
      tiltX: 0.08,
    },
    orbitRadii: {
      haloRadius: 0.32,
      haloY: 0.94,
      atomRingA: 0.94,
      atomRingB: 1.04,
    },
    sidePropAnchor: {
      x: 0.84,
      y: 0.16,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  hoodedSphere: {
    faceAnchor: {
      y: 0.07,
      z: 0.475,
      tiltX: -0.02,
      scale: 0.92,
      surfaceRadiusX: 0.62,
    },
    topAnchor: {
      x: 0,
      y: 0.67,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 1.0,
      foreheadY: 0.48,
      foreheadZ: 0.46,
    },
    earAnchors: {
      halfWidthX: 0.635,
      y: 0.07,
      z: 0,
      archHeight: 0.64,
      cupTiltZ: -0.04,
    },
    armAnchors: {
      x: 0.605,
      y: -0.18,
      z: 0.06,
      restAngleZ: 0.3,
      style: 'chubbyCapsule',
      scale: 0.95,
    },
    chestAnchor: {
      xOffsetBadge: 0.24,
      y: -0.34,
      z: 0.545,
      tiltX: 0.14,
    },
    orbitRadii: {
      haloRadius: 0.36,
      haloY: 0.85,
      atomRingA: 0.98,
      atomRingB: 1.08,
    },
    sidePropAnchor: {
      x: 0.88,
      y: 0.18,
      z: 0.28,
      scale: 0.88,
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
      y: 0.49,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 1.06,
      foreheadY: 0.36,
      foreheadZ: 0.44,
    },
    earAnchors: {
      halfWidthX: 0.635,
      y: 0.03,
      z: 0,
      archHeight: 0.5,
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
    chestAnchor: {
      xOffsetBadge: 0.28,
      y: -0.27,
      z: 0.445,
      tiltX: 0,
    },
    orbitRadii: {
      haloRadius: 0.38,
      haloY: 0.68,
      atomRingA: 1.02,
      atomRingB: 1.12,
    },
    sidePropAnchor: {
      x: 0.9,
      y: 0.16,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  softCloud: {
    faceAnchor: {
      y: -0.05,
      z: 0.48,
      tiltX: -0.02,
      scale: 0.96,
      surfaceRadiusX: 1.45,
    },
    topAnchor: {
      x: -0.08,
      y: 0.63,
      z: 0,
      tiltZ: 0.06,
      tiltX: 0,
      isPointedApex: false,
      capScale: 0.96,
      foreheadY: 0.36,
      foreheadZ: 0.4,
    },
    earAnchors: {
      halfWidthX: 0.67,
      y: -0.04,
      z: 0.01,
      archHeight: 0.71,
      cupTiltZ: -0.05,
    },
    armAnchors: {
      x: 0.65,
      y: -0.17,
      z: 0.08,
      restAngleZ: 0.36,
      style: 'tuckedNub',
      scale: 0.88,
    },
    chestAnchor: {
      xOffsetBadge: 0.26,
      y: -0.28,
      z: 0.47,
      tiltX: 0.06,
    },
    orbitRadii: {
      haloRadius: 0.4,
      haloY: 0.8,
      atomRingA: 1.06,
      atomRingB: 1.16,
    },
    sidePropAnchor: {
      x: 0.92,
      y: 0.16,
      z: 0.3,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  cuteGhost: {
    faceAnchor: {
      y: 0.14,
      z: 0.502,
      tiltX: -0.02,
      scale: 0.95,
      surfaceRadiusX: 0.58,
    },
    topAnchor: {
      x: 0,
      y: 0.68,
      z: 0,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 0.94,
      foreheadY: 0.48,
      foreheadZ: 0.42,
    },
    earAnchors: {
      halfWidthX: 0.54,
      y: 0.13,
      z: 0,
      archHeight: 0.58,
      cupTiltZ: -0.05,
    },
    armAnchors: {
      x: 0.54,
      y: -0.02,
      z: 0.07,
      restAngleZ: 0.38,
      style: 'tuckedNub',
      scale: 0.9,
    },
    chestAnchor: {
      xOffsetBadge: 0.22,
      y: -0.18,
      z: 0.52,
      tiltX: 0.04,
    },
    orbitRadii: {
      haloRadius: 0.33,
      haloY: 0.85,
      atomRingA: 0.94,
      atomRingB: 1.04,
    },
    sidePropAnchor: {
      x: 0.84,
      y: 0.18,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  roundedDiamond: {
    faceAnchor: {
      y: 0.05,
      z: 0.48,
      tiltX: 0,
      scale: 0.94,
      surfaceRadiusX: 2.2,
    },
    topAnchor: {
      x: -0.27,
      y: 0.55,
      z: 0.02,
      tiltZ: 0.58,
      tiltX: 0,
      isPointedApex: true,
      capScale: 0.94,
      foreheadY: 0.31,
      foreheadZ: 0.45,
    },
    earAnchors: {
      halfWidthX: 0.58,
      y: 0.05,
      z: 0,
      archHeight: 0.69,
      cupTiltZ: 0.08,
    },
    armAnchors: {
      x: 0.575,
      y: -0.08,
      z: 0.04,
      restAngleZ: 0.34,
      style: 'tuckedNub',
      scale: 0.88,
    },
    chestAnchor: {
      xOffsetBadge: 0.22,
      y: -0.28,
      z: 0.41,
      tiltX: 0.34,
    },
    orbitRadii: {
      haloRadius: 0.34,
      haloY: 0.88,
      atomRingA: 0.96,
      atomRingB: 1.06,
    },
    sidePropAnchor: {
      x: 0.86,
      y: 0.18,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },

  retroRobot: {
    faceAnchor: {
      y: 0.13,
      z: 0.445,
      tiltX: 0,
      scale: 0.94,
      surfaceRadiusX: 2.4,
    },
    topAnchor: {
      x: 0,
      y: 0.56,
      z: 0.02,
      tiltZ: 0,
      tiltX: 0,
      isPointedApex: false,
      capScale: 1.04,
      foreheadY: 0.44,
      foreheadZ: 0.44,
    },
    earAnchors: {
      halfWidthX: 0.595,
      y: 0.12,
      z: 0.02,
      archHeight: 0.48,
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
    chestAnchor: {
      xOffsetBadge: 0.24,
      y: -0.44,
      z: 0.32,
      tiltX: 0,
    },
    orbitRadii: {
      haloRadius: 0.38,
      haloY: 0.74,
      atomRingA: 1.0,
      atomRingB: 1.1,
    },
    sidePropAnchor: {
      x: 0.88,
      y: 0.18,
      z: 0.28,
      scale: 0.88,
    },
    scaleFactor: 1.0,
  },
};
