import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Send,
  Trash2,
  FileSpreadsheet,
  Download,
  FolderOpen,
  Wrench,
  KeyRound,
  Users,
  Brain,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { STATE_META, type BotInfo, type ChatMessage } from '../types';
import { buildGeminiHeaders, formatModelDisplayName } from '../utils/geminiStorage';
import { MarkdownText } from './MarkdownText';

interface ChatPanelProps {
  mode: 'direct' | 'team';
  bot: BotInfo | null;
  allBots: BotInfo[];
  apiKeyConfigured: boolean;
  onOpenApiKey: () => void;
  onInspectMemory: (slug: string) => void;
  onOpenFolder: (relativePath: string) => void;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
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
function contrastTextForHex(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.38 ? '#071019' : '#FFFFFF';
}

function shortRoleLabel(role: string): string {
  const clean = role
    .replace(/^Sos\s+[^,.—–-]+[,—–-]\s*/i, '')
    .replace(/^Sos\s+/i, '')
    .split(/[.;]/)[0]
    ?.trim();
  if (!clean) return 'Bot especializado';
  return clean.length > 58 ? `${clean.slice(0, 56)}…` : clean;
}

function quickPromptsFor(mode: 'direct' | 'team', bot?: BotInfo | null): string[] {
  if (mode === 'team') {
    return [
      'Mi sueldo es $2.500.000. Gastos: alquiler $680.000 (fijo), servicios $145.000 (fijo), súper $320.000 (variable), salidas $150.000 (variable). @Raul armá el Excel y @Jose decime en qué invertir lo que sobra rumbo a 2027.',
      '@Jose leé el último balance de Raúl y armame 3 carteras para cubrirme en 2027.',
    ];
  }
  if (bot?.slug === 'raul') {
    return [
      'Armame el Excel de este mes: sueldo $2.500.000, alquiler $680.000 fijo, servicios $145.000 fijo, súper $320.000 variable.',
      '¿Qué archivos tengo generados en tu workspace?',
    ];
  }
  if (bot?.slug === 'jose') {
    return [
      'Leé el último balance de Raúl y decime en qué invertir el sobrante en Argentina rumbo a 2027.',
      'Armame una cartera Moderada con cobertura cambiaria 2027 y guardá el informe.',
    ];
  }
  return [
    `Hola ${bot?.name ?? ''}, contame brevemente cómo me podés ayudar con tu especialidad.`,
    'Armame una propuesta inicial concreta paso a paso.',
  ];
}

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel({
  mode,
  bot,
  allBots,
  apiKeyConfigured,
  onOpenApiKey,
  onInspectMemory,
  onOpenFolder,
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const historyQuery =
    mode === 'team' ? 'mode=team' : bot ? `bot=${encodeURIComponent(bot.slug)}` : '';

  const themeAccent = mode === 'team' ? '#10B981' : bot?.status.color ?? '#38BDF8';
  const themeStyle = useMemo<CSSProperties>(() => {
    const { r, g, b } = hexToRgb(themeAccent);
    const contrast = contrastTextForHex(themeAccent);
    return {
      '--bot-accent': themeAccent,
      '--bot-accent-rgb': `${r}, ${g}, ${b}`,
      '--bot-accent-soft': `rgba(${r}, ${g}, ${b}, 0.12)`,
      '--bot-accent-mid': `rgba(${r}, ${g}, ${b}, 0.24)`,
      '--bot-accent-border': `rgba(${r}, ${g}, ${b}, 0.42)`,
      '--bot-accent-glow': `rgba(${r}, ${g}, ${b}, 0.28)`,
      '--bot-user-text': contrast,
    } as CSSProperties;
  }, [themeAccent]);

  useEffect(() => {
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
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleClear = async () => {
    if (!historyQuery) return;
    await fetch(`/api/chat/history?${historyQuery}`, { method: 'DELETE' });
    setMessages([]);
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
        const res = await fetch('/api/chat/team', {
          method: 'POST',
          headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ message: text }),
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

  const raulBot = allBots.find((b) => b.slug === 'raul');
  const joseBot = allBots.find((b) => b.slug === 'jose');

  const liveWorkingText = (() => {
    if (!sending) return '';
    if (mode === 'team') {
      if (raulBot && (raulBot.status.state === 'working' || raulBot.status.state === 'thinking')) {
        return `Raúl: ${raulBot.status.currentTask}`;
      }
      if (joseBot && (joseBot.status.state === 'working' || joseBot.status.state === 'thinking')) {
        return `José: ${joseBot.status.currentTask}`;
      }
      return 'Raúl y José están coordinando en vivo...';
    }
    if (bot) {
      return `${bot.name}: ${bot.status.currentTask}`;
    }
    return 'Procesando...';
  })();

  if (mode === 'direct' && !bot) {
    return (
      <div className="chat-empty-panel">
        <p>Hacé clic en cualquier personaje 3D del escenario para abrir el chat directo.</p>
      </div>
    );
  }

  const quickPrompts = quickPromptsFor(mode, bot);
  const directStateMeta = bot ? STATE_META[bot.status.state] : STATE_META.idle;
  const liveStatusLabel =
    sending && mode === 'direct'
      ? bot?.status.state === 'working'
        ? 'Armando archivo...'
        : 'Pensando...'
      : directStateMeta.label;

  return (
    <div className={`chat-panel themed-chat ${mode === 'team' ? 'team-mode' : ''}`} style={themeStyle}>
      <header className="chat-header-centered">
        <div className="chat-header-corner-actions">
          {mode === 'direct' && bot && (
            <button
              type="button"
              className="mini-btn"
              onClick={() => onInspectMemory(bot.slug)}
              title="Inspeccionar memoria.md"
            >
              <Brain size={14} />
            </button>
          )}
          <button
            type="button"
            className="mini-btn"
            onClick={() => void handleClear()}
            title="Limpiar historial de chat"
          >
            <Trash2 size={14} />
          </button>
        </div>

        {mode === 'team' ? (
          <div className="chat-centered-identity">
            <div className="team-avatar-stack large">
              <span className="team-dot" style={{ background: '#10B981' }} />
              <span className="team-dot" style={{ background: '#F59E0B' }} />
            </div>
            <h3>Equipo · Raúl + José</h3>
            <span className="chat-centered-role">
              Excel de gastos en vivo → Estrategia de inversión 2027
            </span>
            <span className="chat-live-pill">
              <span className="state-dot" style={{ background: sending ? '#38BDF8' : '#10B981' }} />
              {sending ? 'Coordinando en vivo...' : 'Equipo listo'}
            </span>
          </div>
        ) : (
          bot && (
            <div className="chat-centered-identity">
              {bot.avatarUrl ? (
                <div className="chat-avatar-ring">
                  <img src={bot.avatarUrl} alt={bot.name} className="chat-hero-avatar" />
                </div>
              ) : (
                <div className="chat-avatar-ring">
                  <span className="chat-hero-orb">{bot.name.slice(0, 1).toUpperCase()}</span>
                </div>
              )}
              <h3>{bot.name}</h3>
              <span className="chat-centered-role">{shortRoleLabel(bot.role)}</span>
              <span
                className="chat-live-pill"
                style={{
                  background: sending ? 'var(--bot-accent-soft)' : directStateMeta.badgeBg,
                  color: sending ? '#f8fafc' : directStateMeta.badgeText,
                  borderColor: sending ? 'var(--bot-accent-border)' : 'transparent',
                }}
              >
                <span
                  className={`state-dot ${sending ? 'pulse-live' : ''}`}
                  style={{ background: sending ? themeAccent : directStateMeta.dot }}
                />
                {liveStatusLabel}
              </span>
            </div>
          )
        )}
      </header>

      {!apiKeyConfigured && (
        <div className="api-warning-bar">
          <span>Falta `GEMINI_API_KEY` para chatear en vivo.</span>
          <button type="button" className="mini-cta" onClick={onOpenApiKey}>
            <KeyRound size={12} />
            Configurar
          </button>
        </div>
      )}

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-welcome">
            <div className="welcome-badge themed">
              {mode === 'team' ? <Users size={14} /> : <Sparkles size={14} />}
              <span>
                {mode === 'team'
                  ? 'Escribí una orden para @Raul y @Jose'
                  : `Empezá a conversar con ${bot?.name}`}
              </span>
            </div>
            <div className="quick-prompts">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="quick-prompt-btn"
                  onClick={() => void handleSend(prompt)}
                  disabled={sending}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const speakerBot = msg.botSlug
              ? allBots.find((b) => b.slug === msg.botSlug)
              : undefined;
            const accent = speakerBot?.status.color ?? themeAccent;

            return (
              <div
                key={msg.id}
                className={`chat-bubble-row ${msg.role === 'user' ? 'user' : 'assistant'}`}
              >
                <div
                  className={`chat-bubble ${msg.role}`}
                  style={
                    msg.role === 'assistant'
                      ? { borderColor: `${accent}38` }
                      : undefined
                  }
                >
                  {msg.role === 'assistant' && (
                    <div className="bubble-meta">
                      <span className="bubble-dot" style={{ background: accent }} />
                      <strong>{msg.botName ?? speakerBot?.name ?? 'Bot'}</strong>
                      {msg.modelUsed && (
                        <span className="bubble-model-badge" title={`Modelo: ${msg.modelUsed}`}>
                          {formatModelDisplayName(msg.modelUsed)}
                        </span>
                      )}
                      <span className="bubble-time">{formatMsgTime(msg.timestamp)}</span>
                    </div>
                  )}

                  {msg.role === 'assistant' ? (
                    <MarkdownText text={msg.text} />
                  ) : (
                    <div className="bubble-text">{msg.text}</div>
                  )}

                  {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                    <div className="bubble-tools">
                      {msg.toolsUsed.map((tool, i) => (
                        <span key={`${tool}-${i}`} className="tool-tag">
                          <Wrench size={10} />
                          {tool}
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="bubble-attachments">
                      {msg.attachments.map((att) => (
                        <div key={att.downloadUrl} className="attachment-card">
                          <div className="attachment-info">
                            <FileSpreadsheet size={16} color="#34D399" />
                            <div>
                              <strong>{att.fileName}</strong>
                              {att.summary && <span>{att.summary}</span>}
                            </div>
                          </div>
                          <div className="attachment-actions">
                            <a
                              href={att.downloadUrl}
                              download={att.fileName}
                              className="attach-btn primary"
                            >
                              <Download size={12} />
                              Descargar
                            </a>
                            <button
                              type="button"
                              className="attach-btn"
                              onClick={() => onOpenFolder(att.relativePath)}
                              title="Abrir carpeta en el Explorador"
                            >
                              <FolderOpen size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="chat-typing themed">
            <Loader2 size={14} className="spin" />
            <span>{liveWorkingText}</span>
          </div>
        )}

        {error && <div className="chat-error-box">{error}</div>}
        <div ref={endRef} />
      </div>

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            mode === 'team'
              ? 'Escribí para @Raul y @Jose (ej. sueldo y gastos del mes)...'
              : `Escribile a ${bot?.name ?? 'tu bot'}...`
          }
          disabled={sending}
        />
        <button type="submit" className="send-btn themed" disabled={sending || !input.trim()}>
          <Send size={15} />
        </button>
      </form>
    </div>
  );
}
