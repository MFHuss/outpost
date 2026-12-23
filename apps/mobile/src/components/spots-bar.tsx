import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { spotsStatus } from '@/lib/event-state';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

/** Up to this many spots show as tear-off tabs; bigger events get a bar. Same as the web. */
export const MAX_TABS = 12;

const TearOff = createContext<{ tearing: boolean; setTearing: (on: boolean) => void }>({
  tearing: false,
  setTearing: () => {},
});

/**
 * Shares the Count me in moment between the join button and the tabs: while the
 * join is on its way, the next free tab tears off the flyer. If it fails, it comes back.
 */
export function TearOffProvider({ children }: { children: ReactNode }) {
  const [tearing, setTearing] = useState(false);
  return <TearOff.Provider value={{ tearing, setTearing }}>{children}</TearOff.Provider>;
}

export const useTearOff = () => useContext(TearOff);

/**
 * How full an event is, said plainly ("6 of 8 in"), never as a percentage. Small
 * events are a flyer with tear-off tabs: a taken spot leaves a stub, and a full
 * flyer has no tabs left (ADR 0028).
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
  const { tearing } = useTearOff();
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
        <Text
          variant={s.happening ? 'smallStrong' : 'small'}
          tone={s.happening ? 'success' : 'muted'}
        >
          {s.status}
        </Text>
      </View>
      {spots.max > 0 && spots.max <= MAX_TABS ? (
        <Tabs
          taken={spots.taken}
          min={mode === 'threshold' ? spots.min : 0}
          max={spots.max}
          tearNow={tearing && !s.full}
        />
      ) : (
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
      )}
    </View>
  );
}

/** The tabs along the bottom of a flyer. Decoration: the progressbar above carries the numbers. */
function Tabs({
  taken,
  min,
  max,
  tearNow,
}: {
  taken: number;
  min: number;
  max: number;
  tearNow: boolean;
}) {
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={styles.tabs}>
        {Array.from({ length: max }, (_, i) =>
          i < taken ? (
            <View key={i} style={[styles.tab, styles.stub]} />
          ) : (
            <Tab key={i} tearing={tearNow && i === taken} />
          ),
        )}
      </View>
      {min > 1 && min < max && (
        <View style={[styles.highlight, { width: `${(min / max) * 100}%` }]} />
      )}
    </View>
  );
}

/** One tab. While tearing it drops and twists away; with reduce motion it just becomes a stub. */
function Tab({ tearing }: { tearing: boolean }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value =
      tearing && !reduced ? withTiming(1, { duration: 520, easing: Easing.in(Easing.quad) }) : 0;
  }, [tearing, reduced, progress]);

  const animated = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [{ translateY: progress.value * 28 }, { rotate: `${progress.value * 16}deg` }],
  }));

  if (tearing && reduced) return <View style={[styles.tab, styles.stub]} />;
  return (
    <Animated.View style={[styles.tab, styles.full, animated]}>
      <View style={styles.stroke} />
    </Animated.View>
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
  track: {
    height: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
  },
  fill: { height: '100%', borderRadius: radius.pill },
  marker: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 18,
    marginLeft: -1,
    borderRadius: radius.pill,
    backgroundColor: colors.inverse,
  },
  tabs: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[1],
    height: 48,
    paddingTop: 2,
    borderTopWidth: 2,
    borderStyle: 'dashed',
    // Not borderTopColor: iOS draws a dashed line only when all four colours match.
    borderColor: colors.borderStrong,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: colors.borderStrong,
    borderBottomLeftRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  full: { height: '100%' },
  stub: { height: 8, opacity: 0.5 },
  stroke: {
    marginTop: space[2],
    width: 4,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  highlight: {
    marginTop: space[1] + 2,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.highlight,
  },
});
