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

type Dict<T> = Record<string, T>;
interface TokenShape {
  role: Dict<string>;
  space: Dict<string>;
  radius: Dict<string>;
  rotate: Dict<string>;
  shadow: Dict<{ offsetX: string; offsetY: string; blur: string; spread: string; color: string }>;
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
 * whole set. The app is light only (ADR 0062, `userInterfaceStyle` in app.config.ts).
 */
export const colors = {
  canvas: role('canvas'),
  surface: role('surface'),
  surfaceRaised: role('surface-raised'),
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
  /** Text: times, today, deadlines, the chosen tab. */
  signal: role('signal'),
  /** Lines and marks, never text. */
  signalLine: role('signal-line'),
  signalSurface: role('signal-surface'),
  onSignalSurface: role('on-signal-surface'),
  note: role('note'),
  onNote: role('on-note'),
  onNoteMuted: role('on-note-muted'),
  inverse: role('inverse'),
  onInverse: role('on-inverse'),
  brand: role('brand'),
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

const tx = (k: string) => toPx(pick(tokens.text, k));
export const fontSize = {
  xs: tx('xs'),
  caption: tx('caption'),
  sm: tx('sm'),
  base: tx('base'),
  lg: tx('lg'),
  xl: tx('xl'),
  '2xl': tx('2xl'),
  '3xl': tx('3xl'),
} as const;

export const tapTarget = toPx(pick(tokens.size, 'tap-target'));

/** The edge of inputs, secondary buttons and chips. */
export const controlBorder = 1.5;

/**
 * The corners of buttons and chips: fully round on one line at any text size. A true pill gets
 * rounder with every line, until its corners cut into the words.
 */
export const controlRadius = 30;

/**
 * Custom fonts on Android pick a file by family name, not by fontWeight, so
 * each weight is its own family. Names match the keys loaded in fonts.ts.
 * Arabic and Urdu text falls back to the system's Arabic font, which iOS and
 * Android do per glyph.
 */
export const fonts = {
  body: 'AtkinsonHyperlegibleNext_400Regular',
  bodySemibold: 'AtkinsonHyperlegibleNext_600SemiBold',
  bodyBold: 'AtkinsonHyperlegibleNext_700Bold',
  heading: 'AtkinsonHyperlegibleNext_700Bold',
  wordmark: 'Outfit_600SemiBold',
} as const;

/** `boxShadow` draws the same on iOS and Android, spread included; `elevation` has no spread. */
function shadow(name: string) {
  const s = pick(tokens.shadow, name);
  return { boxShadow: `${s.offsetX} ${s.offsetY} ${s.blur} ${s.spread} ${s.color}` };
}

export const shadows = { note: shadow('note'), raised: shadow('raised') } as const;

/** The yellow note's tilt. Nothing else tilts. */
export const noteTilt = pick(tokens.rotate, 'note');

/** A flat card: a hairline edge and no shadow (ADR 0062). */
export const paper = {
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.surface,
} as const;
