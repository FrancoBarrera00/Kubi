import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, X, Loader2 } from 'lucide-react';
import type {
  BotInfo,
  ToyBodyType,
  ToyFaceStyle,
  ToyHeadAccessory,
} from '../types';
import { getReadableAccentColor } from '../utils/colorContrast';
import { HeaderBotStage3D } from './HeaderBotStage3D';

interface CreateBotModalProps {
  /** Si se pasa, el modal funciona en modo edición (PUT /api/bots/:slug) */
  initial?: BotInfo | null;
  onCreated: (bot: BotInfo) => void;
  onClose: () => void;
}

const VIBRANT_COLORS = [
  { hex: '#06B6D4', name: 'Turquesa' },
  { hex: '#8B5CF6', name: 'Violeta' },
  { hex: '#F97316', name: 'Naranja' },
  { hex: '#EC4899', name: 'Rosa' },
  { hex: '#10B981', name: 'Esmeralda' },
  { hex: '#3B82F6', name: 'Azul' },
  { hex: '#EAB308', name: 'Dorado' },
  { hex: '#EF4444', name: 'Coral' },
];

const BODY_OPTIONS: Array<{ value: '' | ToyBodyType; label: string }> = [
  { value: '', label: 'Automático (silueta única)' },
  { value: 'organicCube', label: 'Cubo Orgánico' },
  { value: 'owlCapsule', label: 'Búho-Cápsula' },
  { value: 'androidChubby', label: 'Androide Porcelana' },
  { value: 'flameDrop', label: 'Gota Creativa' },
  { value: 'hoodedSphere', label: 'Esfera Encapuchada' },
  { value: 'bentoFolder', label: 'Cajita Bento' },
  { value: 'softCloud', label: 'Nube Suave' },
  { value: 'cuteGhost', label: 'Fantasmita' },
  { value: 'roundedDiamond', label: 'Diamante Redondeado' },
  { value: 'retroRobot', label: 'Robot Retro' },
];

const FACE_OPTIONS: Array<{ value: '' | ToyFaceStyle; label: string }> = [
  { value: '', label: 'Automático (expresión única)' },
  { value: 'minimalDots', label: 'Minimalista | |' },
  { value: 'sparkleBlush', label: 'Brillantes Expresivos' },
  { value: 'ledVisor', label: 'Visor LED' },
  { value: 'owlAnalytical', label: 'Analíticos con Cejas' },
  { value: 'chillRelaxed', label: 'Chill / Relajados' },
  { value: 'scannerMonocle', label: 'Monóculo Escáner' },
  { value: 'happyArcs', label: 'Felices ^ ^' },
  { value: 'architectSpecs', label: 'Anteojos Arquitecto' },
  { value: 'curiousBento', label: 'Curiosos Prolijos' },
];

const ACCESSORY_OPTIONS: Array<{ value: '' | ToyHeadAccessory; label: string }> = [
  { value: '', label: 'Automático (accesorio único)' },
  { value: 'techVisorBadge', label: 'Visera Técnica + Insignia' },
  { value: 'compassAntenna', label: 'Antena Brújula' },
  { value: 'chestCoreHalo', label: 'Halo Orbital + Núcleo' },
  { value: 'studioHeadphones', label: 'Auriculares de Estudio' },
  { value: 'twinAtomRings', label: 'Anillos Orbitales' },
  { value: 'articulatedTab', label: 'Pestaña Articulada' },
];

