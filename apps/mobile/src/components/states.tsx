import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { colors, radius, shadows, space } from '@/lib/theme';
import { Button } from './button';
import { Text } from './text';

/** Loading skeletons shaped like the content, not spinners (screen-inventory.md, section 12). */
export function CardSkeletons({ count = 3 }: { count?: number }) {
  return (
    <View
      style={styles.list}
      accessibilityLabel={t('common.loading')}
      accessibilityRole="progressbar"
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={styles.skeletonCard}>
          <View style={styles.skeletonDate} />
          <View style={styles.skeletonLines}>
            <View style={[styles.line, { width: '80%' }]} />
            <View style={[styles.line, { width: '50%' }]} />
            <View style={[styles.line, { width: '65%' }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function ErrorState({ onRetry, message }: { onRetry?: () => void; message?: string }) {
  return (
    <View style={styles.card} accessibilityRole="alert">
      <Text tone="muted">{message ?? t('errors.generic')}</Text>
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
  list: { gap: space[4] },
  skeletonCard: {
    flexDirection: 'row',
    gap: space[4],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  skeletonDate: {
    width: 64,
    height: 72,
    borderRadius: radius.md,
    backgroundColor: colors.peach100,
  },
  skeletonLines: { flex: 1, gap: space[3], justifyContent: 'center' },
  line: { height: 12, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted },
  card: {
    gap: space[4],
    padding: space[6],
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    alignItems: 'flex-start',
    ...shadows.card,
  },
});
