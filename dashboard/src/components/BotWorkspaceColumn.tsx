import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  FolderOpen,
  Brain,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FileCode2,
  Presentation,
  Save,
  RotateCcw,
  Check,
  Loader2,
} from 'lucide-react';
import { GrokDotsStage } from '../three/GrokDotsStage';
import {
  STATE_META,
  type BotInfo,
  type PipelineEvent,
  type ReadyFile,
} from '../types';
import type { ChatMode } from './LeftNavRail';
import { getFileFormatMeta } from '../utils/fileFormatMeta';

export type WorkspaceTab = 'live3d' | 'files' | 'memory';

interface BotWorkspaceColumnProps {
  mode: ChatMode;
  bot: BotInfo | null;
  allBots: BotInfo[];
  events: PipelineEvent[];
  readyFiles: ReadyFile[];
  onOpenFolder: (relativePath: string) => void;
  onMemorySaved: (slug: string, newContent: string) => void;
}

interface MergedBotFile {
  botSlug: string;
  botName: string;
  fileName: string;
  relativePath: string;
  downloadUrl: string;
  extension: string;
  summary?: string;
  updatedAt: string;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function BotWorkspaceColumn({
  mode,
  bot,
  allBots,
  events,
  readyFiles,
  onOpenFolder,
  onMemorySaved,
}: BotWorkspaceColumnProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('live3d');
  const [teamMemorySlug, setTeamMemorySlug] = useState<'raul' | 'jose'>('raul');

  // Estado de vista previa rápida inline en Archivos
  const [expandedFilePath, setExpandedFilePath] = useState<string | null>(null);
  const [previewCache, setPreviewCache] = useState<Record<string, string>>({});
  const [loadingPreviewPath, setLoadingPreviewPath] = useState<string | null>(null);

  // Estado del editor rápido de memoria.md
  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memorySavedBadge, setMemorySavedBadge] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<GrokDotsStage | null>(null);

  const raulBot = useMemo(() => allBots.find((b) => b.slug === 'raul') ?? null, [allBots]);
  const joseBot = useMemo(() => allBots.find((b) => b.slug === 'jose') ?? null, [allBots]);

  // Bots protagonistas a mostrar en el escenario 3D de la derecha
  const stageBots = useMemo<BotInfo[]>(() => {
    if (mode === 'team') {
      return [raulBot, joseBot].filter((b): b is BotInfo => Boolean(b));
    }
    return bot ? [bot] : [];
  }, [mode, bot, raulBot, joseBot]);

  // Montaje limpio de WebGL únicamente cuando la pestaña "En Vivo (3D)" está activa
  useEffect(() => {
    if (activeTab !== 'live3d' || !canvasHostRef.current) return;

    const stage = new GrokDotsStage(canvasHostRef.current, {
      layoutMode: 'spotlight',
    });
    stageRef.current = stage;
    stage.syncBots(stageBots);
    stage.syncTransfers(events);
    stage.setSelectedSlug(mode === 'direct' ? bot?.slug ?? null : null);

    return () => {
      stage.dispose();
      stageRef.current = null;
    };
    // Solo recrear al alternar pestaña; bots y eventos se sincronizan abajo sin recrear WebGL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'live3d') return;
    stageRef.current?.setLayoutMode('spotlight');
    stageRef.current?.syncBots(stageBots);
    stageRef.current?.setSelectedSlug(mode === 'direct' ? bot?.slug ?? null : null);
  }, [activeTab, stageBots, mode, bot?.slug]);

  useEffect(() => {
    if (activeTab !== 'live3d') return;
    stageRef.current?.syncTransfers(events);
  }, [activeTab, events]);

