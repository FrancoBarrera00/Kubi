import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { PanelLeftOpen } from 'lucide-react';
import { ApiKeyModal } from './components/ApiKeyModal';
import { CreateBotModal } from './components/CreateBotModal';
import { CreateTeamModal } from './components/CreateTeamModal';
import { ChatPanel } from './components/ChatPanel';
import { ConfirmDialog } from './components/ConfirmDialog';
import { getReadableAccentColor, type ThemeMode } from './utils/colorContrast';
import {
  LeftNavRail,
  type ChatMode,
  type MainViewMode,
} from './components/LeftNavRail';
import {
  WorkspaceDrawer,
  collectBotFiles,
  type DrawerTab,
} from './components/WorkspaceDrawer';
import { SwarmStageView } from './components/SwarmStageView';
import {
  DEFAULT_GEMINI_MODEL,
  buildGeminiHeaders,
  getStoredGeminiKey,
  getStoredGeminiModel,
} from './utils/geminiStorage';
import type {
  BotInfo,
  BotState,
  BotsApiResponse,
  PipelineEvent,
  ReadyFile,
  TeamConfig,
} from './types';

const DEMO_SEQUENCE: Array<{ state: BotState; task: string; progress: number }> = [
  { state: 'working', task: 'Clasificando 23 archivos en Descargas...', progress: 68 },
  { state: 'thinking', task: 'Contrastando fuentes macro rumbo a 2027...', progress: 45 },
  { state: 'waiting_approval', task: 'Esperando confirmación para enviar borrador', progress: 50 },
  { state: 'done', task: 'Panel_Gastos_2026-12.xlsx generado y enviado a José', progress: 100 },
];

const PRIORITY_SLUGS = [
  'raul',
  'jose',
  'sofia',
  'sofia-encuestadora',
  'asistente-personal',
  'creador-contenido',
  'investigador-grokar',
  'organizador-descargas',
];

