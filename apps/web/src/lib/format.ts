import { t } from '@outpost/i18n';
import { formatInZone, todayIn, weekDays } from '@outpost/validation';

// An event's `startsAtLocal` and `endsAtLocal` are shown as the API wrote them,
// so an out-of-date browser can't shift the time (ADR 0035).

/** "Thursday, October 8" */
export function eventDay(startsAt: string, timeZone: string): string {
  return formatInZone(startsAt, timeZone, { weekday: 'long', month: 'long', day: 'numeric' });
}

/** "6:30 p.m. to 8:00 p.m." (words, not a dash; see design-system.md) */
export function eventTimes(startsAt: string, endsAt: string, timeZone: string): string {
  const time = (at: string) => formatInZone(at, timeZone, { hour: 'numeric', minute: '2-digit' });
  return `${time(startsAt)} to ${time(endsAt)}`;
}

/** "Oct 3, 11:50 a.m.": for lists like the inbox. */
export function shortDateTime(iso: string, timeZone = 'America/Edmonton'): string {
  return formatInZone(iso, timeZone, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "Thursday, May 13, 7:00 p.m." */
export function eventDayTime(at: string, timeZone: string): string {
  return t('planCard.dateTime', {
    date: eventDay(at, timeZone),
    time: formatInZone(at, timeZone, { hour: 'numeric', minute: '2-digit' }),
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
    time: formatInZone(at, timeZone, { hour: 'numeric', minute: '2-digit' }),
  });
}
