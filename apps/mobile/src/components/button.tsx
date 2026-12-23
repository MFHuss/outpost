import type { ReactNode, Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';
import { colors, radius, shadows, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

export type ButtonTone = 'primary' | 'secondary' | 'quiet';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  tone?: ButtonTone;
  size?: 'md' | 'lg';
  block?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  ref?: Ref<View>;
}

/**
 * Marker green is for the one primary action on a screen; everything else is
 * secondary or quiet. Buttons are plain (ADR 0028): `md` corners, a flat 2px
 * shadow on primary that goes when pressed. Never tilted or taped.
 */
export function Button({
  label,
  tone = 'primary',
  size = 'md',
  block,
  loading,
  icon,
  disabled,
  ...props
}: ButtonProps) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      hitSlop={4}
      {...props}
      style={({ pressed }) => [
        styles.base,
        size === 'lg' && styles.lg,
        block ? styles.block : styles.inline,
        tone === 'primary' &&
          (pressed
            ? [styles.pressedDown, { backgroundColor: colors.accentPressed }]
            : [shadows.card, { backgroundColor: colors.accent }]),
        tone === 'secondary' && [
          styles.secondary,
          pressed && { backgroundColor: colors.surfaceMuted },
        ],
        tone === 'quiet' && [styles.quiet, pressed && { opacity: 0.6 }],
        off && styles.disabled,
      ]}
    >
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator color={tone === 'primary' ? colors.onAccent : colors.text} />
        ) : (
          icon
        )}
        <Text
          variant="bodyStrong"
          tone={tone === 'primary' ? 'onAccent' : tone === 'quiet' ? 'accent' : 'default'}
          // A long name wraps instead of running off the screen.
          style={styles.label}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: tapTarget,
    paddingHorizontal: space[5],
    borderRadius: radius.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lg: { minHeight: 52, paddingHorizontal: space[6] },
  block: { alignSelf: 'stretch' },
  inline: { alignSelf: 'flex-start' },
  secondary: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.borderStrong },
  pressedDown: { transform: [{ translateY: 2 }] },
  quiet: { backgroundColor: 'transparent', paddingHorizontal: space[2] },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  label: { flexShrink: 1 },
});
