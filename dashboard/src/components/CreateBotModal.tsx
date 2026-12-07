import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Sparkles, X, Loader2, Palette, UserRound, Rotate3d } from 'lucide-react';
import type {
  BotInfo,
  ToyBodyType,
  ToyFaceStyle,
  ToyHeadAccessory,
} from '../types';
import { getReadableAccentColor, type ThemeMode } from '../utils/colorContrast';
import {
  normalizeBodyType,
  normalizeFaceStyle,
  normalizeHeadAccessory,
} from '../three/botRecipes';
import { HeaderBotStage3D } from './HeaderBotStage3D';

interface CreateBotModalProps {
  /** Si se pasa, el modal funciona en modo edición (PUT /api/bots/:slug) */
  initial?: BotInfo | null;
  theme?: ThemeMode;
  onCreated: (bot: BotInfo) => void;
  onClose: () => void;
}

type StudioTab = 'identity' | 'appearance';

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
  { value: 'retroRobot', label: 'Robot Retro' },
  { value: 'bentoFolder', label: 'Cajita Bento' },
  { value: 'owlCapsule', label: 'Búho-Cápsula' },
  { value: 'miniCrt', label: 'Mini Monitor CRT' },
  { value: 'kuboAstro', label: 'Kubo Astro' },
  { value: 'kuboBoom', label: 'Kubo Boom' },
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
  { value: 'curiousBento', label: 'Curiosos Prolijos' },
];

const ACCESSORY_OPTIONS: Array<{ value: '' | ToyHeadAccessory; label: string }> = [
  { value: '', label: 'Automático (accesorio único)' },
  { value: 'none', label: 'Ninguno (Limpio)' },
  { value: 'streetCap', label: 'Gorra Street' },
  { value: 'chunkyHeadphones', label: 'Auriculares Chunky' },
  { value: 'miniCrown', label: 'Coronita Mini' },
  { value: 'beanieHat', label: 'Gorrito Beanie' },
  { value: 'retroAntenna', label: 'Antenita Retro' },
  { value: 'leafSprout', label: 'Brote / Hojita' },
];

function summarizeShortRole(rawRole: string): string {
  const clean = rawRole.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Especialista personal';
  const firstSegment = clean.split(/[\n.·•,;]/)[0]?.trim() || clean;
  if (firstSegment.length <= 42) return firstSegment;
  return `${firstSegment.slice(0, 40).trimEnd()}…`;
}

