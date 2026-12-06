export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface LightModeBubbleStyle {
  background: string;
  color: string;
  borderColor: string;
  shadow: string;
}

export interface ReadableAccent {
  /** Readable hex color for solid buttons, user bubbles, and accents */
  accent: string;
  /** RGB channels of the readable accent */
  rgb: RgbColor;
  /** RGB channels tuned for visible radial header glow */
  glowRgb: RgbColor;
  /** Border color for focused inputs, active rows, and cards */
  border: string;
  /** Subtle luminous edge for solid controls when the bot's base color is dark */
  surfaceBorder: string;
  /** High-contrast indicator color for the sidebar active bar */
  activeBar: string;
  /** High-contrast foreground text/icon color (#071019 or #FFFFFF) */
  textColor: string;
  /** User message bubble tokens (refined for Light Mode WCAG AA) */
  bubbleBg: string;
  bubbleText: string;
  bubbleBorder: string;
  bubbleShadow: string;
  /** Sidebar active row tint & border */
  rowTint: string;
  rowBorder: string;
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

function rgbToHsl({ r, g, b }: RgbColor): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return { h: 0, s: 0, l };
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  } else if (max === gn) {
    h = ((bn - rn) / d + 2) * 60;
  } else {
    h = ((rn - gn) / d + 4) * 60;
  }

  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): RgbColor {
  const hn = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(hn) * 255),
    b: Math.round(hue2rgb(hn - 1 / 3) * 255),
  };
}

/**
 * Computes WCAG 2.1 contrast ratio between two hex colors (range 1..21).
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const lA = getRelativeLuminance(hexA);
  const lB = getRelativeLuminance(hexB);
  const lighter = Math.max(lA, lB);
  const darker = Math.min(lA, lB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Calculates refined user-bubble styling for Light Mode ("Blanco Estudio"):
 * - Tones down harsh neon hues (e.g. electric cyan) into studio-grade shades.
 * - Transforms bright yellows into warm editorial amber-cream with deep contrast text.
 * - Guarantees WCAG AA (>= 4.5:1) legibility for any custom bot color.
 */
export function getLightModeBubbleStyle(hex: string): LightModeBubbleStyle {
  const safeHex = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : '#38BDF8';
  const baseRgb = hexToRgb(safeHex);
  const { h, s, l } = rgbToHsl(baseRgb);

  // Neutral or very dark bots → refined slate ink bubble
  if (s < 0.14 && l < 0.34) {
    return {
      background: '#1E293B',
      color: '#FFFFFF',
      borderColor: 'rgba(15, 23, 42, 0.14)',
      shadow: '0 4px 14px rgba(15, 23, 42, 0.14)',
    };
  }

  // Bright yellow / gold hues → warm editorial amber-cream tint with deep espresso text
  const isWarmYellow = h >= 36 && h <= 74 && l >= 0.42;
  if (isWarmYellow) {
    const warmHue = Math.min(Math.max(h, 40), 48);
    const bgRgb = hslToRgb(warmHue, Math.min(Math.max(s * 0.78, 0.58), 0.8), 0.87);
    const borderRgb = hslToRgb(warmHue - 4, 0.72, 0.44);
    const bgHex = rgbToHex(bgRgb);
    const textColor = '#3B2106';
    return {
      background: bgHex,
      color: textColor,
      borderColor: `rgba(${borderRgb.r}, ${borderRgb.g}, ${borderRgb.b}, 0.38)`,
      shadow: `0 4px 14px rgba(${borderRgb.r}, ${borderRgb.g}, ${borderRgb.b}, 0.14)`,
    };
  }

  // Chromatic hues → studio-grade desaturated depth with guaranteed WCAG AA white text
  const refinedS = s < 0.24 ? s : Math.min(Math.max(s * 0.78, 0.44), 0.68);
  let targetL = Math.min(Math.max(l * 0.72, 0.26), 0.42);
  let candidateRgb = hslToRgb(h, refinedS, targetL);
  let candidateHex = rgbToHex(candidateRgb);

  while (getContrastRatio(candidateHex, '#FFFFFF') < 4.7 && targetL > 0.16) {
    targetL -= 0.02;
    candidateRgb = hslToRgb(h, refinedS, targetL);
    candidateHex = rgbToHex(candidateRgb);
  }

  const { r, g, b } = candidateRgb;
  return {
    background: candidateHex,
    color: '#FFFFFF',
    borderColor: `rgba(${r}, ${g}, ${b}, 0.22)`,
    shadow: `0 6px 18px -6px rgba(${r}, ${g}, ${b}, 0.36)`,
  };
}

