import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import {
  ArrowUpToLine,
  Brain,
  Check,
  Hand,
  Moon,
  Music,
  PartyPopper,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { BotInfo } from '../types';
import type { KuboReactionKind } from '../three/BotCharacter3D';
import { getReadableAccentColor, type ThemeMode } from '../utils/colorContrast';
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

export function teamCompanionsStorageKey(teamId: string): string {
  return `kubo_team_companions_${teamId}`;
}

export function defaultTeamMemberCompanionState(index: number): CompanionState {
  const side: 'left' | 'right' = index % 2 === 0 ? 'left' : 'right';
  const row = Math.floor(index / 2);
  const yPct = row === 0 ? 48 : Math.min(78, 34 + row * 28);
  return {
    floating: false,
    side,
    xPct: side === 'left' ? 9 : 91,
    yPct,
    dancing: false,
  };
}

function sanitizeCompanionState(
  raw: Partial<CompanionState> | undefined,
  fallback: CompanionState
): CompanionState {
  if (!raw || typeof raw !== 'object') return fallback;
  const side: 'left' | 'right' =
    raw.side === 'left' || raw.side === 'right' ? raw.side : fallback.side;
  return {
    floating: Boolean(raw.floating),
    side,
    xPct:
      typeof raw.xPct === 'number' && Number.isFinite(raw.xPct)
        ? Math.max(4, Math.min(96, raw.xPct))
        : side === 'left'
          ? 9
          : 91,
    yPct:
      typeof raw.yPct === 'number' && Number.isFinite(raw.yPct)
        ? Math.max(18, Math.min(82, raw.yPct))
        : fallback.yPct,
    dancing: Boolean(raw.dancing),
  };
}

export function loadCompanionState(chatKey: string): CompanionState {
  if (!chatKey) return DEFAULT_COMPANION_STATE;
  try {
    const raw = window.localStorage.getItem(companionStorageKey(chatKey));
    if (!raw) return DEFAULT_COMPANION_STATE;
    const parsed = JSON.parse(raw) as Partial<CompanionState>;
    return sanitizeCompanionState(parsed, DEFAULT_COMPANION_STATE);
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

export function loadTeamCompanionsState(
  teamId: string,
  memberSlugs: string[]
): Record<string, CompanionState> {
  const result: Record<string, CompanionState> = {};
  let parsedMap: Record<string, Partial<CompanionState>> = {};
  if (teamId) {
    try {
      const raw = window.localStorage.getItem(teamCompanionsStorageKey(teamId));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedMap = parsed as Record<string, Partial<CompanionState>>;
        }
      }
    } catch {
      parsedMap = {};
    }
  }
  memberSlugs.forEach((slug, idx) => {
    const fallback = defaultTeamMemberCompanionState(idx);
    result[slug] = sanitizeCompanionState(parsedMap[slug], fallback);
  });
  return result;
}

export function saveTeamCompanionsState(
  teamId: string,
  states: Record<string, CompanionState>
): void {
  if (!teamId) return;
  try {
    window.localStorage.setItem(teamCompanionsStorageKey(teamId), JSON.stringify(states));
  } catch {
    // Ignorar errores de almacenamiento
  }
}

/**
 * Restringe cualquier coordenada (xPct, yPct) a las franjas laterales vacías
 * fuera de la columna central del chat (~780px) y por debajo de la cabecera
 * cristalizada (minTopPx >= 96px) para nunca tapar mensajes ni cortarse arriba.
 */
export function clampToSideMargin(
  rawXPct: number,
  rawYPct: number,
  containerWidth: number,
  halfItemPx = 84,
  containerHeight = 0,
  halfHeightPx = 64,
  minTopPx = 104,
  forcedSide?: 'left' | 'right'
): { xPct: number; yPct: number; side: 'left' | 'right' } {
  let yPct: number;
  if (containerHeight > 0) {
    const safeTopEdge = Math.max(96, minTopPx);
    const minCenterPx = safeTopEdge + halfHeightPx;
    const maxCenterPx = Math.max(minCenterPx, containerHeight - halfHeightPx - 16);
    const rawYPx = (rawYPct / 100) * containerHeight;
    const clampedYPx = Math.max(minCenterPx, Math.min(maxCenterPx, rawYPx));
    yPct = Math.max(10, Math.min(92, (clampedYPx / containerHeight) * 100));
  } else {
    yPct = Math.max(22, Math.min(82, rawYPct));
  }

  if (containerWidth <= 0) {
    const side: 'left' | 'right' = forcedSide ?? (rawXPct < 50 ? 'left' : 'right');
    const xPct =
      side === 'left'
        ? Math.max(5, Math.min(16, rawXPct))
        : Math.max(84, Math.min(95, rawXPct));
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
  const side: 'left' | 'right' = forcedSide ?? (rawXPx < containerWidth / 2 ? 'left' : 'right');
  const clampedPx =
    side === 'left'
      ? Math.max(minLeftPx, Math.min(maxLeftPx, rawXPx))
      : Math.max(minRightPx, Math.min(maxRightPx, rawXPx));

  const xPct = Math.max(3, Math.min(97, (clampedPx / containerWidth) * 100));
  return { xPct, yPct, side };
}

export interface FloatingCompanionItem {
  id: string;
  bot: BotInfo;
  isBusy: boolean;
  isListening?: boolean;
  voiceLevelRef?: MutableRefObject<number>;
  isRelaxing?: boolean;
  busyLabel?: string;
  state: CompanionState;
  reactionSignal: KuboReactionSignal | null;
}

interface FloatingKuboCompanionProps {
  items: FloatingCompanionItem[];
  theme: ThemeMode;
  onMove: (id: string, xPct: number, yPct: number, side: 'left' | 'right') => void;
  onToggleDance: (id: string) => void;
  onCelebrate: (id: string) => void;
  onTriggerReaction?: (id: string, kind: KuboReactionKind) => void;
  onToggleRelax?: (id: string) => void;
  onDock: (id: string) => void;
}

export function FloatingKuboCompanion({
  items,
  theme,
  onMove,
  onToggleDance,
  onCelebrate,
  onTriggerReaction,
  onToggleRelax,
  onDock,
}: FloatingKuboCompanionProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [crossingId, setCrossingId] = useState<string | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const crossingTimerRef = useRef<number | null>(null);

  const dragRef = useRef<{
    id: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
    side: 'left' | 'right';
    anchorX: number;
  } | null>(null);

  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ width: rect.width, height: rect.height });
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    return () => {
      if (crossingTimerRef.current !== null) {
        window.clearTimeout(crossingTimerRef.current);
      }
    };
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

      // Cruce fluido con anticipación + histéresis para saltar al margen opuesto sin trabarse
      const centralColWidth = 780;
      const freeMargin = Math.max(0, (rect.width - centralColWidth) / 2);
      const halfItemPx = 82;
      const maxLeftPx = Math.max(halfItemPx, freeMargin - halfItemPx * 0.65);
      const minRightPx = Math.min(rect.width - halfItemPx, rect.width - freeMargin + halfItemPx * 0.65);
      const crossIntentPx = Math.min(110, Math.max(56, centralColWidth * 0.14));

      let nextSide = drag.side;
      if (drag.side === 'left') {
        if (xPx < drag.anchorX) {
          drag.anchorX = xPx;
        } else if (xPx > maxLeftPx + crossIntentPx && xPx > drag.anchorX + 44) {
          nextSide = 'right';
          drag.side = 'right';
          drag.anchorX = xPx;
          setCrossingId(drag.id);
          if (crossingTimerRef.current !== null) window.clearTimeout(crossingTimerRef.current);
          crossingTimerRef.current = window.setTimeout(() => setCrossingId(null), 280);
        }
      } else {
        if (xPx > drag.anchorX) {
          drag.anchorX = xPx;
        } else if (xPx < minRightPx - crossIntentPx && xPx < drag.anchorX - 44) {
          nextSide = 'left';
          drag.side = 'left';
          drag.anchorX = xPx;
          setCrossingId(drag.id);
          if (crossingTimerRef.current !== null) window.clearTimeout(crossingTimerRef.current);
          crossingTimerRef.current = window.setTimeout(() => setCrossingId(null), 280);
        }
      }

      const clamped = clampToSideMargin(
        rawXPct,
        rawYPct,
        rect.width,
        halfItemPx,
        rect.height,
        86,
        104,
        nextSide
      );
      onMove(drag.id, clamped.xPct, clamped.yPct, clamped.side);
    };

    const handleUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || ev.pointerId !== drag.pointerId) return;
      dragRef.current = null;
      setDraggingId(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [onMove]);

  const startPositionDrag = (
    itemId: string,
    currentSide: 'left' | 'right',
    ev: React.PointerEvent<HTMLElement>
  ) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const layerRect = layerRef.current?.getBoundingClientRect();
    const card = ev.currentTarget.closest('.kubo-companion-node') as HTMLElement | null;
    const rect = card?.getBoundingClientRect();
    const centerX = rect ? rect.left + rect.width / 2 : ev.clientX;
    const centerY = rect ? rect.top + rect.height / 2 : ev.clientY;
    const startXPx = layerRect ? centerX - layerRect.left : ev.clientX;
    dragRef.current = {
      id: itemId,
      pointerId: ev.pointerId,
      offsetX: ev.clientX - centerX,
      offsetY: ev.clientY - centerY,
      side: currentSide,
      anchorX: startXPx,
    };
    setDraggingId(itemId);
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // Ignorar
    }
  };

  if (items.length === 0) return null;

  const stageSize = items.length > 1 ? 150 : 162;

  return (
    <div ref={layerRef} className="kubo-companion-layer" aria-label="Compañeros 3D libres">
      {items.map((item) => {
        const safePos = clampToSideMargin(
          item.state.xPct,
          item.state.yPct,
          containerSize.width,
          82,
          containerSize.height,
          86,
          104,
          item.state.side
        );
        const isMoving = draggingId === item.id;
        const isCrossing = crossingId === item.id;
        const readable = getReadableAccentColor(item.bot.status.color, theme);
        const nodeStyle = {
          left: `${safePos.xPct}%`,
          top: `${safePos.yPct}%`,
          '--bot-accent': readable.accent,
          '--bot-accent-rgb': `${readable.rgb.r}, ${readable.rgb.g}, ${readable.rgb.b}`,
        } as CSSProperties;

        return (
          <div
            key={item.id}
            className={`kubo-companion-node ${isMoving ? 'is-moving' : ''} ${
              isCrossing ? 'is-crossing' : ''
            } ${item.state.dancing ? 'is-dancing' : ''}`}
            tabIndex={0}
            style={nodeStyle}
            data-bot-slug={item.bot.slug}
            aria-label={`Compañero 3D ${item.bot.name}`}
          >
            {/* Notas musicales flotantes cuando está en modo Bailar */}
            {item.state.dancing && (
              <div className="kubo-dance-notes" aria-hidden="true">
                <span className="kubo-dance-note n1">♪</span>
                <span className="kubo-dance-note n2">♫</span>
                <span className="kubo-dance-note n3">♪</span>
              </div>
            )}

            {/* Visor 3D individual limpio flotando sin disco ni sombra pesada */}
            <div
              className="kubo-companion-stage-wrap"
              onPointerDownCapture={(ev) => {
                if (ev.shiftKey || ev.altKey) {
                  startPositionDrag(item.id, safePos.side, ev);
                }
              }}
            >
              <HeaderBotStage3D
                bots={[item.bot]}
                isTeam={false}
                isBusy={item.isBusy}
                isDancing={item.state.dancing}
                isListening={item.isListening}
                voiceLevelRef={item.voiceLevelRef}
                isRelaxing={item.isRelaxing}
                lookTowardSide={safePos.side}
                theme={theme}
                reactionSignal={item.reactionSignal}
                size={stageSize}
              />

              {/* Zona de agarre directa e invisible en la base del personaje (sin cartel "Mover") */}
              <div
                className="kubo-companion-base-drag"
                role="button"
                tabIndex={-1}
                title={`Arrastrá la base para mover a ${item.bot.name} por los costados`}
                aria-label={`Mover a ${item.bot.name}`}
                onPointerDown={(ev) => startPositionDrag(item.id, safePos.side, ev)}
              >
                <span className="kubo-companion-base-pill" aria-hidden="true" />
              </div>
            </div>

            {/* Píldora animada de progreso vivo cuando este Kubo está ejecutando una acción */}
            {item.isBusy && item.busyLabel && (
              <div className="kubo-companion-progress-pill" role="status" aria-live="polite">
                <span className="kubo-progress-dot" aria-hidden="true" />
                <span>{item.busyLabel}</span>
              </div>
            )}

            {/* Mini-barra flotante minimalista con acciones 3D */}
            <div
              className={`kubo-companion-minibar ${openActionsId === item.id ? 'is-expanded' : ''}`}
              role="toolbar"
              aria-label={`Acciones de ${item.bot.name}`}
            >
              <button
                type="button"
                className={`kubo-companion-mini-btn ${item.state.dancing ? 'is-active' : ''}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onToggleDance(item.id);
                }}
                data-tooltip={item.state.dancing ? 'Pausar baile' : 'Bailar'}
                title={item.state.dancing ? 'Pausar baile' : 'Bailar'}
                aria-label={item.state.dancing ? `Pausar baile de ${item.bot.name}` : `Bailar (${item.bot.name})`}
                aria-pressed={item.state.dancing}
              >
                <Music size={13} />
              </button>

              <button
                type="button"
                className="kubo-companion-mini-btn"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onCelebrate(item.id);
                }}
                data-tooltip="Festejar"
                title="Festejar"
                aria-label={`Festejar (${item.bot.name})`}
              >
                <PartyPopper size={13} />
              </button>

              <button
                type="button"
                className={`kubo-companion-mini-btn ${openActionsId === item.id ? 'is-active' : ''}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setOpenActionsId((prev) => (prev === item.id ? null : item.id));
                }}
                data-tooltip="Más movimientos"
                title="Más movimientos"
                aria-label={`Más movimientos (${item.bot.name})`}
                aria-expanded={openActionsId === item.id}
              >
                <Sparkles size={13} />
              </button>

              <button
                type="button"
                className="kubo-companion-mini-btn is-dock"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setOpenActionsId(null);
                  onDock(item.id);
                }}
                data-tooltip="Volver arriba"
                title="Volver arriba"
                aria-label={`Volver arriba (${item.bot.name})`}
              >
                <ArrowUpToLine size={13} />
              </button>
            </div>

            {openActionsId === item.id && (
              <div
                className="kubo-companion-extra-bar"
                role="toolbar"
                aria-label={`Movimientos expresivos de ${item.bot.name}`}
              >
                <button
                  type="button"
                  className="kubo-companion-mini-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onTriggerReaction?.(item.id, 'wave');
                  }}
                  data-tooltip="Saludar"
                  title="Saludar"
                  aria-label={`Saludar (${item.bot.name})`}
                >
                  <Hand size={12} />
                </button>
                <button
                  type="button"
                  className="kubo-companion-mini-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onTriggerReaction?.(item.id, 'nod');
                  }}
                  data-tooltip="Asentir"
                  title="Asentir"
                  aria-label={`Asentir (${item.bot.name})`}
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  className="kubo-companion-mini-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onTriggerReaction?.(item.id, 'think');
                  }}
                  data-tooltip="Pensar"
                  title="Pensar"
                  aria-label={`Pensar (${item.bot.name})`}
                >
                  <Brain size={12} />
                </button>
                <button
                  type="button"
                  className="kubo-companion-mini-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onTriggerReaction?.(item.id, 'surprise');
                  }}
                  data-tooltip="Sorpresa"
                  title="Sorpresa"
                  aria-label={`Sorpresa (${item.bot.name})`}
                >
                  <Zap size={12} />
                </button>
                <button
                  type="button"
                  className={`kubo-companion-mini-btn ${item.isRelaxing ? 'is-active' : ''}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onToggleRelax?.(item.id);
                  }}
                  data-tooltip={item.isRelaxing ? 'Despertar' : 'Relax'}
                  title={item.isRelaxing ? 'Despertar' : 'Relax / Siesta'}
                  aria-label={`Relax (${item.bot.name})`}
                  aria-pressed={Boolean(item.isRelaxing)}
                >
                  <Moon size={12} />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
