import type { ReactNode, Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';
import { colors, controlBorder, controlRadius, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

export type ButtonTone = 'primary' | 'secondary' | 'line' | 'quiet';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  tone?: ButtonTone;
  size?: 'md' | 'lg';
  block?: boolean;
  /** A quiet button in a column of text: its words line up with the text, not its padding. */
  flush?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  ref?: Ref<View>;
}

const LABEL_TONE = {
  primary: 'onAccent',
  secondary: 'default',
  line: 'accent',
  quiet: 'accent',
} as const;

/**
 * Pills. Green is for the one main action on a screen; `line` is the green outline for joining
 * from a card ("I'm in too"); everything else is secondary or quiet (underlined words).
 */
export function Button({
  label,
  tone = 'primary',
  size = 'md',
  block,
  flush,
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
      // 44 points high, 52 to the finger: Android asks for 48.
      hitSlop={4}
      {...props}
      style={({ pressed }) => [
        styles.base,
        size === 'lg' && styles.lg,
        block ? styles.block : styles.inline,
        styles[tone],
        flush && styles.flush,
        pressed && PRESSED[tone],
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
          tone={LABEL_TONE[tone]}
          // A long name wraps instead of running off the screen.
          style={[styles.label, tone === 'quiet' && styles.underlined]}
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
    // Only seen when a label wraps.
    paddingVertical: space[2],
    borderRadius: controlRadius,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lg: { minHeight: 52, paddingHorizontal: space[6] },
  block: { alignSelf: 'stretch' },
  inline: { alignSelf: 'flex-start' },
  primary: { backgroundColor: colors.accent },
  secondary: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: controlBorder,
    borderColor: colors.borderStrong,
  },
  line: {
    backgroundColor: colors.surface,
    borderWidth: controlBorder,
    borderColor: colors.accent,
  },
  quiet: { paddingHorizontal: space[2] },
  flush: { marginLeft: -space[2] },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  label: { flexShrink: 1 },
  underlined: { textDecorationLine: 'underline' },
});

const PRESSED = StyleSheet.create({
  primary: { backgroundColor: colors.accentPressed },
  secondary: { backgroundColor: colors.surfaceMuted },
  line: { backgroundColor: colors.accentSurface },
  quiet: { opacity: 0.6 },
});
