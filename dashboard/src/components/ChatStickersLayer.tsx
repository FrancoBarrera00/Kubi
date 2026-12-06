import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, ImagePlus, StickyNote, Trash2, X } from 'lucide-react';
import { clampToSideMargin } from './FloatingKuboCompanion';

export type StickerCategory = 'reactions' | 'work' | 'phrases';

export interface StickerPreset {
  id: string;
  category: StickerCategory;
  kind: 'emoji' | 'phrase';
  emoji?: string;
  phrase?: string;
  label: string;
  bg: string;
  textColor?: string;
}

export interface PlacedSticker {
  uid: string;
  presetId: string;
  /** Porcentaje horizontal [3..97] relativo al área del chat */
  xPct: number;
  /** Porcentaje vertical [18..86] relativo al área del chat */
  yPct: number;
  /** Rotación orgánica en grados (-6..6) */
  rotation: number;
  /** Sticker propio subido por el usuario (data URL liviana) */
  customImageUrl?: string;
  customLabel?: string;
}

export type PostItColor = 'yellow' | 'mint' | 'pink' | 'sky';

export interface PlacedPostIt {
  uid: string;
  text: string;
  color: PostItColor;
  xPct: number;
  yPct: number;
  rotation: number;
}

export const POSTIT_COLORS: Array<{
  id: PostItColor;
  label: string;
  swatch: string;
}> = [
  { id: 'yellow', label: 'Amarillo', swatch: '#FEF08A' },
  { id: 'mint', label: 'Menta', swatch: '#BBF7D0' },
  { id: 'pink', label: 'Rosa', swatch: '#FBCFE8' },
  { id: 'sky', label: 'Celeste', swatch: '#BAE6FD' },
];

