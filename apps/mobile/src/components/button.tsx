import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';
import { colors, radius, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

export type ButtonTone = 'primary' | 'secondary' | 'quiet';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  tone?: ButtonTone;
  size?: 'md' | 'lg';
  block?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}

/** Ember is for the one primary action on a screen; everything else is secondary or quiet. */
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
        tone === 'primary' && { backgroundColor: pressed ? colors.accentPressed : colors.accent },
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
    borderRadius: radius.pill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lg: { minHeight: 52, paddingHorizontal: space[6] },
  block: { alignSelf: 'stretch' },
  inline: { alignSelf: 'flex-start' },
  secondary: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.border },
  quiet: { backgroundColor: 'transparent', paddingHorizontal: space[2] },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
});
