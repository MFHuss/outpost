import { StyleSheet, View } from 'react-native';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

const TONES = [
  { bg: colors.note, fg: colors.text },
  { bg: colors.surfaceMuted, fg: colors.text },
  { bg: colors.successSurface, fg: colors.success },
  { bg: colors.accentSurface, fg: colors.accentPressed },
];

function toneFor(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return TONES[hash % TONES.length]!;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts
    .map((p) => [...p][0] ?? '')
    .join('')
    .toUpperCase();
}

/** Initials until profile photos arrive (screen 1.5 lets people add one later). */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const tone = toneFor(name);
  return (
    <View
      importantForAccessibility="no"
      accessibilityElementsHidden
      style={[
        styles.avatar,
        { width: size, height: size, backgroundColor: tone.bg, borderRadius: radius.pill },
      ]}
    >
      <Text variant={size > 48 ? 'heading' : 'smallStrong'} style={{ color: tone.fg }}>
        {initials(name)}
      </Text>
    </View>
  );
}

export function PersonChip({ name }: { name: string }) {
  return (
    <View style={styles.chip} accessible accessibilityLabel={name}>
      <Avatar name={name} size={28} />
      <Text variant="smallStrong">{name}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingLeft: space[1],
    paddingRight: space[3],
    paddingVertical: space[1],
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
