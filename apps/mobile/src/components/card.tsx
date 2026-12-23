import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, paper, radius, space } from '@/lib/theme';
import { Text } from './text';

/** A flat card, optionally with a heading and a line under it (ADR 0062). */
export function Card({
  title,
  body,
  tone = 'plain',
  children,
}: {
  title?: string;
  body?: string;
  /**
   * `warm` is the green hint panel, as the web uses for "you host this" and "how was it".
   * The yellow note is only for words a person wrote: see note.tsx.
   */
  tone?: 'plain' | 'warm';
  children?: ReactNode;
}) {
  return (
    <View style={[styles.card, tone === 'warm' ? styles.warm : paper]}>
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
  card: { gap: space[3], padding: space[5] },
  warm: { borderRadius: radius.lg, backgroundColor: colors.accentSurface },
});
