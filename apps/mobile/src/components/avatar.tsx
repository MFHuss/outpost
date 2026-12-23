import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

// Role pairs from the contrast test, the same four as on the web.
const TONES = [
  { bg: colors.signalSurface, fg: colors.text },
  { bg: colors.surfaceMuted, fg: colors.text },
  { bg: colors.accentSurface, fg: colors.accentPressed },
  { bg: colors.successSurface, fg: colors.success },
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

/** A person's photo, or their initials. Decoration: the name is always written beside it. */
export function Avatar({
  name,
  size = 40,
  url,
  square = false,
}: {
  name: string;
  size?: number;
  /** Their photo, when the API sent one. */
  url?: string | null;
  /** A community, not a person. */
  square?: boolean;
}) {
  const tone = toneFor(name);
  const box = { width: size, height: size, borderRadius: square ? radius.sm : radius.pill };
  if (url) {
    return (
      <Image
        source={{ uri: url }}
        contentFit="cover"
        accessible={false}
        style={[box, { backgroundColor: colors.surfaceMuted }]}
      />
    );
  }
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.avatar, box, { backgroundColor: tone.bg }]}
    >
      <Text
        variant={size > 48 ? 'heading' : size < 36 ? 'captionStrong' : 'smallStrong'}
        // The circle doesn't grow with the text, so the letters stop where they still fit.
        maxFontSizeMultiplier={1.2}
        style={{ color: tone.fg }}
      >
        {initials(name)}
      </Text>
    </View>
  );
}

/** Overlapping faces, e.g. friends who are going. */
export function AvatarStack({
  people,
  max = 3,
}: {
  people: { displayName: string; avatarUrl?: string | null }[];
  max?: number;
}) {
  return (
    <View style={styles.stack}>
      {people.slice(0, max).map((p, i) => (
        // Two friends can have the same name.
        <View key={`${i}:${p.displayName}`} style={[styles.face, i > 0 && styles.overlap]}>
          <Avatar name={p.displayName} url={p.avatarUrl} size={28} />
        </View>
      ))}
    </View>
  );
}

export function PersonChip({ name, url }: { name: string; url?: string | null }) {
  return (
    <View style={styles.chip} accessible accessibilityLabel={name}>
      <Avatar name={name} url={url} size={28} />
      <Text variant="smallStrong" style={styles.name}>
        {name}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  stack: { flexDirection: 'row' },
  face: { borderRadius: radius.pill, borderWidth: 2, borderColor: colors.surface },
  overlap: { marginStart: -space[2] },
  chip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingStart: space[1],
    paddingEnd: space[3],
    paddingVertical: space[1],
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { flexShrink: 1 },
});