export const STICKER_PRESETS: StickerPreset[] = [
  // 1. Reacciones (12)
  { id: 'star', category: 'reactions', kind: 'emoji', emoji: '⭐', label: 'Estrella', bg: '#FEF08A' },
  { id: 'bolt', category: 'reactions', kind: 'emoji', emoji: '⚡', label: 'Rayo', bg: '#FDE047' },
  { id: 'heart', category: 'reactions', kind: 'emoji', emoji: '💖', label: 'Corazón', bg: '#FBCFE8' },
  { id: 'fire', category: 'reactions', kind: 'emoji', emoji: '🔥', label: 'Fuego', bg: '#FED7AA' },
  { id: 'spark', category: 'reactions', kind: 'emoji', emoji: '✨', label: 'Chispa', bg: '#E9D5FF' },
  { id: 'crown', category: 'reactions', kind: 'emoji', emoji: '👑', label: 'Corona', bg: '#FDE68A' },
  { id: 'rocket', category: 'reactions', kind: 'emoji', emoji: '🚀', label: 'Cohete', bg: '#BAE6FD' },
  { id: 'trophy', category: 'reactions', kind: 'emoji', emoji: '🏆', label: 'Trofeo', bg: '#FDE68A' },
  { id: 'clap', category: 'reactions', kind: 'emoji', emoji: '👏', label: 'Aplauso', bg: '#FEF3C7' },
  { id: 'cool', category: 'reactions', kind: 'emoji', emoji: '😎', label: 'Lentes', bg: '#A5F3FC' },
  { id: 'music', category: 'reactions', kind: 'emoji', emoji: '🎵', label: 'Música', bg: '#DDD6FE' },
  { id: 'ok', category: 'reactions', kind: 'emoji', emoji: '👌', label: 'OK', bg: '#BBF7D0' },

  // 2. Trabajo & Mate (12)
  { id: 'mate', category: 'work', kind: 'emoji', emoji: '🧉', label: 'Mate', bg: '#A7F3D0' },
  { id: 'coffee', category: 'work', kind: 'emoji', emoji: '☕', label: 'Café', bg: '#FDE68A' },
  { id: 'chart', category: 'work', kind: 'emoji', emoji: '📈', label: 'Gráfico', bg: '#99F6E4' },
  { id: 'search', category: 'work', kind: 'emoji', emoji: '🔍', label: 'Lupa', bg: '#BFDBFE' },
  { id: 'check', category: 'work', kind: 'emoji', emoji: '✅', label: 'Tilde', bg: '#BBF7D0' },
  { id: 'folder', category: 'work', kind: 'emoji', emoji: '📁', label: 'Carpeta', bg: '#FDE68A' },
  { id: 'laptop', category: 'work', kind: 'emoji', emoji: '💻', label: 'Compu', bg: '#CBD5E1' },
  { id: 'calendar', category: 'work', kind: 'emoji', emoji: '📅', label: 'Agenda', bg: '#FECACA' },
  { id: 'bulb', category: 'work', kind: 'emoji', emoji: '💡', label: 'Idea', bg: '#FEF08A' },
  { id: 'target', category: 'work', kind: 'emoji', emoji: '🎯', label: 'Objetivo', bg: '#FECDD3' },
  { id: 'clock', category: 'work', kind: 'emoji', emoji: '⏱️', label: 'Reloj', bg: '#E0E7FF' },
  { id: 'money', category: 'work', kind: 'emoji', emoji: '💵', label: 'Billete', bg: '#BBF7D0' },

  // 3. Frases (8 badges vinilo)
  { id: 'phrase-focus', category: 'phrases', kind: 'phrase', phrase: 'Modo Focus', label: 'Modo Focus', bg: '#0EA5E9', textColor: '#FFFFFF' },
  { id: 'phrase-done', category: 'phrases', kind: 'phrase', phrase: 'Hecho ✓', label: 'Hecho ✓', bg: '#10B981', textColor: '#FFFFFF' },
  { id: 'phrase-mate', category: 'phrases', kind: 'phrase', phrase: 'Un matecito', label: 'Un matecito', bg: '#059669', textColor: '#FFFFFF' },
  { id: 'phrase-idea', category: 'phrases', kind: 'phrase', phrase: 'Buena idea', label: 'Buena idea', bg: '#F59E0B', textColor: '#1E293B' },
  { id: 'phrase-priority', category: 'phrases', kind: 'phrase', phrase: 'Prioridad', label: 'Prioridad', bg: '#E11D48', textColor: '#FFFFFF' },
  { id: 'phrase-wip', category: 'phrases', kind: 'phrase', phrase: 'En curso', label: 'En curso', bg: '#6366F1', textColor: '#FFFFFF' },
  { id: 'phrase-key', category: 'phrases', kind: 'phrase', phrase: 'Clave', label: 'Clave', bg: '#8B5CF6', textColor: '#FFFFFF' },
  { id: 'phrase-review', category: 'phrases', kind: 'phrase', phrase: 'A revisar', label: 'A revisar', bg: '#EA580C', textColor: '#FFFFFF' },
];

const MAX_CUSTOM_BYTES = 500 * 1024;
const MAX_CUSTOM_DIM = 256;
const MAX_NOTE_CHARS = 180;

export function stickerStorageKey(chatKey: string): string {
  return `kubo_stickers_${chatKey}`;
}

export function notesStorageKey(chatKey: string): string {
  return `kubo_notes_${chatKey}`;
}

