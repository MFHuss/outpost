// React Native values from @outpost/design-tokens (Style Dictionary output).
// Tokens are written for CSS (rem, px strings); native styles want plain numbers.
import rawTokens from '@outpost/design-tokens';

/** CSS length to device-independent pixels. 1rem = 16px, as on the web. */
export function toPx(value: string | number): number {
  if (typeof value === 'number') return value;
  const match = /^(-?\d*\.?\d+)(rem|px)?$/.exec(value.trim());
  if (!match) throw new Error(`Not a length token: ${value}`);
  const n = Number(match[1]);
  return match[2] === 'rem' ? n * 16 : n;
}

/** `#2D160814` (8-digit hex, as the shadow tokens use) to an opacity and a 6-digit colour. */
export function splitHexAlpha(hex: string): { color: string; opacity: number } {
  const h = hex.replace('#', '');
  if (h.length !== 8) return { color: `#${h}`, opacity: 1 };
  return { color: `#${h.slice(0, 6)}`, opacity: parseInt(h.slice(6), 16) / 255 };
}

type Dict<T> = Record<string, T>;
interface TokenShape {
  color: {
    peach: Dict<string>;
    ember: Dict<string>;
    sand: Dict<string>;
    moss: Dict<string>;
    sky: Dict<string>;
    danger: Dict<string>;
    white: string;
  };
  role: Dict<string>;
  space: Dict<string>;
  radius: Dict<string>;
  shadow: Dict<{ offsetX: string; offsetY: string; blur: string; color: string }>;
  size: Dict<string>;
  text: Dict<string>;
}

const tokens = rawTokens as unknown as TokenShape;

function pick<T>(dict: Dict<T>, key: string): T {
  const value = dict[key];
  if (value === undefined) throw new Error(`Missing design token: ${key}`);
  return value;
}

const role = (k: string) => pick(tokens.role, k);

export const colors = {
  canvas: role('canvas'),
  surface: role('surface'),
  surfaceMuted: role('surface-muted'),
  border: role('border'),
  text: role('text'),
  textMuted: role('text-muted'),
  textDisabled: role('text-disabled'),
  accent: role('accent'),
  accentPressed: role('accent-pressed'),
  onAccent: role('on-accent'),
  brand: role('brand'),
  success: role('success'),
  successSurface: role('success-surface'),
  info: role('info'),
  danger: role('danger'),
  dangerSurface: role('danger-surface'),
  peach100: pick(tokens.color.peach, '100'),
  peach200: pick(tokens.color.peach, '200'),
  sand200: pick(tokens.color.sand, '200'),
  sand300: pick(tokens.color.sand, '300'),
  sand500: pick(tokens.color.sand, '500'),
  sand900: pick(tokens.color.sand, '900'),
  ember600: pick(tokens.color.ember, '600'),
  moss100: pick(tokens.color.moss, '100'),
  moss600: pick(tokens.color.moss, '600'),
  sky100: pick(tokens.color.sky, '100'),
  sky600: pick(tokens.color.sky, '600'),
  white: tokens.color.white,
} as const;

const sp = (k: string) => toPx(pick(tokens.space, k));
export const space = {
  1: sp('1'),
  2: sp('2'),
  3: sp('3'),
  4: sp('4'),
  5: sp('5'),
  6: sp('6'),
  8: sp('8'),
  10: sp('10'),
  12: sp('12'),
} as const;

const rd = (k: string) => toPx(pick(tokens.radius, k));
export const radius = {
  sm: rd('sm'),
  md: rd('md'),
  lg: rd('lg'),
  xl: rd('xl'),
  pill: rd('pill'),
} as const;

const tx = (k: string) => toPx(pick(tokens.text, k));
export const fontSize = {
  xs: tx('xs'),
  sm: tx('sm'),
  base: tx('base'),
  lg: tx('lg'),
  xl: tx('xl'),
  '2xl': tx('2xl'),
  '3xl': tx('3xl'),
  '4xl': tx('4xl'),
} as const;

export const tapTarget = toPx(pick(tokens.size, 'tap-target'));

/**
 * Custom fonts on Android pick a file by family name, not by fontWeight, so
 * each weight is its own family. Names match the keys loaded in fonts.ts.
 */
export const fonts = {
  body: 'DMSans_400Regular',
  bodyMedium: 'DMSans_500Medium',
  bodySemibold: 'DMSans_600SemiBold',
  bodyBold: 'DMSans_700Bold',
  heading: 'BricolageGrotesque_700Bold',
  headingSemibold: 'BricolageGrotesque_600SemiBold',
  wordmark: 'Outfit_600SemiBold',
} as const;

function shadow(name: string) {
  const s = pick(tokens.shadow, name);
  const { color, opacity } = splitHexAlpha(s.color);
  return {
    shadowColor: color,
    shadowOpacity: opacity,
    shadowRadius: toPx(s.blur) / 2,
    shadowOffset: { width: toPx(s.offsetX), height: toPx(s.offsetY) },
    // Android has no shadow colour or blur control; elevation is the closest match.
    elevation: name === 'raised' ? 6 : 2,
  };
}

export const shadows = { card: shadow('card'), raised: shadow('raised') } as const;
