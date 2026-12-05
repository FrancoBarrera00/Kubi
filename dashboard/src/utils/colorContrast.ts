export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface ReadableAccent {
  /** Readable hex color for solid buttons, user bubbles, and accents */
  accent: string;
  /** RGB channels of the readable accent */
  rgb: RgbColor;
  /** Border color for focused inputs, active rows, and cards */
  border: string;
  /** Subtle luminous edge for solid controls when the bot's base color is dark */
  surfaceBorder: string;
  /** High-contrast indicator color for the sidebar active bar */
  activeBar: string;
  /** High-contrast foreground text/icon color (#071019 or #FFFFFF) */
  textColor: string;
  ambient: string;
  soft: string;
  mid: string;
  glow: string;
  /** True if the bot's original hex color is very dark against #0B0D12 */
  isDark: boolean;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) {
    return { r: 56, g: 189, b: 248 };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: RgbColor): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g)
    .toString(16)
    .padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`.toUpperCase();
}

/**
 * Computes WCAG 2.1 relative luminance in [0, 1].
 */
export function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Returns true when a bot's primary color is very dark/black and risks blending into #0B0D12.
 */
export function isDarkColor(hex: string, threshold = 0.075): boolean {
  return getRelativeLuminance(hex) < threshold;
}

/**
 * Calculates high-contrast foreground text (#071019 or #FFFFFF) for a given hex background.
 */
export function contrastTextForHex(hex: string): string {
  return getRelativeLuminance(hex) > 0.38 ? '#071019' : '#FFFFFF';
}

export type ThemeMode = 'dark' | 'light';

/**
 * Guarantees legible accent tokens on both dark (#0B0D12) and light (#F8FAFC) UI themes.
 */
export function getReadableAccentColor(
  hex: string,
  theme: ThemeMode = 'dark'
): ReadableAccent {
  const safeHex = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : '#38BDF8';
  const baseRgb = hexToRgb(safeHex);
  const dark = isDarkColor(safeHex);
  const lum = getRelativeLuminance(safeHex);

  if (theme === 'light') {
    // On light backgrounds, darken very bright/pastel accents slightly for crisp borders & bars
    const isVeryBright = lum > 0.68;
    const activeRgb: RgbColor = isVeryBright
      ? {
          r: Math.round(baseRgb.r * 0.72),
          g: Math.round(baseRgb.g * 0.72),
          b: Math.round(baseRgb.b * 0.72),
        }
      : baseRgb;
    const activeHex = rgbToHex(activeRgb);
    const { r, g, b } = activeRgb;

    return {
      accent: safeHex,
      rgb: activeRgb,
      border: `rgba(${r}, ${g}, ${b}, 0.34)`,
      surfaceBorder: dark ? 'rgba(15, 23, 42, 0.16)' : 'rgba(15, 23, 42, 0.08)',
      activeBar: activeHex,
      textColor: contrastTextForHex(safeHex),
      ambient: `rgba(${r}, ${g}, ${b}, 0.07)`,
      soft: `rgba(${r}, ${g}, ${b}, 0.1)`,
      mid: `rgba(${r}, ${g}, ${b}, 0.16)`,
      glow: `rgba(${r}, ${g}, ${b}, 0.18)`,
      isDark: dark,
    };
  }

  if (!dark) {
    const { r, g, b } = baseRgb;
    return {
      accent: safeHex,
      rgb: baseRgb,
      border: `rgba(${r}, ${g}, ${b}, 0.36)`,
      surfaceBorder: 'transparent',
      activeBar: safeHex,
      textColor: contrastTextForHex(safeHex),
      ambient: `rgba(${r}, ${g}, ${b}, 0.085)`,
      soft: `rgba(${r}, ${g}, ${b}, 0.12)`,
      mid: `rgba(${r}, ${g}, ${b}, 0.22)`,
      glow: `rgba(${r}, ${g}, ${b}, 0.26)`,
      isDark: false,
    };
  }

  // Lift dark/black colors into a refined illuminated graphite while preserving subtle hue bias
  const liftedRgb: RgbColor = {
    r: Math.min(255, Math.round(baseRgb.r * 0.65 + 64)),
    g: Math.min(255, Math.round(baseRgb.g * 0.65 + 70)),
    b: Math.min(255, Math.round(baseRgb.b * 0.65 + 86)),
  };
  const liftedHex = rgbToHex(liftedRgb);

  const barRgb: RgbColor = {
    r: Math.min(255, Math.round(baseRgb.r * 0.4 + 174)),
    g: Math.min(255, Math.round(baseRgb.g * 0.4 + 184)),
    b: Math.min(255, Math.round(baseRgb.b * 0.4 + 204)),
  };
  const activeBar = rgbToHex(barRgb);

  return {
    accent: liftedHex,
    rgb: liftedRgb,
    border: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.44)`,
    surfaceBorder: 'rgba(226, 232, 240, 0.34)',
    activeBar,
    textColor: '#FFFFFF',
    ambient: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.085)`,
    soft: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.16)`,
    mid: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.26)`,
    glow: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.28)`,
    isDark: true,
  };
}
