import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import {
  Sparkles,
  X,
  Loader2,
  Palette,
  UserRound,
  Rotate3d,
  Upload,
  ShieldCheck,
  Globe,
  Image as ImageIcon,
  Monitor,
  Play,
  FileSpreadsheet,
} from 'lucide-react';
import { ConnectorIcon, getConnectorShortName } from './ConnectorIcon';
import { apiFetch } from '../utils/apiClient';
import type {
  BotInfo,
  BotToolPermissions,
  PublicConnectorStatus,
  ToyBodyType,
  ToyFaceStyle,
  ToyHeadAccessory,
} from '../types';
import { getReadableAccentColor, type ThemeMode } from '../utils/colorContrast';
import { buildGeminiHeaders } from '../utils/geminiStorage';
import {
  normalizeBodyType,
  normalizeFaceStyle,
  normalizeHeadAccessory,
  resolveBotRecipe,
} from '../three/botRecipes';
import { HeaderBotStage3D } from './HeaderBotStage3D';

interface CreateBotModalProps {
  /** Si se pasa, el modal funciona en modo edición (PUT /api/bots/:slug) */
  initial?: BotInfo | null;
  theme?: ThemeMode;
  onCreated: (bot: BotInfo) => void;
  onOpenConnectors?: () => void;
  onClose: () => void;
}

type StudioTab = 'identity' | 'appearance' | 'permissions';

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
  { value: '', label: 'Automático' },
  { value: 'organicCube', label: 'Kubi Orgánico' },
  { value: 'retroRobot', label: 'Kubi Robot' },
  { value: 'bentoFolder', label: 'Kubi Bento' },
  { value: 'owlCapsule', label: 'Kubi Búho' },
  { value: 'miniCrt', label: 'Kubi Monitor' },
  { value: 'kuboAstro', label: 'Kubi Astro' },
  { value: 'kuboBoom', label: 'Kubi Boom' },
];

const FACE_OPTIONS: Array<{ value: '' | ToyFaceStyle; label: string }> = [
  { value: '', label: 'Automático' },
  { value: 'minimalDots', label: 'Minimalista' },
  { value: 'sparkleBlush', label: 'Brillante' },
  { value: 'ledVisor', label: 'Visor LED' },
  { value: 'owlAnalytical', label: 'Analítico' },
  { value: 'chillRelaxed', label: 'Relajado' },
  { value: 'scannerMonocle', label: 'Monóculo' },
  { value: 'happyArcs', label: 'Feliz' },
  { value: 'curiousBento', label: 'Curioso' },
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

const DEFAULT_PERSONALITY = 'Cercana, curiosa y directa en español rioplatense claro';
const PREVIEW_NEW_BOT_SLUG = 'nuevo-bot';

function summarizeShortRole(rawRole: string): string {
  const firstLine =
    rawRole
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) =>
        line
          .replace(/^#+\s*/, '')
          .replace(/^[-*•]\s*/, '')
          .replace(/\*\*/g, '')
          .trim()
      )
      .find((line) => line.length > 0) ?? '';
  if (!firstLine) return 'Especialista personal';
  const stripped = firstLine
    .replace(/^(?:Sos|Soy|Eres)\s+[^,.—–:\-]{1,42}[,.—–:\-]\s*/i, '')
    .replace(/^(?:Sos|Soy|Eres)\s+(?:un|una)?\s*/i, '')
    .replace(
      /^(?:especialista|asistente|experto|experta|bot)\s+(?:personal\s+)?(?:(?:dedicado|dedicada|enfocado|enfocada|especializado|especializada)\s+(?:a|en)\b|en\b)\s*[:;\-—–]?\s*/i,
      ''
    )
    .replace(/^tu\s+(?:rol|misión|objetivo)\s+es\s*/i, '')
    .replace(/^[:;\-—–,\s]+/, '')
    .trim();
  const base = stripped || firstLine;
  const firstSegment = base.split(/[.·•;:|,]/)[0]?.trim() || base;
  const words = firstSegment.split(/\s+/).filter(Boolean).slice(0, 5).join(' ');
  const capitalized = words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Especialista personal';
  if (capitalized.length <= 38) return capitalized;
  return `${capitalized.slice(0, 36).trimEnd()}…`;
}

