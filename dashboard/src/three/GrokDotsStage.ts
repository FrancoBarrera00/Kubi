import * as THREE from 'three';
import type { BotInfo, PipelineEvent } from '../types';
import { BotCharacter3D } from './BotCharacter3D';
import { setupStudioLighting, type StudioRig } from './studioLighting';
import { isDarkColor, type ThemeMode } from '../utils/colorContrast';

const BEAM_SPARKS = 16;

export interface ProjectedBotAnchor {
  slug: string;
  row: number;
  col: number;
  labelX: number;
  labelY: number;
  bubbleX: number;
  bubbleY: number;
  visible: boolean;
}

export type StageLayoutMode = 'spotlight' | 'swarm';

export interface StageCallbacks {
  layoutMode?: StageLayoutMode;
  theme?: ThemeMode;
  onSelectBot?: (slug: string) => void;
  onHoverBot?: (slug: string | null) => void;
  onProjectUpdate?: (anchors: ProjectedBotAnchor[]) => void;
}

interface ActiveTransferVisual {
  id: string;
  fromSlug: string;
  toSlug: string;
  fileName: string;
  group: THREE.Group;
  beamLine: THREE.Line;
  beamMaterial: THREE.LineBasicMaterial;
  cardSprite: THREE.Sprite;
  cardTexture: THREE.CanvasTexture;
  sparks: THREE.Points;
  sparkOffsets: Float32Array;
  progress: number;
}

