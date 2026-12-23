// Home's seven days (ADR 0062): which plan goes under which day. Pure functions shared by
// the web and the Expo app. Two rules keep them right on every device:
// - the clock is always passed in, never read here;
// - days are Calgary's (ADR 0035), whatever zone the device is set to, and nothing here asks
//   Intl for a date's parts, which Hermes on a phone cannot always answer.
import { todayIn } from './age.js';
import { formatInZone } from './time.js';

const CALGARY = 'America/Edmonton';

/** How many days Home shows, today included. */
export const WEEK_DAYS = 7;

/** The few fields the week reads. The API's EventSummaryDto fits. */
export interface WeekEvent {
  id: string;
  startsAt: string;
  endsAt: string;
  /** The event's own wall clock with its offset. Its date part is the plan's day. */
  startsAtLocal: string;
  status: string;
  spots: { taken: number; min: number };
  price: { goNoGoAt: string | null } | null;
  viewer: { role: string; participationStatus?: string | null };
}

/** A paid plan's go/no-go, on the day it is decided (the plan itself may be later). */
export interface WeekDecision<E extends WeekEvent = WeekEvent> {
  event: E;
  /** The deadline, as the API sent it. */
  at: string;
  /** How many more people it needs by then; 0 when enough are in so far. */
  needed: number;
}

export interface WeekDay<E extends WeekEvent = WeekEvent> {
  /** The Calgary date, "2027-05-13". */
  date: string;
  isToday: boolean;
  /** The person's own plans: going, hosting, asked to join or on the waitlist. */
  mine: E[];
  decisions: WeekDecision<E>[];
  /** Plans from friends and communities. */
  people: E[];
}

export interface Week<E extends WeekEvent = WeekEvent> {
  days: WeekDay<E>[];
  /** Beyond the seven days: the person's own plans, then their people's, each soonest first. */
  later: E[];
  /** How many plans from the person's people are inside the seven days. */
  peopleCount: number;
}

/** Seven Calgary dates from today, "2027-05-12" first. Counts dates, not hours, so a clock change never skips or repeats one. */
export function weekDays(now: Date): string[] {
  const [year, month, day] = todayIn(CALGARY, now).split('-').map(Number) as [
    number,
    number,
    number,
  ];
  return Array.from({ length: WEEK_DAYS }, (_, i) =>
    new Date(Date.UTC(year, month - 1, day + i)).toISOString().slice(0, 10),
  );
}

/** Words for one of the week's dates, e.g. "Thursday, May 13". The device's zone plays no part. */
export function formatWeekDate(date: string, options: Intl.DateTimeFormatOptions): string {
  // Noon, written with an offset: formatInZone shows such a time as written.
  return formatInZone(`${date}T12:00:00-06:00`, CALGARY, options);
}

const CALLED_OFF = ['cancelled_by_host', 'not_happening'];

/** Going or hosting, and it is still on. A request or a waitlist place is not "in". */
export function isInPlan(event: Pick<WeekEvent, 'status' | 'viewer'>): boolean {
  if (event.status === 'draft' || CALLED_OFF.includes(event.status)) return false;
  const { role, participationStatus } = event.viewer;
  return role === 'host' || participationStatus === 'going' || participationStatus === 'attended';
}

/** Started and not over. A plan that starts at this very minute is on now. */
export function isOnNow(
  event: Pick<WeekEvent, 'startsAt' | 'endsAt' | 'status'>,
  now: Date,
): boolean {
  return (
    (event.status === 'open' || event.status === 'confirmed') &&
    Date.parse(event.startsAt) <= now.getTime() &&
    Date.parse(event.endsAt) > now.getTime()
  );
}

const byStart = (a: WeekEvent, b: WeekEvent) => Date.parse(a.startsAt) - Date.parse(b.startsAt);

/**
 * Sorts Home's lists into seven Calgary days.
 *
 * - A plan is under the date it starts on, so 12:30 a.m. belongs to the new day. One of the
 *   person's plans that is already running is under today, and a plan over several days
 *   shows once.
 * - Left out: drafts, the person's plans that have ended, people's plans that have started
 *   or are called off, and a plan already in `yours` when it is also in `events`.
 * - A go/no-go is there for any open paid plan with its deadline ahead, on the deadline's
 *   day, even when the plan itself is in `later`.
 */
