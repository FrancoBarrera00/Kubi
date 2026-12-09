import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { PanelLeftOpen, RefreshCw, WifiOff } from 'lucide-react';
import { ApiKeyModal, type SettingsModalTab } from './components/ApiKeyModal';
import { CreateBotModal } from './components/CreateBotModal';
import { CreateTeamModal } from './components/CreateTeamModal';
import { ChatPanel } from './components/ChatPanel';
import { CommandPalette } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { FilePreviewModal, type PreviewFileTarget } from './components/FilePreviewModal';
import { getReadableAccentColor, type ThemeMode } from './utils/colorContrast';
import {
  apiFetch,
  checkServerHealth,
  subscribeServerStatus,
} from './utils/apiClient';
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
  BotsApiResponse,
  PipelineEvent,
  ReadyFile,
  TeamConfig,
} from './types';

const PINNED_BOTS_STORAGE_KEY = 'kubo_pinned_bots';

const PRIORITY_SLUGS = ['asistente-personal'];

function loadPinnedSlugs(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_BOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function sortBotsForRail(bots: BotInfo[], pinnedSlugs: string[]): BotInfo[] {
  return [...bots].sort((a, b) => {
    const pinA = pinnedSlugs.indexOf(a.slug);
    const pinB = pinnedSlugs.indexOf(b.slug);
    if (pinA !== -1 && pinB !== -1) return pinA - pinB;
    if (pinA !== -1) return -1;
    if (pinB !== -1) return 1;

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
  const [teams, setTeams] = useState<TeamConfig[]>([]);

  const [viewMode, setViewMode] = useState<MainViewMode>('chat');
  const [chatMode, setChatMode] = useState<ChatMode>('direct');
  const [selectedSlug, setSelectedSlug] = useState<string | null>('asistente-personal');
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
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
  const [settingsTab, setSettingsTab] = useState<SettingsModalTab>('gemini');
  const [focusConnectorId, setFocusConnectorId] = useState<string | undefined>(undefined);
  const [showCreateBotModal, setShowCreateBotModal] = useState(false);
  const [showCreateTeamModal, setShowCreateTeamModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);
  const [editingBot, setEditingBot] = useState<BotInfo | null>(null);
  const [editingTeam, setEditingTeam] = useState<TeamConfig | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: 'bot' | 'team'; id: string; name: string } | null
  >(null);

  const [pinnedSlugs, setPinnedSlugs] = useState<string[]>(() => loadPinnedSlugs());
  const [connected, setConnected] = useState(true);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    return subscribeServerStatus((online) => {
      setConnected(online);
    });
  }, []);

  const handleRetryConnection = async () => {
    setReconnecting(true);
    try {
      const ok = await checkServerHealth();
      setConnected(ok);
    } finally {
      setReconnecting(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(PINNED_BOTS_STORAGE_KEY, JSON.stringify(pinnedSlugs));
    } catch {
      // Ignorar errores de almacenamiento
    }
  }, [pinnedSlugs]);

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
        if (Array.isArray(data.teams)) {
          setTeams(data.teams);
          if (data.teams.length > 0) {
            setSelectedTeamId((prev) => prev || data.teams![0].id);
          }
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;

    const fetchBots = async () => {
      try {
        const res = await apiFetch('/api/bots', { cache: 'no-store' });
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

  const displayedBots = useMemo(
    () => sortBotsForRail(liveBots, pinnedSlugs),
    [liveBots, pinnedSlugs]
  );
  const displayedEvents = liveEvents;
  const displayedFiles = liveReadyFiles;

  const selectedBot = useMemo(
    () => displayedBots.find((b) => b.slug === selectedSlug) ?? displayedBots[0] ?? null,
    [displayedBots, selectedSlug]
  );

  const activeTeam = useMemo<TeamConfig | null>(
    () => teams.find((t) => t.id === selectedTeamId) ?? teams[0] ?? null,
    [teams, selectedTeamId]
  );

  const activeBotFiles = useMemo(
    () => collectBotFiles(chatMode, selectedBot, displayedBots, displayedFiles, activeTeam),
    [chatMode, selectedBot, displayedBots, displayedFiles, activeTeam]
  );

  const activeThemeHex = useMemo(() => {
    if (chatMode === 'team' && activeTeam) {
      const firstMember = displayedBots.find((b) => b.slug === activeTeam.memberSlugs[0]);
      return firstMember?.status.color ?? '#10B981';
    }
    return selectedBot?.status.color ?? '#38BDF8';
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

  const handleTogglePinBot = (slug: string) => {
    setPinnedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((item) => item !== slug) : [...prev, slug]
    );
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
      const remaining = displayedBots.filter((b) => b.slug !== id);
      setLiveBots((prev) => prev.filter((b) => b.slug !== id));
      setPinnedSlugs((prev) => prev.filter((slug) => slug !== id));
      if (selectedSlug === id || selectedBot?.slug === id) {
        setSelectedSlug(remaining[0]?.slug ?? null);
        setChatMode('direct');
      }
      // Refrescar equipos: el bot eliminado se quita de los equipos
      fetch('/api/teams', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d: { teams?: TeamConfig[] }) => {
          if (Array.isArray(d.teams)) setTeams(d.teams);
        })
        .catch(() => undefined);
    } else {
      const nextTeams = Array.isArray(data.teams)
        ? data.teams
        : teams.filter((t) => t.id !== id);
      setTeams(nextTeams);
      if (selectedTeamId === id) {
        setSelectedTeamId(nextTeams[0]?.id ?? '');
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
        pinnedSlugs={pinnedSlugs}
        selectedSlug={selectedBot?.slug ?? selectedSlug}
        selectedTeamId={activeTeam?.id ?? ''}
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
        onOpenApiKey={() => {
          setSettingsTab('gemini');
          setFocusConnectorId(undefined);
          setShowApiKeyModal(true);
        }}
        onOpenConnectors={() => {
          setSettingsTab('connectors');
          setFocusConnectorId(undefined);
          setShowApiKeyModal(true);
        }}
        onTogglePinBot={handleTogglePinBot}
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
          onSelectBot={handleSelectBot}
          onEditBot={(slug) => {
            const target = liveBots.find((b) => b.slug === slug);
            if (target) setEditingBot(target);
          }}
          onOpenCreateBot={() => setShowCreateBotModal(true)}
          onBackToChat={() => setViewMode('chat')}
        />
      ) : (
        <main className="fb-main-column" style={ambientThemeStyle}>
          {!connected && (
            <div className="kubo-offline-banner" role="alert">
              <div className="kubo-offline-banner-left">
                <WifiOff size={14} />
                <span>Servidor local desconectado — revisá la ventana de Kubi</span>
              </div>
              <button
                type="button"
                className="kubo-offline-retry-btn"
                onClick={() => void handleRetryConnection()}
                disabled={reconnecting}
              >
                <RefreshCw size={12} className={reconnecting ? 'spin' : ''} />
                <span>{reconnecting ? 'Reconectando...' : 'Reintentar'}</span>
              </button>
            </div>
          )}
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
            currentModel={geminiModel}
            onModelConfigChanged={(nextModel) => setGeminiModel(nextModel)}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onOpenFiles={() =>
              setDrawerTab((prev) => (prev === 'files' ? null : 'files'))
            }
            onOpenMemory={() =>
              setDrawerTab((prev) => (prev === 'memory' ? null : 'memory'))
            }
            onOpenApiKey={() => {
              setSettingsTab('gemini');
              setFocusConnectorId(undefined);
              setShowApiKeyModal(true);
            }}
            onOpenConnectors={(connId) => {
              setSettingsTab('connectors');
              setFocusConnectorId(connId);
              setShowApiKeyModal(true);
            }}
            onOpenFolder={(rel) => void handleOpenFolder(rel)}
            onPreviewFile={(file) => setPreviewFile(file)}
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
            onPreviewFile={(file) => setPreviewFile(file)}
            onMemorySaved={handleMemorySaved}
          />
        </main>
      )}

      {showApiKeyModal && (
        <ApiKeyModal
          configured={apiKeyConfigured}
          currentModel={geminiModel}
          initialTab={settingsTab}
          focusConnectorId={focusConnectorId}
          onSaved={(savedModel) => {
            setApiKeyConfigured(true);
            setGeminiModel(savedModel);
          }}
          onClose={() => {
            setShowApiKeyModal(false);
            setFocusConnectorId(undefined);
          }}
        />
      )}

      {showCreateBotModal && (
        <CreateBotModal
          theme={theme}
          onCreated={(newBot) => {
            setLiveBots((prev) =>
              prev.some((b) => b.slug === newBot.slug) ? prev : [...prev, newBot]
            );
            setSelectedSlug(newBot.slug);
            setChatMode('direct');
            setViewMode((prev) => (prev === 'swarm' ? 'swarm' : 'chat'));
          }}
          onOpenConnectors={() => {
            setShowCreateBotModal(false);
            setSettingsTab('connectors');
            setFocusConnectorId(undefined);
            setShowApiKeyModal(true);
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
          theme={theme}
          onCreated={(updated) => {
            setLiveBots((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
          }}
          onOpenConnectors={() => {
            setEditingBot(null);
            setSettingsTab('connectors');
            setFocusConnectorId(undefined);
            setShowApiKeyModal(true);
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

      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          onOpenFolder={(rel) => void handleOpenFolder(rel)}
          onClose={() => setPreviewFile(null)}
        />
      )}

      <CommandPalette
        open={showCommandPalette}
        bots={displayedBots}
        teams={teams}
        theme={theme}
        viewMode={viewMode}
        apiKeyConfigured={apiKeyConfigured}
        onSelectBot={handleSelectBot}
        onSelectTeam={handleSelectTeam}
        onToggleSwarm={() => setViewMode((m) => (m === 'swarm' ? 'chat' : 'swarm'))}
        onOpenCreateBot={() => setShowCreateBotModal(true)}
        onOpenCreateTeam={() => setShowCreateTeamModal(true)}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onOpenApiKey={() => {
          setSettingsTab('gemini');
          setFocusConnectorId(undefined);
          setShowApiKeyModal(true);
        }}
        onOpenConnectors={() => {
          setSettingsTab('connectors');
          setFocusConnectorId(undefined);
          setShowApiKeyModal(true);
        }}
        onClose={() => setShowCommandPalette(false)}
      />
    </div>
  );
}

export default App;