export function loadStickersForChat(chatKey: string): PlacedSticker[] {
  if (!chatKey) return [];
  try {
    const raw = window.localStorage.getItem(stickerStorageKey(chatKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is PlacedSticker =>
        Boolean(s) &&
        typeof s.uid === 'string' &&
        typeof s.presetId === 'string' &&
        typeof s.xPct === 'number' &&
        typeof s.yPct === 'number' &&
        typeof s.rotation === 'number'
    );
  } catch {
    return [];
  }
}

export function saveStickersForChat(chatKey: string, stickers: PlacedSticker[]): void {
  if (!chatKey) return;
  try {
    if (stickers.length === 0) {
      window.localStorage.removeItem(stickerStorageKey(chatKey));
    } else {
      window.localStorage.setItem(stickerStorageKey(chatKey), JSON.stringify(stickers));
    }
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

export function loadNotesForChat(chatKey: string): PlacedPostIt[] {
  if (!chatKey) return [];
  try {
    const raw = window.localStorage.getItem(notesStorageKey(chatKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (n): n is PlacedPostIt =>
        Boolean(n) &&
        typeof n.uid === 'string' &&
        typeof n.text === 'string' &&
        typeof n.color === 'string' &&
        typeof n.xPct === 'number' &&
        typeof n.yPct === 'number' &&
        typeof n.rotation === 'number'
    );
  } catch {
    return [];
  }
}

export function saveNotesForChat(chatKey: string, notes: PlacedPostIt[]): void {
  if (!chatKey) return;
  try {
    if (notes.length === 0) {
      window.localStorage.removeItem(notesStorageKey(chatKey));
    } else {
      window.localStorage.setItem(notesStorageKey(chatKey), JSON.stringify(notes));
    }
  } catch {
    // Ignorar errores de cuota
  }
}

function pickOrganicRotation(seed: number): number {
  const values = [-5, 4, -3, 6, -6, 3, -4, 5];
  return values[Math.abs(seed) % values.length];
}

export interface DecorViewport {
  width?: number;
  height?: number;
  minTopPx?: number;
}

/**
 * Calcula una posición libre en las franjas laterales (alternando izq/der)
 * evitando apilamientos mediante distancia mínima en píxeles (~72px+) y
 * respetando siempre el tope superior seguro por debajo de la cabecera.
 */
function findFreeSidePosition(
  existingItems: Array<{ xPct: number; yPct: number }>,
  opts: {
    minDistPx: number;
    halfItemPx: number;
    halfHeightPx: number;
    preferRightFirst: boolean;
    seed: number;
    viewport?: DecorViewport;
  }
): { xPct: number; yPct: number } {
  const width = opts.viewport?.width && opts.viewport.width > 0 ? opts.viewport.width : 1280;
  const height = opts.viewport?.height && opts.viewport.height > 0 ? opts.viewport.height : 800;
  const minTopPx = Math.max(104, opts.viewport?.minTopPx ?? 144);

  const normalizedExisting = existingItems.map((item) => {
    const c = clampToSideMargin(
      item.xPct,
      item.yPct,
      width,
      opts.halfItemPx,
      height,
      opts.halfHeightPx,
      minTopPx
    );
    return {
      xPx: (c.xPct / 100) * width,
      yPx: (c.yPct / 100) * height,
    };
  });

  // Generamos una grilla orgánica en ambas franjas laterales, alternando lados
  const yStartPx = minTopPx + opts.halfHeightPx + 14;
  const yEndPx = Math.max(yStartPx + 40, height - opts.halfHeightPx - 28);
  const rowStepPx = Math.max(76, Math.min(108, opts.minDistPx + 10));
  const rowYs: number[] = [];
  for (let y = yStartPx; y <= yEndPx; y += rowStepPx) {
    rowYs.push(y);
  }
  if (rowYs.length === 0) {
    rowYs.push(yStartPx);
  }

  // Dos sub-columnas orgánicas por franja lateral (exterior e interior)
  const leftColsPct = [5.5, 11.5];
  const rightColsPct = [94.5, 88.5];

  const candidates: Array<{ xPct: number; yPct: number }> = [];
  for (let r = 0; r < rowYs.length; r++) {
    const baseYPx = rowYs[r];
    for (let colIdx = 0; colIdx < 2; colIdx++) {
      const sideOrder: Array<'left' | 'right'> =
        (r + colIdx + (opts.preferRightFirst ? 1 : 0)) % 2 === 1
          ? ['right', 'left']
          : ['left', 'right'];

      for (const side of sideOrder) {
        const rawXPct =
          side === 'left'
            ? leftColsPct[(colIdx + (r % 2)) % leftColsPct.length]
            : rightColsPct[(colIdx + (r % 2)) % rightColsPct.length];
        // Pequeño desplazamiento orgánico vertical para que no quede rígido
        const yJitter = ((r * 13 + colIdx * 19 + (side === 'right' ? 9 : 0)) % 15) - 7;
        const rawYPct = ((baseYPx + yJitter) / height) * 100;
        const clamped = clampToSideMargin(
          rawXPct,
          rawYPct,
          width,
          opts.halfItemPx,
          height,
          opts.halfHeightPx,
          minTopPx
        );
        candidates.push({ xPct: clamped.xPct, yPct: clamped.yPct });
      }
    }
  }

  if (normalizedExisting.length === 0 && candidates.length > 0) {
    return candidates[Math.abs(opts.seed) % Math.min(2, candidates.length)];
  }

  let bestCandidate = candidates[0] ?? { xPct: 7, yPct: 30 };
  let bestMinDist = -1;

  for (const cand of candidates) {
    const cx = (cand.xPct / 100) * width;
    const cy = (cand.yPct / 100) * height;
    let nearest = Infinity;
    for (const ex of normalizedExisting) {
      const dist = Math.hypot(cx - ex.xPx, cy - ex.yPx);
      if (dist < nearest) nearest = dist;
    }
    if (nearest >= opts.minDistPx) {
      return cand;
    }
    if (nearest > bestMinDist) {
      bestMinDist = nearest;
      bestCandidate = cand;
    }
  }

  return bestCandidate;
}

export function createPlacedSticker(
  presetId: string,
  existingStickers: PlacedSticker[] = [],
  existingNotes: PlacedPostIt[] = [],
  viewport?: DecorViewport
): PlacedSticker {
  const existingCount = existingStickers.length;
  const pos = findFreeSidePosition([...existingStickers, ...existingNotes], {
    minDistPx: 76,
    halfItemPx: 44,
    halfHeightPx: 30,
    preferRightFirst: existingCount % 2 === 1,
    seed: existingCount,
    viewport,
  });
  return {
    uid: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    presetId,
    xPct: pos.xPct,
    yPct: pos.yPct,
    rotation: pickOrganicRotation(existingCount),
  };
}

export function createCustomPlacedSticker(
  dataUrl: string,
  label: string,
  existingStickers: PlacedSticker[] = [],
  existingNotes: PlacedPostIt[] = [],
  viewport?: DecorViewport
): PlacedSticker {
  const base = createPlacedSticker('custom', existingStickers, existingNotes, viewport);
  return {
    ...base,
    customImageUrl: dataUrl,
    customLabel: label,
  };
}

export function createPlacedPostIt(
  color: PostItColor,
  existingNotes: PlacedPostIt[] = [],
  existingStickers: PlacedSticker[] = [],
  viewport?: DecorViewport
): PlacedPostIt {
  const existingCount = existingNotes.length;
  const pos = findFreeSidePosition([...existingNotes, ...existingStickers], {
    minDistPx: 132,
    halfItemPx: 92,
    halfHeightPx: 66,
    preferRightFirst: existingCount % 2 === 0,
    seed: existingCount,
    viewport,
  });
  return {
    uid: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: '',
    color,
    xPct: pos.xPct,
    yPct: pos.yPct,
    rotation: pickOrganicRotation(existingCount + 2) * 0.5,
  };
}

async function processCustomStickerFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  const isGif = file.type === 'image/gif' || lower.endsWith('.gif');
  const isPng = file.type === 'image/png' || lower.endsWith('.png');
  const isWebp = file.type === 'image/webp' || lower.endsWith('.webp');

  if (!isGif && !isPng && !isWebp) {
    throw new Error('Formato no soportado. Usá .png, .webp o .gif.');
  }

  // Para GIF conservamos la animación validando <= 500 KB
  if (isGif) {
    if (file.size > MAX_CUSTOM_BYTES) {
      throw new Error('El GIF supera 500 KB. Elegí uno más liviano.');
    }
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsDataURL(file);
    });
  }

  // Para PNG/WebP redimensionamos si supera 256px manteniendo transparencia
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Imagen inválida o dañada.'));
    el.src = dataUrl;
  });

  if (img.width <= MAX_CUSTOM_DIM && img.height <= MAX_CUSTOM_DIM && file.size <= MAX_CUSTOM_BYTES) {
    return dataUrl;
  }

  const scale = Math.min(1, MAX_CUSTOM_DIM / Math.max(img.width, img.height));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la imagen.');
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let out = canvas.toDataURL('image/webp', 0.88);
  if (!out.startsWith('data:image/webp')) {
    out = canvas.toDataURL('image/png');
  }
  if (out.length > MAX_CUSTOM_BYTES * 1.45) {
    throw new Error('La imagen optimizada sigue superando 500 KB.');
  }
  return out;
}

