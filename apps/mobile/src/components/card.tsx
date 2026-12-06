import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, radius, shadows, space } from '@/lib/theme';
import { Text } from './text';

/** A white card on the canvas, optionally with a heading and a line under it. */
export function Card({
  title,
  body,
  tone = 'plain',
  children,
}: {
  title?: string;
  body?: string;
  /** `warm` is the peach panel the web uses for "you host this" and "how was it". */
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

/** A heading for a block of the page that is not in a card. */
export function SectionTitle({ children }: { children: string }) {
  return <Text variant="heading">{children}</Text>;
}

const styles = StyleSheet.create({
  card: {
    gap: space[3],
    padding: space[5],
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  warm: { backgroundColor: colors.peach100, shadowOpacity: 0, elevation: 0 },
});
