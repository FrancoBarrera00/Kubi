import { useEffect, useMemo, useState } from 'react';
import {
  FolderOpen,
  Brain,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Save,
  RotateCcw,
  Check,
  Loader2,
  X,
} from 'lucide-react';
import type { BotInfo, ReadyFile, TeamConfig } from '../types';
import type { ChatMode } from './LeftNavRail';
import { BotAvatar, TeamBotAvatar } from './BotAvatar';

export type DrawerTab = 'files' | 'memory';

export interface MergedBotFile {
  botSlug: string;
  botName: string;
  fileName: string;
  relativePath: string;
  downloadUrl: string;
  extension: string;
  summary?: string;
  updatedAt: string;
}

export function collectBotFiles(
  mode: ChatMode,
  bot: BotInfo | null,
  allBots: BotInfo[],
  readyFiles: ReadyFile[],
  activeTeam?: TeamConfig | null
): MergedBotFile[] {
  const teamSlugs = activeTeam?.memberSlugs?.length ? activeTeam.memberSlugs : ['raul', 'jose'];
  const teamBots = teamSlugs
    .map((slug) => allBots.find((b) => b.slug === slug))
    .filter((b): b is BotInfo => Boolean(b));

  const targetBots =
    mode === 'team' ? teamBots : bot ? [bot] : [];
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

interface WorkspaceDrawerProps {
  openTab: DrawerTab | null;
  mode: ChatMode;
  bot: BotInfo | null;
  activeTeam?: TeamConfig | null;
  allBots: BotInfo[];
  files: MergedBotFile[];
  onSwitchTab: (tab: DrawerTab) => void;
  onClose: () => void;
  onOpenFolder: (relativePath: string) => void;
  onMemorySaved: (slug: string, newContent: string) => void;
}

export function WorkspaceDrawer({
  openTab,
  mode,
  bot,
  activeTeam,
  allBots,
  files,
  onSwitchTab,
  onClose,
  onOpenFolder,
  onMemorySaved,
}: WorkspaceDrawerProps) {
  const teamMembers = useMemo<BotInfo[]>(() => {
    const slugs = activeTeam?.memberSlugs?.length ? activeTeam.memberSlugs : ['raul', 'jose'];
    return slugs
      .map((s) => allBots.find((b) => b.slug === s))
      .filter((b): b is BotInfo => Boolean(b));
  }, [activeTeam, allBots]);

  const [teamMemorySlug, setTeamMemorySlug] = useState<string>('raul');
  const [expandedFilePath, setExpandedFilePath] = useState<string | null>(null);
  const [previewCache, setPreviewCache] = useState<Record<string, string>>({});
  const [loadingPreviewPath, setLoadingPreviewPath] = useState<string | null>(null);

  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memorySavedBadge, setMemorySavedBadge] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  useEffect(() => {
    if (
      mode === 'team' &&
      teamMembers.length > 0 &&
      !teamMembers.some((m) => m.slug === teamMemorySlug)
    ) {
      setTeamMemorySlug(teamMembers[0].slug);
    }
  }, [mode, teamMembers, teamMemorySlug]);

  const memoryTargetBot = useMemo<BotInfo | null>(() => {
    if (mode === 'team') {
      return teamMembers.find((m) => m.slug === teamMemorySlug) ?? teamMembers[0] ?? bot;
    }
    return bot;
  }, [mode, teamMemorySlug, teamMembers, bot]);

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

  useEffect(() => {
    if (!openTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openTab, onClose]);

  if (!openTab) return null;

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

  return (
    <div
      className="fb-drawer-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={openTab === 'files' ? 'Archivos del bot' : 'Memoria del bot'}
    >
      <aside className="fb-drawer-panel" onClick={(e) => e.stopPropagation()}>
        <header className="fb-drawer-header">
          <div className="fb-drawer-identity">
            {mode === 'team' ? (
              <TeamBotAvatar members={teamMembers} size={34} />
            ) : (
              <BotAvatar bot={bot} size={34} showStatusDot />
            )}
            <div className="fb-drawer-title-wrap">
              <strong>
                {mode === 'team'
                  ? activeTeam?.name ?? 'Equipo · Raúl + José'
                  : bot?.name ?? 'Espacio del Bot'}
              </strong>
              <span>
                {openTab === 'files' ? 'Entregables y descargas' : 'Contexto persistente'}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="fb-icon-btn"
            onClick={onClose}
            aria-label="Cerrar panel lateral"
            title="Cerrar (Esc)"
          >
            <X size={16} />
          </button>
        </header>

        <nav className="fb-drawer-tabs" aria-label="Secciones del panel">
          <button
            type="button"
            className={`fb-drawer-tab ${openTab === 'files' ? 'active' : ''}`}
            onClick={() => onSwitchTab('files')}
          >
            <FolderOpen size={14} />
            <span>Archivos</span>
            <span className="fb-drawer-count">{files.length}</span>
          </button>

          <button
            type="button"
            className={`fb-drawer-tab ${openTab === 'memory' ? 'active' : ''}`}
            onClick={() => onSwitchTab('memory')}
          >
            <Brain size={14} />
            <span>Memoria</span>
            {memoryDirty && <span className="ws-dirty-dot" title="Cambios sin guardar" />}
          </button>
        </nav>

        {openTab === 'files' ? (
          <div className="ws-files-panel fb-drawer-body">
            <div className="ws-panel-subheader">
              <span>
                {mode === 'team'
                  ? teamMembers.map((m) => `bots/${m.slug}/workspace/`).join(' · ')
                  : `bots/${bot?.slug ?? ''}/workspace/`}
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

            {files.length === 0 ? (
              <div className="ws-empty-box">
                <FileSpreadsheet size={24} className="ws-empty-icon" />
                <p>Todavía no hay archivos generados acá.</p>
                <span>
                  Cuando {mode === 'team' ? 'el equipo' : bot?.name ?? 'el bot'} genere planillas{' '}
                  <code className="ws-ext-chip">.xlsx</code>,{' '}
                  <code className="ws-ext-chip">.csv</code> o reportes{' '}
                  <code className="ws-ext-chip">.md</code>, aparecerán listos para previsualizar y
                  descargar.
                </span>
              </div>
            ) : (
              <div className="ws-files-list">
                {files.map((file) => {
                  const isXlsx = file.extension.toLowerCase() === 'xlsx';
                  const isExpanded = expandedFilePath === file.relativePath;
                  const previewText = previewCache[file.relativePath];
                  const isLoading = loadingPreviewPath === file.relativePath;

                  return (
                    <article key={file.relativePath} className="ws-file-card">
                      <div className="ws-file-row">
                        <div className="ws-file-main">
                          <span className={`ext-pill ${file.extension.toLowerCase()}`}>
                            {isXlsx ? <FileSpreadsheet size={12} /> : <FileText size={12} />}
                            {file.extension}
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
        ) : (
          <div className="ws-memory-panel fb-drawer-body">
            <div className="ws-memory-intro">
              <p className="ws-memory-intro-title">
                Notas y preferencias que recuerda este Kubo
              </p>
              {mode === 'team' && (
                <div className="ws-memory-switcher">
                  {teamMembers.map((member) => (
                    <button
                      key={member.slug}
                      type="button"
                      className={`mem-switch-pill ${
                        teamMemorySlug === member.slug ? 'active' : ''
                      }`}
                      onClick={() => setTeamMemorySlug(member.slug)}
                    >
                      <BotAvatar bot={member} size={18} />
                      <span>{member.name}</span>
                    </button>
                  ))}
                </div>
              )}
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
              spellCheck
              placeholder="Escribí preferencias, datos útiles o recordatorios para este Kubo..."
            />

            <div className="ws-memory-footer">
              <p className="ws-memory-hint">
                Se usa automáticamente en cada charla con {memoryTargetBot?.name ?? 'este Kubo'}.
                Nunca guardes claves ni tokens.
              </p>

              <div className="ws-memory-actions">
                {memorySavedBadge && (
                  <span className="mem-saved-pill" role="status">
                    <Check size={12} />
                    <span>Guardado ✓</span>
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
                    aria-label="Descartar cambios no guardados"
                  >
                    <RotateCcw size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="primary-btn mem-save-btn"
                  onClick={() => void handleSaveMemory()}
                  disabled={!memoryDirty || savingMemory || !memoryTargetBot}
                >
                  {savingMemory ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <Save size={13} />
                  )}
                  <span>{savingMemory ? 'Guardando...' : 'Guardar memoria'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
