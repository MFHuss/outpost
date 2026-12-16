import { Check } from 'phosphor-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

/** A filter chip: a paper slip with a pencil edge, ink-dark when on, like the web's. */
export function FilterChip({
  label,
  selected,
  onPress,
  icon,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.filter,
        selected ? styles.filterOn : styles.filterOff,
        pressed && !selected && { backgroundColor: colors.surfaceMuted },
      ]}
    >
      {icon}
      <Text variant="smallStrong" style={{ color: selected ? colors.onInverse : colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** An interest or tag you can pick (onboarding 1.7, edit profile). */
export function ToggleTag({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.toggle, selected && styles.toggleOn]}
    >
      {selected ? <Check size={16} weight="bold" color={colors.accentPressed} /> : null}
      <Text variant="smallStrong" style={{ color: selected ? colors.accentPressed : colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A plain, non-interactive tag. */
export function Tag({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <Text variant="caption">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  filter: {
    minHeight: 40,
    paddingHorizontal: space[3] + 2,
    borderRadius: radius.md,
    borderWidth: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
  },
  filterOn: { backgroundColor: colors.inverse, borderColor: colors.inverse },
  filterOff: { backgroundColor: colors.surface, borderColor: colors.borderStrong },
  toggle: {
    minHeight: 40,
    paddingHorizontal: space[4],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  toggleOn: { borderColor: colors.accent, backgroundColor: colors.accentSurface },
  tag: {
    paddingHorizontal: space[2],
    paddingVertical: 2,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
  },
});
