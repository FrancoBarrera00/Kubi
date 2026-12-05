import { useEffect, useRef, useState } from 'react';
import { ArrowUpToLine, GripHorizontal, Hand, Music, PartyPopper } from 'lucide-react';
import type { BotInfo } from '../types';
import type { ThemeMode } from '../utils/colorContrast';
import { HeaderBotStage3D, type KuboReactionSignal } from './HeaderBotStage3D';

export interface CompanionState {
  floating: boolean;
  side: 'left' | 'right';
  /** Porcentaje horizontal [4..96] relativo al área del chat */
  xPct: number;
  /** Porcentaje vertical [18..82] relativo al área del chat */
  yPct: number;
  dancing: boolean;
}

export const DEFAULT_COMPANION_STATE: CompanionState = {
  floating: false,
  side: 'right',
  xPct: 91,
  yPct: 48,
  dancing: false,
};

export function companionStorageKey(chatKey: string): string {
  return `kubo_companion_${chatKey}`;
}

export function loadCompanionState(chatKey: string): CompanionState {
  if (!chatKey) return DEFAULT_COMPANION_STATE;
  try {
    const raw = window.localStorage.getItem(companionStorageKey(chatKey));
    if (!raw) return DEFAULT_COMPANION_STATE;
    const parsed = JSON.parse(raw) as Partial<CompanionState>;
    const side: 'left' | 'right' = parsed.side === 'left' ? 'left' : 'right';
    return {
      floating: Boolean(parsed.floating),
      side,
      xPct:
        typeof parsed.xPct === 'number' && Number.isFinite(parsed.xPct)
          ? Math.max(4, Math.min(96, parsed.xPct))
          : side === 'left'
            ? 9
            : 91,
      yPct:
        typeof parsed.yPct === 'number' && Number.isFinite(parsed.yPct)
          ? Math.max(18, Math.min(82, parsed.yPct))
          : 48,
      dancing: Boolean(parsed.dancing),
    };
  } catch {
    return DEFAULT_COMPANION_STATE;
  }
}

export function saveCompanionState(chatKey: string, state: CompanionState): void {
  if (!chatKey) return;
  try {
    window.localStorage.setItem(companionStorageKey(chatKey), JSON.stringify(state));
  } catch {
    // Ignorar errores de almacenamiento
  }
}

/**
 * Restringe cualquier coordenada (xPct, yPct) a las franjas laterales vacías
 * fuera de la columna central del chat (~780px) para nunca tapar mensajes.
 */
export function clampToSideMargin(
  rawXPct: number,
  rawYPct: number,
  containerWidth: number,
  halfItemPx = 84
): { xPct: number; yPct: number; side: 'left' | 'right' } {
  const yPct = Math.max(18, Math.min(82, rawYPct));
  if (containerWidth <= 0) {
    const side: 'left' | 'right' = rawXPct < 50 ? 'left' : 'right';
    const xPct = side === 'left' ? Math.max(5, Math.min(16, rawXPct)) : Math.max(84, Math.min(95, rawXPct));
    return { xPct, yPct, side };
  }

  const centralColWidth = 780;
  const freeMargin = Math.max(0, (containerWidth - centralColWidth) / 2);

  // Límites en píxeles de las franjas izquierda y derecha
  const minLeftPx = Math.min(halfItemPx + 10, freeMargin * 0.5);
  const maxLeftPx = Math.max(minLeftPx, freeMargin - halfItemPx * 0.65);

  const maxRightPx = containerWidth - minLeftPx;
  const minRightPx = Math.min(maxRightPx, containerWidth - freeMargin + halfItemPx * 0.65);

  const rawXPx = (rawXPct / 100) * containerWidth;
  let clampedPx: number;
  let side: 'left' | 'right';

  if (rawXPx < containerWidth / 2) {
    side = 'left';
    clampedPx = Math.max(minLeftPx, Math.min(maxLeftPx, rawXPx));
  } else {
    side = 'right';
    clampedPx = Math.max(minRightPx, Math.min(maxRightPx, rawXPx));
  }

  const xPct = Math.max(3, Math.min(97, (clampedPx / containerWidth) * 100));
  return { xPct, yPct, side };
}

interface FloatingKuboCompanionProps {
  bots: BotInfo[];
  isTeam: boolean;
  isBusy: boolean;
  theme: ThemeMode;
  reactionSignal: KuboReactionSignal | null;
  state: CompanionState;
  onMove: (xPct: number, yPct: number, side: 'left' | 'right') => void;
  onToggleDance: () => void;
  onWave: () => void;
  onCelebrate: () => void;
  onDock: () => void;
}