interface StickerPickerPopoverProps {
  onPick: (presetId: string) => void;
  onUploadCustom: (dataUrl: string, label: string) => void;
  onAddPostIt: (color: PostItColor) => void;
  placedCount: number;
  decorHidden: boolean;
  onToggleDecorHidden: () => void;
  onClearAll: () => void;
}

export function StickerPickerPopover({
  onPick,
  onUploadCustom,
  onAddPostIt,
  placedCount,
  decorHidden,
  onToggleDecorHidden,
  onClearAll,
}: StickerPickerPopoverProps) {
  const [activeTab, setActiveTab] = useState<StickerCategory>('reactions');
  const [noteColor, setNoteColor] = useState<PostItColor>('yellow');
  const [confirmClear, setConfirmClear] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const visiblePresets = STICKER_PRESETS.filter((p) => p.category === activeTab);

  const handleFileChange = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setUploadErr(null);
    try {
      const dataUrl = await processCustomStickerFile(file);
      const label = file.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Sticker propio';
      onUploadCustom(dataUrl, label);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'No se pudo cargar el sticker.');
    }
  };

  return (
    <div
      className="kubo-sticker-popover"
      role="dialog"
      aria-label="Stickers vinilo y Post-its para los costados del chat"
    >
      {/* Pestañas compactas */}
      <div className="kubo-sticker-tabs" role="tablist" aria-label="Categorías de stickers">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reactions'}
          className={`kubo-sticker-tab ${activeTab === 'reactions' ? 'active' : ''}`}
          onClick={() => setActiveTab('reactions')}
        >
          Reacciones
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'work'}
          className={`kubo-sticker-tab ${activeTab === 'work' ? 'active' : ''}`}
          onClick={() => setActiveTab('work')}
        >
          Trabajo &amp; Mate
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'phrases'}
          className={`kubo-sticker-tab ${activeTab === 'phrases' ? 'active' : ''}`}
          onClick={() => setActiveTab('phrases')}
        >
          Frases
        </button>
      </div>

      {/* Grilla de presets */}
      {activeTab === 'phrases' ? (
        <div className="kubo-sticker-phrase-grid">
          {visiblePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="kubo-sticker-phrase-option"
              onClick={() => onPick(preset.id)}
              aria-label={`Pegar frase ${preset.label}`}
            >
              <span className="kubo-phrase-chip-preview">
                {preset.phrase}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="kubo-sticker-grid">
          {visiblePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="kubo-sticker-option"
              onClick={() => onPick(preset.id)}
              aria-label={`Pegar ${preset.label}`}
            >
              <span className="kubo-sticker-option-emoji">{preset.emoji}</span>
              <span className="kubo-sticker-option-label">{preset.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Subir imagen propia */}
      <div className="kubo-sticker-upload-row">
        <input
          ref={fileInputRef}
          type="file"
          accept=".png,.webp,.gif,image/png,image/webp,image/gif"
          hidden
          onChange={(e) => void handleFileChange(e)}
        />
        <button
          type="button"
          className="kubo-sticker-upload-btn"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus size={13} />
          <span>+ Subir imagen</span>
          <small>.png / .webp / .gif</small>
        </button>
        {uploadErr && <div className="kubo-sticker-upload-err">{uploadErr}</div>}
      </div>

      {/* Post-it rápido con selector de 4 tonos pastel */}
      <div className="kubo-postit-creator">
        <button
          type="button"
          className="kubo-postit-add-btn"
          onClick={() => onAddPostIt(noteColor)}
        >
          <StickyNote size={13} />
          <span>+ Nota rápida (Post-it)</span>
        </button>
        <div className="kubo-postit-swatches" role="radiogroup" aria-label="Color de nota rápida">
          {POSTIT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`kubo-postit-swatch ${noteColor === c.id ? 'selected' : ''}`}
              style={{ background: c.swatch }}
              title={c.label}
              aria-label={`Color ${c.label}`}
              aria-checked={noteColor === c.id}
              role="radio"
              onClick={() => setNoteColor(c.id)}
            />
          ))}
        </div>
      </div>

      {/* Pie con controles de foco */}
      <div className="kubo-sticker-footer-bar">
        <button
          type="button"
          className={`kubo-focus-toggle-btn ${decorHidden ? 'is-hidden' : ''}`}
          onClick={onToggleDecorHidden}
          title={
            decorHidden
              ? 'Volver a mostrar stickers y post-its'
              : 'Ocultar temporalmente stickers y post-its (modo foco)'
          }
        >
          {decorHidden ? <Eye size={12} /> : <EyeOff size={12} />}
          <span>{decorHidden ? 'Mostrar decoración' : 'Ocultar decoración'}</span>
        </button>

        {placedCount > 0 &&
          (confirmClear ? (
            <button
              type="button"
              className="kubo-sticker-clear-confirm"
              onClick={() => {
                setConfirmClear(false);
                onClearAll();
              }}
            >
              Confirmar
            </button>
          ) : (
            <button
              type="button"
              className="kubo-sticker-clear-btn"
              onClick={() => setConfirmClear(true)}
              title="Limpiar stickers y post-its de este chat"
            >
              <Trash2 size={11} />
              <span>Limpiar todo</span>
            </button>
          ))}
      </div>
    </div>
  );
}

