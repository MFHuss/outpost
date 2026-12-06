import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { colors, radius, space } from '@/lib/theme';
import { Button, type ButtonTone } from './button';
import { Text } from './text';

/**
 * A button that asks first, in place, the way the event page does for "I can't
 * make it". Used for anything that can't be taken back with one tap: block,
 * remove, leave, delete.
 */
export function ConfirmButton({
  label,
  question,
  confirmLabel,
  tone = 'secondary',
  loading,
  onConfirm,
}: {
  label: string;
  question: string;
  confirmLabel: string;
  tone?: ButtonTone;
  loading?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  // Stays open while the request runs (and after a failure, so it can be retried). Every use is
  // something that disappears or changes screen on success.
  if (!asking) return <Button tone={tone} label={label} onPress={() => setAsking(true)} />;
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text variant="small">{question}</Text>
      <View style={styles.row}>
        <Button tone="secondary" label={confirmLabel} loading={loading} onPress={onConfirm} />
        <Button tone="quiet" label={t('common.cancel')} onPress={() => setAsking(false)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: space[3],
    padding: space[4],
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
});
