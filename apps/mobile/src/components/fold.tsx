import { CaretDown } from 'phosphor-react-native';
import type { ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { colors, paper, space } from '@/lib/theme';
import { Text } from './text';

/**
 * A part of a form that starts folded away, with what it holds shown under its title, so nothing
 * is decided out of sight. Opening it moves nothing but what is below, and doesn't animate.
 */
export function Fold({
  title,
  values,
  error,
  open,
  onToggle,
  children,
}: {
  title: string;
  /** What is in it now, a line each. */
  values: string[];
  /** Shown instead while it is closed over a problem. */
  error?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const said = [title, ...(error ? [error] : values)]
    .map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
    .join(' ');
  return (
    <View style={[styles.card, !open && !!error && { borderColor: colors.danger }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={said}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          // Android scrolls back to a field that still has the focus when the page grows.
          Keyboard.dismiss();
          onToggle();
        }}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <View style={styles.words}>
          <Text variant="subheading">{title}</Text>
          {open ? null : error ? (
            <Text variant="smallStrong" tone="danger">
              {error}
            </Text>
          ) : (
            values.map((line, i) => (
              <Text key={i} variant="small" tone="muted" numberOfLines={2}>
                {line}
              </Text>
            ))
          )}
        </View>
        <CaretDown
          size={20}
          color={colors.textMuted}
          style={open ? { transform: [{ rotate: '180deg' }] } : undefined}
        />
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...paper, overflow: 'hidden' },
  head: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  words: { flex: 1, gap: 2 },
  body: {
    gap: space[5],
    paddingHorizontal: space[4],
    paddingTop: space[1],
    paddingBottom: space[5],
  },
});
