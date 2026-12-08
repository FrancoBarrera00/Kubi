import { useEffect, useState } from 'react';
import {
  Plus,
  MoreHorizontal,
  Pencil,
  Trash2,
  Pin,
  PinOff,
  LayoutGrid,
  KeyRound,
  Blocks,
  Sparkles,
  PanelLeftClose,
  Sun,
  Moon,
} from 'lucide-react';
import { STATE_META, type BotInfo, type TeamConfig } from '../types';
import { getReadableAccentColor, type ThemeMode } from '../utils/colorContrast';
import { formatModelDisplayName } from '../utils/geminiStorage';
import { BotAvatar, TeamBotAvatar } from './BotAvatar';

export type MainViewMode = 'chat' | 'swarm';
export type ChatMode = 'direct' | 'team';

interface LeftNavRailProps {
  bots: BotInfo[];
  teams: TeamConfig[];
  pinnedSlugs?: string[];
  selectedSlug: string | null;
  selectedTeamId: string | null;
  chatMode: ChatMode;
  viewMode: MainViewMode;
  collapsed?: boolean;
  theme: ThemeMode;
  apiKeyConfigured: boolean;
  geminiModel?: string;
  connected: boolean;
  onSelectBot: (slug: string) => void;
  onSelectTeam: (teamId: string) => void;
  onToggleSwarm: () => void;
  onCollapseSidebar: () => void;
  onToggleTheme: () => void;
  onOpenCreateBot: () => void;
  onOpenCreateTeam: () => void;
  onOpenApiKey: () => void;
  onOpenConnectors?: () => void;
  onTogglePinBot?: (slug: string) => void;
  onEditBot?: (slug: string) => void;
  onDeleteBot?: (slug: string) => void;
  onEditTeam?: (teamId: string) => void;
  onDeleteTeam?: (teamId: string) => void;
}

interface RowMenuState {
  kind: 'bot' | 'team';
  id: string;
  canDelete: boolean;
  top: number;
  left: number;
}

