import type { Ref } from 'react';
import { StyleSheet, Text as RNText, type TextProps } from 'react-native';
import { colors, fonts, fontSize } from '@/lib/theme';

const variants = StyleSheet.create({
  display: { fontFamily: fonts.heading, fontSize: fontSize['3xl'], lineHeight: 40 },
  title: { fontFamily: fonts.heading, fontSize: fontSize['2xl'], lineHeight: 34 },
  heading: { fontFamily: fonts.heading, fontSize: fontSize.xl, lineHeight: 28 },
  subheading: { fontFamily: fonts.headingSemibold, fontSize: fontSize.lg, lineHeight: 24 },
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
  const heading = variant === 'display' || variant === 'title' || variant === 'heading';
  return (
    <RNText
      accessibilityRole={heading ? 'header' : undefined}
      maxFontSizeMultiplier={1.6}
      {...props}
      style={[variants[variant], { color: tones[tone] }, style]}
    />
  );
}
