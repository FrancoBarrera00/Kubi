import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowLeft, MessageSquare, Pencil, Plus } from 'lucide-react';
import {
  VitrinaShowcaseStage,
  type ProjectedSlotAnchor,
} from '../three/VitrinaShowcaseStage';
import type { BotInfo, PipelineEvent } from '../types';
import type { ThemeMode } from '../utils/colorContrast';

interface SwarmStageViewProps {
  bots: BotInfo[];
  events: PipelineEvent[];
  selectedSlug: string | null;
  theme?: ThemeMode;
  sidebarOpen?: boolean;
  onSelectBot: (slug: string) => void;
  onEditBot: (slug: string) => void;
  onOpenCreateBot: () => void;
  onBackToChat: () => void;
}

function shortRole(role: string): string {
  const clean = (role || '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:Sos|Soy|Eres)\s+[^,.—–:\-]{1,42}[,.—–:\-]\s*/i, '')
    .replace(/^(?:Sos|Soy|Eres)\s+(?:un|una)?\s*/i, '')
    .replace(
      /^(?:especialista|asistente|experto|experta|bot)\s+(?:dedicado|dedicada|enfocado|enfocada|en)\s*(?:a)?\s*[:;\-—–]?\s*/i,
      ''
    )
    .replace(/^[:;\-—–,\s]+/, '')
    .split(/[.;]/)[0]
    ?.trim();
  if (!clean) return 'Especialista';
  const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1);
  return capitalized.length > 30 ? `${capitalized.slice(0, 28)}…` : capitalized;
}

