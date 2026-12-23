import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, handRadius, shadows, space } from '@/lib/theme';
import { Text } from './text';

/**
 * A straight sheet of paper on the board, optionally with a heading and a line
 * under it. It often holds controls, so it never tilts (ADR 0028).
 */
export function Card({
  title,
  body,
  tone = 'plain',
  children,
}: {
  title?: string;
  body?: string;
  /** `warm` is a sticky note, as the web uses for "you host this" and "how was it". */
  tone?: 'plain' | 'warm';
  children?: ReactNode;
}) {
  return (
    <View style={[styles.card, tone === 'warm' && styles.warm]}>
      {title ? <Text variant="heading">{title}</Text> : null}
      {body ? (
        <Text variant="small" tone="muted">
          {body}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

/** A heading for a block of the page that is not in a card, over a dashed rule. */
export function SectionTitle({ children }: { children: string }) {
  return (
    <View style={styles.section}>
      <Text variant="heading">{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[3],
    padding: space[5],
    ...handRadius,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  warm: { backgroundColor: colors.note },
  section: {
    paddingBottom: space[1],
    borderBottomWidth: 2,
    borderStyle: 'dashed',
    // Not borderBottomColor: iOS draws a dashed line only when all four colours match.
    borderColor: colors.borderStrong,
  },
});
