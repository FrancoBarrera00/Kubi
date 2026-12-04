import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Sparkles,
  Radio,
  MessageSquare,
  FileSpreadsheet,
  FolderOpen,
  Eye,
  ArrowRight,
  KeyRound,
  Users,
  LayoutGrid,
  ChevronDown,
  ChevronUp,
  Plus,
} from 'lucide-react';
import { GrokDotsStage, type ProjectedBotAnchor } from './three/GrokDotsStage';
import { MemoryModal } from './components/MemoryModal';
import { FilePreviewModal } from './components/FilePreviewModal';
import { ApiKeyModal } from './components/ApiKeyModal';
import { CreateBotModal } from './components/CreateBotModal';
import { ChatPanel } from './components/ChatPanel';
import {
  DEFAULT_GEMINI_MODEL,
  buildGeminiHeaders,
  getStoredGeminiKey,
  getStoredGeminiModel,
} from './utils/geminiStorage';
import {
  STATE_META,
  type BotInfo,
  type BotState,
  type BotsApiResponse,
  type PipelineEvent,
  type ReadyFile,
} from './types';

type SidebarTab = 'direct' | 'team' | 'bots';

const DEMO_SEQUENCE: Array<{ state: BotState; task: string; progress: number }> = [
  { state: 'working', task: 'Clasificando 23 archivos en Descargas...', progress: 68 },
  { state: 'thinking', task: 'Contrastando fuentes macro rumbo a 2027...', progress: 45 },
  { state: 'waiting_approval', task: 'Esperando confirmación para enviar borrador', progress: 50 },
  { state: 'done', task: 'Panel_Gastos_2026-12.xlsx generado y enviado a José', progress: 100 },
];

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
  const withoutIntro = role
    .replace(/^Sos\s+[^,.—–-]+[,—–-]\s*/i, '')
    .replace(/^Sos\s+/i, '');
  const clean = withoutIntro.split(/[.;]/)[0]?.trim() ?? withoutIntro;
  return clean.length > 34 ? `${clean.slice(0, 32)}…` : clean;
}

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<GrokDotsStage | null>(null);
  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const bubbleRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [liveBots, setLiveBots] = useState<BotInfo[]>([]);
  const [liveEvents, setLiveEvents] = useState<PipelineEvent[]>([]);
  const [liveReadyFiles, setLiveReadyFiles] = useState<ReadyFile[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>('raul');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('team');
  const [inspectSlug, setInspectSlug] = useState<string | null>(null);
  const [filePreview, setFilePreview] = useState<{
    fileName: string;
    relativePath: string;
    content: string;
  } | null>(null);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(() => Boolean(getStoredGeminiKey()));
  const [geminiModel, setGeminiModel] = useState(() => getStoredGeminiModel() || DEFAULT_GEMINI_MODEL);
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [showCreateBotModal, setShowCreateBotModal] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [demoTick, setDemoTick] = useState(0);
  const [commsCollapsed, setCommsCollapsed] = useState(false);
  const [connected, setConnected] = useState(true);
  const [lastSync, setLastSync] = useState<string>('');

  // Consultar estado de GEMINI_API_KEY
  useEffect(() => {
    fetch('/api/config/status', {
      cache: 'no-store',
      headers: buildGeminiHeaders(),
    })
      .then((res) => res.json())
      .then((data: { configured?: boolean; model?: string }) => {
        setApiKeyConfigured(Boolean(data.configured) || Boolean(getStoredGeminiKey()));
        if (data.model) {
          setGeminiModel(data.model);
        }
      })
      .catch(() => undefined);
  }, []);

  // Polling cada 500ms al endpoint local /api/bots
  useEffect(() => {
    let active = true;

    const fetchBots = async () => {
      try {
        const res = await fetch('/api/bots', { cache: 'no-store' });
        if (!res.ok) throw new Error('API error');
        const data = (await res.json()) as BotsApiResponse;
        if (!active) return;
        setLiveBots(data.bots);
        setLiveEvents(data.events ?? []);
        setLiveReadyFiles(data.readyFiles ?? []);
        setConnected(true);
        setLastSync(
          new Date(data.timestamp).toLocaleTimeString('es-AR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } catch {
        if (active) setConnected(false);
      }
    };

    void fetchBots();
    const timer = window.setInterval(fetchBots, 500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!demoMode) return;
    const timer = window.setInterval(() => {
      setDemoTick((t) => t + 1);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [demoMode]);

  const displayedBots = useMemo<BotInfo[]>(() => {
    if (!demoMode) return liveBots;
    return liveBots.map((bot, idx) => {
      if (bot.slug === 'raul') {
        return {
          ...bot,
          status: {
            ...bot.status,
            state: 'done',
            currentTask: 'Panel_Gastos_2026-12.xlsx listo · Sobrante: $980.000',
            progress: 100,
            updatedAt: new Date().toISOString(),
          },
        };
      }
      if (bot.slug === 'jose') {
        return {
          ...bot,
          status: {
            ...bot.status,
            state: 'working',
            currentTask: 'Analizando cobertura 2027 (MEP, ONs, Lecaps y CEDEARs)...',
            progress: 72,
            updatedAt: new Date().toISOString(),
          },
        };
      }
      const sample = DEMO_SEQUENCE[(idx + demoTick) % DEMO_SEQUENCE.length];
      return {
        ...bot,
        status: {
          ...bot.status,
          state: sample.state,
          currentTask: sample.task,
          progress: sample.progress,
          updatedAt: new Date().toISOString(),
        },
      };
    });
  }, [liveBots, demoMode, demoTick]);

  const displayedEvents = useMemo<PipelineEvent[]>(() => {
    if (!demoMode) return liveEvents;
    const hasRaul = liveBots.some((b) => b.slug === 'raul');
    const hasJose = liveBots.some((b) => b.slug === 'jose');
    const now = new Date().toISOString();
    if (hasRaul && hasJose) {
      return [
        {
          id: 'demo-msg-1',
          type: 'message',
          from: 'usuario',
          to: 'raul',
          text: 'Armá panel Excel con sueldo $2.500.000 y gastos del mes, y pasáselo a José.',
          timestamp: now,
        },
        {
          id: 'demo-transfer-1',
          type: 'file_transfer',
          from: 'raul',
          to: 'jose',
          text: 'Te paso el Excel listo; sobrante disponible: $980.000 para analizar inversiones rumbo a 2027.',
          fileName: 'Panel_Gastos_2026-12.xlsx',
          filePath: 'bots/raul/workspace/Panel_Gastos_2026-12.xlsx',
          summary: 'Sobrante: $980.000',
          timestamp: now,
        },
      ];
    }
    return liveEvents;
  }, [demoMode, liveBots, liveEvents]);

  const displayedFiles = useMemo<ReadyFile[]>(() => {
    if (liveReadyFiles.length > 0 || !demoMode) return liveReadyFiles;
    return [
      {
        botSlug: 'raul',
        botName: 'Raúl',
        fileName: 'Panel_Gastos_2026-12.xlsx',
        relativePath: 'bots/raul/workspace/Panel_Gastos_2026-12.xlsx',
        extension: 'XLSX',
        summary: 'Sueldo: $2.500.000 · Gastos: $1.520.000 · Sobrante: $980.000',
        updatedAt: new Date().toISOString(),
      },
    ];
  }, [liveReadyFiles, demoMode]);

  const activeSpeechBySlug = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    const latest = displayedEvents[displayedEvents.length - 1];
    if (latest) {
      const speaker = latest.from !== 'usuario' ? latest.from : latest.to;
      if (speaker && speaker !== 'usuario') {
        map[speaker] =
          latest.text.length > 74 ? `${latest.text.slice(0, 72)}…` : latest.text;
      }
    }
    return map;
  }, [displayedEvents]);

  const handleSelectBotFromStage = (slug: string) => {
    setSelectedSlug(slug);
    setSidebarTab('direct');
  };

  useEffect(() => {
    if (!canvasHostRef.current) return;
    const stage = new GrokDotsStage(canvasHostRef.current, {
      onSelectBot: (slug) => handleSelectBotFromStage(slug),
      onProjectUpdate: (anchors: ProjectedBotAnchor[]) => {
        for (const anchor of anchors) {
          const lbl = labelRefs.current[anchor.slug];
          if (lbl) {
            lbl.style.opacity = anchor.visible ? '1' : '0';
            lbl.style.transform = `translate3d(${anchor.labelX.toFixed(1)}px, ${anchor.labelY.toFixed(1)}px, 0) translate(-50%, 0)`;
          }
          const bbl = bubbleRefs.current[anchor.slug];
          if (bbl) {
            bbl.style.opacity = anchor.visible ? '1' : '0';
            bbl.style.transform = `translate3d(${anchor.bubbleX.toFixed(1)}px, ${anchor.bubbleY.toFixed(1)}px, 0) translate(-50%, -100%)`;
          }
        }
      },
    });
    stageRef.current = stage;
    return () => {
      stage.dispose();
      stageRef.current = null;
    };
  }, []);

  useEffect(() => {
    stageRef.current?.syncBots(displayedBots);
  }, [displayedBots]);

  useEffect(() => {
    stageRef.current?.syncTransfers(displayedEvents);
  }, [displayedEvents]);

  useEffect(() => {
    stageRef.current?.setSelectedSlug(selectedSlug);
  }, [selectedSlug]);

  const handleOpenFolder = async (relativePath: string) => {
    try {
      await fetch('/api/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relativePath }),
      });
    } catch {
      // Silencioso si el servidor no responde
    }
  };

  const handlePreviewFile = async (file: ReadyFile) => {
    try {
      const res = await fetch(
        `/api/file-preview?path=${encodeURIComponent(file.relativePath)}`
      );
      if (!res.ok) throw new Error('No se pudo leer el archivo');
      const data = (await res.json()) as {
        fileName: string;
        relativePath: string;
        content: string;
      };
      setFilePreview(data);
    } catch {
      setFilePreview({
        fileName: file.fileName,
        relativePath: file.relativePath,
        content:
          file.summary ??
          `Archivo disponible en ${file.relativePath}. Usá "Abrir carpeta" para verlo.`,
      });
    }
  };

  const selectedBot = useMemo(
    () =>
      displayedBots.find((b) => b.slug === selectedSlug) ?? displayedBots[0] ?? null,
    [displayedBots, selectedSlug]
  );

  const inspectedBot = useMemo(
    () => displayedBots.find((b) => b.slug === inspectSlug) ?? null,
    [displayedBots, inspectSlug]
  );

  const activeCount = displayedBots.filter(
    (b) => b.status.state === 'working' || b.status.state === 'thinking'
  ).length;
  const approvalCount = displayedBots.filter(
    (b) => b.status.state === 'waiting_approval'
  ).length;

  return (
    <div className="app-shell">
      <main className="stage-area">
        <div className="stage-viewport">
          <div ref={canvasHostRef} className="canvas-host" />

          {/* Etiquetas limpias proyectadas debajo de cada personaje + globos arriba */}
          <div className="stage-overlay">
            {displayedBots.map((bot) => {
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
                    onClick={() => handleSelectBotFromStage(bot.slug)}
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
                <span>{connected ? 'LIVE · 500ms' : 'DESCONECTADO'}</span>
              </div>
              <h1>Fábrica de Bots · Monitor 3D</h1>
              <p className="hud-subtitle">
                Hacé clic en cualquier Designer Toy para chatear 1 a 1 o usá el modo Equipo (Raúl + José)
              </p>
            </div>

            <div className="hud-actions">
              <div className="stat-chip">
                <Activity size={14} />
                <span>{displayedBots.length} bots</span>
                {activeCount > 0 && <strong className="accent-purple">· {activeCount} activos</strong>}
                {approvalCount > 0 && (
                  <strong className="accent-amber">· {approvalCount} esperando OK</strong>
                )}
              </div>

              <button
                type="button"
                className="demo-toggle create-bot-btn"
                onClick={() => setShowCreateBotModal(true)}
                title="Crear un nuevo bot con AGENTS.md especializado y Designer Toy 3D único"
              >
                <Plus size={14} />
                <span>Crear Bot</span>
              </button>

              <button
                type="button"
                className={`demo-toggle ${apiKeyConfigured ? 'key-ok' : 'key-missing'}`}
                onClick={() => setShowApiKeyModal(true)}
                title="Configurar GEMINI_API_KEY en localStorage y .env local"
              >
                <KeyRound size={14} />
                <span>{apiKeyConfigured ? 'API Key OK' : 'API Key'}</span>
              </button>

              <button
                type="button"
                className={`demo-toggle ${demoMode ? 'active' : ''}`}
                onClick={() => setDemoMode((v) => !v)}
                title="Simula a Raúl transfiriendo el Excel a José y el swarm trabajando"
              >
                <Sparkles size={14} />
                <span>{demoMode ? 'Modo Demo ON' : 'Simular Swarm'}</span>
              </button>
            </div>
          </header>
        </div>

        {/* Barra Inferior Fija de Coordinación en Vivo (fuera del escenario 3D, cero solapamiento) */}
        {displayedEvents.length > 0 && (
          <section
            className={`comms-dock ${commsCollapsed ? 'collapsed' : ''}`}
            aria-label="Barra inferior de coordinación entre bots"
          >
            <div className="comms-header">
              <div className="comms-header-title">
                <MessageSquare size={13} />
                <span>Coordinación en Vivo</span>
                <span className="comms-count">{displayedEvents.length}</span>
              </div>
              <button
                type="button"
                className="comms-collapse-btn"
                onClick={() => setCommsCollapsed((v) => !v)}
                title={commsCollapsed ? 'Expandir barra' : 'Minimizar barra'}
              >
                {commsCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>

            {!commsCollapsed && (
              <div className="comms-list">
                {displayedEvents.slice(-3).map((ev) => (
                  <div
                    key={ev.id}
                    className={`comms-bubble ${ev.type === 'file_transfer' ? 'transfer' : ''}`}
                  >
                    <div className="comms-route">
                      <strong>{labelForActor(ev.from, displayedBots)}</strong>
                      <ArrowRight size={11} />
                      <strong>{labelForActor(ev.to, displayedBots)}</strong>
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
            )}
          </section>
        )}
      </main>

      <aside className="sidebar sidebar-wide">
        <nav className="sidebar-tabs" aria-label="Modos del panel">
          <button
            type="button"
            className={`tab-btn ${sidebarTab === 'team' ? 'active' : ''}`}
            onClick={() => setSidebarTab('team')}
          >
            <Users size={14} />
            <span>Raúl + José</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${sidebarTab === 'direct' ? 'active' : ''}`}
            style={
              sidebarTab === 'direct' && selectedBot
                ? {
                    borderColor: `${selectedBot.status.color}77`,
                    background: `${selectedBot.status.color}1f`,
                    color: '#f8fafc',
                  }
                : undefined
            }
            onClick={() => setSidebarTab('direct')}
          >
            <span
              className="tab-color-dot"
              style={{ background: selectedBot?.status.color ?? '#38BDF8' }}
            />
            <span>{selectedBot ? selectedBot.name : 'Chat 1 a 1'}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${sidebarTab === 'bots' ? 'active' : ''}`}
            onClick={() => setSidebarTab('bots')}
          >
            <LayoutGrid size={14} />
            <span>Bots ({displayedBots.length})</span>
          </button>
        </nav>

        {sidebarTab === 'direct' || sidebarTab === 'team' ? (
          <ChatPanel
            mode={sidebarTab}
            bot={selectedBot}
            allBots={displayedBots}
            apiKeyConfigured={apiKeyConfigured}
            onOpenApiKey={() => setShowApiKeyModal(true)}
            onInspectMemory={(slug) => setInspectSlug(slug)}
            onOpenFolder={(rel) => void handleOpenFolder(rel)}
          />
        ) : (
          <div className="cards-list">
            <div className="sync-row">
              <span className="sync-label">
                {demoMode ? 'Simulación activa' : `Última lectura: ${lastSync || '...'}`}
              </span>
            </div>
            {displayedBots.map((bot) => {
              const meta = STATE_META[bot.status.state];
              const isSelected = selectedSlug === bot.slug;
              const isWaiting = bot.status.state === 'waiting_approval';

              return (
                <article
                  key={bot.slug}
                  className={`bot-card ${isSelected ? 'selected' : ''} ${
                    isWaiting ? 'waiting' : ''
                  }`}
                  onClick={() => handleSelectBotFromStage(bot.slug)}
                >
                  <div className="card-top">
                    <div className="card-identity">
                      {bot.avatarUrl ? (
                        <img
                          src={bot.avatarUrl}
                          alt={bot.name}
                          className="bot-avatar"
                          style={{ borderColor: bot.status.color }}
                        />
                      ) : (
                        <span
                          className="color-orb"
                          style={{
                            background: bot.status.color,
                            boxShadow: `0 0 14px ${bot.status.color}`,
                          }}
                        />
                      )}
                      <div>
                        <h3>{bot.name}</h3>
                        <span className="bot-slug">/{bot.slug}</span>
                      </div>
                    </div>

                    <span
                      className="state-badge"
                      style={{ background: meta.badgeBg, color: meta.badgeText }}
                    >
                      <span className="state-dot" style={{ background: meta.dot }} />
                      {meta.label}
                    </span>
                  </div>

                  <p className="bot-role">{bot.role}</p>

                  <div className="task-box">
                    <span className="task-label">Tarea actual</span>
                    <p className="task-text">{bot.status.currentTask}</p>
                  </div>

                  <div className="progress-block">
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{
                          width: `${bot.status.progress}%`,
                          background: isWaiting ? '#F59E0B' : bot.status.color,
                        }}
                      />
                    </div>
                    <span className="progress-pct">{bot.status.progress}%</span>
                  </div>

                  <div className="card-footer card-footer-split">
                    <button
                      type="button"
                      className="inspect-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectBotFromStage(bot.slug);
                      }}
                    >
                      <MessageSquare size={13} />
                      <span>Chatear</span>
                    </button>
                    <button
                      type="button"
                      className="inspect-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInspectSlug(bot.slug);
                      }}
                    >
                      <Brain size={13} />
                      <span>Memoria</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Bandeja de Archivos Listos siempre accesible abajo */}
        <section className="ready-tray">
          <div className="tray-header">
            <FileSpreadsheet size={15} color="#34D399" />
            <h3>Archivos Listos</h3>
            <span className="tray-count">{displayedFiles.length}</span>
          </div>

          {displayedFiles.length === 0 ? (
            <p className="tray-empty">
              Los archivos `.xlsx` y reportes `.md` generados aparecerán acá.
            </p>
          ) : (
            <div className="tray-list">
              {displayedFiles.slice(0, 3).map((file) => (
                <div key={file.relativePath} className="tray-item">
                  <div className="tray-item-info">
                    <span className={`ext-pill ${file.extension.toLowerCase()}`}>
                      {file.extension}
                    </span>
                    <div className="tray-item-text">
                      <strong title={file.fileName}>{file.fileName}</strong>
                      <span>{file.summary ?? `Por ${file.botName}`}</span>
                    </div>
                  </div>
                  <div className="tray-item-actions">
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => void handlePreviewFile(file)}
                      title="Ver resumen"
                    >
                      <Eye size={13} />
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => void handleOpenFolder(file.relativePath)}
                      title="Abrir carpeta"
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </aside>

      {inspectedBot && (
        <MemoryModal bot={inspectedBot} onClose={() => setInspectSlug(null)} />
      )}

      {filePreview && (
        <FilePreviewModal
          fileName={filePreview.fileName}
          relativePath={filePreview.relativePath}
          content={filePreview.content}
          onOpenFolder={() => void handleOpenFolder(filePreview.relativePath)}
          onClose={() => setFilePreview(null)}
        />
      )}

      {showApiKeyModal && (
        <ApiKeyModal
          configured={apiKeyConfigured}
          currentModel={geminiModel}
          onSaved={(savedModel) => {
            setApiKeyConfigured(true);
            setGeminiModel(savedModel);
          }}
          onClose={() => setShowApiKeyModal(false)}
        />
      )}

      {showCreateBotModal && (
        <CreateBotModal
          onCreated={(newBot) => {
            setLiveBots((prev) =>
              prev.some((b) => b.slug === newBot.slug) ? prev : [...prev, newBot]
            );
            setSelectedSlug(newBot.slug);
            setSidebarTab('direct');
          }}
          onClose={() => setShowCreateBotModal(false)}
        />
      )}
    </div>
  );
}

export default App;