export function FloatingKuboCompanion({
  bots,
  isTeam,
  isBusy,
  theme,
  reactionSignal,
  state,
  onMove,
  onToggleDance,
  onWave,
  onCelebrate,
  onDock,
}: FloatingKuboCompanionProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [draggingPos, setDraggingPos] = useState(false);
  const [menuPinned, setMenuPinned] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

  const dragRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const updateWidth = () => setContainerWidth(el.getBoundingClientRect().width);
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  useEffect(() => {
    const handleMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      const layer = layerRef.current;
      if (!drag || !layer || ev.pointerId !== drag.pointerId) return;
      const rect = layer.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const xPx = ev.clientX - rect.left - drag.offsetX;
      const yPx = ev.clientY - rect.top - drag.offsetY;
      const rawXPct = (xPx / rect.width) * 100;
      const rawYPct = (yPx / rect.height) * 100;
      const clamped = clampToSideMargin(rawXPct, rawYPct, rect.width, isTeam ? 105 : 84);
      onMove(clamped.xPct, clamped.yPct, clamped.side);
    };

    const handleUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || ev.pointerId !== drag.pointerId) return;
      dragRef.current = null;
      setDraggingPos(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [isTeam, onMove]);

  const safePos = clampToSideMargin(
    state.xPct,
    state.yPct,
    containerWidth,
    isTeam ? 105 : 84
  );

  const stageSize = isTeam ? 142 : 164;

  const startPositionDrag = (ev: React.PointerEvent<HTMLElement>) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const card = (ev.currentTarget.closest('.kubo-companion-node') as HTMLElement | null);
    const rect = card?.getBoundingClientRect();
    const centerX = rect ? rect.left + rect.width / 2 : ev.clientX;
    const centerY = rect ? rect.top + rect.height / 2 : ev.clientY;
    dragRef.current = {
      pointerId: ev.pointerId,
      offsetX: ev.clientX - centerX,
      offsetY: ev.clientY - centerY,
    };
    setDraggingPos(true);
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // Ignorar
    }
  };

  return (
    <div ref={layerRef} className="kubo-companion-layer" aria-label="Compañero 3D libre">
      <div
        className={`kubo-companion-node ${draggingPos ? 'is-moving' : ''} ${
          state.dancing ? 'is-dancing' : ''
        } ${menuPinned ? 'menu-open' : ''}`}
        style={{
          left: `${safePos.xPct}%`,
          top: `${safePos.yPct}%`,
        }}
        onClick={(ev) => {
          if ((ev.target as HTMLElement).closest('button')) return;
          setMenuPinned((v) => !v);
        }}
        onMouseLeave={() => setMenuPinned(false)}
      >
        {/* Notas musicales flotantes cuando está en modo Bailar */}
        {state.dancing && (
          <div className="kubo-dance-notes" aria-hidden="true">
            <span className="kubo-dance-note n1">♪</span>
            <span className="kubo-dance-note n2">♫</span>
            <span className="kubo-dance-note n3">♪</span>
          </div>
        )}

        {/* Aura ambiental suave en la base del Kubo */}
        <div
          className={`kubo-companion-aura ${isBusy ? 'is-busy' : ''}`}
          aria-hidden="true"
        />

        {/* Único contexto WebGL del Kubo (tamaño protagonista, giro 360° intacto) */}
        <div className="kubo-companion-stage-wrap">
          <HeaderBotStage3D
            bots={bots}
            isTeam={isTeam}
            isBusy={isBusy}
            isDancing={state.dancing}
            lookTowardSide={safePos.side}
            theme={theme}
            reactionSignal={reactionSignal}
            size={stageSize}
          />
        </div>

        {/* Agarre discreto para mover al Kubo libremente por los márgenes */}
        <div
          className="kubo-companion-drag-handle"
          role="button"
          tabIndex={0}
          title="Arrastrá para mover al Kubo por los costados"
          aria-label="Mover al Kubo por los costados"
          onPointerDown={startPositionDrag}
        >
          <GripHorizontal size={13} />
          <span>Mover</span>
        </div>

        {/* Menú rápido flotante (aparece al hacer hover o clic) */}
        <div className="kubo-companion-menu" role="toolbar" aria-label="Acciones del compañero 3D">
          <button
            type="button"
            className={`kubo-companion-action ${state.dancing ? 'is-active' : ''}`}
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleDance();
            }}
            title={state.dancing ? 'Pausar baile' : 'Hacer bailar al Kubo'}
            aria-pressed={state.dancing}
          >
            <Music size={12} />
            <span>Bailar</span>
          </button>

          <button
            type="button"
            className="kubo-companion-action"
            onClick={(ev) => {
              ev.stopPropagation();
              onWave();
            }}
            title="Saludar"
          >
            <Hand size={12} />
            <span>Saludar</span>
          </button>

          <button
            type="button"
            className="kubo-companion-action"
            onClick={(ev) => {
              ev.stopPropagation();
              onCelebrate();
            }}
            title="Festejar con giro 360° y confeti"
          >
            <PartyPopper size={12} />
            <span>Festejar</span>
          </button>

          <button
            type="button"
            className="kubo-companion-action is-dock"
            onClick={(ev) => {
              ev.stopPropagation();
              onDock();
            }}
            title="Volver arriba a la cabecera"
          >
            <ArrowUpToLine size={12} />
            <span>Volver arriba</span>
          </button>
        </div>
      </div>
    </div>
  );
}
