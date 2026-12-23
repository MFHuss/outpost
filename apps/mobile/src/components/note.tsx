import { StyleSheet, View } from 'react-native';
import { colors, fontSize, noteTilt, shadows, space } from '@/lib/theme';
import { Text } from './text';

/**
 * The yellow note: something a person wrote, with their name under it (the host's note, what
 * happens when you arrive). Never for a hint from Outpost, which is `<Card tone="warm">`. At
 * most two on a screen. It is the one thing that tilts, and it doesn't move.
 */
export function Note({
  children,
  by,
  wide = false,
}: {
  children: string;
  by: string;
  /** As wide as its place, for the longer note on arriving. */
  wide?: boolean;
}) {
  return (
    <View
      style={[styles.note, wide && styles.wide]}
      accessible
      accessibilityLabel={`${children} ${by}`}
    >
      <Text style={styles.words}>{children}</Text>
      <Text variant="captionStrong" style={styles.by}>
        {by}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    maxWidth: 236,
    gap: space[1],
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: space[3],
    backgroundColor: colors.note,
    transform: [{ rotate: noteTilt }],
    ...shadows.note,
  },
  wide: { maxWidth: 320 },
  words: { color: colors.onNote, fontSize: fontSize.sm + 1, lineHeight: 21 },
  by: { color: colors.onNoteMuted },
});