export function SwarmStageView({
  bots,
  selectedSlug,
  theme = 'dark',
  sidebarOpen = true,
  onSelectBot,
  onEditBot,
  onOpenCreateBot,
  onBackToChat,
}: SwarmStageViewProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<VitrinaShowcaseStage | null>(null);
  const plaqueRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const emptyCtaRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const actionMenuRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const onOpenCreateBotRef = useRef(onOpenCreateBot);
  onOpenCreateBotRef.current = onOpenCreateBot;

  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [actionSlug, setActionSlug] = useState<string | null>(null);

  const totalSlots = useMemo(() => {
    const minSlots = Math.max(3, bots.length + 1);
    const cols = minSlots <= 4 ? minSlots : minSlots <= 6 ? 3 : 4;
    const rows = Math.ceil(minSlots / cols);
    return rows * cols;
  }, [bots.length]);

  useEffect(() => {
    if (!actionSlug) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActionSlug(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actionSlug]);

  useEffect(() => {
    if (!canvasHostRef.current) return;
    const stage = new VitrinaShowcaseStage(canvasHostRef.current, {
      theme,
      onSelectBot: (slug) => {
        setActionSlug((prev) => (prev === slug ? null : slug));
      },
      onClickEmptySlot: () => {
        setActionSlug(null);
        onOpenCreateBotRef.current();
      },
      onClickBackground: () => {
        setActionSlug(null);
      },
      onHoverSlot: (_slug, slotIdx) => {
        setHoveredSlot(slotIdx);
      },
      onProjectUpdate: (anchors: ProjectedSlotAnchor[]) => {
        for (const anchor of anchors) {
          const plaque = plaqueRefs.current[anchor.slotIndex];
          if (plaque) {
            plaque.style.opacity = anchor.visible ? '1' : '0';
            plaque.style.transform = `translate3d(${anchor.plaqueX.toFixed(1)}px, ${anchor.plaqueY.toFixed(1)}px, 0) translate(-50%, 6px)`;
          }

          const emptyBtn = emptyCtaRefs.current[anchor.slotIndex];
          if (emptyBtn) {
            emptyBtn.style.opacity = anchor.visible ? '1' : '0';
            emptyBtn.style.transform = `translate3d(${anchor.centerX.toFixed(1)}px, ${anchor.centerY.toFixed(1)}px, 0) translate(-50%, -50%)`;
          }

          const menu = actionMenuRefs.current[anchor.slotIndex];
          if (menu) {
            menu.style.opacity = anchor.visible ? '1' : '0';
            menu.style.transform = `translate3d(${anchor.plaqueX.toFixed(1)}px, ${anchor.plaqueY.toFixed(1)}px, 0) translate(-50%, -118%)`;
          }
        }
      },
    });
    stageRef.current = stage;
    stage.syncBots(bots);
    stage.setSelectedSlug(selectedSlug);

    return () => {
      stage.dispose();
      stageRef.current = null;
    };
    // Se instancia una sola vez mientras Tu baúl de Kubis está montado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    stageRef.current?.syncBots(bots);
  }, [bots]);

  useEffect(() => {
    stageRef.current?.setSelectedSlug(actionSlug ?? selectedSlug);
  }, [selectedSlug, actionSlug]);

  useEffect(() => {
    stageRef.current?.setTheme(theme);
  }, [theme]);

  const activeCount = bots.filter(
    (b) => b.status.state === 'working' || b.status.state === 'thinking'
  ).length;
  const approvalCount = bots.filter(
    (b) => b.status.state === 'waiting_approval'
  ).length;

  const slotIndices = useMemo(
    () => Array.from({ length: totalSlots }, (_, idx) => idx),
    [totalSlots]
  );

  return (
    <main className="stage-area swarm-full-area">
      <div
        className="stage-viewport vitrina-viewport"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setActionSlug(null);
          }
        }}
      >
        <div ref={canvasHostRef} className="canvas-host" />

        <div className="stage-overlay">
          {slotIndices.map((slotIdx) => {
            const bot = bots[slotIdx] ?? null;

            if (!bot) {
              return (
                <button
                  key={`empty-slot-${slotIdx}`}
                  ref={(el) => {
                    emptyCtaRefs.current[slotIdx] = el;
                  }}
                  type="button"
                  className={`vitrina-empty-cta ${hoveredSlot === slotIdx ? 'hovered' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActionSlug(null);
                    onOpenCreateBot();
                  }}
                  onMouseEnter={() => {
                    setHoveredSlot(slotIdx);
                    stageRef.current?.setExternalHover(null, slotIdx);
                  }}
                  onMouseLeave={() => {
                    setHoveredSlot((prev) => (prev === slotIdx ? null : prev));
                    stageRef.current?.setExternalHover(null, null);
                  }}
                >
                  <Plus size={14} strokeWidth={2.4} />
                  <span>Crear Kubi</span>
                </button>
              );
            }

            const isActionOpen = actionSlug === bot.slug;
            const isWorking =
              bot.status.state === 'working' || bot.status.state === 'thinking';
            const accentColor = bot.status.color || '#38BDF8';

            return (
              <div key={bot.slug}>
                {isActionOpen && (
                  <div
                    ref={(el) => {
                      actionMenuRefs.current[slotIdx] = el;
                    }}
                    className="vitrina-quick-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="vitrina-quick-btn primary"
                      style={{
                        borderColor: `${accentColor}55`,
                      }}
                      onClick={() => {
                        setActionSlug(null);
                        onSelectBot(bot.slug);
                      }}
                    >
                      <MessageSquare size={13} />
                      <span>Ir al chat</span>
                    </button>
                    <button
                      type="button"
                      className="vitrina-quick-btn"
                      onClick={() => {
                        setActionSlug(null);
                        onEditBot(bot.slug);
                      }}
                    >
                      <Pencil size={13} />
                      <span>Editar</span>
                    </button>
                  </div>
                )}

                <div
                  ref={(el) => {
                    plaqueRefs.current[slotIdx] = el;
                  }}
                  className={`vitrina-plaque ${
                    hoveredSlot === slotIdx || isActionOpen ? 'active' : ''
                  }`}
                  style={
                    {
                      '--plaque-accent': accentColor,
                    } as React.CSSProperties
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    setActionSlug((prev) => (prev === bot.slug ? null : bot.slug));
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setActionSlug(null);
                    onSelectBot(bot.slug);
                  }}
                  onMouseEnter={() => {
                    setHoveredSlot(slotIdx);
                    stageRef.current?.setExternalHover(bot.slug, slotIdx);
                  }}
                  onMouseLeave={() => {
                    setHoveredSlot((prev) => (prev === slotIdx ? null : prev));
                    stageRef.current?.setExternalHover(null, null);
                  }}
                >
                  <div className="vitrina-plaque-title-row">
                    <span
                      className={`vitrina-plaque-dot ${isWorking ? 'pulsing' : ''}`}
                      style={{
                        background: accentColor,
                        boxShadow: `0 0 8px ${accentColor}`,
                      }}
                    />
                    <span className="vitrina-plaque-name">{bot.name}</span>
                  </div>
                  <div className="vitrina-plaque-role">{bot.shortRole || shortRole(bot.role)}</div>
                </div>
              </div>
            );
          })}
        </div>

        <header className={`top-hud ${!sidebarOpen ? 'sidebar-collapsed' : ''}`}>
          <div className="brand-block">
            <h1>Tu baúl de Kubis</h1>
          </div>

          <div className="hud-actions">
            <div className="stat-chip">
              <Activity size={13} />
              <span>
                {bots.length === 1
                  ? '1 Kubi en tu baúl'
                  : `${bots.length} Kubis en tu baúl`}
              </span>
              {activeCount > 0 && (
                <strong className="accent-purple">· {activeCount} activos</strong>
              )}
              {approvalCount > 0 && (
                <strong className="accent-amber">
                  · {approvalCount} esperando OK
                </strong>
              )}
            </div>

            <button
              type="button"
              className="demo-toggle back-to-chat-btn"
              onClick={onBackToChat}
            >
              <ArrowLeft size={14} />
              <span>Volver al Chat</span>
            </button>
          </div>
        </header>
      </div>
    </main>
  );
}
