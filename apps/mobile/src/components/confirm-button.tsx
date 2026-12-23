import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, Text as RNText, View } from 'react-native';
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
  accessibilityLabel = label,
  question,
  confirmLabel,
  tone = 'secondary',
  loading,
  onConfirm,
}: {
  label: string;
  /** Names the thing, where a list has several buttons with the same `label`. */
  accessibilityLabel?: string;
  question: string;
  confirmLabel: string;
  tone?: ButtonTone;
  loading?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const triggerRef = useRef<View>(null);
  const questionRef = useRef<RNText>(null);
  // Whichever element replaced the old one gets screen reader focus, or it is lost: opening
  // unmounts the button, and Cancel unmounts the box. Not on first render.
  const changed = useRef(false);
  useEffect(() => {
    if (!changed.current) return;
    const node = findNodeHandle(asking ? questionRef.current : triggerRef.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, [asking]);
  const toggle = (next: boolean) => {
    changed.current = true;
    setAsking(next);
  };
  // Stays open while the request runs (and after a failure, so it can be retried). Every use is
  // something that disappears or changes screen on success.
  if (!asking)
    return (
      <Button
        ref={triggerRef}
        tone={tone}
        label={label}
        accessibilityLabel={accessibilityLabel}
        onPress={() => toggle(true)}
      />
    );
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text ref={questionRef} variant="small">
        {question}
      </Text>
      <View style={styles.row}>
        <Button tone="secondary" label={confirmLabel} loading={loading} onPress={onConfirm} />
        <Button tone="quiet" label={t('common.cancel')} onPress={() => toggle(false)} />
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