const FALLBACK_DEFAULT_TEAM: TeamConfig = {
  id: 'raul-jose',
  name: 'Raúl + José',
  memberSlugs: ['raul', 'jose'],
  routingRule:
    'Raúl arma el panel Excel de gastos y balance mensual; José analiza el sobrante y diseña la estrategia de inversión rumbo a 2027.',
  isDefault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function sortBotsForRail(bots: BotInfo[]): BotInfo[] {
  return [...bots].sort((a, b) => {
    const idxA = PRIORITY_SLUGS.indexOf(a.slug);
    const idxB = PRIORITY_SLUGS.indexOf(b.slug);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.name.localeCompare(b.name, 'es');
  });
}

export function App() {
  const [liveBots, setLiveBots] = useState<BotInfo[]>([]);
  const [liveEvents, setLiveEvents] = useState<PipelineEvent[]>([]);
  const [liveReadyFiles, setLiveReadyFiles] = useState<ReadyFile[]>([]);
  const [teams, setTeams] = useState<TeamConfig[]>([FALLBACK_DEFAULT_TEAM]);

  const [viewMode, setViewMode] = useState<MainViewMode>('chat');
  const [chatMode, setChatMode] = useState<ChatMode>('direct');
  const [selectedSlug, setSelectedSlug] = useState<string | null>('raul');
  const [selectedTeamId, setSelectedTeamId] = useState<string>('raul-jose');
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return window.localStorage.getItem('kubo_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('kubo_theme', theme);
    } catch {
      // Ignorar errores de almacenamiento
    }
  }, [theme]);

  const [apiKeyConfigured, setApiKeyConfigured] = useState(() => Boolean(getStoredGeminiKey()));
  const [geminiModel, setGeminiModel] = useState(
    () => getStoredGeminiModel() || DEFAULT_GEMINI_MODEL
  );
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [showCreateBotModal, setShowCreateBotModal] = useState(false);
  const [showCreateTeamModal, setShowCreateTeamModal] = useState(false);
  const [editingBot, setEditingBot] = useState<BotInfo | null>(null);
  const [editingTeam, setEditingTeam] = useState<TeamConfig | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: 'bot' | 'team'; id: string; name: string } | null
  >(null);

  const [demoMode, setDemoMode] = useState(false);
  const [demoTick, setDemoTick] = useState(0);
  const [connected, setConnected] = useState(true);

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

    fetch('/api/teams', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { teams?: TeamConfig[] }) => {
        if (Array.isArray(data.teams) && data.teams.length > 0) {
          setTeams(data.teams);
        }
      })
      .catch(() => undefined);
  }, []);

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

  const orderedBots = useMemo(() => sortBotsForRail(liveBots), [liveBots]);

  const displayedBots = useMemo<BotInfo[]>(() => {
    if (!demoMode) return orderedBots;
    return orderedBots.map((bot, idx) => {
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
  }, [orderedBots, demoMode, demoTick]);

  const displayedEvents = useMemo<PipelineEvent[]>(() => {
    if (!demoMode) return liveEvents;
    const hasRaul = orderedBots.some((b) => b.slug === 'raul');
    const hasJose = orderedBots.some((b) => b.slug === 'jose');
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
  }, [demoMode, orderedBots, liveEvents]);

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

  const selectedBot = useMemo(
    () => displayedBots.find((b) => b.slug === selectedSlug) ?? displayedBots[0] ?? null,
    [displayedBots, selectedSlug]
  );

  const activeTeam = useMemo(
    () => teams.find((t) => t.id === selectedTeamId) ?? teams[0] ?? FALLBACK_DEFAULT_TEAM,
    [teams, selectedTeamId]
  );

  const activeBotFiles = useMemo(
    () => collectBotFiles(chatMode, selectedBot, displayedBots, displayedFiles, activeTeam),
    [chatMode, selectedBot, displayedBots, displayedFiles, activeTeam]
  );

  const activeThemeHex = useMemo(() => {
    if (chatMode === 'team') {
      const firstMember = displayedBots.find((b) => b.slug === activeTeam.memberSlugs[0]);
      return firstMember?.status.color ?? '#10B981';
    }
    return selectedBot?.status.color ?? '#10B981';
  }, [chatMode, activeTeam, displayedBots, selectedBot]);

  const ambientThemeStyle = useMemo<CSSProperties>(() => {
    const readable = getReadableAccentColor(activeThemeHex, theme);
    const { r, g, b } = readable.rgb;
    const { r: gr, g: gg, b: gb } = readable.glowRgb ?? readable.rgb;
    return {
      '--bot-accent': readable.accent,
      '--bot-accent-rgb': `${r}, ${g}, ${b}`,
      '--bot-glow-rgb': `${gr}, ${gg}, ${gb}`,
      '--bot-accent-ambient': readable.ambient,
      '--bot-accent-soft': readable.soft,
      '--bot-accent-mid': readable.mid,
      '--bot-accent-border': readable.border,
      '--bot-accent-glow': readable.glow,
      '--bot-surface-border': readable.surfaceBorder,
      '--bot-user-bg': readable.bubbleBg,
      '--bot-user-text': readable.bubbleText,
      '--bot-user-border': readable.bubbleBorder,
      '--bot-user-shadow': readable.bubbleShadow,
    } as CSSProperties;
  }, [activeThemeHex, theme]);

  const handleSelectBot = (slug: string) => {
    setSelectedSlug(slug);
    setChatMode('direct');
    setViewMode('chat');
  };

  const handleSelectTeam = (teamId: string) => {
    setSelectedTeamId(teamId);
    setChatMode('team');
    setViewMode('chat');
  };

  const handleOpenFolder = async (relativePath: string) => {
    try {
      await fetch('/api/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relativePath }),
      });
    } catch {
      // Silencioso si el servidor local no responde
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const { kind, id } = pendingDelete;
    const endpoint =
      kind === 'bot'
        ? `/api/bots/${encodeURIComponent(id)}`
        : `/api/teams/${encodeURIComponent(id)}`;
    const res = await fetch(endpoint, { method: 'DELETE', cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      teams?: TeamConfig[];
    };
    if (!res.ok) throw new Error(data.error || 'No se pudo eliminar.');

    if (kind === 'bot') {
      const remaining = orderedBots.filter((b) => b.slug !== id);
      setLiveBots((prev) => prev.filter((b) => b.slug !== id));
      if (selectedSlug === id || selectedBot?.slug === id) {
        setSelectedSlug(remaining[0]?.slug ?? null);
        setChatMode('direct');
      }
      // Refrescar equipos: el bot eliminado se quita de los equipos
      fetch('/api/teams', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d: { teams?: TeamConfig[] }) => {
          if (Array.isArray(d.teams) && d.teams.length > 0) setTeams(d.teams);
        })
        .catch(() => undefined);
    } else {
      const nextTeams = Array.isArray(data.teams)
        ? data.teams
        : teams.filter((t) => t.id !== id);
      setTeams(nextTeams.length > 0 ? nextTeams : [FALLBACK_DEFAULT_TEAM]);
      if (selectedTeamId === id) {
        setSelectedTeamId(nextTeams[0]?.id ?? FALLBACK_DEFAULT_TEAM.id);
        if (chatMode === 'team') {
          setChatMode('direct');
        }
      }
    }
    setPendingDelete(null);
  };

  const handleMemorySaved = (slug: string, newContent: string) => {
    setLiveBots((prev) =>
      prev.map((b) => (b.slug === slug ? { ...b, memoria: newContent } : b))
    );
  };

  return (
    <div className="fb-app-shell">
      {!sidebarOpen && (
        <button
          type="button"
          className="kubo-sidebar-expand-fab"
          onClick={() => setSidebarOpen(true)}
          title="Mostrar panel lateral"
          aria-label="Mostrar panel lateral"
        >
          <PanelLeftOpen size={16} />
        </button>
      )}

      <LeftNavRail
        bots={displayedBots}
        teams={teams}
        selectedSlug={selectedBot?.slug ?? selectedSlug}
        selectedTeamId={activeTeam.id}
        chatMode={chatMode}
        viewMode={viewMode}
        collapsed={!sidebarOpen}
        theme={theme}
        apiKeyConfigured={apiKeyConfigured}
        geminiModel={geminiModel}
        connected={connected}
        onSelectBot={handleSelectBot}
        onSelectTeam={handleSelectTeam}
        onToggleSwarm={() => setViewMode((m) => (m === 'swarm' ? 'chat' : 'swarm'))}
        onCollapseSidebar={() => setSidebarOpen(false)}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onOpenCreateBot={() => setShowCreateBotModal(true)}
        onOpenCreateTeam={() => setShowCreateTeamModal(true)}
        onOpenApiKey={() => setShowApiKeyModal(true)}
        onEditBot={(slug) => {
          const target = liveBots.find((b) => b.slug === slug);
          if (target) setEditingBot(target);
        }}
        onDeleteBot={(slug) => {
          const target = liveBots.find((b) => b.slug === slug);
          if (target && !target.isBase) {
            setPendingDelete({ kind: 'bot', id: slug, name: target.name });
          }
        }}
        onEditTeam={(teamId) => {
          const target = teams.find((t) => t.id === teamId);
          if (target) setEditingTeam(target);
        }}
        onDeleteTeam={(teamId) => {
          const target = teams.find((t) => t.id === teamId);
          if (target && !target.isDefault) {
            setPendingDelete({ kind: 'team', id: teamId, name: target.name });
          }
        }}
      />

      {viewMode === 'swarm' ? (
        <SwarmStageView
          bots={displayedBots}
          events={displayedEvents}
          selectedSlug={selectedBot?.slug ?? selectedSlug}
          theme={theme}
          sidebarOpen={sidebarOpen}
          demoMode={demoMode}
          onToggleDemo={() => setDemoMode((v) => !v)}
          onSelectBot={handleSelectBot}
          onBackToChat={() => setViewMode('chat')}
        />
      ) : (
        <main className="fb-main-column" style={ambientThemeStyle}>
          <ChatPanel
            mode={chatMode}
            bot={selectedBot}
            activeTeam={activeTeam}
            allBots={displayedBots}
            readyFiles={displayedFiles}
            filesCount={activeBotFiles.length}
            activeDrawerTab={drawerTab}
            sidebarOpen={sidebarOpen}
            theme={theme}
            apiKeyConfigured={apiKeyConfigured}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onOpenFiles={() =>
              setDrawerTab((prev) => (prev === 'files' ? null : 'files'))
            }
            onOpenMemory={() =>
              setDrawerTab((prev) => (prev === 'memory' ? null : 'memory'))
            }
            onOpenApiKey={() => setShowApiKeyModal(true)}
            onOpenFolder={(rel) => void handleOpenFolder(rel)}
          />

          <WorkspaceDrawer
            openTab={drawerTab}
            mode={chatMode}
            bot={selectedBot}
            activeTeam={activeTeam}
            allBots={displayedBots}
            files={activeBotFiles}
            onSwitchTab={(tab) => setDrawerTab(tab)}
            onClose={() => setDrawerTab(null)}
            onOpenFolder={(rel) => void handleOpenFolder(rel)}
            onMemorySaved={handleMemorySaved}
          />
        </main>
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
            setChatMode('direct');
            setViewMode('chat');
          }}
          onClose={() => setShowCreateBotModal(false)}
        />
      )}

      {showCreateTeamModal && (
        <CreateTeamModal
          bots={displayedBots}
          onCreated={(newTeam) => {
            setTeams((prev) =>
              prev.some((t) => t.id === newTeam.id) ? prev : [...prev, newTeam]
            );
            setSelectedTeamId(newTeam.id);
            setChatMode('team');
            setViewMode('chat');
          }}
          onClose={() => setShowCreateTeamModal(false)}
        />
      )}

      {editingBot && (
        <CreateBotModal
          key={`edit-${editingBot.slug}`}
          initial={editingBot}
          onCreated={(updated) => {
            setLiveBots((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
          }}
          onClose={() => setEditingBot(null)}
        />
      )}

      {editingTeam && (
        <CreateTeamModal
          key={`edit-team-${editingTeam.id}`}
          bots={displayedBots}
          initial={editingTeam}
          onCreated={(updated) => {
            setTeams((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          }}
          onClose={() => setEditingTeam(null)}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={`¿Eliminar a ${pendingDelete.name}?`}
          description={
            pendingDelete.kind === 'bot'
              ? 'Se borra su carpeta completa (AGENTS.md, memoria, historial de chat y archivos de su workspace). Esta acción no se puede deshacer.'
              : 'Se borra el equipo y su historial de chat. Los bots integrantes no se tocan.'
          }
          onConfirm={handleConfirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

export default App;
