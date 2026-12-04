import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowUp,
  Trash2,
  FileSpreadsheet,
  FileText,
  Download,
  FolderOpen,
  Brain,
  Wrench,
  KeyRound,
  Loader2,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import {
  STATE_META,
  type BotInfo,
  type ChatAttachment,
  type ChatMessage,
  type ReadyFile,
  type TeamConfig,
} from '../types';
import { buildGeminiHeaders, formatModelDisplayName } from '../utils/geminiStorage';
import { BotAvatar } from './BotAvatar';
import { HeaderBotStage3D } from './HeaderBotStage3D';
import { MarkdownText } from './MarkdownText';
import type { DrawerTab } from './WorkspaceDrawer';

interface ChatPanelProps {
  mode: 'direct' | 'team';
  bot: BotInfo | null;
  activeTeam?: TeamConfig | null;
  allBots: BotInfo[];
  readyFiles?: ReadyFile[];
  filesCount?: number;
  activeDrawerTab?: DrawerTab | null;
  sidebarOpen?: boolean;
  apiKeyConfigured: boolean;
  onToggleSidebar?: () => void;
  onOpenFiles?: () => void;
  onOpenMemory?: () => void;
  onOpenApiKey: () => void;
  onOpenFolder: (relativePath: string) => void;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) {
    return { r: 56, g: 189, b: 248 };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

/**
 * Calcula texto de alto contraste (#071019 o #FFFFFF) según luminancia relativa del color del bot.
 */
export function contrastTextForHex(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.38 ? '#071019' : '#FFFFFF';
}

function compactRolePill(role: string): string {
  const clean = role
    .replace(/^Sos\s+[^,.—–-]+[,—–-]\s*/i, '')
    .replace(/^Sos\s+/i, '')
    .replace(/^especialista\s+dedicado\s+a:\s*/i, '')
    .split(/[.;]/)[0]
    ?.trim();
  if (!clean) return 'Especialista';
  return clean.length > 40 ? `${clean.slice(0, 38)}…` : clean;
}

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function resolveMessageDownloads(
  msg: ChatMessage,
  allBots: BotInfo[],
  readyFiles: ReadyFile[]
): ChatAttachment[] {
  const merged = new Map<string, ChatAttachment>();

  if (msg.attachments) {
    for (const att of msg.attachments) {
      merged.set(att.downloadUrl, att);
    }
  }

  if (msg.role !== 'assistant' || !msg.text) {
    return Array.from(merged.values());
  }

  const fileMatches = msg.text.match(/[A-Za-z0-9_ÁÉÍÓÚáéíóúñÑ.-]+\.(?:xlsx|md|csv|pdf)\b/gi);
  if (!fileMatches) return Array.from(merged.values());

  for (const rawName of fileMatches) {
    const cleanName = rawName.replace(/^[`"'(]+|[`"'),.;:]+$/g, '');
    if (cleanName.toLowerCase() === 'memoria.md' || cleanName.toLowerCase() === 'agents.md') {
      continue;
    }

    const readyHit = readyFiles.find(
      (rf) =>
        rf.fileName.toLowerCase() === cleanName.toLowerCase() &&
        (!msg.botSlug || rf.botSlug === msg.botSlug || rf.botSlug === 'raul' || rf.botSlug === 'jose')
    );

    if (readyHit) {
      const url = `/api/files/${encodeURIComponent(readyHit.botSlug)}/${encodeURIComponent(
        readyHit.fileName
      )}`;
      if (!merged.has(url)) {
        merged.set(url, {
          botSlug: readyHit.botSlug,
          fileName: readyHit.fileName,
          downloadUrl: url,
          relativePath: readyHit.relativePath,
          summary: readyHit.summary,
        });
      }
      continue;
    }

    for (const b of allBots) {
      const wfHit = b.workspaceFiles.find(
        (wf) => wf.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (wfHit) {
        const url = `/api/files/${encodeURIComponent(b.slug)}/${encodeURIComponent(wfHit.name)}`;
        if (!merged.has(url)) {
          merged.set(url, {
            botSlug: b.slug,
            fileName: wfHit.name,
            downloadUrl: url,
            relativePath: `bots/${b.slug}/workspace/${wfHit.name}`,
          });
        }
        break;
      }
    }
  }

  return Array.from(merged.values());
}

function ToolChipsCollapsible({ tools }: { tools: string[] }) {
  const [open, setOpen] = useState(false);

  if (tools.length === 1) {
    return (
      <div className="fb-tools-row">
        <span className="fb-tool-chip">
          <Wrench size={10} />
          <span>{tools[0]}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="fb-tools-collapsible">
      <button
        type="button"
        className="fb-tools-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        <Wrench size={11} />
        <span>
          {tools.length} herramientas ejecutadas
          {!open ? ` · ${tools[0]}` : ''}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {open && (
        <div className="fb-tools-row">
          {tools.map((tool, i) => (
            <span key={`${tool}-${i}`} className="fb-tool-chip">
              <Wrench size={10} />
              <span>{tool}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  mode,
  bot,
  activeTeam,
  allBots,
  readyFiles = [],
  filesCount = 0,
  activeDrawerTab = null,
  sidebarOpen = true,
  apiKeyConfigured,
  onToggleSidebar,
  onOpenFiles,
  onOpenMemory,
  onOpenApiKey,
  onOpenFolder,
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const clearWrapRef = useRef<HTMLDivElement | null>(null);

  const teamMembers = useMemo<BotInfo[]>(() => {
    const slugs = activeTeam?.memberSlugs?.length ? activeTeam.memberSlugs : ['raul', 'jose'];
    return slugs
      .map((s) => allBots.find((b) => b.slug === s))
      .filter((b): b is BotInfo => Boolean(b));
  }, [activeTeam, allBots]);

  const effectiveTeamId = activeTeam?.id ?? 'raul-jose';
  const effectiveTeamName =
    activeTeam?.name ?? (teamMembers.map((m) => m.name).join(' + ') || 'Raúl + José');

  const historyQuery =
    mode === 'team'
      ? `teamId=${encodeURIComponent(effectiveTeamId)}`
      : bot
        ? `bot=${encodeURIComponent(bot.slug)}`
        : '';

  const themeAccent =
    mode === 'team'
      ? teamMembers[0]?.status.color ?? '#10B981'
      : bot?.status.color ?? '#38BDF8';

  const themeStyle = useMemo<CSSProperties>(() => {
    const { r, g, b } = hexToRgb(themeAccent);
    const contrast = contrastTextForHex(themeAccent);
    return {
      '--bot-accent': themeAccent,
      '--bot-accent-rgb': `${r}, ${g}, ${b}`,
      '--bot-accent-ambient': `rgba(${r}, ${g}, ${b}, 0.085)`,
      '--bot-accent-soft': `rgba(${r}, ${g}, ${b}, 0.12)`,
      '--bot-accent-mid': `rgba(${r}, ${g}, ${b}, 0.22)`,
      '--bot-accent-border': `rgba(${r}, ${g}, ${b}, 0.36)`,
      '--bot-accent-glow': `rgba(${r}, ${g}, ${b}, 0.26)`,
      '--bot-user-text': contrast,
    } as CSSProperties;
  }, [themeAccent]);

  useEffect(() => {
    setConfirmClearOpen(false);
    if (!historyQuery) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setError(null);
    fetch(`/api/chat/history?${historyQuery}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { messages?: ChatMessage[] }) => {
        if (!cancelled) setMessages(Array.isArray(data.messages) ? data.messages : []);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [historyQuery]);

  useEffect(() => {
    if (!confirmClearOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (clearWrapRef.current && !clearWrapRef.current.contains(ev.target as Node)) {
        setConfirmClearOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setConfirmClearOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [confirmClearOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 26), 156)}px`;
  }, [input]);

  const handleClear = async () => {
    if (clearing) return;
    const endpoint =
      mode === 'team'
        ? `/api/team-chat/${encodeURIComponent(effectiveTeamId)}`
        : bot
          ? `/api/chat/${encodeURIComponent(bot.slug)}`
          : '';
    if (!endpoint) return;

    setClearing(true);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: 'DELETE', cache: 'no-store' });
      if (!res.ok) {
        throw new Error('No se pudo borrar el historial de conversación.');
      }
      setMessages([]);
      setConfirmClearOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al borrar el chat.');
    } finally {
      setClearing(false);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;
    if (mode === 'direct' && !bot) return;

    setError(null);
    setSending(true);
    if (!overrideText) setInput('');

    const optimisticUser: ChatMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      if (mode === 'team') {
        const res = await fetch('/api/team-chat', {
          method: 'POST',
          headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            teamId: effectiveTeamId,
            message: text,
          }),
        });
        const data = (await res.json()) as {
          messages?: ChatMessage[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Error en el chat de equipo.');
        if (Array.isArray(data.messages)) {
          setMessages((prev) => [...prev, ...data.messages!]);
        }
      } else if (bot) {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            botSlug: bot.slug,
            message: text,
            history: messages.slice(-12),
          }),
        });
        const data = (await res.json()) as {
          message?: ChatMessage;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Error enviando mensaje.');
        if (data.message) {
          setMessages((prev) => [...prev, data.message!]);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado en el chat.');
    } finally {
      setSending(false);
    }
  };

  const activeBusyMember = useMemo(
    () =>
      teamMembers.find(
        (m) => m.status.state === 'working' || m.status.state === 'thinking'
      ) ?? null,
    [teamMembers]
  );

  const headerBotForState = useMemo<BotInfo | null>(
    () =>
      bot && sending
        ? {
            ...bot,
            status: {
              ...bot.status,
              state: bot.status.state === 'idle' ? 'thinking' : bot.status.state,
            },
          }
        : bot,
    [bot, sending]
  );

  const headerStageBots = useMemo<BotInfo[]>(() => {
    if (mode === 'team') return teamMembers;
    return headerBotForState ? [headerBotForState] : [];
  }, [mode, teamMembers, headerBotForState]);

  const liveWorkingText = (() => {
    if (!sending) return '';
    if (mode === 'team') {
      if (activeBusyMember) {
        return `${activeBusyMember.name}: ${activeBusyMember.status.currentTask}`;
      }
      return `${effectiveTeamName} están coordinando en vivo...`;
    }
    if (bot) {
      return `${bot.name}: ${bot.status.currentTask}`;
    }
    return 'Procesando...';
  })();

  if (mode === 'direct' && !bot) {
    return (
      <div className="chat-empty-panel">
        <p>Seleccioná un especialista en la barra lateral izquierda para conversar.</p>
      </div>
    );
  }

  const directStateMeta = bot ? STATE_META[bot.status.state] : STATE_META.idle;
  const isBusyNow =
    sending ||
    (mode === 'direct'
      ? bot?.status.state === 'thinking' || bot?.status.state === 'working'
      : Boolean(activeBusyMember));

  const statusDotColor =
    mode === 'team'
      ? isBusyNow
        ? '#38BDF8'
        : '#10B981'
      : isBusyNow
        ? themeAccent
        : directStateMeta.dot;

  const rolePillText =
    mode === 'team'
      ? effectiveTeamId === 'raul-jose'
        ? 'Excel → Inversión 2027'
        : activeTeam?.routingRule
          ? compactRolePill(activeTeam.routingRule)
          : `${teamMembers.length} bots colaborando`
      : compactRolePill(bot?.role ?? '');

  return (
    <div className="fb-chat-protagonist" style={themeStyle}>
      {/* Cabecera Cristalizada Translúcida (3 columnas: Toggle Sidebar | Muñeco 3D entero + rol | Acciones) */}
      <header className="fb-chat-header kubo-glass-header">
        <div className="kubo-header-grid">
          {/* Izquierda: Botón minimalista para ocultar / mostrar la sidebar */}
          <div className="kubo-header-left">
            {onToggleSidebar && (
              <button
                type="button"
                className="fb-header-icon-btn kubo-sidebar-toggle-btn"
                onClick={onToggleSidebar}
                title={sidebarOpen ? 'Ocultar panel lateral' : 'Mostrar panel lateral'}
                aria-label={sidebarOpen ? 'Ocultar panel lateral' : 'Mostrar panel lateral'}
                aria-expanded={sidebarOpen}
              >
                {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
              </button>
            )}
          </div>

          {/* Centro: Muñeco 3D de cuerpo entero en movimiento (sin recorte circular) + burbujita de rol */}
          <div className="kubo-header-center">
            <HeaderBotStage3D
              bots={headerStageBots}
              isTeam={mode === 'team'}
              isBusy={isBusyNow}
            />
            <span
              className="kubo-role-pill"
              title={mode === 'team' ? activeTeam?.routingRule : bot?.role}
            >
              {isBusyNow && (
                <span
                  className="state-dot pulse-live"
                  style={{ background: statusDotColor }}
                />
              )}
              <span>{rolePillText}</span>
            </span>
          </div>

          {/* Derecha: Botones compactos Archivos, Memoria y Borrar conversación con confirmación */}
          <div className="fb-chat-header-actions kubo-header-right">
            {onOpenFiles && (
              <button
                type="button"
                className={`fb-header-btn kubo-compact-btn ${
                  activeDrawerTab === 'files' ? 'active' : ''
                }`}
                onClick={onOpenFiles}
                title="Ver y descargar archivos generados"
              >
                <FolderOpen size={13} />
                <span>Archivos</span>
                {filesCount > 0 && <span className="kubo-btn-count">{filesCount}</span>}
              </button>
            )}

            {onOpenMemory && (
              <button
                type="button"
                className={`fb-header-btn kubo-compact-btn ${
                  activeDrawerTab === 'memory' ? 'active' : ''
                }`}
                onClick={onOpenMemory}
                title="Inspeccionar o editar memoria.md"
              >
                <Brain size={13} />
                <span>Memoria</span>
              </button>
            )}

            <div className="kubo-clear-wrap" ref={clearWrapRef}>
              <button
                type="button"
                className={`fb-header-icon-btn kubo-compact-icon-btn ${
                  confirmClearOpen ? 'active-danger' : ''
                }`}
                onClick={() => setConfirmClearOpen((prev) => !prev)}
                disabled={messages.length === 0 || sending || clearing}
                title="Borrar conversación"
                aria-label="Borrar conversación"
                aria-expanded={confirmClearOpen}
              >
                <Trash2 size={13} />
              </button>

              {confirmClearOpen && (
                <div
                  className="kubo-clear-popover"
                  role="dialog"
                  aria-label="Confirmar borrado de chat"
                >
                  <span className="kubo-clear-popover-text">¿Borrar este chat?</span>
                  <div className="kubo-clear-popover-actions">
                    <button
                      type="button"
                      className="kubo-clear-cancel-btn"
                      onClick={() => setConfirmClearOpen(false)}
                      disabled={clearing}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="kubo-clear-confirm-btn"
                      onClick={() => void handleClear()}
                      disabled={clearing}
                    >
                      {clearing ? 'Borrando...' : 'Borrar'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Área de mensajes con scroll que pasa por detrás de la cabecera cristalizada */}
      <div className="fb-messages-viewport kubo-messages-viewport">
        {!apiKeyConfigured && (
          <div className="fb-api-banner kubo-api-banner">
            <div className="fb-api-banner-inner">
              <span>Configurá tu `GEMINI_API_KEY` para conversar en vivo.</span>
              <button type="button" className="mini-cta" onClick={onOpenApiKey}>
                <KeyRound size={12} />
                Configurar API Key
              </button>
            </div>
          </div>
        )}

        <div className="fb-messages-container">
          {messages.length === 0 ? (
            <div className="kubo-empty-canvas">
              <p className="kubo-empty-whisper">
                {mode === 'team'
                  ? `Escribile al equipo ${effectiveTeamName} para empezar`
                  : `Escribile a ${bot?.name ?? 'tu bot'} para empezar`}
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const speakerBot = msg.botSlug
                ? allBots.find((b) => b.slug === msg.botSlug) ?? null
                : mode === 'direct'
                  ? bot
                  : null;
              const downloads = resolveMessageDownloads(msg, allBots, readyFiles);

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="fb-msg-row user">
                    <div className="fb-user-bubble">
                      <div className="bubble-text">{msg.text}</div>
                    </div>
                  </div>
                );
              }

              return (
                <article key={msg.id} className="fb-msg-row assistant">
                  <div className="fb-assistant-card">
                    <header className="fb-assistant-meta">
                      <BotAvatar
                        bot={speakerBot}
                        slug={msg.botSlug ?? bot?.slug ?? 'bot'}
                        name={msg.botName ?? speakerBot?.name ?? 'Bot'}
                        color={speakerBot?.status.color ?? themeAccent}
                        size={28}
                      />
                      <strong className="fb-assistant-name">
                        {msg.botName ?? speakerBot?.name ?? 'Bot'}
                      </strong>
                      {msg.modelUsed && (
                        <span
                          className="fb-model-pill"
                          title={`Modelo utilizado: ${msg.modelUsed}`}
                        >
                          {formatModelDisplayName(msg.modelUsed)}
                        </span>
                      )}
                      <span className="fb-msg-time">{formatMsgTime(msg.timestamp)}</span>
                    </header>

                    <div className="fb-assistant-body">
                      <MarkdownText
                        text={msg.text}
                        suppressFileLinks={downloads.length > 0}
                      />

                      {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                        <ToolChipsCollapsible tools={msg.toolsUsed} />
                      )}

                      {downloads.length > 0 && (
                        <div className="fb-attachments-list">
                          {downloads.map((att) => {
                            const ext = att.fileName.includes('.')
                              ? att.fileName.split('.').pop()!.toUpperCase()
                              : 'FILE';
                            const isSpreadsheet = ext === 'XLSX' || ext === 'CSV';

                            return (
                              <div key={att.downloadUrl} className="fb-attachment-card">
                                <div className="fb-attachment-left">
                                  <span
                                    className={`fb-attachment-badge ${
                                      isSpreadsheet ? 'sheet' : 'doc'
                                    }`}
                                  >
                                    {isSpreadsheet ? (
                                      <FileSpreadsheet size={16} />
                                    ) : (
                                      <FileText size={16} />
                                    )}
                                  </span>
                                  <div className="fb-attachment-texts">
                                    <strong>{att.fileName}</strong>
                                    <span>
                                      {att.summary
                                        ? att.summary
                                        : `Entregable ${ext} listo para descargar`}
                                    </span>
                                  </div>
                                </div>

                                <div className="fb-attachment-actions">
                                  <a
                                    href={att.downloadUrl}
                                    download={att.fileName}
                                    className="fb-download-btn"
                                  >
                                    <Download size={13} />
                                    <span>Descargar</span>
                                  </a>
                                  <button
                                    type="button"
                                    className="fb-folder-btn"
                                    onClick={() => onOpenFolder(att.relativePath)}
                                    title="Mostrar en el Explorador de archivos"
                                    aria-label="Abrir carpeta contenedora"
                                  >
                                    <FolderOpen size={14} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}

          {sending && (
            <div className="fb-typing-row">
              <BotAvatar
                bot={
                  mode === 'direct'
                    ? headerBotForState
                    : activeBusyMember ?? teamMembers[0] ?? null
                }
                size={26}
              />
              <div className="fb-typing-pill">
                <Loader2 size={13} className="spin" />
                <span>{liveWorkingText}</span>
              </div>
            </div>
          )}

          {error && <div className="chat-error-box">{error}</div>}
          <div ref={endRef} />
        </div>
      </div>

      {/* Composer flotante elegante */}
      <div className="fb-composer-dock">
        <form
          className="fb-composer-box"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              mode === 'team'
                ? `Escribile a ${effectiveTeamName}...`
                : `Escribile a ${bot?.name ?? 'tu bot'}...`
            }
            disabled={sending}
          />
          <button
            type="submit"
            className="fb-send-btn"
            disabled={sending || !input.trim()}
            aria-label="Enviar mensaje"
            title="Enviar (Enter)"
          >
            <ArrowUp size={17} strokeWidth={2.4} />
          </button>
        </form>
        <div className="fb-composer-hint">
          <span>Enter para enviar · Shift+Enter para nueva línea</span>
        </div>
      </div>
    </div>
  );
}