  // Archivos combinados del bot activo (o de Raúl + José en modo Equipo)
  const botFiles = useMemo<MergedBotFile[]>(() => {
    const targetBots =
      mode === 'team'
        ? [raulBot, joseBot].filter((b): b is BotInfo => Boolean(b))
        : bot
          ? [bot]
          : [];
    const targetSlugs = new Set(targetBots.map((b) => b.slug));
    const byRelPath = new Map<string, MergedBotFile>();

    for (const rf of readyFiles) {
      if (!targetSlugs.has(rf.botSlug)) continue;
      byRelPath.set(rf.relativePath, {
        botSlug: rf.botSlug,
        botName: rf.botName,
        fileName: rf.fileName,
        relativePath: rf.relativePath,
        downloadUrl: `/api/files/${encodeURIComponent(rf.botSlug)}/${encodeURIComponent(
          rf.fileName
        )}`,
        extension: rf.extension,
        summary: rf.summary,
        updatedAt: rf.updatedAt,
      });
    }

    for (const tb of targetBots) {
      for (const wf of tb.workspaceFiles) {
        const rel = `bots/${tb.slug}/workspace/${wf.name}`;
        if (byRelPath.has(rel)) continue;
        const ext = wf.name.includes('.')
          ? wf.name.split('.').pop()!.toUpperCase()
          : 'FILE';
        byRelPath.set(rel, {
          botSlug: tb.slug,
          botName: tb.name,
          fileName: wf.name,
          relativePath: rel,
          downloadUrl: `/api/files/${encodeURIComponent(tb.slug)}/${encodeURIComponent(wf.name)}`,
          extension: ext,
          updatedAt: wf.updatedAt,
        });
      }
    }

    return Array.from(byRelPath.values()).sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
  }, [mode, bot, raulBot, joseBot, readyFiles]);

  // Bot cuya memoria se está inspeccionando/editando
  const memoryTargetBot = useMemo<BotInfo | null>(() => {
    if (mode === 'team') {
      return (teamMemorySlug === 'jose' ? joseBot : raulBot) ?? bot;
    }
    return bot;
  }, [mode, teamMemorySlug, raulBot, joseBot, bot]);

  // Sincronizar memoria al cambiar de bot (o si no hay edición local pendiente)
  const memoryTargetSlug = memoryTargetBot?.slug ?? '';
  const serverMemoria = memoryTargetBot?.memoria ?? '';

  useEffect(() => {
    setMemoryDraft(serverMemoria);
    setMemoryDirty(false);
    setMemoryError(null);
    setMemorySavedBadge(false);
  }, [memoryTargetSlug]);

  useEffect(() => {
    if (!memoryDirty) {
      setMemoryDraft(serverMemoria);
    }
  }, [serverMemoria, memoryDirty]);

  const handleTogglePreview = async (file: MergedBotFile) => {
    if (expandedFilePath === file.relativePath) {
      setExpandedFilePath(null);
      return;
    }
    setExpandedFilePath(file.relativePath);
    if (previewCache[file.relativePath]) return;

    setLoadingPreviewPath(file.relativePath);
    try {
      const res = await fetch(
        `/api/file-preview?path=${encodeURIComponent(file.relativePath)}`
      );
      if (!res.ok) throw new Error('Error leyendo vista previa');
      const data = (await res.json()) as { content?: string };
      setPreviewCache((prev) => ({
        ...prev,
        [file.relativePath]:
          data.content || file.summary || `Archivo listo en ${file.relativePath}`,
      }));
    } catch {
      setPreviewCache((prev) => ({
        ...prev,
        [file.relativePath]:
          file.summary ??
          `Archivo disponible en ${file.relativePath}. Usá "Descargar" o "Abrir carpeta".`,
      }));
    } finally {
      setLoadingPreviewPath(null);
    }
  };

  const handleSaveMemory = async () => {
    if (!memoryTargetBot || savingMemory) return;
    setSavingMemory(true);
    setMemoryError(null);
    setMemorySavedBadge(false);

    try {
      const res = await fetch('/api/bot-memory', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: memoryTargetBot.slug,
          content: memoryDraft,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; memoria?: string; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo guardar memoria.md');
      }
      const savedText = data.memoria ?? memoryDraft;
      setMemoryDraft(savedText);
      setMemoryDirty(false);
      setMemorySavedBadge(true);
      onMemorySaved(memoryTargetBot.slug, savedText);
      window.setTimeout(() => setMemorySavedBadge(false), 2600);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Error guardando memoria.md');
    } finally {
      setSavingMemory(false);
    }
  };

  const primaryStatusBot = useMemo<BotInfo | null>(() => {
    if (mode === 'team') {
      if (joseBot && (joseBot.status.state === 'working' || joseBot.status.state === 'thinking')) {
        return joseBot;
      }
      if (raulBot && (raulBot.status.state === 'working' || raulBot.status.state === 'thinking')) {
        return raulBot;
      }
      return raulBot ?? joseBot;
    }
    return bot;
  }, [mode, bot, raulBot, joseBot]);

  const statusMeta = primaryStatusBot
    ? STATE_META[primaryStatusBot.status.state]
    : STATE_META.idle;

