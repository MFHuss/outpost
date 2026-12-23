import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  dayWords,
  formatInZone,
  formatWeekDate,
  isEmptyDay,
  isOnNow,
  joinsInOneStep,
  type WeekDay,
} from '@outpost/validation';
import { EventSummaryCard } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { InToo } from './in-too';

export type Plan = Schemas['EventSummaryDto'];
export type Day = WeekDay<Plan>;

export const TIME = { hour: 'numeric', minute: '2-digit' } as const;

/** "On now, until 2:00 a.m.", with the day when it is still running this time tomorrow. */
function onNow(event: Plan, now: Date): string | undefined {
  if (!isOnNow(event, now)) return undefined;
  const time = formatInZone(event.endsAtLocal, event.timezone, TIME);
  const long = Date.parse(event.endsAt) - now.getTime() >= 86_400_000;
  return t('week.onNow', {
    time: long
      ? t('planCard.dateTime', {
          date: formatInZone(event.endsAtLocal, event.timezone, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          }),
          time,
        })
      : time,
  });
}

/** One of the person's own plans, on its day. The whole card is the link. */
export function OwnPlan({
  event,
  variant,
  now,
}: {
  event: Plan;
  variant: 'row' | 'column';
  now: Date;
}) {
  return (
    <EventSummaryCard
      event={event}
      variant={variant}
      showDate={false}
      when={onNow(event, now)}
      now={now}
    />
  );
}

/** Joins a plan and leaves Home (`joinFromHome`). Passed down, so the stories need no server. */
export type JoinAction = (ids: { eventId: string; slug: string }) => Promise<void>;

/** A plan from the person's people, or a first plan from Explore, on its day. */
export function PeoplesPlan({
  event,
  variant,
  showNote,
  reason,
  join,
  now,
}: {
  event: Plan;
  variant: 'photo' | 'row' | 'column';
  showNote?: boolean;
  reason?: string;
  /** Left out for a first plan from Explore: "I'm in too" is about people you know. */
  join?: JoinAction;
  now: Date;
}) {
  return (
    <EventSummaryCard
      event={event}
      variant={variant}
      showDate={false}
      showNote={showNote}
      reason={reason}
      now={now}
      action={
        join && joinsInOneStep(event, now) ? (
          <form action={join.bind(null, { eventId: event.id, slug: event.slug })}>
            <InToo title={event.title} />
          </form>
        ) : (
          // Joining, with all its other states, is on the plan's page.
          <LinkButton
            href={`/e/${event.slug}`}
            tone="secondary"
            aria-label={`${t('planCard.seePlan')}: ${event.title}`}
          >
            {t('planCard.seePlan')}
          </LinkButton>
        )
      }
    />
  );
}

/** A day's full date, "Today, Wednesday, May 12": what its heading says to a screen reader. */
export function dayName(day: Day): string {
  const date = formatWeekDate(day.date, { weekday: 'long', month: 'long', day: 'numeric' });
  return day.isToday ? `${t('weekStrip.today')}, ${date}` : date;
}

const WORDS = {
  open: 'week.open',
  nothingOn: 'week.nothingOn',
  nothingFromPeople: 'week.nothingFromPeople',
} as const;

/** "Today. Nothing on.", "Open. 2 plans from your people." */
export function DayLine({ day }: { day: Day }) {
  const words = dayWords(day);
  if (!words.length) return null;
  return (
    <p className="text-sm text-text-muted">
      {words.map((word, i) => {
        const text =
          word.key === 'today'
            ? `${t('weekStrip.today')}.`
            : 'count' in word
              ? `${t(`weekStrip.${word.key}`, { count: word.count })}.`
              : t(WORDS[word.key]);
        return (
          <span
            key={word.key}
            className={word.key === 'today' || word.key === 'open' ? 'font-bold text-text' : ''}
          >
            {i > 0 && ' '}
            {text}
          </span>
        );
      })}
    </p>
  );
}

/** The day that offers "Make a plan": the last one with nothing on it. */
export const spareDay = (days: Day[]): string | undefined =>
  days.filter((d) => !d.isToday && isEmptyDay(d)).at(-1)?.date;

export function MakePlan() {
  return (
    <LinkButton href="/create" tone="quiet" className="self-start px-0">
      {t('shell.makePlan')}
    </LinkButton>
  );
}
