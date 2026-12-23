// Days, times and prices in words, the same on the web and in the Expo app. An event's
// `startsAtLocal` and `endsAtLocal` are shown as the API wrote them, so an out-of-date device
// can't shift the time (ADR 0035).
import { t } from '@outpost/i18n';
import { todayIn } from './age.js';
import { formatInZone } from './time.js';
import { weekDays } from './week.js';

const TIME = { hour: 'numeric', minute: '2-digit' } as const;

/** "Thursday, October 8" */
export function eventDay(startsAt: string, timeZone: string): string {
  return formatInZone(startsAt, timeZone, { weekday: 'long', month: 'long', day: 'numeric' });
}

/** "Thursday, May 13, 7:00 p.m." */
export function eventDayTime(at: string, timeZone: string): string {
  return t('planCard.dateTime', {
    date: eventDay(at, timeZone),
    time: formatInZone(at, timeZone, TIME),
  });
}

/** "Thu, 7:00 p.m." this week, "Thu, May 27, 7:00 p.m." after it, or null once it has passed. */
export function deadline(
  at: string | null | undefined,
  timeZone: string,
  now: Date,
): string | null {
  if (!at || new Date(at) <= now) return null;
  const thisWeek = weekDays(now).includes(todayIn(timeZone, new Date(at)));
  return t('planCard.dateTime', {
    date: formatInZone(
      at,
      timeZone,
      thisWeek ? { weekday: 'short' } : { weekday: 'short', month: 'short', day: 'numeric' },
    ),
    time: formatInZone(at, timeZone, TIME),
  });
}

/** Dollars and cents for people (CAD only at launch). Always from cents the API returned. */
export function money(cents: number, currency = 'CAD'): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(cents / 100);
}

/** "$33", or "$12.50" when there are cents: for a price at a glance, not for what is charged. */
export function shortMoney(cents: number, currency = 'CAD'): string {
  const digits = cents % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100);
}
