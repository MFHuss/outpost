import { Pressable, StyleSheet, View } from 'react-native';
import { colors, radius, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

/** One choice in a radio group: a ring that fills with green, a label and optional help. */
export function OptionRow({
  label,
  help,
  selected,
  onPress,
  disabled,
}: {
  label: string;
  help?: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={help ? `${label}. ${help}` : label}
      disabled={disabled}
      onPress={onPress}
      style={styles.row}
    >
      <View style={[styles.ring, selected && styles.ringOn]} />
      <View style={styles.text}>
        <Text variant="bodyStrong">{label}</Text>
        {help ? (
          <Text variant="small" tone="muted">
            {help}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: tapTarget, flexDirection: 'row', gap: space[3], paddingVertical: space[2] },
  ring: {
    width: 22,
    height: 22,
    marginTop: 2,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
  },
  ringOn: { borderWidth: 7, borderColor: colors.accent },
  text: { flex: 1 },
});
