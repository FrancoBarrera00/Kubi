import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowLeft, Sparkles } from 'lucide-react';
import { GrokDotsStage, type ProjectedBotAnchor } from '../three/GrokDotsStage';
import { STATE_META, type BotInfo, type PipelineEvent } from '../types';
import type { ThemeMode } from '../utils/colorContrast';

interface SwarmStageViewProps {
  bots: BotInfo[];
  events: PipelineEvent[];
  selectedSlug: string | null;
  theme?: ThemeMode;
  sidebarOpen?: boolean;
  demoMode: boolean;
  onToggleDemo: () => void;
  onSelectBot: (slug: string) => void;
  onBackToChat: () => void;
}

function shortRole(role: string): string {
  const clean = (role || '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:Sos|Soy|Eres)\s+[^,.—–:\-]{1,42}[,.—–:\-]\s*/i, '')
    .replace(/^(?:Sos|Soy|Eres)\s+(?:un|una)?\s*/i, '')
    .replace(/^(?:especialista|asistente|experto|experta|bot)\s+(?:dedicado|dedicada|enfocado|enfocada|en)\s*(?:a)?\s*[:;\-—–]?\s*/i, '')
    .replace(/^[:;\-—–,\s]+/, '')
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
  theme = 'dark',
  sidebarOpen = true,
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
      theme,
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
    // Se instancia una sola vez mientras Tu baúl de Kubos está montado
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

  useEffect(() => {
    stageRef.current?.setTheme(theme);
  }, [theme]);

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

        <header className={`top-hud ${!sidebarOpen ? 'sidebar-collapsed' : ''}`}>
          <div className="brand-block">
            <h1>Tu baúl de Kubos</h1>
          </div>

          <div className="hud-actions">
            <div className="stat-chip">
              <Activity size={13} />
              <span>{bots.length} Kubos</span>
              {activeCount > 0 && <strong className="accent-purple">· {activeCount} activos</strong>}
              {approvalCount > 0 && (
                <strong className="accent-amber">· {approvalCount} esperando OK</strong>
              )}
            </div>

            <button
              type="button"
              className={`demo-toggle demo-icon-toggle ${demoMode ? 'active' : ''}`}
              onClick={onToggleDemo}
              title={demoMode ? 'Desactivar simulación Swarm' : 'Simular Swarm en vivo'}
              aria-label={demoMode ? 'Desactivar simulación Swarm' : 'Simular Swarm'}
            >
              <Sparkles size={14} />
              {demoMode && <span>Demo</span>}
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
    </main>
  );
}