export function CreateBotModal({
  initial,
  theme = 'dark',
  onCreated,
  onOpenConnectors,
  onClose,
}: CreateBotModalProps) {
  const isEdit = Boolean(initial);
  const [activeTab, setActiveTab] = useState<StudioTab>('identity');
  const [name, setName] = useState(initial?.name ?? '');
  const [role, setRole] = useState(initial ? initial.editableRole ?? initial.role : '');
  const [customShortRole, setCustomShortRole] = useState(initial?.shortRole ?? '');
  const [personality, setPersonality] = useState(
    initial ? initial.personality ?? '' : DEFAULT_PERSONALITY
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
  const [toolPermissions, setToolPermissions] = useState<BotToolPermissions>(() => ({
    googleSearch: initial?.toolPermissions?.googleSearch !== false,
    imageGeneration: initial?.toolPermissions?.imageGeneration !== false,
    officeDocuments: initial?.toolPermissions?.officeDocuments !== false,
    localPc: initial?.toolPermissions?.localPc !== false,
    webAndYoutube: initial?.toolPermissions?.webAndYoutube !== false,
    disabledConnectors: initial?.toolPermissions?.disabledConnectors ?? [],
  }));
  const [catalogConnectors, setCatalogConnectors] = useState<PublicConnectorStatus[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [enhancingRole, setEnhancingRole] = useState(false);
  const [roleNotice, setRoleNotice] = useState<{ kind: 'info' | 'warn'; text: string } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const pendingColorRef = useRef<string | null>(null);
  const colorRafRef = useRef<number>(0);
  const importInputRef = useRef<HTMLInputElement | null>(null);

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
    if (activeTab !== 'permissions' || catalogConnectors.length > 0) return;
    fetch('/api/connectors', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { connectors?: PublicConnectorStatus[] }) => {
        if (Array.isArray(d.connectors)) setCatalogConnectors(d.connectors);
      })
      .catch(() => undefined);
  }, [activeTab, catalogConnectors.length]);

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

  const canEnhanceRole =
    !enhancingRole && !submitting && (name.trim().length >= 2 || role.trim().length >= 3);

  const handleEnhanceRole = async () => {
    if (!canEnhanceRole) return;
    setEnhancingRole(true);
    setRoleNotice(null);
    setError(null);
    try {
      const res = await apiFetch('/api/bots/enhance-role', {
        method: 'POST',
        headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          name: name.trim(),
          idea: role.trim(),
          tone: personality.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        shortRole?: string;
        professionalRole?: string;
        suggestedTone?: string;
        error?: string;
      };
      if (!res.ok || !data.professionalRole) {
        setRoleNotice({
          kind: 'warn',
          text:
            data.error ||
            'No se pudo armar el rol automáticamente. Podés escribirlo o pegar uno manualmente.',
        });
        return;
      }
      setRole(data.professionalRole);
      if (data.shortRole?.trim()) {
        setCustomShortRole(data.shortRole.trim());
      }
      const currentTone = personality.trim();
      if (
        data.suggestedTone?.trim() &&
        (!currentTone || currentTone === DEFAULT_PERSONALITY)
      ) {
        setPersonality(data.suggestedTone.trim());
      }
      setRoleNotice({
        kind: 'info',
        text: 'Rol profesional listo. Podés ajustarlo antes de crear el Kubi.',
      });
    } catch {
      setRoleNotice({
        kind: 'warn',
        text: 'No se pudo conectar con el generador. Probá de nuevo o pegá tu rol manualmente.',
      });
    } finally {
      setEnhancingRole(false);
    }
  };

  const handleImportMarkdown = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const raw = (await file.text()).trim();
      if (!raw) {
        setRoleNotice({ kind: 'warn', text: `El archivo "${file.name}" está vacío.` });
        return;
      }
      setRole(raw);
      setCustomShortRole('');
      if (error) setError(null);
      setRoleNotice({
        kind: 'info',
        text: `Rol importado desde ${file.name}.`,
      });
    } catch {
      setRoleNotice({ kind: 'warn', text: `No se pudo leer "${file.name}".` });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !role.trim()) {
      setActiveTab('identity');
      setError('Completá el nombre y el rol principal del Kubi.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const resolvedShortRole = customShortRole.trim() || summarizeShortRole(role);
      const fallbackRecipe = !isEdit ? resolveBotRecipe(PREVIEW_NEW_BOT_SLUG, color) : null;
      const resolvedBodyType = bodyType || fallbackRecipe?.bodyType;
      const resolvedFaceStyle = faceStyle || fallbackRecipe?.faceStyle;
      const resolvedHeadAccessory = headAccessory || fallbackRecipe?.headAccessory;
      const res = await apiFetch(
        isEdit && initial ? `/api/bots/${encodeURIComponent(initial.slug)}` : '/api/bots',
        {
          method: isEdit ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            role: role.trim(),
            shortRole: resolvedShortRole,
            personality: personality.trim(),
            color,
            toolPermissions,
            ...(resolvedBodyType ? { bodyType: resolvedBodyType } : {}),
            ...(resolvedFaceStyle ? { faceStyle: resolvedFaceStyle } : {}),
            ...(resolvedHeadAccessory ? { headAccessory: resolvedHeadAccessory } : {}),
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
    const slug = initial?.slug || PREVIEW_NEW_BOT_SLUG;
    return [
      {
        slug,
        name: initial?.name || 'Tu nuevo Kubi',
        role: 'Especialista personal',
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
  }, [initial?.slug, initial?.name, color, bodyType, faceStyle, headAccessory]);

  const submitAccent = useMemo(() => getReadableAccentColor(color, theme), [color, theme]);
  const shortRole = useMemo(
    () => customShortRole.trim() || summarizeShortRole(role),
    [customShortRole, role]
  );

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

  const displayName = name.trim() || 'Tu nuevo Kubi';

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
            <h2>{isEdit ? `Editar a ${initial?.name ?? 'Kubi'}` : 'Nuevo Kubi'}</h2>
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
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'permissions'}
              className={`kubo-studio-tab ${activeTab === 'permissions' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('permissions')}
            >
              <ShieldCheck size={14} />
              <span>Permisos</span>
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

                  <div className="field-group kubo-studio-field">
                    <div className="kubo-studio-field-head">
                      <label htmlFor="kubo-role-textarea">Rol / Para qué sirve</label>
                      <div className="kubo-studio-role-actions">
                        <button
                          type="button"
                          className="kubo-studio-role-btn is-primary"
                          onClick={() => void handleEnhanceRole()}
                          disabled={!canEnhanceRole}
                          title="Transforma una idea breve en un rol profesional con Gemini"
                        >
                          {enhancingRole ? (
                            <>
                              <Loader2 size={12} className="spin" />
                              <span>Armando rol...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles size={12} />
                              <span>Armar rol profesional</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="kubo-studio-role-btn"
                          onClick={() => importInputRef.current?.click()}
                          disabled={enhancingRole || submitting}
                          title="Importar un archivo .md o .txt armado en Gemini o AI Studio"
                        >
                          <Upload size={12} />
                          <span>Importar .md</span>
                        </button>
                        <input
                          ref={importInputRef}
                          type="file"
                          accept=".md,.txt,text/markdown,text/plain"
                          className="kubo-studio-file-input"
                          onChange={(ev) => void handleImportMarkdown(ev)}
                          aria-label="Importar rol desde archivo Markdown o texto"
                        />
                      </div>
                    </div>
                    <textarea
                      id="kubo-role-textarea"
                      rows={4}
                      value={role}
                      onChange={(e) => {
                        setRole(e.target.value);
                        if (customShortRole) setCustomShortRole('');
                        if (roleNotice) setRoleNotice(null);
                        if (error) setError(null);
                      }}
                      placeholder="Ej. Diseñar encuestas de satisfacción, redactar preguntas sin sesgo y analizar resultados en tablas claras"
                    />
                    {roleNotice && (
                      <p
                        className={`kubo-studio-inline-hint ${
                          roleNotice.kind === 'warn' ? 'is-warn' : 'is-info'
                        }`}
                        role="status"
                      >
                        {roleNotice.text}
                      </p>
                    )}
                  </div>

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
              ) : activeTab === 'appearance' ? (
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
              ) : (
                <div className="kubo-perms-panel">
                  <div className="kubo-perms-list">
                    <label className="kubo-perm-toggle-row">
                      <span className="kubo-perm-row-left">
                        <span className="kubo-app-icon-badge is-compact" style={{ background: 'rgba(56, 189, 248, 0.16)', color: '#0284C7' }}>
                          <Globe size={13} />
                        </span>
                        <span className="kubo-perm-texts">
                          <strong>Google Search</strong>
                          <span>Web en tiempo real y fuentes citadas</span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={toolPermissions.googleSearch !== false}
                        onChange={(e) =>
                          setToolPermissions((prev) => ({
                            ...prev,
                            googleSearch: e.target.checked,
                          }))
                        }
                      />
                    </label>

                    <label className="kubo-perm-toggle-row">
                      <span className="kubo-perm-row-left">
                        <span className="kubo-app-icon-badge is-compact" style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#D97706' }}>
                          <ImageIcon size={13} />
                        </span>
                        <span className="kubo-perm-texts">
                          <strong>Nano Banana 2.1</strong>
                          <span>Editar fotos y generar imágenes</span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={toolPermissions.imageGeneration !== false}
                        onChange={(e) =>
                          setToolPermissions((prev) => ({
                            ...prev,
                            imageGeneration: e.target.checked,
                          }))
                        }
                      />
                    </label>

                    <label className="kubo-perm-toggle-row">
                      <span className="kubo-perm-row-left">
                        <span className="kubo-app-icon-badge is-compact" style={{ background: 'rgba(99, 102, 241, 0.16)', color: '#4F46E5' }}>
                          <FileSpreadsheet size={13} />
                        </span>
                        <span className="kubo-perm-texts">
                          <strong>Crear documentos (Excel, Word, PowerPoint, PDF)</strong>
                          <span>Planillas, informes y entregables en el workspace</span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={toolPermissions.officeDocuments !== false}
                        onChange={(e) =>
                          setToolPermissions((prev) => ({
                            ...prev,
                            officeDocuments: e.target.checked,
                          }))
                        }
                      />
                    </label>

                    <label className="kubo-perm-toggle-row">
                      <span className="kubo-perm-row-left">
                        <span className="kubo-app-icon-badge is-compact" style={{ background: 'rgba(16, 185, 129, 0.16)', color: '#059669' }}>
                          <Monitor size={13} />
                        </span>
                        <span className="kubo-perm-texts">
                          <strong>PC y Carpetas (acceso a archivos locales)</strong>
                          <span>Specs, Descargas y orden de carpetas con confirmación</span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={toolPermissions.localPc !== false}
                        onChange={(e) =>
                          setToolPermissions((prev) => ({
                            ...prev,
                            localPc: e.target.checked,
                          }))
                        }
                      />
                    </label>

                    <label className="kubo-perm-toggle-row">
                      <span className="kubo-perm-row-left">
                        <span className="kubo-app-icon-badge is-compact" style={{ background: 'rgba(239, 68, 68, 0.15)', color: '#DC2626' }}>
                          <Play size={13} />
                        </span>
                        <span className="kubo-perm-texts">
                          <strong>Web y YouTube</strong>
                          <span>Leer links, videos y transcripciones</span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={toolPermissions.webAndYoutube !== false}
                        onChange={(e) =>
                          setToolPermissions((prev) => ({
                            ...prev,
                            webAndYoutube: e.target.checked,
                          }))
                        }
                      />
                    </label>
                  </div>

                  {catalogConnectors.length > 0 && (
                    <div className="kubo-perms-connectors-sec">
                      <div className="kubo-perms-sec-head">
                        <span>Apps y MCP</span>
                        {onOpenConnectors && (
                          <button
                            type="button"
                            className="kubo-studio-role-btn"
                            onClick={onOpenConnectors}
                          >
                            Ajustes
                          </button>
                        )}
                      </div>
                      <div className="kubo-perms-chips-grid">
                        {catalogConnectors.map((conn) => {
                          const isAllowed = !(toolPermissions.disabledConnectors ?? []).includes(
                            conn.id
                          );
                          const shortLabel = getConnectorShortName(conn.id, conn.name);
                          return (
                            <label
                              key={conn.id}
                              className={`kubo-perm-chip ${isAllowed ? 'is-allowed' : 'is-blocked'}`}
                              title={
                                conn.connected
                                  ? `${shortLabel} · Conectado`
                                  : `${shortLabel} · Desconectado en Ajustes`
                              }
                            >
                              <input
                                type="checkbox"
                                checked={isAllowed}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setToolPermissions((prev) => {
                                    const cur = new Set(prev.disabledConnectors ?? []);
                                    if (checked) cur.delete(conn.id);
                                    else cur.add(conn.id);
                                    return { ...prev, disabledConnectors: Array.from(cur) };
                                  });
                                }}
                              />
                              <ConnectorIcon id={conn.id} size={12} compact />
                              <span>{shortLabel}</span>
                              <small className={conn.connected ? 'is-on' : ''}>
                                {conn.connected ? 'On' : 'Off'}
                              </small>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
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
                    <span>{isEdit ? 'Guardar cambios' : 'Crear Kubi'}</span>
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
