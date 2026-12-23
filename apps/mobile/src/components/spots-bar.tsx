import { StyleSheet, View } from 'react-native';
import { spotsStatus } from '@/lib/event-state';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

/**
 * How full an event is: a sentence and a thin meter with a mark at the minimum. The words say
 * it plainly ("6 of 8 in"), never as a percentage.
 */
export function SpotsBar({
  spots,
  mode = 'free',
  closed = false,
  waitlist,
}: {
  spots: { taken: number; min: number; max: number };
  mode?: 'threshold' | 'free';
  /** No longer open to joining (over, called off, started): no "Full" or "N left" line. */
  closed?: boolean;
  /** A full event offers a waitlist. Only paid events have one; defaults to threshold mode. */
  waitlist?: boolean;
}) {
  const s = spotsStatus(spots, mode, closed, waitlist);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={s.status ? `${s.label}. ${s.status}` : s.label}
      accessibilityValue={{ min: 0, max: spots.max, now: spots.taken }}
      style={styles.wrap}
    >
      <View style={styles.row}>
        <Text variant="smallStrong">{s.label}</Text>
        {s.status ? (
          <Text
            variant={s.happening || s.short ? 'smallStrong' : 'small'}
            tone={s.happening ? 'success' : s.short ? 'signal' : 'muted'}
          >
            {s.status}
          </Text>
        ) : null}
      </View>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: `${s.fraction * 100}%` },
            s.happening && { backgroundColor: colors.success },
          ]}
        />
        {mode === 'threshold' && spots.min < spots.max && (
          <View style={[styles.marker, { start: `${(spots.min / spots.max) * 100}%` }]} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[2] },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space[3],
  },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: colors.border },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: colors.accent },
  marker: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 14,
    marginStart: -1,
    borderRadius: radius.pill,
    backgroundColor: colors.text,
  },
});
