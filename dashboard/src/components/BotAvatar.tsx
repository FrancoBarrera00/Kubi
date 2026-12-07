import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  STATE_META,
  type BotInfo,
  type BotState,
  type ToyBodyType,
  type ToyFaceStyle,
  type ToyHeadAccessory,
} from '../types';
import { type BotToyRecipe } from '../three/botRecipes';
import {
  buildPortraitSignature,
  getCachedBotPortrait,
  renderBotPortraitDataUrl,
} from '../three/botPortraitRenderer';

export interface BotAvatarProps {
  bot?: BotInfo | null;
  slug?: string;
  name?: string;
  color?: string;
  state?: BotState;
  bodyType?: ToyBodyType;
  faceStyle?: ToyFaceStyle;
  headAccessory?: ToyHeadAccessory;
  size?: number;
  showStatusDot?: boolean;
  interactiveHalo?: boolean;
  animated?: boolean;
  fastPreview?: boolean;
  className?: string;
}

/**
 * Ilustración SVG vectorial fiel a la receta del Designer Toy (10 siluetas + 9 rostros + 6 accesorios).
 * Garantiza renderizado instantáneo en 0ms (60 FPS al arrastrar el color picker) y fallback nítido.
 */
const ToyVectorPortrait = memo(function ToyVectorPortrait({
  recipe,
}: {
  recipe: BotToyRecipe;
}) {
  const {
    bodyType,
    faceStyle,
    headAccessory,
    primaryColor,
    secondaryColor,
    metalColor,
    emissiveColor,
  } = recipe;

  return (
    <svg
      viewBox="0 0 64 64"
      className="bot-avatar-svg"
      aria-hidden="true"
      focusable="false"
    >
      {/* Accesorio trasero / superior */}
      {headAccessory === 'retroAntenna' && (
        <g>
          <line
            x1="32"
            y1="8"
            x2="32"
            y2="16"
            stroke={metalColor}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="32" cy="6.5" r="3.2" fill={emissiveColor} />
        </g>
      )}
      {headAccessory === 'leafSprout' && (
        <g>
          <path d="M32 16 Q32.5 11 32 7.5" stroke="#10B981" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          <ellipse cx="27.2" cy="8.5" rx="4.5" ry="2.2" transform="rotate(-24 27.2 8.5)" fill="#34D399" />
          <ellipse cx="36.8" cy="8.5" rx="4.5" ry="2.2" transform="rotate(24 36.8 8.5)" fill="#34D399" />
        </g>
      )}
      {headAccessory === 'miniCrown' && (
        <g transform="translate(4 0) rotate(12 32 13)">
          <polygon points="24,16 25.5,9 29,12.5 32,7.5 35,12.5 38.5,9 40,16" fill="#F5B82E" />
        </g>
      )}

      {/* Silueta principal del cuerpo (7 formas coherentes Kubo) */}
      {bodyType === 'owlCapsule' && (
        <g>
          <path d="M18 19 C17 12 22 11 25 17 Z" fill={primaryColor} />
          <path d="M46 19 C47 12 42 11 39 17 Z" fill={primaryColor} />
          <rect x="14" y="15" width="36" height="39" rx="18" fill={primaryColor} />
          <ellipse cx="32" cy="43" rx="12" ry="9" fill={recipe.softAccentColor} opacity="0.92" />
        </g>
      )}
      {bodyType === 'organicCube' && (
        <g>
          <rect x="13" y="15" width="38" height="37" rx="13" fill={primaryColor} />
          <rect x="20" y="40" width="24" height="9" rx="4.5" fill={recipe.softAccentColor} opacity="0.9" />
        </g>
      )}
      {bodyType === 'bentoFolder' && (
        <g>
          <rect x="12" y="23" width="40" height="28" rx="9" fill={primaryColor} />
          <rect x="11.5" y="15.5" width="41" height="10" rx="5" fill={recipe.softAccentColor} />
          <rect x="11.5" y="42.5" width="41" height="3.2" rx="1.5" fill={secondaryColor} />
        </g>
      )}
      {bodyType === 'retroRobot' && (
        <g>
          <rect x="12.5" y="15" width="39" height="30" rx="7.5" fill={primaryColor} />
          <rect x="16" y="18.5" width="32" height="21" rx="5" fill={recipe.softAccentColor} opacity="0.35" />
          <rect x="21" y="46" width="22" height="6.5" rx="3" fill={secondaryColor} />
        </g>
      )}
      {bodyType === 'miniCrt' && (
        <g>
          <rect x="13" y="15" width="38" height="29" rx="9" fill={primaryColor} />
          <rect x="17" y="19" width="30" height="20" rx="6" fill={recipe.softAccentColor} opacity="0.4" />
          <rect x="17" y="43.5" width="30" height="8" rx="4" fill={secondaryColor} />
        </g>
      )}
      {bodyType === 'kuboAstro' && (
        <g>
          <rect x="16" y="13" width="32" height="41" rx="16" fill={primaryColor} />
          <rect x="16" y="36" width="32" height="3" rx="1.5" fill={secondaryColor} />
        </g>
      )}
      {bodyType === 'kuboBoom' && (
        <g>
          <rect x="16" y="13" width="32" height="40" rx="9" fill={primaryColor} />
          <rect x="20" y="39" width="24" height="10" rx="4" fill={recipe.softAccentColor} opacity="0.9" />
        </g>
      )}

      {/* Accesorios frontales / laterales */}
      {headAccessory === 'chunkyHeadphones' && (
        <g>
          <path d="M13 33 A19 19 0 0 1 51 33" fill="none" stroke={secondaryColor} strokeWidth="4" />
          <rect x="8.5" y="26" width="7" height="14" rx="3.5" fill={emissiveColor} />
          <rect x="48.5" y="26" width="7" height="14" rx="3.5" fill={emissiveColor} />
        </g>
      )}
      {headAccessory === 'streetCap' && (
        <g>
          <path d="M18 19 C19 11 45 11 46 19 Z" fill={secondaryColor} />
          <path d="M17 19 Q32 15.5 49 20 L47 22.5 Q32 18.5 19 22 Z" fill={secondaryColor} />
        </g>
      )}
      {headAccessory === 'beanieHat' && (
        <g>
          <circle cx="32" cy="9" r="3" fill={recipe.softAccentColor} />
          <path d="M18 19 C19 10 45 10 46 19 Z" fill={secondaryColor} />
          <rect x="17" y="16.5" width="30" height="4.5" rx="2.2" fill={recipe.softAccentColor} />
        </g>
      )}

      {/* Rostro y Expresión (8 estilos) */}
      {faceStyle === 'ledVisor' && (
        <g>
          <rect
            x="18"
            y="25"
            width="28"
            height="13"
            rx="6.5"
            fill="#070B14"
            stroke={metalColor}
            strokeWidth="1.2"
          />
          <rect x="23" y="28.5" width="4.2" height="6" rx="2.1" fill={emissiveColor} />
          <rect x="36.8" y="28.5" width="4.2" height="6" rx="2.1" fill={emissiveColor} />
        </g>
      )}
      {faceStyle === 'owlAnalytical' && (
        <g>
          <circle cx="25" cy="31" r="2.6" fill="#0B0F19" />
          <circle cx="39" cy="31" r="2.6" fill="#0B0F19" />
          <circle cx="25" cy="31" r="5.8" fill="none" stroke={metalColor} strokeWidth="1.8" />
          <circle cx="39" cy="31" r="5.8" fill="none" stroke={metalColor} strokeWidth="1.8" />
          <line x1="30.8" y1="31" x2="33.2" y2="31" stroke={metalColor} strokeWidth="1.8" />
          <polygon points="32,34.5 34.6,38 29.4,38" fill={metalColor} />
        </g>
      )}
      {faceStyle === 'sparkleBlush' && (
        <g>
          <circle cx="25" cy="33" r="3.6" fill="#0B0F19" />
          <circle cx="39" cy="33" r="3.6" fill="#0B0F19" />
          <circle cx="26.2" cy="31.8" r="1.3" fill="#FFFFFF" />
          <circle cx="40.2" cy="31.8" r="1.3" fill="#FFFFFF" />
          <ellipse cx="20" cy="37.5" rx="2.8" ry="1.6" fill="#FB7185" opacity="0.75" />
          <ellipse cx="44" cy="37.5" rx="2.8" ry="1.6" fill="#FB7185" opacity="0.75" />
        </g>
      )}
      {faceStyle === 'scannerMonocle' && (
        <g>
          <rect x="23" y="29.5" width="3.6" height="6.5" rx="1.8" fill="#E9D5FF" />
          <circle cx="39" cy="32.5" r="5.8" fill="#082F49" stroke={metalColor} strokeWidth="2" />
          <circle cx="39" cy="32.5" r="2.4" fill={emissiveColor} />
        </g>
      )}
      {faceStyle === 'curiousBento' && (
        <g>
          <circle cx="25.5" cy="31" r="2.8" fill="#0B0F19" />
          <circle cx="38.5" cy="31" r="2.8" fill="#0B0F19" />
          <circle cx="26.3" cy="30" r="1" fill="#FFFFFF" />
          <circle cx="39.3" cy="30" r="1" fill="#FFFFFF" />
          <path
            d="M29.5 35.5 Q32 37.8 34.5 35.5"
            fill="none"
            stroke="#0B0F19"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </g>
      )}
      {faceStyle === 'minimalDots' && (
        <g>
          <rect x="23.5" y="27.5" width="3.4" height="8.5" rx="1.7" fill="#0B0F19" />
          <rect x="37.1" y="27.5" width="3.4" height="8.5" rx="1.7" fill="#0B0F19" />
        </g>
      )}
      {faceStyle === 'chillRelaxed' && (
        <g>
          <circle cx="25" cy="32.5" r="3" fill="#0B0F19" />
          <circle cx="39" cy="32.5" r="3" fill="#0B0F19" />
          <rect x="21" y="28" width="8" height="3.6" rx="1.2" fill={secondaryColor} />
          <rect x="35" y="28" width="8" height="3.6" rx="1.2" fill={secondaryColor} />
          <path
            d="M29 37.2 Q32.5 38.8 36 36.2"
            fill="none"
            stroke="#0B0F19"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </g>
      )}
      {faceStyle === 'happyArcs' && (
        <g>
          <path
            d="M21.5 33 Q25 28 28.5 33"
            fill="none"
            stroke="#0B0F19"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M35.5 33 Q39 28 42.5 33"
            fill="none"
            stroke="#0B0F19"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <ellipse cx="20.5" cy="36.5" rx="2.5" ry="1.4" fill="#FB7185" opacity="0.7" />
          <ellipse cx="43.5" cy="36.5" rx="2.5" ry="1.4" fill="#FB7185" opacity="0.7" />
          <path
            d="M29.2 36.5 Q32 39 34.8 36.5"
            fill="none"
            stroke="#0B0F19"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </g>
      )}
    </svg>
  );
});

