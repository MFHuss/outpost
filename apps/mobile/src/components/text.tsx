import type { Ref } from 'react';
import { StyleSheet, Text as RNText, type TextProps } from 'react-native';
import { colors, fonts, fontSize } from '@/lib/theme';

// Shantell Sans needs 1.34 of its size per line (hhea ascent 1.02, descent 0.32). With less,
// Android cuts off the bottom of g, p and y on the last line.
const heading = (size: number) => ({ fontSize: size, lineHeight: Math.ceil(size * 1.34) });

const variants = StyleSheet.create({
  display: { fontFamily: fonts.heading, ...heading(fontSize['3xl']) },
  title: { fontFamily: fonts.heading, ...heading(fontSize['2xl']) },
  heading: { fontFamily: fonts.heading, ...heading(fontSize.xl) },
  subheading: { fontFamily: fonts.headingSemibold, ...heading(fontSize.lg) },
  body: { fontFamily: fonts.body, fontSize: fontSize.base, lineHeight: 24 },
  bodyStrong: { fontFamily: fonts.bodySemibold, fontSize: fontSize.base, lineHeight: 24 },
  small: { fontFamily: fonts.body, fontSize: fontSize.sm, lineHeight: 20 },
  smallStrong: { fontFamily: fonts.bodySemibold, fontSize: fontSize.sm, lineHeight: 20 },
  caption: { fontFamily: fonts.bodyMedium, fontSize: fontSize.xs, lineHeight: 16 },
  wordmark: { fontFamily: fonts.wordmark, fontSize: fontSize.xl, letterSpacing: -0.3 },
});

const tones = {
  default: colors.text,
  muted: colors.textMuted,
  accent: colors.accentPressed,
  success: colors.success,
  danger: colors.danger,
  onAccent: colors.onAccent,
} as const;

export type TextVariant = keyof typeof variants;
export type TextTone = keyof typeof tones;

export function Text({
  variant = 'body',
  tone = 'default',
  style,
  ...props
}: TextProps & { variant?: TextVariant; tone?: TextTone; ref?: Ref<RNText> }) {
  const isHeading = variant === 'display' || variant === 'title' || variant === 'heading';
  return (
    <RNText
      accessibilityRole={isHeading ? 'header' : undefined}
      maxFontSizeMultiplier={1.6}
      {...props}
      style={[variants[variant], { color: tones[tone] }, style]}
    />
  );
}
