import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useNavigation } from 'expo-router';
import { Clock } from 'phosphor-react-native';
import type { ReactNode, RefObject } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { dayItems, joinsInOneStep, notedPlans } from '@outpost/validation';
import { useAnnounceOnIos } from '@/lib/announce';
import { api, errorKey, unwrap } from '@/lib/api';
import { RequestTimeoutError } from '@/lib/fetch-timeout';
import { joinFromHome, pathAfterJoin } from '@/lib/home-join';
import {
  dayLine,
  dayName,
  decisionLines,
  onNowLine,
  spareDay,
  type Day,
  type Plan,
} from '@/lib/home-week';
import { keys, refreshEventChanged } from '@/lib/queries';
import { colors, fonts, fontSize, radius, space, tapTarget } from '@/lib/theme';
import { dayText } from '@/lib/week-strip';
import { Button } from './button';
import { EventCard } from './event-card';
import { Notice } from './notice';
import { Text } from './text';

/** The heading of each day by its date, so the strip can lead to it. */
export type DayHeadings = RefObject<Map<string, View | null>>;

/** The week as a list: a rail with the date, and beside it what is on that day (ADR 0062). */
export function Agenda({ days, now, headings }: { days: Day[]; now: Date; headings: DayHeadings }) {
  const noted = notedPlans(days);
  const spare = spareDay(days);
  return (
    <View>
      {days.map((day, i) => {
        const line = dayLine(day);
        return (
          <DayRow key={day.date} day={day} headings={headings} last={i === days.length - 1}>
            {line.length > 0 && (
              <Text variant="small" tone="muted">
                {line.map(({ text, strong }, n) => (
                  <Text
                    key={text}
                    variant={strong ? 'smallStrong' : 'small'}
                    tone={strong ? 'default' : 'muted'}
                  >
                    {n > 0 ? ` ${text}` : text}
                  </Text>
                ))}
              </Text>
            )}
            {dayItems(day).map((item) =>
              item.kind === 'plan' ? (
                <EventCard
                  key={item.event.id}
                  event={item.event}
                  variant="row"
                  when={onNowLine(item.event, now)}
                />
              ) : (
                <Decision key={`decides:${item.decision.event.id}`} decision={item.decision} />
              ),
            )}
            {day.people.map((event, n) => (
              <EventCard
                key={event.id}
                event={event}
                variant={n === 0 ? 'photo' : 'row'}
                showNote={noted.has(event.id)}
                action={
                  joinsInOneStep(event, now) ? <InToo event={event} /> : <SeePlan event={event} />
                }
              />
            ))}
            {day.date === spare && (
              // The words line up with the text above, not with the button's edge.
              <View style={styles.makePlan}>
                <Button
                  tone="quiet"
                  label={t('shell.makePlan')}
                  onPress={() => router.navigate('/create')}
                />
              </View>
            )}
          </DayRow>
        );
      })}
    </View>
  );
}

/** First plans for a new person, each on its day and with the Explore list it came from. */
export function Picks({
  days,
  reasons,
  headings,
}: {
  /** Only the days with a pick. */
  days: Day[];
  reasons: Map<string, string>;
  headings: DayHeadings;
}) {
  const noted = notedPlans(days);
  return (
    <View>
      {days.map((day, i) => (
        <DayRow key={day.date} day={day} headings={headings} last={i === days.length - 1}>
          {day.people.map((event) => (
            <EventCard
              key={event.id}
              event={event}
              showNote={noted.has(event.id)}
              reason={reasons.get(event.id)}
              // Never "I'm in too": that is about people you know.
              action={<SeePlan event={event} />}
            />
          ))}
        </DayRow>
      ))}
    </View>
  );
}

/** The rail's words grow with the phone's text size up to this, and the rail with them. */
const RAIL_SCALE = 1.25;