function createFileCardTexture(fileName: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const isExcel = fileName.toLowerCase().endsWith('.xlsx');
    const accent = isExcel ? '#10B981' : '#38BDF8';
    const badgeText = isExcel ? 'XLSX' : 'DOC';

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(14, 14, canvas.width - 28, canvas.height - 28, 28);
    ctx.fillStyle = 'rgba(13, 17, 27, 0.96)';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = accent;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(36, 42, 88, 92, 18);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.fillStyle = '#07130E';
    ctx.font = 'bold 26px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, 80, 90);
    ctx.restore();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 18px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ARCHIVO EN TRÁNSITO', 144, 70);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 25px ui-monospace, Consolas, monospace';
    const trimmed = fileName.length > 23 ? `${fileName.slice(0, 21)}…` : fileName;
    ctx.fillText(trimmed, 144, 112);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export class GrokDotsStage {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private studioRig: StudioRig;
  private resizeObserver: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(999, 999);
  private pointerActive = false;
  private pointerWorld = new THREE.Vector3(0, 0, 6);
  private pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private bots = new Map<string, BotCharacter3D>();
  private transfers = new Map<string, ActiveTransferVisual>();
  private callbacks: StageCallbacks;
  private layoutMode: StageLayoutMode;
  private currentTheme: ThemeMode;
  private selectedSlug: string | null = null;
  private hoveredSlug: string | null = null;
  private rafId = 0;
  private clock = new THREE.Clock();
  private sharedHitGeo: THREE.SphereGeometry;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: StageCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.layoutMode = callbacks.layoutMode ?? 'swarm';

    const initialTheme: ThemeMode = callbacks.theme ?? 'dark';
    this.currentTheme = initialTheme;
    const bgHex = initialTheme === 'light' ? '#F1F5F9' : '#0B0D13';
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.Fog(bgHex, 18, 40);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    this.camera.position.set(0, 0.85, 12.4);
    this.camera.lookAt(0, 0.08, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    // dpr limitado a [1, 1.5] para 60 FPS fluidos garantizados
    const clampedDpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
    this.renderer.setPixelRatio(clampedDpr);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = initialTheme === 'light' ? 1.03 : 1.08;
    container.appendChild(this.renderer.domElement);

    // Estudio fotográfico PBR (RoomEnvironment + 3 luces + suelo mate)
    this.studioRig = setupStudioLighting(this.scene, this.renderer, initialTheme);

    this.sharedHitGeo = new THREE.SphereGeometry(1.12, 16, 12);

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(this.container);

    this.bindEvents();
    this.animate();
  }

  private bindEvents(): void {
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    this.renderer.domElement.addEventListener('click', this.handleClick);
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
    this.layoutBots();
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerActive = true;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.raycaster.ray.intersectPlane(this.pointerPlane, this.pointerWorld);
  };

  private handlePointerLeave = (): void => {
    this.pointer.set(999, 999);
    this.pointerActive = false;
    if (this.hoveredSlug !== null) {
      this.hoveredSlug = null;
      this.renderer.domElement.style.cursor = 'default';
      this.callbacks.onHoverBot?.(null);
    }
  };

  private handleClick = (): void => {
    if (this.hoveredSlug) {
      this.selectedSlug = this.hoveredSlug;
      this.callbacks.onSelectBot?.(this.hoveredSlug);
    }
  };

  public setSelectedSlug(slug: string | null): void {
    this.selectedSlug = slug;
  }

  public setLayoutMode(mode: StageLayoutMode): void {
    if (this.layoutMode === mode) return;
    this.layoutMode = mode;
    this.layoutBots();
  }

  public setTheme(theme: ThemeMode): void {
    this.currentTheme = theme;
    const bgHex = theme === 'light' ? '#F1F5F9' : '#0B0D13';
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.Fog(bgHex, 18, 40);
    this.renderer.toneMappingExposure = theme === 'light' ? 1.03 : 1.08;
    this.studioRig.setTheme(theme);
    const shadowOpacity = theme === 'light' ? 0.17 : 0.22;
    for (const char of this.bots.values()) {
      char.setShadowBaseOpacity(shadowOpacity);
    }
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

    const shadowOpacity = this.currentTheme === 'light' ? 0.17 : 0.22;
    for (const info of botList) {
      const existing = this.bots.get(info.slug);
      if (existing) {
        existing.syncInfo(info);
      } else {
        const created = new BotCharacter3D(info, this.sharedHitGeo, {
          showContactShadow: true,
          shadowBaseOpacity: shadowOpacity,
        });
        this.bots.set(info.slug, created);
        this.scene.add(created.root);
      }
    }

    const hasDarkBot = botList.some((b) => isDarkColor(b.status.color));
    this.studioRig.setDarkSilhouetteBoost(hasDarkBot);
    this.layoutBots();
  }

  public syncTransfers(events: PipelineEvent[]): void {
    const now = Date.now();
    const activeEvents = events
      .filter((ev) => {
        if (ev.type !== 'file_transfer' || !ev.fileName) return false;
        if (!this.bots.has(ev.from) || !this.bots.has(ev.to)) return false;
        const ts = Date.parse(ev.timestamp);
        return Number.isNaN(ts) || now - ts < 1000 * 60 * 15;
      })
      .slice(-2);

    const activeIds = new Set(activeEvents.map((e) => e.id));

    for (const [id, visual] of this.transfers.entries()) {
      if (!activeIds.has(id)) {
        this.disposeTransferVisual(visual);
        this.transfers.delete(id);
      }
    }

    for (const ev of activeEvents) {
      if (!this.transfers.has(ev.id) && ev.fileName) {
        const created = this.createTransferVisual(ev.id, ev.from, ev.to, ev.fileName);
        this.transfers.set(ev.id, created);
        this.scene.add(created.group);
      }
    }
  }

  private createTransferVisual(
    id: string,
    fromSlug: string,
    toSlug: string,
    fileName: string
  ): ActiveTransferVisual {
    const group = new THREE.Group();

    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * 3), 3));
    const beamMaterial = new THREE.LineBasicMaterial({
      color: fileName.toLowerCase().endsWith('.xlsx') ? '#34D399' : '#38BDF8',
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
    });
    const beamLine = new THREE.Line(beamGeo, beamMaterial);
    group.add(beamLine);

    const cardTexture = createFileCardTexture(fileName);
    const spriteMat = new THREE.SpriteMaterial({
      map: cardTexture,
      transparent: true,
      depthTest: false,
    });
    const cardSprite = new THREE.Sprite(spriteMat);
    cardSprite.scale.set(1.85, 0.64, 1);
    cardSprite.renderOrder = 20;
    group.add(cardSprite);

    const sparkPositions = new Float32Array(BEAM_SPARKS * 3);
    const sparkOffsets = new Float32Array(BEAM_SPARKS);
    for (let i = 0; i < BEAM_SPARKS; i += 1) {
      sparkOffsets[i] = i / BEAM_SPARKS;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: '#6EE7B7',
      size: 0.1,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    group.add(sparks);

    return {
      id,
      fromSlug,
      toSlug,
      fileName,
      group,
      beamLine,
      beamMaterial,
      cardSprite,
      cardTexture,
      sparks,
      sparkOffsets,
      progress: 0,
    };
  }

  private disposeTransferVisual(visual: ActiveTransferVisual): void {
    this.scene.remove(visual.group);
    visual.beamLine.geometry.dispose();
    visual.beamMaterial.dispose();
    visual.cardTexture.dispose();
    visual.cardSprite.material.dispose();
    visual.sparks.geometry.dispose();
    (visual.sparks.material as THREE.Material).dispose();
  }

  /**
   * Calcula posiciones amplias en 2 filas de 3 y ajusta automáticamente la distancia Z
   * de la cámara según el aspect ratio para que los 6 personajes + etiquetas entren
   * con aire debajo del HUD superior y arriba de la barra inferior.
   */
  private layoutBots(): void {
    const chars = Array.from(this.bots.values());
    const count = chars.length;
    if (count === 0) return;

    const aspect = Math.max(this.camera.aspect, 0.35);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));

    // Modo Spotlight (1 Designer Toy protagonista o dupla Raúl + José en la columna derecha)
    if (this.layoutMode === 'spotlight' && count <= 2) {
      const spacingX = 2.85;
      chars.forEach((char, index) => {
        const x = count === 1 ? 0 : (index - 0.5) * spacingX;
        const y = count === 1 ? 0.08 : 0.05;
        char.gridRow = 0;
        char.gridCol = index;
        char.targetPosition.set(x, y, 0);
        if (char.root.position.lengthSq() === 0) {
          char.root.position.copy(char.targetPosition);
        }
      });

      const lowestY = Math.min(...chars.map((c) => c.targetPosition.y));
      this.studioRig.floorMesh.position.y = lowestY - 0.96;

      const halfSpanX = count === 1 ? 1.72 : spacingX * 0.5 + 1.55;
      const halfSpanY = count === 1 ? 2.05 : 2.35;
      const zForWidth = halfSpanX / (tanHalfFov * aspect);
      const zForHeight = halfSpanY / tanHalfFov;
      const desiredZ = Math.max(count === 1 ? 5.65 : 7.5, zForWidth, zForHeight);

      this.camera.position.set(0, count === 1 ? 0.42 : 0.52, desiredZ);
      this.camera.lookAt(0, count === 1 ? 0.02 : -0.02, 0);
      return;
    }

    const swarmAspect = Math.max(aspect, 0.65);
    const cols = count <= 3 ? count : Math.min(3, Math.ceil(count / 2));
    const rows = Math.ceil(count / cols);

    const spacingX = swarmAspect < 1.05 ? 3.55 : 4.05;
    const spacingY = 3.55;

    chars.forEach((char, index) => {
      const row = Math.floor(index / cols);
      const col = index % cols;
      const itemsInRow = row === rows - 1 ? count - row * cols : cols;

      const x = (col - (itemsInRow - 1) / 2) * spacingX;
      // Desplazar levemente hacia abajo para dejar aire generoso bajo el título superior
      const y = ((rows - 1) / 2 - row) * spacingY - 0.18;
      const z = rows > 1 ? (row - (rows - 1) / 2) * 0.35 : 0;

      char.gridRow = row;
      char.gridCol = col;
      char.targetPosition.set(x, y, z);
      if (char.root.position.lengthSq() === 0) {
        char.root.position.copy(char.targetPosition);
      }
    });

    const lowestY = Math.min(...chars.map((c) => c.targetPosition.y));
    this.studioRig.floorMesh.position.y = lowestY - 1.12;

    // Cálculo exacto de frustum para encuadre limpio sin solapamientos
    const halfSpanX = ((cols - 1) * spacingX) * 0.5 + 1.95;
    const verticalSpan = (rows - 1) * spacingY + 3.45;
    // Dejar ~28% de margen vertical libre repartido entre el header HUD superior y las etiquetas inferiores
    const halfSpanY = (verticalSpan / 0.72) * 0.5;

    const zForWidth = halfSpanX / (tanHalfFov * swarmAspect);
    const zForHeight = halfSpanY / tanHalfFov;
    const desiredZ = Math.max(10.2, zForWidth, zForHeight);

    const lookAtY = rows > 1 ? 0.08 : -0.05;
    this.camera.position.set(0, rows > 1 ? 0.72 : 0.65, desiredZ);
    this.camera.lookAt(0, lookAtY, 0);
  }

  private updateTransfers(dt: number, elapsed: number): void {
    const control = new THREE.Vector3();
    const point = new THREE.Vector3();

    for (const transfer of this.transfers.values()) {
      const fromBot = this.bots.get(transfer.fromSlug);
      const toBot = this.bots.get(transfer.toSlug);
      if (!fromBot || !toBot) continue;

      const start = fromBot.root.position;
      const end = toBot.root.position;
      control.copy(start).add(end).multiplyScalar(0.5);
      control.y += 1.65;
      control.z += 1.15;

      const curve = new THREE.QuadraticBezierCurve3(start, control, end);

      const beamAttr = transfer.beamLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < 32; i += 1) {
        curve.getPoint(i / 31, point);
        beamAttr.setXYZ(i, point.x, point.y, point.z);
      }
      beamAttr.needsUpdate = true;
      transfer.beamMaterial.opacity = 0.42 + 0.3 * Math.sin(elapsed * 4.0);

      transfer.progress = (transfer.progress + dt * 0.33) % 1;
      const eased =
        transfer.progress < 0.5
          ? 2 * transfer.progress * transfer.progress
          : 1 - Math.pow(-2 * transfer.progress + 2, 2) / 2;

      curve.getPoint(eased, point);
      transfer.cardSprite.position.copy(point);
      const arcScale = 0.74 + 0.32 * Math.sin(eased * Math.PI);
      transfer.cardSprite.scale.set(1.9 * arcScale, 0.65 * arcScale, 1);

      const sparkAttr = transfer.sparks.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < BEAM_SPARKS; i += 1) {
        const t = (transfer.sparkOffsets[i] + elapsed * 0.55) % 1;
        curve.getPoint(t, point);
        sparkAttr.setXYZ(i, point.x, point.y, point.z);
      }
      sparkAttr.needsUpdate = true;
    }
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.getElapsedTime();

    if (this.pointerActive) {
      const hitMeshes = Array.from(this.bots.values()).map((c) => c.hitMesh);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(hitMeshes, false);
      const topHit = hits[0] ?? null;
      const newHoveredSlug = topHit ? (topHit.object.userData.botSlug as string) : null;

      if (newHoveredSlug !== this.hoveredSlug) {
        this.hoveredSlug = newHoveredSlug;
        this.renderer.domElement.style.cursor = newHoveredSlug ? 'pointer' : 'default';
        this.callbacks.onHoverBot?.(newHoveredSlug);
      }
    }

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const rawAnchors: ProjectedBotAnchor[] = [];
    const proj = new THREE.Vector3();
    const pointerTarget = this.pointerActive ? this.pointerWorld : null;

    for (const char of this.bots.values()) {
      const isHovered = this.hoveredSlug === char.slug;
      const isSelected = this.selectedSlug === char.slug;

      char.update(dt, elapsed, pointerTarget, isHovered, isSelected);

      // Etiqueta limpia debajo de la sombra de contacto suave
      proj.copy(char.root.position);
      proj.y -= 1.04;
      proj.project(this.camera);
      const labelX = (proj.x * 0.5 + 0.5) * width;
      const labelY = (-proj.y * 0.5 + 0.5) * height;

      // Globo de diálogo por encima de la cabeza/accesorios (nunca empujado sobre la cara)
      proj.copy(char.root.position);
      proj.y += 1.58;
      if (char.gridCol === 0) proj.x -= 0.12;
      else if (char.gridCol === 2) proj.x += 0.12;
      proj.project(this.camera);
      const rawBubbleX = (proj.x * 0.5 + 0.5) * width;
      const rawBubbleY = (-proj.y * 0.5 + 0.5) * height;

      rawAnchors.push({
        slug: char.slug,
        row: char.gridRow,
        col: char.gridCol,
        labelX,
        labelY,
        bubbleX: THREE.MathUtils.clamp(rawBubbleX, 130, Math.max(130, width - 130)),
        bubbleY: Math.max(118, rawBubbleY),
        visible: proj.z < 1,
      });
    }

    this.updateTransfers(dt, elapsed);
    this.renderer.render(this.scene, this.camera);
    this.callbacks.onProjectUpdate?.(rawAnchors);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.renderer.domElement.removeEventListener('click', this.handleClick);
    window.removeEventListener('resize', this.handleResize);

    for (const char of this.bots.values()) {
      this.scene.remove(char.root);
      char.dispose();
    }
    this.bots.clear();

    for (const transfer of this.transfers.values()) {
      this.disposeTransferVisual(transfer);
    }
    this.transfers.clear();

    this.sharedHitGeo.dispose();
    this.studioRig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
