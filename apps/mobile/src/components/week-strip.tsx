import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { t } from '@outpost/i18n';
import { formatWeekDate, type WeekStripDay } from '@outpost/validation';
import { colors, fonts, fontSize, radius, space } from '@/lib/theme';
import {
  DAY_WIDTH,
  dayLabel,
  MARK_KEY,
  markOf,
  marksIn,
  stripBleed,
  type DayMark,
} from '@/lib/week-strip';
import { Text } from './text';

/** They differ in shape, not only in colour: a dot, a ring, a diamond. */
function Mark({ mark, chosen = false }: { mark: DayMark; chosen?: boolean }) {
  const colour = chosen ? colors.onAccent : mark === 'in' ? colors.accent : colors.signalLine;
  return (
    <View
      style={[
        styles.mark,
        mark === 'people' ? { borderWidth: 2, borderColor: colour } : { backgroundColor: colour },
        mark === 'decision' && styles.diamond,
      ]}
    />
  );
}

/**
 * The next seven days, with a mark for what is on (ADR 0062). Feed it
 * `stripDays(buildWeek(...))`. For Home, `onPick` scrolls to the day; for the create form it
 * chooses it, with `selected`. Made for a `Screen`, whose margins it may reach into.
 */
export function WeekStrip({
  days,
  selected,
  onPick,
}: {
  days: WeekStripDay[];
  /** The chosen date, on the create form. */
  selected?: string;
  onPick: (date: string) => void;
}) {
  const { width } = useWindowDimensions();
  const key = marksIn(days);
  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel={t('weekStrip.label')}
        style={{ marginHorizontal: -stripBleed(width, space[5]) }}
        contentContainerStyle={styles.days}
      >
        {days.map((day) => {
          const chosen = day.date === selected;
          const mark = markOf(day);
          return (
            <Pressable
              key={day.date}
              accessibilityRole="button"
              accessibilityLabel={dayLabel(day, chosen)}
              accessibilityState={selected === undefined ? undefined : { selected: chosen }}
              onPress={() => onPick(day.date)}
              style={({ pressed }) => [
                styles.day,
                day.isToday && styles.today,
                pressed && { backgroundColor: colors.surfaceMuted },
                chosen && styles.chosen,
              ]}
            >
              <Text style={[styles.weekday, chosen && styles.onChosen]}>
                {formatWeekDate(day.date, { weekday: 'short' }).replace('.', '')}
              </Text>
              <Text variant="subheading" style={chosen && styles.onChosen}>
                {formatWeekDate(day.date, { day: 'numeric' })}
              </Text>
              <View style={styles.markRow}>{mark && <Mark mark={mark} chosen={chosen} />}</View>
            </Pressable>
          );
        })}
      </ScrollView>
      {key.length > 0 && (
        <View style={styles.key}>
          {key.map((m) => (
            <View key={m} style={styles.keyItem}>
              <Mark mark={m} />
              <Text variant="caption" tone="muted">
                {t(MARK_KEY[m])}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[2] },
  days: { flexGrow: 1 },
  day: {
    flexGrow: 1,
    flexBasis: DAY_WIDTH,
    minWidth: DAY_WIDTH,
    minHeight: 66,
    alignItems: 'center',
    gap: 2,
    paddingTop: space[2],
    paddingBottom: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  today: { backgroundColor: colors.surfaceRaised, borderColor: colors.border },
  chosen: { backgroundColor: colors.accent, borderColor: colors.accent },
  onChosen: { color: colors.onAccent },
  weekday: {
    fontFamily: fonts.bodySemibold,
    fontSize: fontSize.xs,
    lineHeight: 16,
    color: colors.textMuted,
  },
  markRow: { height: 12, justifyContent: 'center' },
  mark: { width: 8, height: 8, borderRadius: radius.pill },
  diamond: { borderRadius: 0, transform: [{ rotate: '45deg' }, { scale: 0.9 }] },
  key: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space[4], rowGap: space[1] },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
