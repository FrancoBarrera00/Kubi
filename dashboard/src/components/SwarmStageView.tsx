import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  MessageSquare,
  Radio,
  Sparkles,
} from 'lucide-react';
import { GrokDotsStage, type ProjectedBotAnchor } from '../three/GrokDotsStage';
import { STATE_META, type BotInfo, type PipelineEvent } from '../types';

interface SwarmStageViewProps {
  bots: BotInfo[];
  events: PipelineEvent[];
  selectedSlug: string | null;
  connected: boolean;
  demoMode: boolean;
  onToggleDemo: () => void;
  onSelectBot: (slug: string) => void;
  onBackToChat: () => void;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function labelForActor(slug: string, bots: BotInfo[]): string {
  if (slug === 'usuario') return 'Usuario';
  return bots.find((b) => b.slug === slug)?.name ?? slug;
}

function shortRole(role: string): string {
  const clean = role
    .replace(/^Sos\s+[^,.—–-]+[,—–-]\s*/i, '')
    .replace(/^Sos\s+/i, '')
    .replace(/^especialista\s+dedicado\s+a:\s*/i, '')
    .split(/[.;]/)[0]
    ?.trim();
  if (!clean) return 'Especialista';
  const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1);
  return capitalized.length > 34 ? `${capitalized.slice(0, 32)}…` : capitalized;
}

