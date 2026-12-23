import { Check } from 'phosphor-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, controlBorder, radius, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

export function Checkbox({
  label,
  checked,
  onChange,
  help,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  help?: string;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      accessibilityHint={help}
      onPress={() => onChange(!checked)}
      style={styles.row}
    >
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked && <Check size={16} color={colors.onAccent} weight="bold" />}
      </View>
      <View style={styles.text}>
        <Text>{label}</Text>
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
  row: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start', minHeight: tapTarget },
  box: {
    width: 24,
    height: 24,
    marginTop: 2,
    borderRadius: radius.sm,
    borderWidth: controlBorder,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  text: { flex: 1, gap: space[1] },
});
