import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { lastRequestReached } from '@/lib/fetch-timeout';
import { colors, paper, radius, space } from '@/lib/theme';
import { Button } from './button';
import { Text } from './text';

/** Loading skeletons shaped like the plan card, not spinners (screen-inventory.md, section 12). */
export function CardSkeletons({ count = 3, rows = false }: { count?: number; rows?: boolean }) {
  return (
    <View
      style={styles.list}
      accessibilityLabel={t('common.loading')}
      accessibilityRole="progressbar"
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={rows ? styles.row : styles.skeleton}>
          <View style={rows ? styles.thumb : styles.photo} />
          <View style={[styles.lines, rows && styles.beside]}>
            <View style={[styles.line, { width: '50%' }]} />
            <View style={[styles.line, { width: '80%' }]} />
            <View style={[styles.line, { width: '35%' }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function ErrorState({ onRetry, message }: { onRetry?: () => void; message?: string }) {
  // Without a connection it isn't "on our side". Read once, when the card appears.
  const [fallback] = useState(() =>
    t(lastRequestReached() ? 'errors.generic' : 'errors.unreachable'),
  );
  return (
    <View style={styles.card} accessibilityRole="alert">
      <Text tone="muted">{message ?? fallback}</Text>
      {onRetry && <Button tone="secondary" label={t('common.retry')} onPress={onRetry} />}
    </View>
  );
}

export function EmptyCard({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <View style={styles.card}>
      <Text tone="muted">{message}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[8] },
  skeleton: { gap: space[3] },
  row: { flexDirection: 'row', gap: 14 },
  thumb: { width: 76, height: 76, borderRadius: radius.md, backgroundColor: colors.border },
  lines: { gap: space[3] },
  beside: { flex: 1, paddingTop: space[2] },
  photo: { height: 150, borderRadius: radius.lg, backgroundColor: colors.border },
  line: { height: 12, borderRadius: radius.pill, backgroundColor: colors.border },
  card: { ...paper, gap: space[4], padding: space[6], alignItems: 'flex-start' },
});
