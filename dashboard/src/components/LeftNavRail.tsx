import {
  Plus,
  Orbit,
  MessageSquare,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import { STATE_META, type BotInfo, type TeamConfig } from '../types';
import { getReadableAccentColor } from '../utils/colorContrast';
import { formatModelDisplayName } from '../utils/geminiStorage';
import { BotAvatar, TeamBotAvatar } from './BotAvatar';

export type MainViewMode = 'chat' | 'swarm';
export type ChatMode = 'direct' | 'team';

interface LeftNavRailProps {
  bots: BotInfo[];
  teams: TeamConfig[];
  selectedSlug: string | null;
  selectedTeamId: string | null;
  chatMode: ChatMode;
  viewMode: MainViewMode;
  collapsed?: boolean;
  apiKeyConfigured: boolean;
  geminiModel?: string;
  connected: boolean;
  onSelectBot: (slug: string) => void;
  onSelectTeam: (teamId: string) => void;
  onToggleSwarm: () => void;
  onOpenCreateBot: () => void;
  onOpenCreateTeam: () => void;
  onOpenApiKey: () => void;
}

export function LeftNavRail({
  bots,
  teams,
  selectedSlug,
  selectedTeamId,
  chatMode,
  viewMode,
  collapsed = false,
  apiKeyConfigured,
  geminiModel,
  connected,
  onSelectBot,
  onSelectTeam,
  onToggleSwarm,
  onOpenCreateBot,
  onOpenCreateTeam,
  onOpenApiKey,
}: LeftNavRailProps) {
  return (
    <aside
      className={`fb-sidebar ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Navegación principal de Kubo"
      aria-hidden={collapsed || undefined}
    >
      {/* Marca Kubo e indicador de conexión */}
      <div className="fb-sidebar-brand">
        <div className="fb-brand-mark">
          <Sparkles size={15} />
        </div>
        <div className="fb-brand-copy">
          <span className="fb-brand-title">Kubo</span>
          <span className="fb-brand-status">
            <span className={`rail-live-dot ${connected ? 'online' : 'offline'}`} />
            {connected ? 'En línea · tiempo real' : 'Reconectando...'}
          </span>
        </div>
      </div>

      {/* Lista principal de Especialistas + botón compacto "+" */}
      <div className="fb-sidebar-section-head">
        <div className="fb-sidebar-section-left">
          <span>Especialistas</span>
          <span className="fb-sidebar-badge">{bots.length}</span>
        </div>
        <button
          type="button"
          className="fb-section-add-btn"
          onClick={onOpenCreateBot}
          title="Crear nuevo bot"
          aria-label="Crear nuevo bot"
        >
          <Plus size={14} strokeWidth={2.4} />
        </button>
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

          const readable = getReadableAccentColor(bot.status.color);

          return (
            <button
              key={bot.slug}
              type="button"
              className={`fb-bot-row ${isActive ? 'active' : ''}`}
              style={
                {
                  '--row-accent': readable.activeBar,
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
                <strong className="fb-bot-row-name">{bot.name}</strong>
                <span className={`fb-bot-row-sub ${isBusy ? 'busy' : ''}`}>
                  {isBusy && bot.status.currentTask
                    ? bot.status.currentTask
                    : stateMeta.label}
                </span>
              </span>
            </button>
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
        {teams.map((team) => {
          const members = team.memberSlugs
            .map((slug) => bots.find((b) => b.slug === slug))
            .filter((b): b is BotInfo => Boolean(b));
          const isActive =
            viewMode === 'chat' && chatMode === 'team' && selectedTeamId === team.id;
          const accentColor = getReadableAccentColor(
            members[0]?.status.color ?? '#10B981'
          ).activeBar;

          return (
            <button
              key={team.id}
              type="button"
              className={`fb-mode-btn team ${isActive ? 'active' : ''}`}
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
                  {team.id === 'raul-jose'
                    ? 'Excel → Inversión 2027'
                    : `${team.memberSlugs.length} bots en equipo`}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Estudio 3D: Tus Bots */}
      <div className="fb-sidebar-divider" />
      <div className="fb-sidebar-modes">
        <button
          type="button"
          className={`fb-mode-btn swarm ${viewMode === 'swarm' ? 'active' : ''}`}
          onClick={onToggleSwarm}
          title={
            viewMode === 'swarm'
              ? 'Volver a la conversación'
              : 'Abrir Tus Bots en estudio 3D'
          }
        >
          {viewMode === 'swarm' && (
            <span className="fb-active-bar" style={{ background: '#A855F7' }} />
          )}
          <span className="fb-swarm-icon">
            {viewMode === 'swarm' ? <MessageSquare size={16} /> : <Orbit size={16} />}
          </span>
          <span className="fb-bot-row-meta">
            <strong className="fb-bot-row-name">
              {viewMode === 'swarm' ? 'Volver al Chat' : 'Tus Bots'}
            </strong>
            <span className="fb-bot-row-sub">
              {viewMode === 'swarm'
                ? 'Vista de conversación'
                : `${bots.length} bots en estudio 3D`}
            </span>
          </span>
        </button>
      </div>

      {/* Pie fijo: Estado de API Key y Modelo */}
      <div className="fb-sidebar-footer">
        <button
          type="button"
          className={`fb-apikey-card ${apiKeyConfigured ? 'ok' : 'missing'}`}
          onClick={onOpenApiKey}
          title={
            apiKeyConfigured
              ? 'API Key conectada · Clic para gestionar clave o modelo'
              : 'Configurar GEMINI_API_KEY'
          }
        >
          <span className="fb-apikey-icon">
            <KeyRound size={14} />
          </span>
          <span className="fb-apikey-meta">
            <span className="fb-apikey-row">
              <strong>API Key</strong>
              <span className={`fb-apikey-pill ${apiKeyConfigured ? 'ok' : 'warn'}`}>
                {apiKeyConfigured ? 'Activa' : 'Configurar'}
              </span>
            </span>
            <span className="fb-apikey-model">
              {geminiModel ? formatModelDisplayName(geminiModel) : 'Gemini 4 Hydrogen'}
            </span>
          </span>
        </button>
      </div>
    </aside>
  );
}
