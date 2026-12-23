import type { ReactNode, Ref } from 'react';
import { Platform, StyleSheet, Text as RNText, type TextProps } from 'react-native';
import { colors, fonts, fontSize } from '@/lib/theme';

// The bold face draws from 0.92 above the baseline to 0.25 below it. A line of 1.2 holds that;
// 1.1, as on the web, cuts off the bottom of g, p and y on Android's last line.
const heading = (size: number) => ({
  fontFamily: fonts.heading,
  fontSize: size,
  lineHeight: Math.ceil(size * 1.2),
  letterSpacing: size * -0.015,
});

const variants = StyleSheet.create({
  display: heading(fontSize['3xl']),
  title: heading(fontSize['2xl']),
  heading: heading(fontSize.xl),
  // A little more room: plan titles can be Arabic, whose system font is taller.
  subheading: { fontFamily: fonts.heading, fontSize: fontSize.lg, lineHeight: 25 },
  body: { fontFamily: fonts.body, fontSize: fontSize.base, lineHeight: 24 },
  bodyStrong: { fontFamily: fonts.bodyBold, fontSize: fontSize.base, lineHeight: 24 },
  small: { fontFamily: fonts.body, fontSize: fontSize.sm, lineHeight: 20 },
  smallStrong: { fontFamily: fonts.bodyBold, fontSize: fontSize.sm, lineHeight: 20 },
  caption: { fontFamily: fonts.body, fontSize: fontSize.caption, lineHeight: 18 },
  captionStrong: { fontFamily: fonts.bodyBold, fontSize: fontSize.caption, lineHeight: 18 },
  wordmark: { fontFamily: fonts.wordmark, fontSize: fontSize.xl, letterSpacing: -0.3 },
});

const styles = StyleSheet.create({
  room: { fontSize: 6, letterSpacing: 0, textDecorationLine: 'none' },
});

const tones = {
  default: colors.text,
  muted: colors.textMuted,
  accent: colors.accentPressed,
  signal: colors.signal,
  success: colors.success,
  danger: colors.danger,
  onAccent: colors.onAccent,
} as const;

export type TextVariant = keyof typeof variants;
export type TextTone = keyof typeof tones;

/** Text follows the phone's size setting up to this. */
const MAX_SCALE = 1.6;
/** The two big headings start large, so they stop sooner: a long word still fits a narrow phone. */
const MAX_SCALE_BIG = 1.4;

/**
 * Android measures a line in our font a little narrower than it draws it. A label that is only
 * as wide as its words (a button, a chip, a line on a card) then wraps, and its last word is cut
 * off: 6 of 340 labels, and half the lines with a time and a place (emulator, 2026-12-23). A
 * space at the end is measured but takes no part in wrapping, which leaves enough room. It is
 * tiny and never underlined, so nothing looks off centre. One word on its own needs none.
 */
function room(children: ReactNode) {
  if (Platform.OS !== 'android') return null;
  if (typeof children === 'string' && !children.includes(' ')) return null;
  return <RNText style={styles.room}> </RNText>;
}

export function Text({
  variant = 'body',
  tone = 'default',
  style,
  children,
  ...props
}: TextProps & { variant?: TextVariant; tone?: TextTone; ref?: Ref<RNText> }) {
  const big = variant === 'display' || variant === 'title';
  return (
    <RNText
      accessibilityRole={big || variant === 'heading' ? 'header' : undefined}
      maxFontSizeMultiplier={big ? MAX_SCALE_BIG : MAX_SCALE}
      {...props}
      style={[variants[variant], { color: tones[tone] }, style]}
    >
      {children}
      {room(children)}
    </RNText>
  );
}
