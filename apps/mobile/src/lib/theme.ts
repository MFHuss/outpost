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
  role: Dict<string>;
  space: Dict<string>;
  radius: Dict<string>;
  rotate: Dict<string>;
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

/**
 * Role colours only, never the raw scales, so a later dark theme can swap the
 * whole set (ADR 0028). The app is light-only for now (app.config.ts).
 */
export const colors = {
  canvas: role('canvas'),
  surface: role('surface'),
  surfaceMuted: role('surface-muted'),
  border: role('border'),
  borderStrong: role('border-strong'),
  text: role('text'),
  textMuted: role('text-muted'),
  textDisabled: role('text-disabled'),
  accent: role('accent'),
  accentPressed: role('accent-pressed'),
  accentSurface: role('accent-surface'),
  onAccent: role('on-accent'),
  note: role('note'),
  highlight: role('highlight'),
  onHighlight: role('on-highlight'),
  inverse: role('inverse'),
  onInverse: role('on-inverse'),
  brand: role('brand'),
  pin: role('pin'),
  tape: role('tape'),
  success: role('success'),
  successSurface: role('success-surface'),
  info: role('info'),
  danger: role('danger'),
  dangerSurface: role('danger-surface'),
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

/** `14px 9px 16px 10px` (CSS order: top-left, top-right, bottom-right, bottom-left) to native corners. */
export function handCorners(value: string) {
  const [tl, tr, br, bl] = value.trim().split(/\s+/).map(toPx);
  if ([tl, tr, br, bl].some((n) => n === undefined)) throw new Error(`Not four lengths: ${value}`);
  return {
    borderTopLeftRadius: tl!,
    borderTopRightRadius: tr!,
    borderBottomRightRadius: br!,
    borderBottomLeftRadius: bl!,
  };
}

/** Slightly uneven corners for pinned paper cards. */
export const handRadius = handCorners(pick(tokens.radius, 'hand'));

/** Card tilts, in token order. Cards only, never text or controls; none with reduced motion. */
export const cardTilts = ['card-1', 'card-2', 'card-3', 'card-4'].map((k) =>
  pick(tokens.rotate, k),
);

/** The same key always gets the same tilt and fastener. */
export function pinning(key: string): { tilt: string; tape: boolean } {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return { tilt: cardTilts[hash % cardTilts.length]!, tape: (hash >> 3) % 3 !== 0 };
}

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
 * Shantell Sans is for headings at 18pt and up only (ADR 0028). Arabic and Urdu
 * text falls back to the system's Arabic font, which iOS and Android do per glyph.
 */
export const fonts = {
  body: 'AtkinsonHyperlegibleNext_400Regular',
  bodyMedium: 'AtkinsonHyperlegibleNext_500Medium',
  bodySemibold: 'AtkinsonHyperlegibleNext_600SemiBold',
  bodyBold: 'AtkinsonHyperlegibleNext_700Bold',
  heading: 'ShantellSans_700Bold',
  headingSemibold: 'ShantellSans_600SemiBold',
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