export function SwarmStageView({
  bots,
  events,
  selectedSlug,
  connected,
  demoMode,
  onToggleDemo,
  onSelectBot,
  onBackToChat,
}: SwarmStageViewProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<GrokDotsStage | null>(null);
  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const bubbleRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const onSelectBotRef = useRef(onSelectBot);
  onSelectBotRef.current = onSelectBot;

  const [commsCollapsed, setCommsCollapsed] = useState(false);
  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  const hoveredSlugRef = useRef<string | null>(null);
  hoveredSlugRef.current = hoveredSlug;

  const activeSpeechBySlug = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    const latest = events[events.length - 1];
    if (latest) {
      const speaker = latest.from !== 'usuario' ? latest.from : latest.to;
      if (speaker && speaker !== 'usuario') {
        map[speaker] =
          latest.text.length > 74 ? `${latest.text.slice(0, 72)}…` : latest.text;
      }
    }
    return map;
  }, [events]);

  useEffect(() => {
    if (!canvasHostRef.current) return;
    const stage = new GrokDotsStage(canvasHostRef.current, {
      layoutMode: 'swarm',
      onSelectBot: (slug) => onSelectBotRef.current(slug),
      onHoverBot: (slug) => setHoveredSlug(slug),
      onProjectUpdate: (anchors: ProjectedBotAnchor[]) => {
        for (const anchor of anchors) {
          const lbl = labelRefs.current[anchor.slug];
          if (lbl) {
            lbl.style.opacity = anchor.visible ? '1' : '0';
            lbl.style.transform = `translate3d(${anchor.labelX.toFixed(1)}px, ${anchor.labelY.toFixed(1)}px, 0) translate(-50%, 0)`;
          }
          const bbl = bubbleRefs.current[anchor.slug];
          if (bbl) {
            const showBubble = anchor.visible && hoveredSlugRef.current === anchor.slug;
            bbl.style.opacity = showBubble ? '1' : '0';
            bbl.style.transform = `translate3d(${anchor.bubbleX.toFixed(1)}px, ${anchor.bubbleY.toFixed(1)}px, 0) translate(-50%, -100%)`;
          }
        }
      },
    });
    stageRef.current = stage;
    stage.syncBots(bots);
    stage.syncTransfers(events);
    stage.setSelectedSlug(selectedSlug);

    return () => {
      stage.dispose();
      stageRef.current = null;
    };
    // Se instancia una sola vez mientras Vista Swarm 3D está montada
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    stageRef.current?.syncBots(bots);
  }, [bots]);

  useEffect(() => {
    stageRef.current?.syncTransfers(events);
  }, [events]);

  useEffect(() => {
    stageRef.current?.setSelectedSlug(selectedSlug);
  }, [selectedSlug]);

  const activeCount = bots.filter(
    (b) => b.status.state === 'working' || b.status.state === 'thinking'
  ).length;
  const approvalCount = bots.filter(
    (b) => b.status.state === 'waiting_approval'
  ).length;

  return (
    <main className="stage-area swarm-full-area">
      <div className="stage-viewport">
        <div ref={canvasHostRef} className="canvas-host" />

        <div className="stage-overlay">
          {bots.map((bot) => {
            const meta = STATE_META[bot.status.state];
            const speech = activeSpeechBySlug[bot.slug];
            return (
              <div key={bot.slug}>
                {speech && (
                  <div
                    ref={(el) => {
                      bubbleRefs.current[bot.slug] = el;
                    }}
                    className="bot-speech-bubble"
                  >
                    <span>{speech}</span>
                  </div>
                )}

                <div
                  ref={(el) => {
                    labelRefs.current[bot.slug] = el;
                  }}
                  className={`stage-bot-label ${selectedSlug === bot.slug ? 'selected' : ''}`}
                  onClick={() => onSelectBot(bot.slug)}
                  onMouseEnter={() => setHoveredSlug(bot.slug)}
                  onMouseLeave={() =>
                    setHoveredSlug((prev) => (prev === bot.slug ? null : prev))
                  }
                >
                  <div className="stage-label-name">{bot.name}</div>
                  <div className="stage-label-role">{shortRole(bot.role)}</div>
                  <span
                    className="stage-state-pill"
                    style={{ background: meta.badgeBg, color: meta.badgeText }}
                  >
                    <span className="state-dot" style={{ background: meta.dot }} />
                    {meta.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <header className="top-hud">
          <div className="brand-block">
            <div className="brand-pill">
              <Radio size={14} className={connected ? 'pulse-live' : ''} />
              <span>{connected ? 'TUS BOTS · ESTUDIO 3D' : 'DESCONECTADO'}</span>
            </div>
            <h1>Tus Bots · Estudio 3D</h1>
            <p className="hud-subtitle">
              Hacé clic en cualquier Designer Toy 3D para abrir su conversación directa
            </p>
          </div>

          <div className="hud-actions">
            <div className="stat-chip">
              <Activity size={14} />
              <span>{bots.length} bots</span>
              {activeCount > 0 && <strong className="accent-purple">· {activeCount} activos</strong>}
              {approvalCount > 0 && (
                <strong className="accent-amber">· {approvalCount} esperando OK</strong>
              )}
            </div>

            <button
              type="button"
              className={`demo-toggle ${demoMode ? 'active' : ''}`}
              onClick={onToggleDemo}
              title="Simula a Raúl transfiriendo el Excel a José y a todo el swarm en actividad"
            >
              <Sparkles size={14} />
              <span>{demoMode ? 'Modo Demo ON' : 'Simular Swarm'}</span>
            </button>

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

      {/* Consola inferior de Coordinación en Vivo siempre disponible en Vista Swarm */}
      <section
        className={`comms-dock ${commsCollapsed ? 'collapsed' : ''}`}
        aria-label="Consola de Coordinación en Vivo"
      >
        <div className="comms-header">
          <div className="comms-header-title">
            <MessageSquare size={13} />
            <span>Coordinación en Vivo</span>
            <span className="comms-count">{events.length}</span>
          </div>
          <button
            type="button"
            className="comms-collapse-btn"
            onClick={() => setCommsCollapsed((v) => !v)}
            title={commsCollapsed ? 'Expandir consola' : 'Minimizar consola'}
          >
            {commsCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {!commsCollapsed &&
          (events.length === 0 ? (
            <p className="comms-empty-hint">
              Sin transferencias recientes. Tocá &quot;Simular Swarm&quot; o usá el modo Equipo (Raúl +
              José) para ver archivos viajando en 3D.
            </p>
          ) : (
            <div className="comms-list">
              {events.slice(-3).map((ev) => (
                <div
                  key={ev.id}
                  className={`comms-bubble ${ev.type === 'file_transfer' ? 'transfer' : ''}`}
                >
                  <div className="comms-route">
                    <strong>{labelForActor(ev.from, bots)}</strong>
                    <ArrowRight size={11} />
                    <strong>{labelForActor(ev.to, bots)}</strong>
                    {ev.fileName && (
                      <span className="comms-file-pill">
                        <FileSpreadsheet size={11} />
                        {ev.fileName}
                      </span>
                    )}
                    <span className="comms-time">{formatShortTime(ev.timestamp)}</span>
                  </div>
                  <p className="comms-text">{ev.text}</p>
                </div>
              ))}
            </div>
          ))}
      </section>
    </main>
  );
}
