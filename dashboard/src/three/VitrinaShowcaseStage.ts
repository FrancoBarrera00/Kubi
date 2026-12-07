import * as THREE from 'three';
import type { BotInfo } from '../types';
import { BotCharacter3D } from './BotCharacter3D';
import { setupStudioLighting, type StudioRig } from './studioLighting';
import { isDarkColor, type ThemeMode } from '../utils/colorContrast';

export interface ProjectedSlotAnchor {
  slotIndex: number;
  botSlug: string | null;
  row: number;
  col: number;
  plaqueX: number;
  plaqueY: number;
  centerX: number;
  centerY: number;
  bubbleX: number;
  bubbleY: number;
  visible: boolean;
}

export interface VitrinaCallbacks {
  theme?: ThemeMode;
  onSelectBot?: (slug: string) => void;
  onClickEmptySlot?: () => void;
  onClickBackground?: () => void;
  onHoverSlot?: (botSlug: string | null, slotIndex: number | null) => void;
  onProjectUpdate?: (anchors: ProjectedSlotAnchor[]) => void;
}

interface CubicleSlotRig {
  slotIndex: number;
  row: number;
  col: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  cellBottomY: number;
  cellTopY: number;
  botSlug: string | null;
  colorHex: string;
  ledMat: THREE.MeshStandardMaterial;
  washMat: THREE.MeshBasicMaterial;
  floorGlowMat: THREE.MeshBasicMaterial;
  pointLight: THREE.PointLight | null;
  hitMesh: THREE.Mesh;
  hoverAmount: number;
}

const CELL_W = 2.68;
const CELL_H = 2.92;
const CELL_D = 2.22;
const FRAME_T = 0.085;
const BASE_H = 0.18;
const TOP_H = 0.14;
const SHELF_H = 0.085;
const WALL_T = 0.04;
const BACK_T = 0.06;
const BOT_SCALE = 0.84;
const MAX_POINT_LIGHTS = 8;