export function CreateBotModal({
  initial,
  theme = 'dark',
  onCreated,
  onClose,
}: CreateBotModalProps) {
  const isEdit = Boolean(initial);
  const [activeTab, setActiveTab] = useState<StudioTab>('identity');
  const [name, setName] = useState(initial?.name ?? '');
  const [role, setRole] = useState(initial ? initial.editableRole ?? initial.role : '');
  const [personality, setPersonality] = useState(
    initial ? initial.personality ?? '' : 'Cercana, curiosa y directa en español rioplatense claro'
  );
  const [color, setColor] = useState((initial?.status.color ?? '#06B6D4').toUpperCase());
  const [bodyType, setBodyType] = useState<'' | ToyBodyType>(
    normalizeBodyType(initial?.status.bodyType) ?? ''
  );
  const [faceStyle, setFaceStyle] = useState<'' | ToyFaceStyle>(
    normalizeFaceStyle(initial?.status.faceStyle) ?? ''
  );
  const [headAccessory, setHeadAccessory] = useState<'' | ToyHeadAccessory>(
    normalizeHeadAccessory(initial?.status.headAccessory) ?? ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingColorRef = useRef<string | null>(null);
  const colorRafRef = useRef<number>(0);

  useEffect(() => {
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (colorRafRef.current) {
        window.cancelAnimationFrame(colorRafRef.current);
        colorRafRef.current = 0;
      }
      pendingColorRef.current = null;
    };
  }, []);

  const handleColorInputLive = (nextHex: string) => {
    const normalizedHex = nextHex.toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(normalizedHex)) return;
    pendingColorRef.current = normalizedHex;
    if (colorRafRef.current) return;
    colorRafRef.current = window.requestAnimationFrame(() => {
      colorRafRef.current = 0;
      const latest = pendingColorRef.current;
      pendingColorRef.current = null;
      if (latest) {
        setColor(latest);
      }
    });
  };

  const commitColorImmediate = (nextHex: string) => {
    const normalizedHex = nextHex.toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(normalizedHex)) return;
    if (colorRafRef.current) {
      window.cancelAnimationFrame(colorRafRef.current);
      colorRafRef.current = 0;
    }
    pendingColorRef.current = null;
    setColor(normalizedHex);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !role.trim()) {
      setActiveTab('identity');
      setError('Completá el nombre y el rol principal del bot.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        isEdit && initial ? `/api/bots/${encodeURIComponent(initial.slug)}` : '/api/bots',
        {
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
        }
      );
      const data = (await res.json()) as { ok?: boolean; bot?: BotInfo; error?: string };
      if (!res.ok || !data.bot) {
        throw new Error(
          data.error ||
            (isEdit ? 'No se pudieron guardar los cambios.' : 'No se pudo crear el bot.')
        );
      }
      onCreated(data.bot);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isEdit
            ? 'Error guardando el bot.'
            : 'Error creando el bot.'
      );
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
        .replace(/^-|-$/g, '') ||
      'nuevo-bot';
    return [
      {
        slug,
        name: name.trim() || 'Tu nuevo Kubo',
        role: role.trim() || 'Especialista personal',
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
          updatedAt: null,
        },
      },
    ];
  }, [initial?.slug, name, role, color, bodyType, faceStyle, headAccessory]);

  const submitAccent = useMemo(() => getReadableAccentColor(color, theme), [color, theme]);
  const shortRole = useMemo(() => summarizeShortRole(role), [role]);

  const studioThemeStyle = useMemo<CSSProperties>(() => {
    const { r, g, b } = submitAccent.rgb;
    const { r: gr, g: gg, b: gb } = submitAccent.glowRgb ?? submitAccent.rgb;
    return {
      '--studio-accent': submitAccent.accent,
      '--studio-accent-rgb': `${r}, ${g}, ${b}`,
      '--studio-glow-rgb': `${gr}, ${gg}, ${gb}`,
      '--studio-border': submitAccent.border,
      '--studio-soft': submitAccent.soft,
      '--studio-accent-text': submitAccent.textColor,
    } as CSSProperties;
  }, [submitAccent]);

  const displayName = name.trim() || 'Tu nuevo Kubo';

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-panel kubo-studio-modal"
        style={studioThemeStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Panel Izquierdo (40%) — Vitrina 3D en Vivo */}
        <aside className="kubo-studio-showcase" aria-label="Vista previa 3D en vivo">
          <div className="kubo-studio-showcase-glow" aria-hidden="true" />
          <div className="kubo-studio-stage-wrap">
            <HeaderBotStage3D
              bots={previewBots}
              size={188}
              theme={theme}
              showContactShadow
            />
          </div>
          <div className="kubo-studio-showcase-meta">
            <h3 className="kubo-studio-preview-name">{displayName}</h3>
            <span className="kubo-studio-role-pill" title={role.trim() || 'Especialista personal'}>
              {shortRole}
            </span>
          </div>
          <span className="kubo-studio-orbit-hint">
            <Rotate3d size={12} />
            <span>Arrastrá para girar</span>
          </span>
        </aside>

        {/* Panel Derecho (60%) — Configuración Limpia en 2 Pestañas */}
        <section className="kubo-studio-config">
          <header className="kubo-studio-header">
            <h2>{isEdit ? `Editar a ${initial?.name ?? 'Kubo'}` : 'Nuevo Kubo'}</h2>
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="Cerrar"
            >
              <X size={18} />
            </button>
          </header>

          <div className="kubo-studio-tabs" role="tablist" aria-label="Secciones de configuración">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'identity'}
              className={`kubo-studio-tab ${activeTab === 'identity' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('identity')}
            >
              <UserRound size={14} />
              <span>Identidad</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'appearance'}
              className={`kubo-studio-tab ${activeTab === 'appearance' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('appearance')}
            >
              <Palette size={14} />
              <span>Apariencia 3D</span>
            </button>
          </div>

          <form className="kubo-studio-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
            <div className="kubo-studio-form-body">
              {activeTab === 'identity' ? (
                <>
                  <label className="field-group kubo-studio-field">
                    <span>Nombre del bot</span>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Ej. Sofía · Encuestadora Pro"
                      autoFocus
                    />
                  </label>

                  <label className="field-group kubo-studio-field">
                    <span>Rol / Para qué sirve</span>
                    <textarea
                      rows={4}
                      value={role}
                      onChange={(e) => {
                        setRole(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Ej. Diseñar encuestas de satisfacción, redactar preguntas sin sesgo y analizar resultados en tablas claras"
                    />
                  </label>

                  <label className="field-group kubo-studio-field">
                    <span>Personalidad y Tono</span>
                    <input
                      type="text"
                      value={personality}
                      onChange={(e) => setPersonality(e.target.value)}
                      placeholder="Ej. Cercana, curiosa, español rioplatense claro"
                    />
                  </label>
                </>
              ) : (
                <>
                  <div className="field-group kubo-studio-field">
                    <span>Color principal</span>
                    <div className="color-picker-row kubo-studio-colors">
                      {VIBRANT_COLORS.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          className={`color-swatch ${
                            color.toUpperCase() === swatch.hex ? 'selected' : ''
                          }`}
                          style={{ background: swatch.hex }}
                          onClick={() => commitColorImmediate(swatch.hex)}
                          title={swatch.name}
                          aria-label={swatch.name}
                        />
                      ))}
                      <label className="custom-color-input" title="Elegir color personalizado">
                        <input
                          type="color"
                          value={color}
                          onInput={(e) => handleColorInputLive(e.currentTarget.value)}
                          onChange={(e) => commitColorImmediate(e.target.value)}
                        />
                        <span>{color}</span>
                      </label>
                    </div>
                  </div>

                  <div className="kubo-studio-select-stack">
                    <label className="field-group kubo-studio-field">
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

                    <label className="field-group kubo-studio-field">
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

                    <label className="field-group kubo-studio-field">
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
                </>
              )}

              {error && <p className="form-error">{error}</p>}
            </div>

            <footer className="kubo-studio-footer">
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
                    <span>{isEdit ? 'Guardar cambios' : 'Crear Kubo'}</span>
                  </>
                )}
              </button>
            </footer>
          </form>
        </section>
      </div>
    </div>
  );
}
