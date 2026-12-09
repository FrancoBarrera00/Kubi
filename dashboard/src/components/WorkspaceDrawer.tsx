import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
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
  Check,
  Loader2,
  Pencil,
  X,
} from 'lucide-react';
import type { BotInfo, ReadyFile, TeamConfig } from '../types';
import type { ChatMode } from './LeftNavRail';
import { BotAvatar, TeamBotAvatar } from './BotAvatar';
import { isPreviewableFile, type PreviewFileTarget } from './FilePreviewModal';
import { safeDownloadFile } from '../utils/apiClient';
import { getFileFormatMeta } from '../utils/fileFormatMeta';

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
  const teamSlugs = activeTeam?.memberSlugs?.length ? activeTeam.memberSlugs : [];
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

type MemoryItem =
  | { kind: 'checkbox'; checked: boolean; text: string }
  | { kind: 'bullet'; text: string; muted?: boolean }
  | { kind: 'paragraph'; text: string; muted?: boolean };

interface MemorySection {
  title: string;
  items: MemoryItem[];
}

function parseMemorySections(markdown: string): MemorySection[] {
  const rawLines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  const sections: MemorySection[] = [];
  let current: MemorySection | null = null;

  const ensureSection = (title: string): MemorySection => {
    const sec: MemorySection = { title: title.trim() || 'Notas generales', items: [] };
    sections.push(sec);
    current = sec;
    return sec;
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Ignorar el título principal "# Memoria del Bot: ..."
    if (/^#\s+/.test(trimmed)) {
      continue;
    }

    // Encabezado de sección "## ..." o "### ..."
    const headingMatch = trimmed.match(/^#{2,3}\s+(.+)$/);
    if (headingMatch) {
      ensureSection(headingMatch[1].replace(/\*\*/g, '').trim());
      continue;
    }

    if (!current) {
      ensureSection('Notas generales');
    }

    // Checkbox "- [ ] ..." o "- [x] ..."
    const checkboxMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (checkboxMatch) {
      current!.items.push({
        kind: 'checkbox',
        checked: checkboxMatch[1].toLowerCase() === 'x',
        text: checkboxMatch[2].trim(),
      });
      continue;
    }

    // Viñeta "- ..." o "* ..."
    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      const content = bulletMatch[1].trim();
      const isPlaceholder = /^\(.*\)$/.test(content);
      current!.items.push({
        kind: 'bullet',
        text: isPlaceholder ? content.slice(1, -1).trim() : content,
        muted: isPlaceholder,
      });
      continue;
    }

    // Párrafo normal
    const isPlaceholder = /^\(.*\)$/.test(trimmed);
    current!.items.push({
      kind: 'paragraph',
      text: isPlaceholder ? trimmed.slice(1, -1).trim() : trimmed,
      muted: isPlaceholder,
    });
  }

  return sections.filter((s) => s.items.length > 0);
}