function createSoftShadowTexture(theme: ThemeMode): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 512);
    const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 252);
    if (theme === 'light') {
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.20)');
      grad.addColorStop(0.42, 'rgba(15, 23, 42, 0.11)');
      grad.addColorStop(0.75, 'rgba(15, 23, 42, 0.03)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    } else {
      grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
      grad.addColorStop(0.45, 'rgba(2, 6, 16, 0.42)');
      grad.addColorStop(0.78, 'rgba(2, 6, 16, 0.10)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWallWashTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    // Cono de luz cenital cayendo desde la placa LED superior
    const grad = ctx.createRadialGradient(128, 12, 8, 128, 72, 220);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.48)');
    grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFloorGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.24)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class VitrinaShowcaseStage {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private studioRig: StudioRig;
  private resizeObserver: ResizeObserver;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(999, 999);
  private pointerNorm = new THREE.Vector2(0, 0);
  private pointerActive = false;
  private pointerWorld = new THREE.Vector3(0, 0, 6);
  private pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  private bots = new Map<string, BotCharacter3D>();
  private orderedSlugs: string[] = [];
  private slots: CubicleSlotRig[] = [];

  private cabinetGroup = new THREE.Group();
  private cabinetGeometries: THREE.BufferGeometry[] = [];
  private cabinetMaterials: THREE.Material[] = [];

  private shadowPlane: THREE.Mesh;
  private darkShadowTex: THREE.CanvasTexture;
  private lightShadowTex: THREE.CanvasTexture;
  private wallWashTex: THREE.CanvasTexture;
  private floorGlowTex: THREE.CanvasTexture;

  private frameMat: THREE.MeshStandardMaterial;
  private interiorMat: THREE.MeshStandardMaterial;
  private glassMat: THREE.MeshPhysicalMaterial;
  private dividerGlassMat: THREE.MeshPhysicalMaterial;
  private edgeLineMat: THREE.LineBasicMaterial;
  private ledBezelMat: THREE.MeshStandardMaterial;

  private sharedHitGeo: THREE.SphereGeometry;
  private sharedSlotHitGeo: THREE.PlaneGeometry;

  private callbacks: VitrinaCallbacks;
  private currentTheme: ThemeMode;
  private selectedSlug: string | null = null;
  private hoveredSlotIndex: number | null = null;
  private hoveredBotSlug: string | null = null;

  private currentCols = 0;
  private currentRows = 0;
  private totalW = 0;

  private baseCamZ = 11.5;
  private baseCamY = 0.5;
  private baseLookY = -0.05;
  private currentCamOffsetX = 0;
  private currentCamOffsetY = 0;
  private targetScrollY = 0;
  private currentScrollY = 0;
  private maxScrollY = 0;

  private rafId = 0;
  private clock = new THREE.Clock();
  private disposed = false;

  constructor(container: HTMLElement, callbacks: VitrinaCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.currentTheme = callbacks.theme ?? 'dark';

    this.scene = new THREE.Scene();
    this.scene.background = null; // Fondo ciclorama continuo en CSS sin corte horizontal

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    this.camera.position.set(0, 0.55, 11.5);
    this.camera.lookAt(0, -0.05, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    const clampedDpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
    this.renderer.setPixelRatio(clampedDpr);
    this.renderer.setSize(width, height);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.currentTheme === 'light' ? 1.02 : 1.06;
    container.appendChild(this.renderer.domElement);

    // Iluminación PBR de estudio reutilizada, ocultando el plano de piso rectangular
    this.studioRig = setupStudioLighting(this.scene, this.renderer, this.currentTheme);
    this.studioRig.floorMesh.visible = false;

    // Texturas procedurales compartidas
    this.darkShadowTex = createSoftShadowTexture('dark');
    this.lightShadowTex = createSoftShadowTexture('light');
    this.wallWashTex = createWallWashTexture();
    this.floorGlowTex = createFloorGlowTexture();

    // Sombra de contacto suave debajo del zócalo de la vitrina
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.currentTheme === 'light' ? this.lightShadowTex : this.darkShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.92,
    });
    this.shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.scene.add(this.shadowPlane);

    // Materiales compartidos de la vitrina
    this.frameMat = new THREE.MeshStandardMaterial({
      color: this.currentTheme === 'light' ? '#E5E7EB' : '#1C2029',
      roughness: this.currentTheme === 'light' ? 0.44 : 0.5,
      metalness: this.currentTheme === 'light' ? 0.08 : 0.22,
      envMapIntensity: 0.55,
    });

    this.interiorMat = new THREE.MeshStandardMaterial({
      color: this.currentTheme === 'light' ? '#F3F5F9' : '#131720',
      roughness: 0.78,
      metalness: 0.06,
      envMapIntensity: 0.35,
    });

    this.ledBezelMat = new THREE.MeshStandardMaterial({
      color: this.currentTheme === 'light' ? '#D1D5DB' : '#11141C',
      roughness: 0.45,
      metalness: 0.28,
    });

    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: this.currentTheme === 'light' ? '#FFFFFF' : '#D8EEFF',
      transparent: true,
      opacity: this.currentTheme === 'light' ? 0.14 : 0.15,
      roughness: 0.07,
      metalness: 0.04,
      reflectivity: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.dividerGlassMat = new THREE.MeshPhysicalMaterial({
      color: this.currentTheme === 'light' ? '#E2E8F0' : '#94A3B8',
      transparent: true,
      opacity: this.currentTheme === 'light' ? 0.22 : 0.18,
      roughness: 0.12,
      metalness: 0.06,
      clearcoat: 0.8,
      depthWrite: false,
    });

    this.edgeLineMat = new THREE.LineBasicMaterial({
      color: this.currentTheme === 'light' ? '#94A3B8' : '#7DD3FC',
      transparent: true,
      opacity: this.currentTheme === 'light' ? 0.26 : 0.16,
      depthWrite: false,
    });

    this.scene.add(this.cabinetGroup);

    this.sharedHitGeo = new THREE.SphereGeometry(1.05, 14, 10);
    this.sharedSlotHitGeo = new THREE.PlaneGeometry(CELL_W - 0.12, CELL_H - 0.12);

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(this.container);

    this.bindEvents();
    // Construir vitrina inicial de 3 cubículos incluso antes de recibir bots
    this.rebuildCabinet(3, 1);
    this.updateCameraFraming();
    this.animate();
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerleave', this.handlePointerLeave);
    dom.addEventListener('click', this.handleClick);
    dom.addEventListener('wheel', this.handleWheel, { passive: true });
    window.addEventListener('resize', this.handleResize);
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const rawW = this.container.clientWidth;
    const rawH = this.container.clientHeight;
    if (rawW <= 0 || rawH <= 0) return;
    const width = Math.max(rawW, 1);
    const height = Math.max(rawH, 1);
    const clampedDpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
    this.renderer.setPixelRatio(clampedDpr);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.updateCameraFraming();
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointer.set(nx, ny);
    this.pointerNorm.set(nx, ny);
    this.pointerActive = true;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.raycaster.ray.intersectPlane(this.pointerPlane, this.pointerWorld);
  };

  private handlePointerLeave = (): void => {
    this.pointer.set(999, 999);
    this.pointerNorm.set(0, 0);
    this.pointerActive = false;
    if (this.hoveredSlotIndex !== null || this.hoveredBotSlug !== null) {
      this.hoveredSlotIndex = null;
      this.hoveredBotSlug = null;
      this.renderer.domElement.style.cursor = 'default';
      this.callbacks.onHoverSlot?.(null, null);
    }
  };

  private handleClick = (): void => {
    if (this.hoveredSlotIndex === null) {
      this.callbacks.onClickBackground?.();
      return;
    }
    const slot = this.slots[this.hoveredSlotIndex];
    if (!slot) {
      this.callbacks.onClickBackground?.();
      return;
    }
    if (slot.botSlug) {
      this.selectedSlug = slot.botSlug;
      this.callbacks.onSelectBot?.(slot.botSlug);
    } else {
      this.callbacks.onClickEmptySlot?.();
    }
  };

  private handleWheel = (event: WheelEvent): void => {
    if (this.maxScrollY <= 0.01) return;
    this.targetScrollY = THREE.MathUtils.clamp(
      this.targetScrollY - event.deltaY * 0.0045,
      -this.maxScrollY,
      this.maxScrollY
    );
  };

  public setSelectedSlug(slug: string | null): void {
    this.selectedSlug = slug;
  }

  public setExternalHover(botSlug: string | null, slotIndex: number | null): void {
    if (botSlug) {
      const found = this.slots.find((s) => s.botSlug === botSlug);
      if (found) {
        if (this.hoveredBotSlug !== botSlug) {
          this.bots.get(botSlug)?.triggerReaction('wave');
        }
        this.hoveredSlotIndex = found.slotIndex;
        this.hoveredBotSlug = botSlug;
        return;
      }
    }
    this.hoveredSlotIndex = slotIndex;
    this.hoveredBotSlug = botSlug;
  }

  public setTheme(theme: ThemeMode): void {
    this.currentTheme = theme;
    this.renderer.toneMappingExposure = theme === 'light' ? 1.02 : 1.06;
    this.studioRig.setTheme(theme);

    this.frameMat.color.set(theme === 'light' ? '#E5E7EB' : '#1C2029');
    this.frameMat.roughness = theme === 'light' ? 0.44 : 0.5;
    this.frameMat.metalness = theme === 'light' ? 0.08 : 0.22;

    this.interiorMat.color.set(theme === 'light' ? '#F3F5F9' : '#131720');
    this.ledBezelMat.color.set(theme === 'light' ? '#D1D5DB' : '#11141C');

    this.glassMat.color.set(theme === 'light' ? '#FFFFFF' : '#D8EEFF');
    this.glassMat.opacity = theme === 'light' ? 0.14 : 0.15;

    this.dividerGlassMat.color.set(theme === 'light' ? '#E2E8F0' : '#94A3B8');
    this.dividerGlassMat.opacity = theme === 'light' ? 0.22 : 0.18;

    this.edgeLineMat.color.set(theme === 'light' ? '#94A3B8' : '#7DD3FC');
    this.edgeLineMat.opacity = theme === 'light' ? 0.26 : 0.16;

    const shadowMat = this.shadowPlane.material as THREE.MeshBasicMaterial;
    shadowMat.map = theme === 'light' ? this.lightShadowTex : this.darkShadowTex;
    shadowMat.needsUpdate = true;

    const shadowOpacity = theme === 'light' ? 0.16 : 0.24;
    for (const char of this.bots.values()) {
      char.setShadowBaseOpacity(shadowOpacity);
    }

    this.applySlotVisualColors();
  }

  public syncBots(botList: BotInfo[]): void {
    const incomingSlugs = new Set(botList.map((b) => b.slug));

    for (const [slug, char] of this.bots.entries()) {
      if (!incomingSlugs.has(slug)) {
        this.scene.remove(char.root);
        char.dispose();
        this.bots.delete(slug);
      }
    }

    const shadowOpacity = this.currentTheme === 'light' ? 0.16 : 0.24;
    for (const info of botList) {
      const existing = this.bots.get(info.slug);
      if (existing) {
        existing.syncInfo(info);
      } else {
        const created = new BotCharacter3D(info, this.sharedHitGeo, {
          showContactShadow: true,
          shadowBaseOpacity: shadowOpacity,
        });
        created.root.scale.setScalar(BOT_SCALE);
        this.bots.set(info.slug, created);
        this.scene.add(created.root);
      }
    }

    this.orderedSlugs = botList.map((b) => b.slug);

    const hasDarkBot = botList.some((b) => isDarkColor(b.status.color));
    this.studioRig.setDarkSilhouetteBoost(hasDarkBot);

    // Mínimo 3 cubículos en fila; siempre al menos 1 cubículo vacío extra al final
    const minSlots = Math.max(3, botList.length + 1);
    const cols = minSlots <= 4 ? minSlots : minSlots <= 6 ? 3 : 4;
    const rows = Math.ceil(minSlots / cols);

    if (cols !== this.currentCols || rows !== this.currentRows) {
      this.rebuildCabinet(cols, rows);
    }

    this.assignBotsToSlots(botList);
    this.updateCameraFraming();
  }

  private clearCabinet(): void {
    while (this.cabinetGroup.children.length > 0) {
      this.cabinetGroup.remove(this.cabinetGroup.children[0]);
    }
    for (const geo of this.cabinetGeometries) {
      geo.dispose();
    }
    for (const mat of this.cabinetMaterials) {
      mat.dispose();
    }
    this.cabinetGeometries = [];
    this.cabinetMaterials = [];
    this.slots = [];
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.cabinetGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.cabinetMaterials.push(mat);
    return mat;
  }

  private rebuildCabinet(cols: number, rows: number): void {
    this.clearCabinet();
    this.currentCols = cols;
    this.currentRows = rows;

    const innerW = cols * CELL_W;
    const innerH = rows * CELL_H + (rows - 1) * SHELF_H;
    const totalW = innerW + FRAME_T * 2;
    const totalH = innerH + BASE_H + TOP_H;
    this.totalW = totalW;

    // Centrar verticalmente ligeramente debajo del HUD superior
    const cabinetCenterY = -0.16;
    const bottomY = cabinetCenterY - totalH * 0.5;
    const topY = cabinetCenterY + totalH * 0.5;
    const frontZ = CELL_D * 0.5;
    const backZ = -CELL_D * 0.5;

    // 1. Zócalo / Base inferior continua (con ligero escalón elegante)
    const plinthGeo = this.trackGeo(new THREE.BoxGeometry(totalW + 0.16, BASE_H, CELL_D + 0.14));
    const plinthMesh = new THREE.Mesh(plinthGeo, this.frameMat);
    plinthMesh.position.set(0, bottomY + BASE_H * 0.5, 0.02);
    this.cabinetGroup.add(plinthMesh);

    const subPlinthGeo = this.trackGeo(new THREE.BoxGeometry(totalW + 0.02, 0.055, CELL_D + 0.02));
    const subPlinthMesh = new THREE.Mesh(subPlinthGeo, this.ledBezelMat);
    subPlinthMesh.position.set(0, bottomY - 0.026, 0.02);
    this.cabinetGroup.add(subPlinthMesh);

    // 2. Techo / Cornisa superior continua
    const roofGeo = this.trackGeo(new THREE.BoxGeometry(totalW + 0.12, TOP_H, CELL_D + 0.1));
    const roofMesh = new THREE.Mesh(roofGeo, this.frameMat);
    roofMesh.position.set(0, topY - TOP_H * 0.5, 0.02);
    this.cabinetGroup.add(roofMesh);

    // 3. Panel trasero interior mate continuo
    const backGeo = this.trackGeo(new THREE.BoxGeometry(totalW, innerH + 0.02, BACK_T));
    const backMesh = new THREE.Mesh(backGeo, this.interiorMat);
    backMesh.position.set(0, bottomY + BASE_H + innerH * 0.5, backZ - BACK_T * 0.5);
    this.cabinetGroup.add(backMesh);

    // 4. Pilares traseros y marco lateral fino (manteniendo laterales de acrílico translúcido)
    const sidePillarGeo = this.trackGeo(new THREE.BoxGeometry(FRAME_T, innerH, FRAME_T));
    for (const side of [-1, 1]) {
      const x = side * (innerW * 0.5 + FRAME_T * 0.5);
      const rearPillar = new THREE.Mesh(sidePillarGeo, this.frameMat);
      rearPillar.position.set(x, bottomY + BASE_H + innerH * 0.5, backZ + FRAME_T * 0.5);
      this.cabinetGroup.add(rearPillar);

      const frontPillar = new THREE.Mesh(sidePillarGeo, this.frameMat);
      frontPillar.position.set(x, bottomY + BASE_H + innerH * 0.5, frontZ - FRAME_T * 0.5);
      this.cabinetGroup.add(frontPillar);
    }

    // Laterales de vidrio/acrílico
    const sideGlassGeo = this.trackGeo(new THREE.PlaneGeometry(CELL_D - FRAME_T * 1.4, innerH));
    for (const side of [-1, 1]) {
      const sideGlass = new THREE.Mesh(sideGlassGeo, this.glassMat);
      sideGlass.position.set(
        side * (innerW * 0.5 + FRAME_T * 0.5),
        bottomY + BASE_H + innerH * 0.5,
        0
      );
      sideGlass.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      sideGlass.renderOrder = 6;
      this.cabinetGroup.add(sideGlass);
    }

    // 5. Estantes horizontales internos (entre filas + piso interior de la fila inferior)
    const shelfGeo = this.trackGeo(new THREE.BoxGeometry(innerW, SHELF_H, CELL_D - 0.04));
    for (let r = 1; r < rows; r += 1) {
      const shelfY =
        topY - TOP_H - r * CELL_H - (r - 1) * SHELF_H - SHELF_H * 0.5;
      const shelfMesh = new THREE.Mesh(shelfGeo, this.frameMat);
      shelfMesh.position.set(0, shelfY, 0);
      this.cabinetGroup.add(shelfMesh);
    }

    // Base interior mate sobre el zócalo para que refleje el baño de luz
    const innerFloorGeo = this.trackGeo(new THREE.PlaneGeometry(innerW, CELL_D - 0.06));
    const innerFloor = new THREE.Mesh(innerFloorGeo, this.interiorMat);
    innerFloor.rotation.x = -Math.PI / 2;
    innerFloor.position.set(0, bottomY + BASE_H + 0.005, 0);
    this.cabinetGroup.add(innerFloor);

    // 6. Divisores verticales acrílicos entre cubículos
    const dividerGeo = this.trackGeo(new THREE.BoxGeometry(WALL_T, innerH, CELL_D - 0.14));
    const dividerEdgeGeo = this.trackGeo(new THREE.EdgesGeometry(dividerGeo));
    for (let c = 1; c < cols; c += 1) {
      const divX = -innerW * 0.5 + c * CELL_W;
      const divMesh = new THREE.Mesh(dividerGeo, this.dividerGlassMat);
      divMesh.position.set(divX, bottomY + BASE_H + innerH * 0.5, -0.02);
      divMesh.renderOrder = 5;
      this.cabinetGroup.add(divMesh);

      const divEdges = new THREE.LineSegments(dividerEdgeGeo, this.edgeLineMat);
      divEdges.position.copy(divMesh.position);
      divEdges.renderOrder = 6;
      this.cabinetGroup.add(divEdges);
    }

    // 7. Vidrio frontal acrílico translúcido + marco de aristas especulares limpias
    const frontGlassGeo = this.trackGeo(new THREE.PlaneGeometry(innerW, innerH));
    const frontGlass = new THREE.Mesh(frontGlassGeo, this.glassMat);
    frontGlass.position.set(0, bottomY + BASE_H + innerH * 0.5, frontZ);
    frontGlass.renderOrder = 8;
    this.cabinetGroup.add(frontGlass);

    const outerGlassBoxGeo = this.trackGeo(new THREE.BoxGeometry(innerW, innerH, CELL_D));
    const outerGlassEdges = new THREE.LineSegments(
      this.trackGeo(new THREE.EdgesGeometry(outerGlassBoxGeo)),
      this.edgeLineMat
    );
    outerGlassEdges.position.set(0, bottomY + BASE_H + innerH * 0.5, 0);
    outerGlassEdges.renderOrder = 9;
    this.cabinetGroup.add(outerGlassEdges);

    // 8. Geometrías compartidas para cada cubículo (LED, halo de pared, pool de piso)
    const ledBezelGeo = this.trackGeo(new THREE.BoxGeometry(1.78, 0.032, 0.66));
    const ledPlateGeo = this.trackGeo(new THREE.BoxGeometry(1.66, 0.028, 0.56));
    const washGeo = this.trackGeo(new THREE.PlaneGeometry(CELL_W - 0.16, CELL_H - 0.16));
    const floorGlowGeo = this.trackGeo(new THREE.PlaneGeometry(CELL_W - 0.34, CELL_D - 0.38));

    let slotIndex = 0;
    for (let r = 0; r < rows; r += 1) {
      const cellTopY = topY - TOP_H - r * (CELL_H + SHELF_H);
      const cellBottomY = cellTopY - CELL_H;
      const centerY = (cellTopY + cellBottomY) * 0.5;

      for (let c = 0; c < cols; c += 1) {
        const centerX = -innerW * 0.5 + (c + 0.5) * CELL_W;
        const centerZ = 0;

        // Carcasa + placa LED cenital
        const bezel = new THREE.Mesh(ledBezelGeo, this.ledBezelMat);
        bezel.position.set(centerX, cellTopY - 0.018, 0.06);
        this.cabinetGroup.add(bezel);

        const ledMat = this.trackMat(
          new THREE.MeshStandardMaterial({
            color: '#CBD5E1',
            emissive: new THREE.Color('#CBD5E1'),
            emissiveIntensity: 0.35,
            roughness: 0.2,
            metalness: 0.05,
          })
        );
        const ledPlate = new THREE.Mesh(ledPlateGeo, ledMat);
        ledPlate.position.set(centerX, cellTopY - 0.034, 0.06);
        this.cabinetGroup.add(ledPlate);

        // Baño de luz cenital sobre la pared trasera del cubículo
        const washMat = this.trackMat(
          new THREE.MeshBasicMaterial({
            map: this.wallWashTex,
            color: new THREE.Color('#CBD5E1'),
            transparent: true,
            opacity: 0.08,
            depthWrite: false,
            blending:
              this.currentTheme === 'dark' ? THREE.AdditiveBlending : THREE.NormalBlending,
          })
        );
        const washMesh = new THREE.Mesh(washGeo, washMat);
        washMesh.position.set(centerX, centerY, backZ + 0.025);
        washMesh.renderOrder = 2;
        this.cabinetGroup.add(washMesh);

        // Reflejo cromático sutil en el piso del cubículo
        const floorGlowMat = this.trackMat(
          new THREE.MeshBasicMaterial({
            map: this.floorGlowTex,
            color: new THREE.Color('#CBD5E1'),
            transparent: true,
            opacity: 0.04,
            depthWrite: false,
            blending:
              this.currentTheme === 'dark' ? THREE.AdditiveBlending : THREE.NormalBlending,
          })
        );
        const floorGlowMesh = new THREE.Mesh(floorGlowGeo, floorGlowMat);
        floorGlowMesh.rotation.x = -Math.PI / 2;
        floorGlowMesh.position.set(centerX, cellBottomY + 0.012, 0.04);
        floorGlowMesh.renderOrder = 2;
        this.cabinetGroup.add(floorGlowMesh);

        // Luz puntual real para los primeros cubículos (respetando límite WebGL y 60 FPS)
        let pointLight: THREE.PointLight | null = null;
        if (slotIndex < MAX_POINT_LIGHTS) {
          pointLight = new THREE.PointLight('#FFFFFF', 0, 4.8, 1.85);
          pointLight.position.set(centerX, cellTopY - 0.22, 0.22);
          this.cabinetGroup.add(pointLight);
        }

        // Plano invisible de raycasting frontal del cubículo
        const hitMat = this.trackMat(new THREE.MeshBasicMaterial({ visible: false }));
        const hitMesh = new THREE.Mesh(this.sharedSlotHitGeo, hitMat);
        hitMesh.position.set(centerX, centerY, frontZ + 0.02);
        hitMesh.userData.slotIndex = slotIndex;
        this.cabinetGroup.add(hitMesh);

        this.slots.push({
          slotIndex,
          row: r,
          col: c,
          centerX,
          centerY,
          centerZ,
          cellBottomY,
          cellTopY,
          botSlug: null,
          colorHex: '#CBD5E1',
          ledMat,
          washMat,
          floorGlowMat,
          pointLight,
          hitMesh,
          hoverAmount: 0,
        });

        slotIndex += 1;
      }
    }

    // Posicionar sombra de contacto suave debajo del zócalo
    this.shadowPlane.position.set(0, bottomY - 0.06, 0.05);
    this.shadowPlane.scale.set(totalW * 1.38, CELL_D * 2.15, 1);
  }

  private assignBotsToSlots(botList: BotInfo[]): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      const bot = botList[i] ?? null;

      if (bot) {
        slot.botSlug = bot.slug;
        slot.colorHex = bot.status.color || '#38BDF8';
        const char = this.bots.get(bot.slug);
        if (char) {
          char.gridRow = slot.row;
          char.gridCol = slot.col;
          const targetY = slot.cellBottomY + 0.96;
          char.targetPosition.set(slot.centerX, targetY, slot.centerZ + 0.06);
          if (char.root.position.lengthSq() === 0) {
            char.root.position.copy(char.targetPosition);
          }
        }
      } else {
        slot.botSlug = null;
        slot.colorHex = this.currentTheme === 'light' ? '#94A3B8' : '#CBD5E1';
      }
    }

    this.applySlotVisualColors();
  }

  private applySlotVisualColors(): void {
    const isLight = this.currentTheme === 'light';
    for (const slot of this.slots) {
      const isOccupied = Boolean(slot.botSlug);
      const color = new THREE.Color(
        isOccupied ? slot.colorHex : isLight ? '#94A3B8' : '#CBD5E1'
      );
      slot.ledMat.color.copy(color);
      slot.ledMat.emissive.copy(color);
      slot.washMat.color.copy(color);
      slot.washMat.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
      slot.washMat.needsUpdate = true;

      slot.floorGlowMat.color.copy(color);
      slot.floorGlowMat.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
      slot.floorGlowMat.needsUpdate = true;

      if (slot.pointLight) {
        slot.pointLight.color.copy(color);
      }
    }
  }

  private updateCameraFraming(): void {
    const aspect = Math.max(this.camera.aspect, 0.55);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));

    // Dejar margen limpio para HUD superior y plaquitas inferiores
    const halfSpanX = this.totalW * 0.5 + 0.95;
    const effectiveRows = Math.min(this.currentRows, 2);
    const visibleH =
      effectiveRows * CELL_H + (effectiveRows - 1) * SHELF_H + BASE_H + TOP_H;
    const halfSpanY = (visibleH / 0.72) * 0.5;

    const zForWidth = halfSpanX / (tanHalfFov * aspect);
    const zForHeight = halfSpanY / tanHalfFov;
    this.baseCamZ = Math.max(9.6, zForWidth, zForHeight);
    this.baseCamY = this.currentRows > 1 ? 0.42 : 0.36;
    this.baseLookY = -0.14;

    if (this.currentRows > 2) {
      this.maxScrollY = ((this.currentRows - 2) * (CELL_H + SHELF_H)) * 0.52;
    } else {
      this.maxScrollY = 0;
      this.targetScrollY = 0;
    }
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.getElapsedTime();

    // 1. Raycasting sobre cubículos (ocupados y vacíos)
    if (this.pointerActive) {
      const hitTargets = this.slots.map((s) => s.hitMesh);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(hitTargets, false);
      const topHit = hits[0] ?? null;
      const newSlotIdx = topHit ? (topHit.object.userData.slotIndex as number) : null;
      const newBotSlug =
        newSlotIdx !== null ? (this.slots[newSlotIdx]?.botSlug ?? null) : null;

      if (newSlotIdx !== this.hoveredSlotIndex || newBotSlug !== this.hoveredBotSlug) {
        if (newBotSlug && newBotSlug !== this.hoveredBotSlug) {
          this.bots.get(newBotSlug)?.triggerReaction('wave');
        }
        this.hoveredSlotIndex = newSlotIdx;
        this.hoveredBotSlug = newBotSlug;
        this.renderer.domElement.style.cursor = newSlotIdx !== null ? 'pointer' : 'default';
        this.callbacks.onHoverSlot?.(newBotSlug, newSlotIdx);
      }
    }

    // 2. Cámara controlada: leve parallax con el mouse sin perder el encuadre ni bajar del zócalo
    this.currentScrollY = THREE.MathUtils.lerp(
      this.currentScrollY,
      this.targetScrollY,
      Math.min(1, dt * 7)
    );
    const targetOffsetX = this.pointerActive
      ? THREE.MathUtils.clamp(this.pointerNorm.x * 0.72, -0.78, 0.78)
      : 0;
    const targetOffsetY = this.pointerActive
      ? THREE.MathUtils.clamp(this.pointerNorm.y * 0.32, -0.18, 0.42)
      : 0;

    this.currentCamOffsetX = THREE.MathUtils.lerp(
      this.currentCamOffsetX,
      targetOffsetX,
      Math.min(1, dt * 4.5)
    );
    this.currentCamOffsetY = THREE.MathUtils.lerp(
      this.currentCamOffsetY,
      targetOffsetY,
      Math.min(1, dt * 4.5)
    );

    this.camera.position.set(
      this.currentCamOffsetX,
      Math.max(0.12, this.baseCamY + this.currentCamOffsetY + this.currentScrollY),
      this.baseCamZ
    );
    this.camera.lookAt(0, this.baseLookY + this.currentScrollY, 0);

    // 3. Animar iluminación cenital LED de cada cubículo + personajes Kubi
    const isLight = this.currentTheme === 'light';
    const pointerTarget = this.pointerActive ? this.pointerWorld : null;

    for (const slot of this.slots) {
      const isHovered = this.hoveredSlotIndex === slot.slotIndex;
      const isSelected = Boolean(slot.botSlug && this.selectedSlug === slot.botSlug);
      const targetHover = isHovered ? 1 : isSelected ? 0.35 : 0;
      slot.hoverAmount = THREE.MathUtils.lerp(
        slot.hoverAmount,
        targetHover,
        Math.min(1, dt * 8)
      );

      if (slot.botSlug) {
        const pulse = 0.96 + 0.04 * Math.sin(elapsed * 2.2 + slot.slotIndex);
        slot.ledMat.emissiveIntensity =
          (1.85 + slot.hoverAmount * 1.25) * pulse;
        slot.washMat.opacity = isLight
          ? 0.24 + slot.hoverAmount * 0.14
          : 0.38 + slot.hoverAmount * 0.22;
        slot.floorGlowMat.opacity = isLight
          ? 0.14 + slot.hoverAmount * 0.1
          : 0.26 + slot.hoverAmount * 0.18;

        if (slot.pointLight) {
          const baseIntensity = isLight ? 2.6 : 4.4;
          const hoverBoost = isLight ? 1.8 : 2.6;
          slot.pointLight.intensity =
            (baseIntensity + slot.hoverAmount * hoverBoost) * pulse;
        }
      } else {
        // Cubículo vacío: luz neutra muy tenue
        slot.ledMat.emissiveIntensity = 0.28 + slot.hoverAmount * 0.55;
        slot.washMat.opacity = isLight
          ? 0.05 + slot.hoverAmount * 0.06
          : 0.07 + slot.hoverAmount * 0.09;
        slot.floorGlowMat.opacity = 0.02 + slot.hoverAmount * 0.04;
        if (slot.pointLight) {
          slot.pointLight.intensity = isLight
            ? 0.25 + slot.hoverAmount * 0.45
            : 0.45 + slot.hoverAmount * 0.75;
        }
      }
    }

    for (const slug of this.orderedSlugs) {
      const char = this.bots.get(slug);
      if (!char) continue;
      const isHovered = this.hoveredBotSlug === slug;
      const isSelected = this.selectedSlug === slug;
      char.update(dt, elapsed, pointerTarget, isHovered, isSelected);
    }

    // 4. Proyectar anclas DOM para plaquitas y botones "+ Crear Kubi"
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const frontZ = CELL_D * 0.5;
    const proj = new THREE.Vector3();
    const anchors: ProjectedSlotAnchor[] = [];

    for (const slot of this.slots) {
      // Plaquita en el borde frontal inferior del cubículo
      proj.set(slot.centerX, slot.cellBottomY - 0.03, frontZ + 0.08);
      proj.project(this.camera);
      const plaqueX = (proj.x * 0.5 + 0.5) * width;
      const plaqueY = (-proj.y * 0.5 + 0.5) * height;

      // Centro del cubículo (para botón "+ Crear Kubi" y popover)
      proj.set(slot.centerX, slot.centerY, frontZ + 0.05);
      proj.project(this.camera);
      const centerX = (proj.x * 0.5 + 0.5) * width;
      const centerY = (-proj.y * 0.5 + 0.5) * height;

      // Parte superior del cubículo (para globos opcionales)
      proj.set(slot.centerX, slot.cellTopY + 0.08, frontZ);
      proj.project(this.camera);
      const bubbleX = (proj.x * 0.5 + 0.5) * width;
      const bubbleY = (-proj.y * 0.5 + 0.5) * height;

      anchors.push({
        slotIndex: slot.slotIndex,
        botSlug: slot.botSlug,
        row: slot.row,
        col: slot.col,
        plaqueX,
        plaqueY,
        centerX,
        centerY,
        bubbleX: THREE.MathUtils.clamp(bubbleX, 130, Math.max(130, width - 130)),
        bubbleY: Math.max(96, bubbleY),
        visible: proj.z < 1,
      });
    }

    this.renderer.render(this.scene, this.camera);
    this.callbacks.onProjectUpdate?.(anchors);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerleave', this.handlePointerLeave);
    dom.removeEventListener('click', this.handleClick);
    dom.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('resize', this.handleResize);

    for (const char of this.bots.values()) {
      this.scene.remove(char.root);
      char.dispose();
    }
    this.bots.clear();

    this.clearCabinet();

    this.shadowPlane.geometry.dispose();
    (this.shadowPlane.material as THREE.Material).dispose();
    this.darkShadowTex.dispose();
    this.lightShadowTex.dispose();
    this.wallWashTex.dispose();
    this.floorGlowTex.dispose();

    this.frameMat.dispose();
    this.interiorMat.dispose();
    this.ledBezelMat.dispose();
    this.glassMat.dispose();
    this.dividerGlassMat.dispose();
    this.edgeLineMat.dispose();

    this.sharedHitGeo.dispose();
    this.sharedSlotHitGeo.dispose();
    this.studioRig.dispose();
    this.renderer.dispose();
    dom.remove();
  }
}