export const BotAvatar = memo(function BotAvatar({
  bot,
  slug,
  name,
  color,
  state,
  bodyType,
  faceStyle,
  headAccessory,
  size = 36,
  showStatusDot = false,
  interactiveHalo = false,
  animated = false,
  fastPreview = false,
  className = '',
}: BotAvatarProps) {
  const effectiveSlug = bot?.slug ?? slug ?? 'bot';
  const effectiveName = bot?.name ?? name ?? 'Bot';
  const effectiveColor = bot?.status.color ?? color ?? '#38BDF8';
  const effectiveState: BotState = bot?.status.state ?? state ?? 'idle';

  const overrides = useMemo(
    () => ({
      bodyType: bot?.status.bodyType ?? bodyType,
      faceStyle: bot?.status.faceStyle ?? faceStyle,
      headAccessory: bot?.status.headAccessory ?? headAccessory,
    }),
    [
      bot?.status.bodyType,
      bot?.status.faceStyle,
      bot?.status.headAccessory,
      bodyType,
      faceStyle,
      headAccessory,
    ]
  );

  const { key: signatureKey, recipe } = useMemo(
    () => buildPortraitSignature(effectiveSlug, effectiveColor, overrides),
    [effectiveSlug, effectiveColor, overrides]
  );

  const [portraitUrl, setPortraitUrl] = useState<string | null>(
    () => getCachedBotPortrait(signatureKey) ?? null
  );

  useEffect(() => {
    const cached = getCachedBotPortrait(signatureKey);
    if (cached) {
      setPortraitUrl(cached);
      return;
    }

    if (fastPreview) {
      // Mostrar SVG vectorial instantáneo a 60 FPS durante arrastre y diferir WebGL 220ms
      setPortraitUrl(null);
      let rafId = 0;
      const timer = window.setTimeout(() => {
        rafId = window.requestAnimationFrame(() => {
          const generated = renderBotPortraitDataUrl(effectiveSlug, effectiveColor, overrides);
          setPortraitUrl(generated);
        });
      }, 220);
      return () => {
        window.clearTimeout(timer);
        if (rafId) window.cancelAnimationFrame(rafId);
      };
    }

    const generated = renderBotPortraitDataUrl(effectiveSlug, effectiveColor, overrides);
    setPortraitUrl(generated);
  }, [signatureKey, effectiveSlug, effectiveColor, overrides, fastPreview]);

  const stateMeta = STATE_META[effectiveState];
  const isBusy =
    effectiveState === 'working' ||
    effectiveState === 'thinking' ||
    effectiveState === 'waiting_approval';

  const dotSize = Math.max(8, Math.round(size * 0.27));

  const rootStyle: CSSProperties = {
    width: `${size}px`,
    height: `${size}px`,
    '--avatar-accent': recipe.primaryColor,
    '--avatar-emissive': recipe.emissiveColor,
  } as CSSProperties;

  return (
    <span
      className={`bot-avatar-shell ${interactiveHalo ? 'with-halo' : ''} ${
        animated ? 'is-alive' : ''
      } ${isBusy ? 'is-busy' : ''} ${className}`.trim()}
      style={rootStyle}
      title={`${effectiveName} · ${stateMeta.label}`}
    >
      <span className="bot-avatar-disc">
        {portraitUrl ? (
          <img
            src={portraitUrl}
            alt={effectiveName}
            className="bot-avatar-3d-img"
            draggable={false}
          />
        ) : (
          <ToyVectorPortrait recipe={recipe} />
        )}
      </span>

      {showStatusDot && (
        <span
          className={`bot-avatar-status-dot ${isBusy ? 'pulse-live' : ''}`}
          style={{
            width: `${dotSize}px`,
            height: `${dotSize}px`,
            background: stateMeta.dot,
          }}
        />
      )}
    </span>
  );
});