function renderInlineMemoryText(text: string): ReactNode {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return <strong key={idx}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code key={idx} className="ws-memory-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{token}</Fragment>;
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
  onPreviewFile?: (file: PreviewFileTarget) => void;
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
  onPreviewFile,
  onMemorySaved,
}: WorkspaceDrawerProps) {
  const teamMembers = useMemo<BotInfo[]>(() => {
    const slugs = activeTeam?.memberSlugs?.length ? activeTeam.memberSlugs : [];
    return slugs
      .map((s) => allBots.find((b) => b.slug === s))
      .filter((b): b is BotInfo => Boolean(b));
  }, [activeTeam, allBots]);

  const [teamMemorySlug, setTeamMemorySlug] = useState<string>('');
  const [expandedFilePath, setExpandedFilePath] = useState<string | null>(null);
  const [previewCache, setPreviewCache] = useState<Record<string, string>>({});
  const [loadingPreviewPath, setLoadingPreviewPath] = useState<string | null>(null);

  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [isEditingMemory, setIsEditingMemory] = useState(false);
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
    setIsEditingMemory(false);
    setMemoryError(null);
    setMemorySavedBadge(false);
  }, [memoryTargetSlug]);

  useEffect(() => {
    if (openTab !== 'memory') {
      setIsEditingMemory(false);
    }
  }, [openTab]);

  useEffect(() => {
    if (!memoryDirty) {
      setMemoryDraft(serverMemoria);
    }
  }, [serverMemoria, memoryDirty]);

  const parsedMemorySections = useMemo(
    () => parseMemorySections(memoryDraft),
    [memoryDraft]
  );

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
    if (onPreviewFile && isPreviewableFile(file.fileName)) {
      onPreviewFile({
        fileName: file.fileName,
        relativePath: file.relativePath,
        downloadUrl: file.downloadUrl,
        summary: file.summary,
      });
      return;
    }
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
      setIsEditingMemory(false);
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
            <div className="fb-drawer-avatar-alive">
              {mode === 'team' ? (
                <TeamBotAvatar members={teamMembers} size={36} animated />
              ) : (
                <BotAvatar bot={bot} size={36} showStatusDot animated />
              )}
            </div>
            <div className="fb-drawer-title-wrap">
              <strong>
                {mode === 'team'
                  ? activeTeam?.name ?? 'Equipo'
                  : bot?.name ?? 'Espacio del Kubi'}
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
                  Cuando {mode === 'team' ? 'el equipo' : bot?.name ?? 'el bot'} genere archivos{' '}
                  <code className="ws-ext-chip">.xlsx</code>,{' '}
                  <code className="ws-ext-chip">.docx</code>,{' '}
                  <code className="ws-ext-chip">.pptx</code>,{' '}
                  <code className="ws-ext-chip">.pdf</code> o reportes{' '}
                  <code className="ws-ext-chip">.md</code>, aparecerán listos para descargar.
                </span>
              </div>
            ) : (
              <div className="ws-files-list">
                {files.map((file) => {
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
                            title={
                              fmt.isBinaryOffice
                                ? isExpanded
                                  ? 'Ocultar resumen del archivo'
                                  : 'Ver resumen del archivo'
                                : isExpanded
                                  ? 'Ocultar vista previa'
                                  : 'Vista previa rápida'
                            }
                          >
                            {isExpanded ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                          <button
                            type="button"
                            className="attach-btn primary"
                            title="Descargar archivo"
                            onClick={() => {
                              void safeDownloadFile(file.downloadUrl, file.fileName).catch((err) => {
                                window.alert(
                                  err instanceof Error
                                    ? err.message
                                    : 'No se pudo descargar el archivo.'
                                );
                              });
                            }}
                          >
                            <Download size={12} />
                            <span>Descargar</span>
                          </button>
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
              <div className="ws-memory-intro-row">
                <p className="ws-memory-intro-title">
                  Notas y preferencias que recuerda este Kubi
                </p>
                {!isEditingMemory && (
                  <div className="ws-memory-header-right">
                    {memorySavedBadge && (
                      <span className="mem-saved-pill" role="status">
                        <Check size={12} />
                        <span>Guardado ✓</span>
                      </span>
                    )}
                    <button
                      type="button"
                      className="ws-memory-edit-btn"
                      onClick={() => {
                        setMemoryError(null);
                        setIsEditingMemory(true);
                      }}
                      disabled={!memoryTargetBot}
                    >
                      <Pencil size={12} />
                      <span>Editar</span>
                    </button>
                  </div>
                )}
              </div>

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

            {isEditingMemory ? (
              <>
                <textarea
                  className="ws-memory-editor"
                  value={memoryDraft}
                  onChange={(e) => {
                    setMemoryDraft(e.target.value);
                    setMemoryDirty(true);
                    setMemorySavedBadge(false);
                  }}
                  autoFocus
                  spellCheck
                  placeholder="Escribí preferencias, datos útiles o recordatorios para este Kubi..."
                />

                <div className="ws-memory-footer">
                  <p className="ws-memory-hint">
                    Usá encabezados <code>## Sección</code> para organizar las tarjetas. Nunca
                    guardes claves ni tokens.
                  </p>

                  <div className="ws-memory-actions">
                    <button
                      type="button"
                      className="ws-memory-cancel-btn"
                      onClick={() => {
                        setMemoryDraft(serverMemoria);
                        setMemoryDirty(false);
                        setMemoryError(null);
                        setIsEditingMemory(false);
                      }}
                      disabled={savingMemory}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="primary-btn mem-save-btn"
                      onClick={() => void handleSaveMemory()}
                      disabled={savingMemory || !memoryTargetBot}
                    >
                      {savingMemory ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Save size={13} />
                      )}
                      <span>{savingMemory ? 'Guardando...' : 'Guardar'}</span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="ws-memory-cards">
                  {parsedMemorySections.length === 0 ? (
                    <div className="ws-empty-box ws-memory-empty">
                      <Brain size={22} className="ws-empty-icon" />
                      <p>Todavía no hay notas guardadas.</p>
                      <span>
                        Usá <strong>Editar</strong> para sumar preferencias, contexto o pendientes
                        que {memoryTargetBot?.name ?? 'este Kubi'} recordará en cada charla.
                      </span>
                    </div>
                  ) : (
                    parsedMemorySections.map((section, sIdx) => (
                      <section
                        key={`${section.title}-${sIdx}`}
                        className="ws-memory-card"
                      >
                        <header className="ws-memory-card-head">
                          <span className="ws-memory-card-dot" aria-hidden="true" />
                          <h4 className="ws-memory-card-title">{section.title}</h4>
                        </header>
                        <ul className="ws-memory-card-list">
                          {section.items.map((item, iIdx) => {
                            if (item.kind === 'checkbox') {
                              return (
                                <li
                                  key={iIdx}
                                  className={`ws-memory-item is-check ${
                                    item.checked ? 'is-done' : ''
                                  }`}
                                >
                                  <span
                                    className={`ws-memory-check-box ${
                                      item.checked ? 'checked' : ''
                                    }`}
                                    aria-hidden="true"
                                  >
                                    {item.checked && <Check size={10} strokeWidth={3} />}
                                  </span>
                                  <span>{renderInlineMemoryText(item.text)}</span>
                                </li>
                              );
                            }
                            if (item.kind === 'bullet') {
                              return (
                                <li
                                  key={iIdx}
                                  className={`ws-memory-item is-bullet ${
                                    item.muted ? 'is-muted' : ''
                                  }`}
                                >
                                  <span className="ws-memory-bullet-dot" aria-hidden="true" />
                                  <span>{renderInlineMemoryText(item.text)}</span>
                                </li>
                              );
                            }
                            return (
                              <li
                                key={iIdx}
                                className={`ws-memory-item is-para ${
                                  item.muted ? 'is-muted' : ''
                                }`}
                              >
                                <span>{renderInlineMemoryText(item.text)}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))
                  )}
                </div>

                <div className="ws-memory-footer">
                  <p className="ws-memory-hint">
                    Se usa automáticamente en cada charla con{' '}
                    {memoryTargetBot?.name ?? 'este Kubi'}. Nunca guardes claves ni tokens.
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
