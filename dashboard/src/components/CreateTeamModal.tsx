import { useMemo, useState } from 'react';
import { Check, Loader2, Users, X } from 'lucide-react';
import type { BotInfo, TeamConfig } from '../types';
import { BotAvatar, TeamBotAvatar } from './BotAvatar';

interface CreateTeamModalProps {
  bots: BotInfo[];
  /** Si se pasa, el modal funciona en modo edición (PUT /api/teams/:id) */
  initial?: TeamConfig | null;
  onCreated: (team: TeamConfig) => void;
  onClose: () => void;
}

function shortRole(role: string): string {
  const clean = role
    .replace(/^Sos\s+[^,.—–-]+[,—–-]\s*/i, '')
    .replace(/^Sos\s+/i, '')
    .split(/[.;]/)[0]
    ?.trim();
  if (!clean) return 'Especialista';
  return clean.length > 48 ? `${clean.slice(0, 46)}…` : clean;
}

export function CreateTeamModal({ bots, initial, onCreated, onClose }: CreateTeamModalProps) {
  const isEdit = Boolean(initial);
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>(() =>
    initial
      ? initial.memberSlugs.filter((slug) => bots.some((b) => b.slug === slug))
      : bots.slice(0, 2).map((b) => b.slug)
  );
  const [name, setName] = useState(initial?.name ?? '');
  const [routingRule, setRoutingRule] = useState(initial?.routingRule ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedBots = useMemo(
    () =>
      selectedSlugs
        .map((slug) => bots.find((b) => b.slug === slug))
        .filter((b): b is BotInfo => Boolean(b)),
    [selectedSlugs, bots]
  );

  const autoTeamName = useMemo(() => {
    if (selectedBots.length === 0) return 'Nuevo Equipo';
    return selectedBots.map((b) => b.name).join(' + ');
  }, [selectedBots]);

  const toggleBot = (slug: string) => {
    setSelectedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedSlugs.length < 2) {
      setError('Elegí al menos 2 Kubis para formar un equipo.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(isEdit && initial ? `/api/teams/${encodeURIComponent(initial.id)}` : '/api/teams', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          memberSlugs: selectedSlugs,
          routingRule: routingRule.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        team?: TeamConfig;
        error?: string;
      };
      if (!res.ok || !data.team) {
        throw new Error(data.error || (isEdit ? 'No se pudieron guardar los cambios.' : 'No se pudo crear el equipo.'));
      }
      onCreated(data.team);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error creando el equipo.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-panel modal-panel-md" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div className="modal-title-group">
            <TeamBotAvatar members={selectedBots} size={42} />
            <div>
              <h2>{isEdit ? `Editar equipo ${initial?.name ?? ''}` : 'Crear Equipo'}</h2>
              <p className="modal-slug">
                Uní 2 o más Kubis en un chat colaborativo encadenado
              </p>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </header>

        <form className="modal-body" onSubmit={(e) => void handleSubmit(e)}>
          <label className="field-group">
            <span>Nombre del equipo (opcional)</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`Ej. ${autoTeamName}`}
              autoFocus
            />
          </label>

          <div className="field-group">
            <span>
              Integrantes ({selectedSlugs.length} seleccionados · mínimo 2, en orden de turno)
            </span>
            <div className="team-bot-picker-grid">
              {bots.map((bot) => {
                const orderIdx = selectedSlugs.indexOf(bot.slug);
                const isSelected = orderIdx !== -1;
                return (
                  <button
                    key={bot.slug}
                    type="button"
                    className={`team-bot-pick-card ${isSelected ? 'selected' : ''}`}
                    style={
                      {
                        '--pick-accent': bot.status.color,
                      } as React.CSSProperties
                    }
                    onClick={() => toggleBot(bot.slug)}
                  >
                    <BotAvatar bot={bot} size={34} />
                    <span className="team-bot-pick-meta">
                      <strong>{bot.name}</strong>
                      <span>{bot.shortRole || shortRole(bot.role)}</span>
                    </span>
                    <span className={`team-pick-check ${isSelected ? 'checked' : ''}`}>
                      {isSelected ? <Check size={12} strokeWidth={2.8} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="field-group">
            <span>Regla rápida de reparto (opcional)</span>
            <textarea
              rows={2}
              value={routingRule}
              onChange={(e) => setRoutingRule(e.target.value)}
              placeholder="Ej. Un Kubi investiga y otro redacta el informe final"
            />
          </label>

          {error && <p className="form-error">{error}</p>}

          <div className="modal-actions-row">
            <button type="button" className="inspect-btn" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className="primary-btn create-submit-btn"
              disabled={submitting || selectedSlugs.length < 2}
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>{isEdit ? 'Guardando...' : 'Creando...'}</span>
                </>
              ) : (
                <>
                  <Users size={14} />
                  <span>{isEdit ? 'Guardar cambios' : 'Crear Equipo'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
