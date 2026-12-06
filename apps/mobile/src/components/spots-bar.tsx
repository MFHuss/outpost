import { StyleSheet, View } from 'react-native';
import { spotsStatus } from '@/lib/event-state';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

/** How full an event is, said plainly ("6 of 8 in"), never as a percentage. */
export function SpotsBar({
  spots,
  mode = 'free',
}: {
  spots: { taken: number; min: number; max: number };
  mode?: 'threshold' | 'free';
}) {
  const s = spotsStatus(spots, mode);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${s.label}. ${s.status}`}
      accessibilityValue={{ min: 0, max: spots.max, now: spots.taken }}
      style={styles.wrap}
    >
      <View style={styles.row}>
        <Text variant="smallStrong">{s.label}</Text>
        <Text
          variant={s.happening ? 'smallStrong' : 'small'}
          tone={s.happening ? 'success' : 'muted'}
        >
          {s.status}
        </Text>
      </View>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: `${s.fraction * 100}%` },
            { backgroundColor: s.happening ? colors.success : colors.accent },
          ]}
        />
        {mode === 'threshold' && spots.min < spots.max && (
          <View style={[styles.marker, { left: `${(spots.min / spots.max) * 100}%` }]} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[2] },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: space[3],
  },
  track: { height: 10, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted },
  fill: { height: '100%', borderRadius: radius.pill },
  marker: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 18,
    marginLeft: -1,
    borderRadius: radius.pill,
    backgroundColor: colors.sand900,
  },
});
