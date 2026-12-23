// The words and rules of Home that are its own (ADR 0062), kept free of React Native so they are
// unit-tested. Mirrors apps/web's app/(app)/home. The days come from @outpost/validation.
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  buildWeek,
  dayWords,
  formatInZone,
  formatWeekDate,
  isEmptyDay,
  isOnNow,
  startOfLocalDay,
  todayIn,
  weekDays,
  type WeekDay,
} from '@outpost/validation';
import { CITY_TIME_ZONE, shortDateTime } from './format';

export type Plan = Schemas['EventSummaryDto'];
export type Day = WeekDay<Plan>;
type Community = Schemas['CommunitySummaryDto'];

const TIME = { hour: 'numeric', minute: '2-digit' } as const;
const FIRST_COMMUNITIES = 3;

/** Everything Home shows, from one reading of the clock, so its parts agree on the day. */
export function homeWeek(home: Schemas['HomeDto'], communities: Community[], now: Date) {
  const week = buildWeek({ yours: home.yours, events: home.events, now });
  // Someone who came in through a friend's link has a plan before they have any people.
  const dayOne = home.newHere && !week.later.length && week.days.every((d) => !d.mine.length);
  // The API has already checked the picks; a plan that started since is left out here.
  const picks = dayOne ? (home.picks ?? []) : [];
  return {
    ...week,
    today: week.days[0]!.date,
    dayOne,
    /** The days with a first plan from Explore, for a new person. */
    pickDays: buildWeek({ yours: [], events: picks.map((p) => p.event), now }).days.filter(
      (d) => d.people.length,
    ),
    /** Why each pick is there. Never which interest matched: it can be a private one (ADR 0008). */
    pickReasons: new Map(
      picks.map((p) => [
        p.event.id,
        t(p.reason === 'for_you' ? 'explore.forYou' : 'explore.popular'),
      ]),
    ),
    /** A few to follow, for someone with no people here yet. */
    communities: home.newHere
      ? communities.filter((c) => c.viewer.role === 'none').slice(0, FIRST_COMMUNITIES)
      : [],
  };
}

/** "On now, until 2:00 a.m.", with the day when it is still running this time tomorrow. */
export function onNowLine(event: Plan, now: Date): string | undefined {
  if (!isOnNow(event, now)) return undefined;
  const at = (options: Intl.DateTimeFormatOptions) =>
    formatInZone(event.endsAtLocal, event.timezone, options);
  const long = Date.parse(event.endsAt) - now.getTime() >= 86_400_000;
  return t('week.onNow', {
    time: long
      ? t('planCard.dateTime', {
          date: at({ weekday: 'short', month: 'short', day: 'numeric' }),
          time: at(TIME),
        })
      : at(TIME),
  });
}

/** The two lines of a go or no-go moment. */
export const decisionLines = ({ event, at, needed }: Day['decisions'][number]) => ({
  title: t('week.decision', {
    time: formatInZone(at, event.timezone, TIME),
    title: event.title,
  }),
  detail: needed ? t('week.decisionNeeds', { count: needed }) : t('week.decisionEnough'),
});

/** "Until Sat, 9:00 p.m." this week, "Until May 27, 9:00 p.m." after it. */
export function openUntil(at: string, now: Date): string {
  const thisWeek = weekDays(now).includes(todayIn(CITY_TIME_ZONE, new Date(at)));
  return t('home.openUntil', {
    when: thisWeek
      ? t('planCard.dateTime', {
          date: formatInZone(at, CITY_TIME_ZONE, { weekday: 'short' }),
          time: formatInZone(at, CITY_TIME_ZONE, TIME),
        })
      : shortDateTime(at),
  });
}

export const fullDate = (date: string) =>
  formatWeekDate(date, { weekday: 'long', month: 'long', day: 'numeric' });

/** "Today, Wednesday, May 12": what a day's heading says to a screen reader. */
export const dayName = (day: Day): string =>
  day.isToday ? `${t('weekStrip.today')}, ${fullDate(day.date)}` : fullDate(day.date);

const WORDS = {
  open: 'week.open',
  nothingOn: 'week.nothingOn',
  nothingFromPeople: 'week.nothingFromPeople',
} as const;

/**
 * "Today. Nothing on.", "Open. 2 plans from your people.", with the first word strong. The cards
 * speak for themselves, so a day only gets a line when it adds something.
 */
export function dayLine(day: Day): { text: string; strong: boolean }[] {
  const words = dayWords(day);
  if (!day.isToday && !isEmptyDay(day) && !words.some((w) => w.key === 'open')) return [];
  return words.map((word) => ({
    strong: word.key === 'today' || word.key === 'open',
    text:
      word.key === 'today'
        ? `${t('weekStrip.today')}.`
        : 'count' in word
          ? `${t(`weekStrip.${word.key}`, { count: word.count })}.`
          : t(WORDS[word.key]),
  }));
}

/** The day that offers "Make a plan": the last one with nothing on it. */
export const spareDay = (days: Day[]): string | undefined =>
  days.filter((d) => !d.isToday && isEmptyDay(d)).at(-1)?.date;

/** Milliseconds to a second past Calgary's next midnight, when the API is in the new day too. */
export const untilNextDay = (now: Date): number =>
  startOfLocalDay(now, CITY_TIME_ZONE, 1).getTime() - now.getTime() + 1_000;