export function buildWeek<E extends WeekEvent>({
  yours,
  events,
  now,
}: {
  yours: readonly E[];
  events: readonly E[];
  now: Date;
}): Week<E> {
  const dates = weekDays(now);
  const today = dates[0]!;
  const days: WeekDay<E>[] = dates.map((date) => ({
    date,
    isToday: date === today,
    mine: [],
    decisions: [],
    people: [],
  }));
  // A plan still in the list with an earlier date is running: it is part of today.
  const dayOf = (date: string) => days.find((d) => d.date === (date < today ? today : date));

  const own = new Set(yours.map((e) => e.id));
  const mine = yours
    .filter((e) => e.status !== 'draft' && Date.parse(e.endsAt) > now.getTime())
    .sort(byStart);
  const people = events
    .filter(
      (e) =>
        !own.has(e.id) &&
        (e.status === 'open' || e.status === 'confirmed') &&
        Date.parse(e.startsAt) > now.getTime(),
    )
    .sort(byStart);

  const later: E[] = [];
  let peopleCount = 0;
  for (const e of mine) {
    const day = dayOf(e.startsAtLocal.slice(0, 10));
    if (day) day.mine.push(e);
    else later.push(e);
  }
  for (const e of people) {
    const day = dayOf(e.startsAtLocal.slice(0, 10));
    if (day) {
      day.people.push(e);
      peopleCount += 1;
    } else later.push(e);
  }

  for (const event of [...mine, ...people]) {
    const at = event.price?.goNoGoAt;
    if (event.status !== 'open' || !at || Date.parse(at) <= now.getTime()) continue;
    dayOf(todayIn(CALGARY, new Date(at)))?.decisions.push({
      event,
      at,
      needed: Math.max(event.spots.min - event.spots.taken, 0),
    });
  }
  for (const day of days) day.decisions.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  return { days, later, peopleCount };
}

export type WeekItem<E extends WeekEvent = WeekEvent> =
  { kind: 'plan'; event: E } | { kind: 'decision'; decision: WeekDecision<E> };

/**
 * The first part of a day: the person's plans and the go/no-go moments together, by time
 * (at the same minute the plan comes first). `day.people` follows it.
 */
export function dayItems<E extends WeekEvent>(day: WeekDay<E>): WeekItem<E>[] {
  const at = (i: WeekItem<E>) => Date.parse(i.kind === 'plan' ? i.event.startsAt : i.decision.at);
  return [
    ...day.mine.map((event): WeekItem<E> => ({ kind: 'plan', event })),
    ...day.decisions.map((decision): WeekItem<E> => ({ kind: 'decision', decision })),
  ].sort((a, b) => at(a) - at(b));
}

/** What the week strip needs to know about a day. */
export interface WeekStripDay {
  date: string;
  isToday: boolean;
  /** Plans the person is going to or hosting. */
  in: number;
  people: number;
  decisions: number;
}

/** Counts for the strip. A requested spot, a waitlist place or a called-off plan is not "in". */
export function stripDays(week: Pick<Week, 'days'>): WeekStripDay[] {
  return week.days.map((d) => ({
    date: d.date,
    isToday: d.isToday,
    in: d.mine.filter(isInPlan).length,
    people: d.people.length,
    decisions: d.decisions.length,
  }));
}

/** One thing to say about a day, for the client to put into words. */
export type DayWord =
  | { key: 'today' | 'open' | 'nothingOn' | 'nothingFromPeople' }
  | { key: 'in' | 'people' | 'decision'; count: number };

/** Nothing of the person's, nothing decided, nothing from their people. */
export const isEmptyDay = (day: Pick<WeekDay, 'mine' | 'decisions' | 'people'>): boolean =>
  !day.mine.length && !day.decisions.length && !day.people.length;

/**
 * The line under a day, in order: "Today. You're in for 1 plan." or "Open. 2 plans from your
 * people.". A day is "open" when the person has nothing of their own on it, a request and a
 * waitlist place included, and there is more than one plan to choose from.
 */
export function dayWords(day: WeekDay): DayWord[] {
  const today: DayWord[] = day.isToday ? [{ key: 'today' }] : [];
  if (isEmptyDay(day)) return [...today, { key: day.isToday ? 'nothingOn' : 'nothingFromPeople' }];
  const words: DayWord[] = [];
  const going = day.mine.filter(isInPlan).length;
  if (going) words.push({ key: 'in', count: going });
  else if (!day.mine.length && day.people.length > 1) words.push({ key: 'open' });
  if (day.people.length) words.push({ key: 'people', count: day.people.length });
  if (!words.length && day.decisions.length) {
    words.push({ key: 'decision', count: day.decisions.length });
  }
  return [...today, ...words];
}

/**
 * The plans that show their host's note: the first two with one, among those drawn as a photo
 * card (the first from the person's people on each day). A screen never has more.
 */
export function notedPlans<E extends WeekEvent & { hostNote?: string | null }>(
  days: readonly WeekDay<E>[],
): Set<string> {
  const leads = days.flatMap((d) => d.people.slice(0, 1));
  return new Set(
    leads
      .filter((e) => e.hostNote)
      .slice(0, 2)
      .map((e) => e.id),
  );
}
