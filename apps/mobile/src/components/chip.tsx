import { Check } from 'phosphor-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, controlBorder, controlRadius, fonts, space, tapTarget } from '@/lib/theme';
import { Text } from './text';

/** A filter chip: a pill you can press, green when it is on, like the web's. */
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
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.on,
        pressed && !selected && { backgroundColor: colors.surfaceMuted },
      ]}
    >
      {icon}
      <Text variant="smallStrong" tone={selected ? 'accent' : 'default'} style={styles.label}>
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
      hitSlop={4}
      onPress={onPress}
      style={[styles.chip, selected && styles.on]}
    >
      {selected ? <Check size={16} weight="bold" color={colors.accentPressed} /> : null}
      <Text variant="smallStrong" tone={selected ? 'accent' : 'default'} style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A plain, non-interactive tag. */
export function Tag({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <Text variant="caption" tone="accent" style={styles.tagText}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: tapTarget,
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    borderRadius: controlRadius,
    borderWidth: controlBorder,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
  },
  on: { borderColor: colors.accent, backgroundColor: colors.accentSurface },
  label: { flexShrink: 1 },
  tag: {
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    borderRadius: controlRadius,
    backgroundColor: colors.accentSurface,
  },
  tagText: { fontFamily: fonts.bodySemibold },
});