interface ChatStickersLayerProps {
  stickers: PlacedSticker[];
  notes: PlacedPostIt[];
  hidden?: boolean;
  onMoveSticker: (uid: string, xPct: number, yPct: number) => void;
  onRemoveSticker: (uid: string) => void;
  onMoveNote: (uid: string, xPct: number, yPct: number) => void;
  onUpdateNoteText: (uid: string, text: string) => void;
  onChangeNoteColor: (uid: string, color: PostItColor) => void;
  onRemoveNote: (uid: string) => void;
}

export function ChatStickersLayer({
  stickers,
  notes,
  hidden = false,
  onMoveSticker,
  onRemoveSticker,
  onMoveNote,
  onUpdateNoteText,
  onChangeNoteColor,
  onRemoveNote,
}: ChatStickersLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [focusedNoteUid, setFocusedNoteUid] = useState<string | null>(null);
  const [layerMetrics, setLayerMetrics] = useState({ width: 0, height: 0, minTopPx: 104 });

  const dragStateRef = useRef<{
    kind: 'sticker' | 'note';
    uid: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const hasItems = !hidden && (stickers.length > 0 || notes.length > 0);

  useEffect(() => {
    if (!hasItems) return;
    const el = layerRef.current;
    if (!el) return;
    const headerEl = el.parentElement?.querySelector('.kubo-glass-header') as HTMLElement | null;
    const syncMetrics = () => {
      const rect = el.getBoundingClientRect();
      const headerHeight = headerEl ? headerEl.getBoundingClientRect().height : 0;
      const minTopPx = Math.max(104, Math.ceil(headerHeight) + 10);
      setLayerMetrics({ width: rect.width, height: rect.height, minTopPx });
    };
    syncMetrics();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncMetrics);
      ro.observe(el);
      if (headerEl) ro.observe(headerEl);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', syncMetrics);
    return () => window.removeEventListener('resize', syncMetrics);
  }, [hasItems]);

  useEffect(() => {
    const handleMove = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      const layer = layerRef.current;
      if (!drag || !layer || ev.pointerId !== drag.pointerId) return;
      const rect = layer.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const headerEl = layer.parentElement?.querySelector('.kubo-glass-header') as HTMLElement | null;
      const headerHeight = headerEl ? headerEl.getBoundingClientRect().height : 0;
      const minTopPx = Math.max(104, Math.ceil(headerHeight) + 10);

      const xPx = ev.clientX - rect.left - drag.offsetX;
      const yPx = ev.clientY - rect.top - drag.offsetY;
      const rawXPct = (xPx / rect.width) * 100;
      const rawYPct = (yPx / rect.height) * 100;

      const clamped = clampToSideMargin(
        rawXPct,
        rawYPct,
        rect.width,
        drag.kind === 'note' ? 92 : 44,
        rect.height,
        drag.kind === 'note' ? 66 : 30,
        minTopPx
      );

      if (drag.kind === 'sticker') {
        onMoveSticker(drag.uid, clamped.xPct, clamped.yPct);
      } else {
        onMoveNote(drag.uid, clamped.xPct, clamped.yPct);
      }
    };

    const handleUp = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || ev.pointerId !== drag.pointerId) return;
      dragStateRef.current = null;
      setDraggingKey(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [onMoveSticker, onMoveNote]);

  if (hidden || (stickers.length === 0 && notes.length === 0)) return null;

  return (
    <div ref={layerRef} className="kubo-stickers-layer" aria-label="Stickers y notas del chat">
      {/* Stickers vinilo die-cut */}
      {stickers.map((stk) => {
        const isCustom = Boolean(stk.customImageUrl);
        const preset = isCustom
          ? null
          : STICKER_PRESETS.find((p) => p.id === stk.presetId) ?? null;
        if (!isCustom && !preset) return null;

        const safe = clampToSideMargin(
          stk.xPct,
          stk.yPct,
          layerMetrics.width,
          44,
          layerMetrics.height,
          30,
          layerMetrics.minTopPx
        );
        const isDragging = draggingKey === `s:${stk.uid}`;
        const isPhrase = preset?.kind === 'phrase';

        return (
          <div
            key={stk.uid}
            className={`kubo-placed-sticker kubo-sticker-crystal ${
              isDragging ? 'is-dragging' : ''
            } ${isPhrase ? 'is-phrase' : ''} ${isCustom ? 'is-custom' : ''} ${
              !isPhrase && !isCustom ? 'is-emoji' : ''
            }`}
            style={{
              left: `${safe.xPct}%`,
              top: `${safe.yPct}%`,
              transform: `translate(-50%, -50%) rotate(${stk.rotation}deg)`,
            }}
            onPointerDown={(ev) => {
              if ((ev.target as HTMLElement).closest('.kubo-sticker-remove')) return;
              if (ev.button !== 0) return;
              ev.preventDefault();
              const itemRect = ev.currentTarget.getBoundingClientRect();
              const centerX = itemRect.left + itemRect.width / 2;
              const centerY = itemRect.top + itemRect.height / 2;
              dragStateRef.current = {
                kind: 'sticker',
                uid: stk.uid,
                pointerId: ev.pointerId,
                offsetX: ev.clientX - centerX,
                offsetY: ev.clientY - centerY,
              };
              setDraggingKey(`s:${stk.uid}`);
              try {
                ev.currentTarget.setPointerCapture(ev.pointerId);
              } catch {
                // Ignorar
              }
            }}
          >
            {isCustom && stk.customImageUrl ? (
              <img
                src={stk.customImageUrl}
                alt={stk.customLabel ?? 'Sticker propio'}
                className="kubo-custom-sticker-img"
                draggable={false}
              />
            ) : isPhrase && preset ? (
              <span className="kubo-vinyl-phrase-text">{preset.phrase}</span>
            ) : (
              <span className="kubo-placed-sticker-emoji">{preset?.emoji}</span>
            )}

            <button
              type="button"
              className="kubo-sticker-remove"
              aria-label={`Eliminar sticker ${stk.customLabel ?? preset?.label ?? ''}`}
              onClick={(ev) => {
                ev.stopPropagation();
                onRemoveSticker(stk.uid);
              }}
            >
              <X size={10} strokeWidth={2.6} />
            </button>
          </div>
        );
      })}

      {/* Post-its editables arrastrables */}
      {notes.map((note) => {
        const safe = clampToSideMargin(
          note.xPct,
          note.yPct,
          layerMetrics.width,
          92,
          layerMetrics.height,
          66,
          layerMetrics.minTopPx
        );
        const isDragging = draggingKey === `n:${note.uid}`;
        const isFocused = focusedNoteUid === note.uid;

        return (
          <div
            key={note.uid}
            className={`kubo-postit-card tone-${note.color} ${
              isDragging ? 'is-dragging' : ''
            } ${isFocused ? 'is-focused' : ''}`}
            style={{
              left: `${safe.xPct}%`,
              top: `${safe.yPct}%`,
              transform: `translate(-50%, -50%) rotate(${note.rotation}deg)`,
            }}
          >
            <div
              className="kubo-postit-header"
              title="Arrastrá para mover la nota"
              onPointerDown={(ev) => {
                if ((ev.target as HTMLElement).closest('button')) return;
                if (ev.button !== 0) return;
                ev.preventDefault();
                const card = ev.currentTarget.closest('.kubo-postit-card') as HTMLElement | null;
                const itemRect = (card ?? ev.currentTarget).getBoundingClientRect();
                const centerX = itemRect.left + itemRect.width / 2;
                const centerY = itemRect.top + itemRect.height / 2;
                dragStateRef.current = {
                  kind: 'note',
                  uid: note.uid,
                  pointerId: ev.pointerId,
                  offsetX: ev.clientX - centerX,
                  offsetY: ev.clientY - centerY,
                };
                setDraggingKey(`n:${note.uid}`);
                try {
                  ev.currentTarget.setPointerCapture(ev.pointerId);
                } catch {
                  // Ignorar
                }
              }}
            >
              <div className="kubo-postit-dots">
                {POSTIT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`kubo-postit-dot ${note.color === c.id ? 'active' : ''}`}
                    style={{ background: c.swatch }}
                    aria-label={`Cambiar a ${c.label}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onChangeNoteColor(note.uid, c.id);
                    }}
                  />
                ))}
              </div>
              <button
                type="button"
                className="kubo-postit-delete"
                aria-label="Eliminar nota rápida"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onRemoveNote(note.uid);
                }}
              >
                <X size={11} strokeWidth={2.4} />
              </button>
            </div>

            <textarea
              className="kubo-postit-textarea"
              value={note.text}
              maxLength={MAX_NOTE_CHARS}
              placeholder="Escribí una nota rápida..."
              aria-label="Texto de la nota rápida"
              onFocus={() => setFocusedNoteUid(note.uid)}
              onBlur={() => setFocusedNoteUid((prev) => (prev === note.uid ? null : prev))}
              onChange={(ev) => onUpdateNoteText(note.uid, ev.target.value)}
            />

            {isFocused && (
              <div className="kubo-postit-counter">
                {note.text.length}/{MAX_NOTE_CHARS}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