export function LeftNavRail({
  bots,
  teams,
  pinnedSlugs = [],
  selectedSlug,
  selectedTeamId,
  chatMode,
  viewMode,
  collapsed = false,
  theme,
  apiKeyConfigured,
  geminiModel,
  connected,
  onSelectBot,
  onSelectTeam,
  onToggleSwarm,
  onCollapseSidebar,
  onToggleTheme,
  onOpenCreateBot,
  onOpenCreateTeam,
  onOpenApiKey,
  onOpenConnectors,
  onTogglePinBot,
  onEditBot,
  onDeleteBot,
  onEditTeam,
  onDeleteTeam,
}: LeftNavRailProps) {
  const [menu, setMenu] = useState<RowMenuState | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const openMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    kind: 'bot' | 'team',
    id: string,
    canDelete: boolean
  ) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuHeight = kind === 'bot' ? 136 : 96;
    setMenu((prev) =>
      prev && prev.kind === kind && prev.id === id
        ? null
        : {
            kind,
            id,
            canDelete,
            top: Math.min(rect.bottom + 4, window.innerHeight - menuHeight),
            left: Math.max(8, rect.right - 160),
          }
    );
  };

  return (
    <aside
      className={`fb-sidebar ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Navegación principal de Kubi"
      aria-hidden={collapsed || undefined}
    >
      {/* Marca Kubi e indicador de conexión + botón colapsar sidebar */}
      <div className="fb-sidebar-brand">
        <div className="fb-brand-mark">
          <Sparkles size={15} />
        </div>
        <div className="fb-brand-copy">
          <span className="fb-brand-title">Kubi</span>
          <span className="fb-brand-status">
            <span className={`rail-live-dot ${connected ? 'online' : 'offline'}`} />
            {connected ? 'En línea · tiempo real' : 'Reconectando...'}
          </span>
        </div>
        <button
          type="button"
          className="fb-sidebar-collapse-btn"
          onClick={onCollapseSidebar}
          title="Ocultar panel lateral"
          aria-label="Ocultar panel lateral"
        >
          <PanelLeftClose size={15} />
        </button>
      </div>

      {/* Lista principal de Especialistas + acceso discreto al Baúl de Kubos + botón "+" */}
      <div className="fb-sidebar-section-head">
        <div className="fb-sidebar-section-left">
          <span>Especialistas</span>
          <span className="fb-sidebar-badge">{bots.length}</span>
        </div>
        <div className="fb-section-actions">
          <button
            type="button"
            className={`fb-section-add-btn fb-vault-icon-btn ${viewMode === 'swarm' ? 'active' : ''}`}
            onClick={onToggleSwarm}
            title={viewMode === 'swarm' ? 'Volver al chat' : 'Abrir Tu baúl de Kubis'}
            aria-label={viewMode === 'swarm' ? 'Volver al chat' : 'Abrir Tu baúl de Kubis'}
            aria-pressed={viewMode === 'swarm'}
          >
            <LayoutGrid size={13} strokeWidth={2.2} />
          </button>
          <button
            type="button"
            className="fb-section-add-btn"
            onClick={onOpenCreateBot}
            title="Crear nuevo Kubi"
            aria-label="Crear nuevo Kubi"
          >
            <Plus size={14} strokeWidth={2.4} />
          </button>
        </div>
      </div>

      <nav className="fb-bots-list" aria-label="Lista de bots disponibles">
        {bots.map((bot) => {
          const isActive =
            viewMode === 'chat' && chatMode === 'direct' && selectedSlug === bot.slug;
          const stateMeta = STATE_META[bot.status.state];
          const isBusy =
            bot.status.state === 'working' ||
            bot.status.state === 'thinking' ||
            bot.status.state === 'waiting_approval';

          const isPinned = pinnedSlugs.includes(bot.slug);
          const readable = getReadableAccentColor(bot.status.color, theme);

          return (
            <div
              key={bot.slug}
              className={`fb-row-wrap ${menu?.kind === 'bot' && menu.id === bot.slug ? 'menu-open' : ''}`}
            >
            <button
              type="button"
              className={`fb-bot-row ${isActive ? 'active' : ''}`}
              style={
                {
                  '--row-accent': readable.activeBar,
                  '--row-tint': readable.rowTint,
                  '--row-border': readable.rowBorder,
                } as React.CSSProperties
              }
              onClick={() => onSelectBot(bot.slug)}
              title={`${bot.name} · ${stateMeta.label}`}
            >
              {isActive && (
                <span
                  className="fb-active-bar"
                  style={{ background: readable.activeBar }}
                />
              )}

              <BotAvatar bot={bot} size={36} showStatusDot />

              <span className="fb-bot-row-meta">
                <span className="fb-bot-row-name-line">
                  <strong className="fb-bot-row-name">{bot.name}</strong>
                  {isPinned && (
                    <Pin
                      size={10}
                      className="fb-bot-pin-icon"
                      aria-label="Fijado arriba"
                    />
                  )}
                </span>
                {isBusy && (
                  <span
                    className="fb-bot-row-sub busy"
                    style={{ color: readable.activeBar }}
                  >
                    {bot.status.currentTask || stateMeta.label}
                  </span>
                )}
              </span>
            </button>
            {(onTogglePinBot || onEditBot || onDeleteBot) && (
              <button
                type="button"
                className="fb-row-more-btn"
                aria-label={`Opciones de ${bot.name}`}
                title="Opciones"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => openMenu(e, 'bot', bot.slug, !bot.isBase)}
              >
                <MoreHorizontal size={15} />
              </button>
            )}
            </div>
          );
        })}
      </nav>

      {/* Equipos dinámicos + botón compacto "+" */}
      <div className="fb-sidebar-divider" />
      <div className="fb-sidebar-section-head">
        <div className="fb-sidebar-section-left">
          <span>Equipos</span>
          <span className="fb-sidebar-badge">{teams.length}</span>
        </div>
        <button
          type="button"
          className="fb-section-add-btn"
          onClick={onOpenCreateTeam}
          title="Crear equipo"
          aria-label="Crear equipo"
        >
          <Plus size={14} strokeWidth={2.4} />
        </button>
      </div>

      <div className="fb-sidebar-modes fb-teams-scroll">
        {teams.length === 0 ? (
          <p
            style={{
              margin: '6px 10px',
              fontSize: '11.5px',
              lineHeight: 1.45,
              opacity: 0.62,
            }}
          >
            Sin equipos aún. Creá otro Kubi y unilos con +.
          </p>
        ) : (
          teams.map((team) => {
          const members = team.memberSlugs
            .map((slug) => bots.find((b) => b.slug === slug))
            .filter((b): b is BotInfo => Boolean(b));
          const isActive =
            viewMode === 'chat' && chatMode === 'team' && selectedTeamId === team.id;
          const teamReadable = getReadableAccentColor(
            members[0]?.status.color ?? '#10B981',
            theme
          );
          const accentColor = teamReadable.activeBar;

          return (
            <div
              key={team.id}
              className={`fb-row-wrap ${menu?.kind === 'team' && menu.id === team.id ? 'menu-open' : ''}`}
            >
            <button
              type="button"
              className={`fb-mode-btn team ${isActive ? 'active' : ''}`}
              style={
                {
                  '--row-accent': teamReadable.activeBar,
                  '--row-tint': teamReadable.rowTint,
                  '--row-border': teamReadable.rowBorder,
                } as React.CSSProperties
              }
              onClick={() => onSelectTeam(team.id)}
              title={`${team.name} · ${members.map((m) => m.name).join(', ')}`}
            >
              {isActive && (
                <span className="fb-active-bar" style={{ background: accentColor }} />
              )}
              <TeamBotAvatar members={members} size={32} />
              <span className="fb-bot-row-meta">
                <strong className="fb-bot-row-name">{team.name}</strong>
                <span className="fb-bot-row-sub">
                  {`${team.memberSlugs.length} Kubis en equipo`}
                </span>
              </span>
            </button>
            {(onEditTeam || onDeleteTeam) && (
              <button
                type="button"
                className="fb-row-more-btn"
                aria-label={`Opciones de ${team.name}`}
                title="Opciones"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => openMenu(e, 'team', team.id, !team.isDefault)}
              >
                <MoreHorizontal size={15} />
              </button>
            )}
            </div>
          );
        })
        )}
      </div>

      {/* Pie fijo: Ajustes (API Key / Conectores) + Interruptor Modo Claro / Oscuro */}
      <div className="fb-sidebar-footer">
        <div className="fb-footer-row">
          <button
            type="button"
            className={`fb-apikey-card ${apiKeyConfigured ? 'ok' : 'missing'}`}
            onClick={onOpenApiKey}
            title={
              apiKeyConfigured
                ? 'Ajustes · API Key activa y Conectores'
                : 'Configurar GEMINI_API_KEY y Conectores'
            }
          >
            <span className="fb-apikey-icon">
              <KeyRound size={14} />
            </span>
            <span className="fb-apikey-meta">
              <span className="fb-apikey-row">
                <strong>Ajustes</strong>
                <span className={`fb-apikey-pill ${apiKeyConfigured ? 'ok' : 'warn'}`}>
                  {apiKeyConfigured ? 'Activa' : 'API Key'}
                </span>
              </span>
              <span className="fb-apikey-model">
                {geminiModel ? formatModelDisplayName(geminiModel) : 'Gemini 3.5 Flash-Lite'}
              </span>
            </span>
          </button>

          {onOpenConnectors && (
            <button
              type="button"
              className="fb-theme-toggle-btn"
              onClick={onOpenConnectors}
              title="Ajustes → Conectores y Permisos (Canva, Google, Notion, MCP)"
              aria-label="Abrir Conectores y Permisos"
            >
              <Blocks size={15} />
            </button>
          )}

          <button
            type="button"
            className="fb-theme-toggle-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Cambiar a Modo Claro (Blanco Estudio)' : 'Cambiar a Modo Oscuro (Obsidiana)'}
            aria-label={theme === 'dark' ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </div>

      {menu && (
        <div
          className="fb-row-menu"
          role="menu"
          style={{ top: menu.top, left: menu.left }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {menu.kind === 'bot' && onTogglePinBot && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const m = menu;
                setMenu(null);
                onTogglePinBot(m.id);
              }}
            >
              {pinnedSlugs.includes(menu.id) ? (
                <>
                  <PinOff size={13} />
                  <span>Desfijar</span>
                </>
              ) : (
                <>
                  <Pin size={13} />
                  <span>Fijar arriba</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const m = menu;
              setMenu(null);
              if (m.kind === 'bot') onEditBot?.(m.id);
              else onEditTeam?.(m.id);
            }}
          >
            <Pencil size={13} />
            <span>Editar</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger"
            disabled={!menu.canDelete}
            title={
              menu.canDelete
                ? undefined
                : menu.kind === 'bot'
                  ? 'Los bots base del template no se pueden eliminar'
                  : 'El equipo base no se puede eliminar'
            }
            onClick={() => {
              const m = menu;
              setMenu(null);
              if (m.kind === 'bot') onDeleteBot?.(m.id);
              else onDeleteTeam?.(m.id);
            }}
          >
            <Trash2 size={13} />
            <span>Eliminar</span>
          </button>
        </div>
      )}
    </aside>
  );
}