/** One day: its date on the rail, and beside it what is on. */
function DayRow({
  day,
  headings,
  last,
  children,
}: {
  day: Day;
  headings: DayHeadings;
  last: boolean;
  children: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  const words = dayText(day.date);
  return (
    <View style={styles.day}>
      <View
        ref={(view) => void headings.current.set(day.date, view)}
        accessible
        accessibilityRole="header"
        accessibilityLabel={dayName(day)}
        style={{ width: RAIL * Math.min(Math.max(fontScale, 1), RAIL_SCALE) }}
      >
        <Text
          maxFontSizeMultiplier={RAIL_SCALE}
          style={[styles.weekday, day.isToday && styles.today]}
        >
          {words.weekday}
        </Text>
        <Text
          variant="title"
          maxFontSizeMultiplier={RAIL_SCALE}
          tone={day.isToday ? 'signal' : 'default'}
        >
          {words.number}
        </Text>
      </View>
      <View style={[styles.items, last && styles.lastItems]}>{children}</View>
    </View>
  );
}

/** A paid plan's go or no-go, on the day it is decided. The whole thing leads to the plan. */
function Decision({ decision }: { decision: Day['decisions'][number] }) {
  const { title, detail } = decisionLines(decision);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${title} ${detail}`}
      onPress={() => openPlan(decision.event)}
      style={({ pressed }) => [styles.decision, pressed && styles.pressed]}
    >
      <View style={styles.clock}>
        <Clock size={20} color={colors.onSignalSurface} />
      </View>
      <View style={styles.flex}>
        <Text variant="smallStrong">{title}</Text>
        <Text variant="small" tone="muted">
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}

const openPlan = (event: Plan) =>
  router.navigate({ pathname: '/e/[slug]', params: { slug: event.slug } });

/** Joining, with all its other states, is on the plan's page. */
function SeePlan({ event }: { event: Plan }) {
  return (
    <Button
      tone="secondary"
      label={t('planCard.seePlan')}
      accessibilityLabel={`${t('planCard.seePlan')}: ${event.title}`}
      onPress={() => openPlan(event)}
    />
  );
}

/** Joins a plan from the person's people in one tap, then leaves Home. */
function InToo({ event: { id, slug, title } }: { event: Plan }) {
  const qc = useQueryClient();
  const navigation = useNavigation();
  const join = useMutation({
    mutationFn: () =>
      joinFromHome(
        () => unwrap(api.GET('/v1/events/by-slug/{slug}', { params: { path: { slug } } })),
        () =>
          unwrap(api.POST('/v1/events/{id}/participation', { params: { path: { id } }, body: {} })),
      ),
    onSuccess: (answer) => {
      // Someone who went elsewhere while it ran is not pulled back.
      if (navigation.isFocused()) {
        // What the page knew from before would offer "Count me in" for a moment.
        qc.removeQueries({ queryKey: keys.event(slug) });
        router.navigate(pathAfterJoin(slug, answer));
      }
      void refreshEventChanged(qc, slug);
    },
    onError: (error) => {
      // It may have gone through: Home then shows the plan as the person's own.
      if (error instanceof RequestTimeoutError) void refreshEventChanged(qc, slug);
    },
  });
  const problem = join.error
    ? tDynamic(errorKey(join.error))
    : join.data === 'refused'
      ? t('joined.notYet')
      : null;
  useAnnounceOnIos(problem);

  return (
    <View style={styles.join}>
      {/* Above the button, where the tab bar can't be over it. */}
      <Notice tone="danger" message={problem} />
      <Button
        tone="line"
        label={t('planCard.inToo')}
        accessibilityLabel={`${t('planCard.inToo')}: ${title}`}
        loading={join.isPending}
        onPress={() => {
          // Not every phone has haptics; that's fine.
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          join.mutate();
        }}
      />
    </View>
  );
}

/** The shape of the week while it loads: the strip, then three days. Nothing moves. */
export function WeekSkeleton() {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loading')}
      style={styles.skeleton}
    >
      <View style={styles.stripSkeleton}>
        {Array.from({ length: 7 }, (_, i) => (
          <View key={i} style={[styles.block, styles.stripDay]} />
        ))}
      </View>
      {Array.from({ length: 3 }, (_, i) => (
        <View key={i} style={styles.day}>
          <View style={styles.railSkeleton}>
            <View style={[styles.block, styles.dateSkeleton]} />
          </View>
          <View style={[styles.items, styles.lastItems, styles.linesSkeleton]}>
            <View style={[styles.block, styles.photoSkeleton]} />
            <View style={[styles.block, { height: 20, width: '75%' }]} />
            <View style={[styles.block, { height: 16, width: '50%' }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

const RAIL = 46;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  day: { flexDirection: 'row' },
  weekday: {
    fontFamily: fonts.bodyBold,
    fontSize: fontSize.xs,
    lineHeight: 16,
    textTransform: 'uppercase',
    color: colors.textMuted,
  },
  today: { color: colors.signal },
  items: {
    flex: 1,
    gap: space[6],
    borderStartWidth: 2,
    borderStartColor: colors.border,
    paddingStart: space[3],
    paddingBottom: space[8] + space[1],
  },
  lastItems: { paddingBottom: space[1] },
  makePlan: { marginStart: -space[2], marginTop: -space[3] },
  decision: { minHeight: tapTarget + 4, flexDirection: 'row', alignItems: 'center', gap: 14 },
  clock: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.signalSurface,
  },
  join: { gap: space[2], alignSelf: 'stretch' },
  skeleton: { gap: space[8] },
  block: { borderRadius: radius.md, backgroundColor: colors.border },
  stripSkeleton: { flexDirection: 'row', gap: 2 },
  stripDay: { flex: 1, height: 66 },
  railSkeleton: { width: RAIL },
  dateSkeleton: { width: 36, height: 36 },
  linesSkeleton: { gap: 10 },
  photoSkeleton: { height: 150, borderRadius: radius.lg },
});