interface TeamBotAvatarProps {
  members?: BotInfo[];
  raul?: BotInfo | null;
  jose?: BotInfo | null;
  size?: number;
  animated?: boolean;
  isBusy?: boolean;
}

export const TeamBotAvatar = memo(function TeamBotAvatar({
  members,
  raul,
  jose,
  size = 36,
  animated = false,
  isBusy = false,
}: TeamBotAvatarProps) {
  const resolvedMembers = useMemo(() => {
    if (members && members.length > 0) return members;
    return [raul, jose].filter((b): b is BotInfo => Boolean(b));
  }, [members, raul, jose]);

  const visible = resolvedMembers.slice(0, 3);
  const extraCount = Math.max(0, resolvedMembers.length - 3);
  const subSize = Math.round(size * (visible.length >= 3 ? 0.72 : 0.78));
  const overlapStep = Math.round(subSize * 0.54);
  const totalWidth =
    visible.length > 0
      ? subSize + (visible.length - 1) * overlapStep + (extraCount > 0 ? 14 : 0)
      : Math.round(size * 1.32);

  if (visible.length === 0) {
    return (
      <span
        className={`team-bot-avatar-pair ${animated ? 'is-alive' : ''} ${
          isBusy ? 'is-busy' : ''
        }`.trim()}
        style={{ width: `${Math.round(size * 1.32)}px`, height: `${size}px` }}
        title="Equipo colaborativo"
      >
        <BotAvatar slug="raul" name="Raúl" color="#10B981" size={subSize} />
        <BotAvatar
          slug="jose"
          name="José"
          color="#F59E0B"
          size={subSize}
          className="team-pair-overlap"
        />
      </span>
    );
  }

  return (
    <span
      className={`team-bot-avatar-stack ${animated ? 'is-alive' : ''} ${
        isBusy ? 'is-busy' : ''
      }`.trim()}
      style={{ width: `${totalWidth}px`, height: `${size}px` }}
      title={resolvedMembers.map((m) => m.name).join(' + ')}
    >
      {visible.map((member, idx) => (
        <span
          key={member.slug}
          className="team-stack-item"
          style={{
            left: `${idx * overlapStep}px`,
            zIndex: visible.length - idx,
          }}
        >
          <BotAvatar bot={member} size={subSize} />
        </span>
      ))}
      {extraCount > 0 && (
        <span
          className="team-stack-extra"
          style={{
            left: `${visible.length * overlapStep + 4}px`,
          }}
        >
          +{extraCount}
        </span>
      )}
    </span>
  );
});
