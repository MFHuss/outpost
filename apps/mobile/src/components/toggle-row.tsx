import { StyleSheet, Switch, View } from 'react-native';
import { colors, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

export function ToggleRow({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: colors.sand300, true: colors.accent }}
        thumbColor={colors.white}
        ios_backgroundColor={colors.sand300}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: tapTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[4],
    paddingVertical: space[3],
  },
  label: { flex: 1 },
});