  return (
    <section className="bot-workspace-column" aria-label="Escenario y archivos del bot">
      {/* Pestañas superiores limpias en 1 clic */}
      <nav className="workspace-col-tabs" aria-label="Vistas del bot activo">
        <button
          type="button"
          className={`ws-tab-btn ${activeTab === 'live3d' ? 'active' : ''}`}
          onClick={() => setActiveTab('live3d')}
        >
          <Box size={14} />
          <span>En Vivo (3D)</span>
        </button>

        <button
          type="button"
          className={`ws-tab-btn ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => setActiveTab('files')}
        >
          <FolderOpen size={14} />
          <span>Archivos</span>
          {botFiles.length > 0 && <span className="ws-tab-count">{botFiles.length}</span>}
        </button>

        <button
          type="button"
          className={`ws-tab-btn ${activeTab === 'memory' ? 'active' : ''}`}
          onClick={() => setActiveTab('memory')}
        >
          <Brain size={14} />
          <span>Memoria</span>
          {memoryDirty && <span className="ws-dirty-dot" title="Cambios sin guardar" />}
        </button>
      </nav>

      {/* Pestaña 1: Designer Toy 3D individual (o Raúl + José en modo Equipo) */}
      {activeTab === 'live3d' && (
        <div className="spotlight-stage-panel">
          <div className="spotlight-canvas-wrap">
            <div ref={canvasHostRef} className="canvas-host" />

            {mode === 'team' && stageBots.length === 2 && (
              <div className="spotlight-team-tags">
                {stageBots.map((tb) => {
                  const m = STATE_META[tb.status.state];
                  return (
                    <span key={tb.slug} className="spotlight-bot-tag">
                      <span className="state-dot" style={{ background: tb.status.color }} />
                      <strong>{tb.name}</strong>
                      <span style={{ color: m.badgeText }}>· {m.label}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {primaryStatusBot && (
            <div className="spotlight-live-card">
              <div className="spotlight-live-top">
                <span className="spotlight-live-label">
                  {mode === 'team'
                    ? `Última acción · ${primaryStatusBot.name}`
                    : 'Última acción en vivo'}
                </span>
                <span
                  className="stage-state-pill"
                  style={{ background: statusMeta.badgeBg, color: statusMeta.badgeText }}
                >
                  <span className="state-dot" style={{ background: statusMeta.dot }} />
                  {statusMeta.label}
                </span>
              </div>

              <p className="spotlight-live-task">{primaryStatusBot.status.currentTask}</p>

              {(primaryStatusBot.status.progress > 0 ||
                primaryStatusBot.status.state === 'working' ||
                primaryStatusBot.status.state === 'thinking') && (
                <div className="progress-block spotlight-progress">
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${Math.max(primaryStatusBot.status.progress, 12)}%`,
                        background: primaryStatusBot.status.color,
                      }}
                    />
                  </div>
                  <span className="progress-pct">{primaryStatusBot.status.progress}%</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pestaña 2: Archivos del workspace con vista previa rápida + Descargar / Abrir */}
      {activeTab === 'files' && (
        <div className="ws-files-panel">
          <div className="ws-panel-subheader">
            <span>
              {mode === 'team'
                ? 'Entregables en bots/raul/workspace/ y bots/jose/workspace/'
                : `Carpeta: bots/${bot?.slug ?? ''}/workspace/`}
            </span>
            {bot && mode === 'direct' && (
              <button
                type="button"
                className="ws-link-btn"
                onClick={() => onOpenFolder(`bots/${bot.slug}/workspace`)}
              >
                <FolderOpen size={12} />
                Abrir carpeta
              </button>
            )}
          </div>

          {botFiles.length === 0 ? (
            <div className="ws-empty-box">
              <FileSpreadsheet size={24} className="ws-empty-icon" />
              <p>Todavía no hay archivos generados por este bot.</p>
              <span>
                Cuando genere archivos `.xlsx`, `.docx`, `.pptx`, `.pdf` o reportes `.md`,
                aparecerán acá listos para descargar.
              </span>
            </div>
          ) : (
            <div className="ws-files-list">
              {botFiles.map((file) => {
                const fmt = getFileFormatMeta(file.fileName);
                const isExpanded = expandedFilePath === file.relativePath;
                const previewText = previewCache[file.relativePath];
                const isLoading = loadingPreviewPath === file.relativePath;

                return (
                  <article key={file.relativePath} className="ws-file-card">
                    <div className="ws-file-row">
                      <div className="ws-file-main">
                        <span className={`ext-pill ${fmt.variant}`} title={fmt.label}>
                          {fmt.iconKind === 'spreadsheet' ? (
                            <FileSpreadsheet size={12} />
                          ) : fmt.iconKind === 'presentation' ? (
                            <Presentation size={12} />
                          ) : fmt.iconKind === 'code' ? (
                            <FileCode2 size={12} />
                          ) : (
                            <FileText size={12} />
                          )}
                          {fmt.shortLabel}
                        </span>
                        <div className="ws-file-texts">
                          <strong title={file.fileName}>{file.fileName}</strong>
                          <span>
                            {file.summary
                              ? file.summary
                              : `${file.botName} · ${formatShortDate(file.updatedAt)}`}
                          </span>
                        </div>
                      </div>

                      <div className="ws-file-actions">
                        <button
                          type="button"
                          className={`mini-btn ${isExpanded ? 'active-mini' : ''}`}
                          onClick={() => void handleTogglePreview(file)}
                          title={isExpanded ? 'Ocultar vista previa' : 'Vista previa rápida'}
                        >
                          {isExpanded ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                        <a
                          href={file.downloadUrl}
                          download={file.fileName}
                          className="attach-btn primary"
                          title="Descargar archivo"
                        >
                          <Download size={12} />
                          <span>Descargar</span>
                        </a>
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => onOpenFolder(file.relativePath)}
                          title="Abrir en el Explorador"
                        >
                          <FolderOpen size={13} />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="ws-inline-preview">
                        {isLoading ? (
                          <div className="ws-preview-loading">
                            <Loader2 size={13} className="spin" />
                            <span>Cargando resumen...</span>
                          </div>
                        ) : (
                          <pre>{previewText}</pre>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Pestaña 3: Memoria editable en vivo (memoria.md) */}
      {activeTab === 'memory' && (
        <div className="ws-memory-panel">
          <div className="ws-memory-toolbar">
            {mode === 'team' ? (
              <div className="ws-memory-switcher">
                <button
                  type="button"
                  className={`mem-switch-pill ${teamMemorySlug === 'raul' ? 'active' : ''}`}
                  onClick={() => setTeamMemorySlug('raul')}
                >
                  <span className="state-dot" style={{ background: '#10B981' }} />
                  Raúl
                </button>
                <button
                  type="button"
                  className={`mem-switch-pill ${teamMemorySlug === 'jose' ? 'active' : ''}`}
                  onClick={() => setTeamMemorySlug('jose')}
                >
                  <span className="state-dot" style={{ background: '#F59E0B' }} />
                  José
                </button>
              </div>
            ) : (
              <span className="ws-memory-path">
                bots/{memoryTargetBot?.slug ?? ''}/memoria.md
              </span>
            )}

            <div className="ws-memory-actions">
              {memorySavedBadge && (
                <span className="mem-saved-pill">
                  <Check size={12} />
                  Guardado
                </span>
              )}
              {memoryDirty && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => {
                    setMemoryDraft(serverMemoria);
                    setMemoryDirty(false);
                    setMemoryError(null);
                  }}
                  title="Descartar cambios no guardados"
                >
                  <RotateCcw size={13} />
                </button>
              )}
              <button
                type="button"
                className="attach-btn primary mem-save-btn"
                onClick={() => void handleSaveMemory()}
                disabled={!memoryDirty || savingMemory || !memoryTargetBot}
              >
                {savingMemory ? (
                  <Loader2 size={12} className="spin" />
                ) : (
                  <Save size={12} />
                )}
                <span>{savingMemory ? 'Guardando...' : 'Guardar'}</span>
              </button>
            </div>
          </div>

          {memoryError && <div className="chat-error-box">{memoryError}</div>}

          <textarea
            className="ws-memory-editor"
            value={memoryDraft}
            onChange={(e) => {
              setMemoryDraft(e.target.value);
              setMemoryDirty(true);
              setMemorySavedBadge(false);
            }}
            spellCheck={false}
            placeholder="# Memoria del Bot..."
          />

          <p className="ws-memory-hint">
            Las preferencias y decisiones acá guardadas se inyectan automáticamente en cada
            conversación con {memoryTargetBot?.name ?? 'el bot'}. Nunca guardes claves ni tokens.
          </p>
        </div>
      )}
    </section>
  );
}
