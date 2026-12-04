import { X, Brain, FolderOpen, Clock, Wrench } from 'lucide-react';
import { STATE_META, type BotInfo } from '../types';

interface MemoryModalProps {
  bot: BotInfo;
  onClose: () => void;
}

function formatTime(iso: string | null): string {
  if (!iso) return 'Sin actualizaciones aún';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function MemoryModal({ bot, onClose }: MemoryModalProps) {
  const meta = STATE_META[bot.status.state];

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div className="modal-title-group">
            <span
              className="color-orb"
              style={{
                background: bot.status.color,
                boxShadow: `0 0 18px ${bot.status.color}`,
              }}
            />
            <div>
              <h2>{bot.name}</h2>
              <p className="modal-slug">bots/{bot.slug}/</p>
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Cerrar inspector"
          >
            <X size={18} />
          </button>
        </header>

        <div className="modal-body">
          <section className="inspector-section">
            <div className="section-heading">
              <Clock size={15} />
              <span>Estado actual</span>
              <span
                className="state-badge"
                style={{ background: meta.badgeBg, color: meta.badgeText }}
              >
                <span className="state-dot" style={{ background: meta.dot }} />
                {meta.label}
              </span>
            </div>
            <p className="task-preview">{bot.status.currentTask}</p>
            <div className="meta-row">
              <span>Progreso: {bot.status.progress}%</span>
              <span>Actualizado: {formatTime(bot.status.updatedAt)}</span>
            </div>
          </section>

          {bot.skills.length > 0 && (
            <section className="inspector-section">
              <div className="section-heading">
                <Wrench size={15} />
                <span>Skills habilitadas</span>
              </div>
              <div className="skill-chips">
                {bot.skills.map((skill) => (
                  <span key={skill} className="skill-chip">
                    {skill}
                  </span>
                ))}
              </div>
            </section>
          )}

          <section className="inspector-section">
            <div className="section-heading">
              <Brain size={15} />
              <span>memoria.md</span>
            </div>
            <pre className="memory-content">{bot.memoria}</pre>
          </section>

          <section className="inspector-section">
            <div className="section-heading">
              <FolderOpen size={15} />
              <span>Últimos archivos en workspace/</span>
            </div>
            {bot.workspaceFiles.length === 0 ? (
              <p className="empty-hint">No hay archivos generados en workspace/ todavía.</p>
            ) : (
              <ul className="workspace-list">
                {bot.workspaceFiles.map((file) => (
                  <li key={file.name}>
                    <span className="file-name">{file.name}</span>
                    <span className="file-time">{formatTime(file.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