export function CreateBotModal({ initial, onCreated, onClose }: CreateBotModalProps) {
  const isEdit = Boolean(initial);
  const [name, setName] = useState(initial?.name ?? '');
  const [role, setRole] = useState(initial ? initial.editableRole ?? initial.role : '');
  const [personality, setPersonality] = useState(
    initial ? initial.personality ?? '' : 'Cercana, curiosa y directa en español rioplatense claro'
  );
  const [color, setColor] = useState((initial?.status.color ?? '#06B6D4').toUpperCase());
  const [bodyType, setBodyType] = useState<'' | ToyBodyType>(initial?.status.bodyType ?? '');
  const [faceStyle, setFaceStyle] = useState<'' | ToyFaceStyle>(initial?.status.faceStyle ?? '');
  const [headAccessory, setHeadAccessory] = useState<'' | ToyHeadAccessory>(
    initial?.status.headAccessory ?? ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingColorRef = useRef<string | null>(null);
  const colorRafRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (colorRafRef.current) {
        window.cancelAnimationFrame(colorRafRef.current);
      }
    };
  }, []);

  const handleColorInputChange = (nextHex: string) => {
    pendingColorRef.current = nextHex.toUpperCase();
    if (colorRafRef.current) return;
    colorRafRef.current = window.requestAnimationFrame(() => {
      colorRafRef.current = 0;
      if (pendingColorRef.current) {
        setColor(pendingColorRef.current);
      }
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !role.trim()) {
      setError('Completá el nombre y el rol principal del bot.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(isEdit && initial ? `/api/bots/${encodeURIComponent(initial.slug)}` : '/api/bots', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          role: role.trim(),
          personality: personality.trim(),
          color,
          ...(bodyType ? { bodyType } : {}),
          ...(faceStyle ? { faceStyle } : {}),
          ...(headAccessory ? { headAccessory } : {}),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; bot?: BotInfo; error?: string };
      if (!res.ok || !data.bot) {
        throw new Error(data.error || (isEdit ? 'No se pudieron guardar los cambios.' : 'No se pudo crear el bot.'));
      }
      onCreated(data.bot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : isEdit ? 'Error guardando el bot.' : 'Error creando el bot.');
    } finally {
      setSubmitting(false);
    }
  };

  const previewBots = useMemo<BotInfo[]>(() => {
    const slug =
      initial?.slug ||
      name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'nuevo-bot';
    return [
      {
        slug,
        name: name.trim() || 'Nuevo Bot',
        role: role.trim() || 'Especialista',
        skills: [],
        memoria: '',
        avatarUrl: null,
        workspaceFiles: [],
        status: {
          state: 'idle',
          currentTask: '',
          progress: 0,
          color,
          shape: 'circle',
          accessory: 'none',
          bodyType: bodyType || undefined,
          faceStyle: faceStyle || undefined,
          headAccessory: headAccessory || undefined,
          floatingProp: initial?.status.floatingProp,
          updatedAt: null,
        },
      },
    ];
  }, [name, role, color, bodyType, faceStyle, headAccessory]);

  const submitAccent = useMemo(() => getReadableAccentColor(color), [color]);

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-panel modal-panel-md" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header create-bot-modal-header">
          <div className="modal-title-group">
            <HeaderBotStage3D bots={previewBots} size={76} />
            <div>
              <h2>{isEdit ? `Editar a ${initial?.name ?? 'bot'}` : 'Crear Bot Nuevo'}</h2>
              <p className="modal-subtitle">
                {isEdit
                  ? 'Vista previa en vivo · Actualiza AGENTS.md y su Designer Toy 3D'
                  : 'Vista previa en vivo · Genera carpeta, AGENTS.md y Designer Toy 3D'}
              </p>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </header>

        <form className="modal-body" onSubmit={(e) => void handleSubmit(e)}>
          <label className="field-group">
            <span>Nombre del bot</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Sofía · Encuestadora Pro"
              autoFocus
              required
            />
          </label>

          <label className="field-group">
            <span>Rol / Para qué sirve</span>
            <textarea
              rows={3}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="Ej. Diseñar encuestas de satisfacción, redactar preguntas sin sesgo y analizar resultados en tablas claras"
              required
            />
          </label>

          <label className="field-group">
            <span>Personalidad y Tono</span>
            <input
              type="text"
              value={personality}
              onChange={(e) => setPersonality(e.target.value)}
              placeholder="Ej. Cercana, curiosa, español rioplatense claro"
            />
          </label>

          <div className="field-group">
            <span>Color principal (tiñe su Designer Toy 3D y su chat)</span>
            <div className="color-picker-row">
              {VIBRANT_COLORS.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`color-swatch ${
                    color.toUpperCase() === swatch.hex ? 'selected' : ''
                  }`}
                  style={{ background: swatch.hex }}
                  onClick={() => setColor(swatch.hex)}
                  title={swatch.name}
                  aria-label={swatch.name}
                />
              ))}
              <label className="custom-color-input" title="Elegir color libre">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => handleColorInputChange(e.target.value)}
                />
                <span>{color}</span>
              </label>
            </div>
          </div>

          <div className="visual-style-grid visual-style-grid-3">
            <label className="field-group">
              <span>Silueta 3D</span>
              <select
                value={bodyType}
                onChange={(e) => setBodyType(e.target.value as '' | ToyBodyType)}
              >
                {BODY_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field-group">
              <span>Estilo de Cara / Ojos</span>
              <select
                value={faceStyle}
                onChange={(e) => setFaceStyle(e.target.value as '' | ToyFaceStyle)}
              >
                {FACE_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field-group">
              <span>Accesorio 3D</span>
              <select
                value={headAccessory}
                onChange={(e) => setHeadAccessory(e.target.value as '' | ToyHeadAccessory)}
              >
                {ACCESSORY_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {error && <p className="form-error">{error}</p>}

          <div className="modal-actions-row">
            <button type="button" className="inspect-btn" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className="primary-btn create-submit-btn"
              style={{
                background: submitAccent.accent,
                color: submitAccent.textColor,
                border: `1px solid ${submitAccent.surfaceBorder}`,
              }}
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>{isEdit ? 'Guardando...' : 'Creando...'}</span>
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  <span>{isEdit ? 'Guardar cambios' : 'Crear Bot 3D'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