export type ThemeMode = 'dark' | 'light';

/**
 * Guarantees legible accent tokens on both dark (#0B0D12) and light (#F7F7F5) UI themes.
 */
export function getReadableAccentColor(
  hex: string,
  theme: ThemeMode = 'dark'
): ReadableAccent {
  const safeHex = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : '#38BDF8';
  const baseRgb = hexToRgb(safeHex);
  const dark = isDarkColor(safeHex);

  if (theme === 'light') {
    const { h, s, l } = rgbToHsl(baseRgb);
    const bubble = getLightModeBubbleStyle(safeHex);

    // Calibrate bar/border accent so bright yellows, pinks and cyans remain crisp on #F7F7F5 / #EFEFF2
    const isWarmYellow = h >= 36 && h <= 74;
    const barL = isWarmYellow ? Math.min(l, 0.45) : Math.min(Math.max(l, 0.26), 0.46);
    const barS = s < 0.15 ? s : Math.min(Math.max(s * 0.9, 0.52), 0.84);
    const activeRgb = hslToRgb(h, barS, barL);
    const activeHex = rgbToHex(activeRgb);

    // Keep glow vivid and warm (so yellow stays golden, pink stays rosy, green stays fresh)
    const glowL = isWarmYellow ? 0.54 : Math.min(Math.max(l, 0.42), 0.58);
    const glowS = s < 0.15 ? s : Math.min(Math.max(s * 0.92, 0.56), 0.88);
    const glowRgb = hslToRgb(h, glowS, glowL);

    const { r, g, b } = activeRgb;
    return {
      accent: activeHex,
      rgb: activeRgb,
      glowRgb,
      border: `rgba(${r}, ${g}, ${b}, 0.44)`,
      surfaceBorder: bubble.borderColor,
      activeBar: activeHex,
      textColor: bubble.color,
      bubbleBg: bubble.background,
      bubbleText: bubble.color,
      bubbleBorder: bubble.borderColor,
      bubbleShadow: bubble.shadow,
      rowTint: `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, ${isWarmYellow ? 0.18 : 0.13})`,
      rowBorder: `rgba(${r}, ${g}, ${b}, 0.34)`,
      ambient: `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0.14)`,
      soft: `rgba(${r}, ${g}, ${b}, 0.12)`,
      mid: `rgba(${r}, ${g}, ${b}, 0.2)`,
      glow: `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0.24)`,
      isDark: dark,
    };
  }

  if (!dark) {
    const { r, g, b } = baseRgb;
    const textColor = contrastTextForHex(safeHex);
    return {
      accent: safeHex,
      rgb: baseRgb,
      glowRgb: baseRgb,
      border: `rgba(${r}, ${g}, ${b}, 0.36)`,
      surfaceBorder: 'transparent',
      activeBar: safeHex,
      textColor,
      bubbleBg: safeHex,
      bubbleText: textColor,
      bubbleBorder: 'transparent',
      bubbleShadow: `0 8px 24px -10px rgba(${r}, ${g}, ${b}, 0.38)`,
      rowTint: `rgba(${r}, ${g}, ${b}, 0.12)`,
      rowBorder: `rgba(${r}, ${g}, ${b}, 0.32)`,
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
    glowRgb: barRgb,
    border: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.44)`,
    surfaceBorder: 'rgba(226, 232, 240, 0.34)',
    activeBar,
    textColor: '#FFFFFF',
    bubbleBg: liftedHex,
    bubbleText: '#FFFFFF',
    bubbleBorder: 'rgba(226, 232, 240, 0.34)',
    bubbleShadow: `0 8px 24px -10px rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.28)`,
    rowTint: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.14)`,
    rowBorder: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.34)`,
    ambient: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.085)`,
    soft: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.16)`,
    mid: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.26)`,
    glow: `rgba(${barRgb.r}, ${barRgb.g}, ${barRgb.b}, 0.28)`,
    isDark: true,
  };
}
