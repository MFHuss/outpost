// Date and time copy, matching apps/web/src/lib/format.ts. Words rather than
// dashes between times (design-system.md).

import { formatInZone } from '@outpost/validation';

export const CITY_TIME_ZONE = 'America/Edmonton';

// An event's `startsAtLocal` and `endsAtLocal` are shown as the API wrote them,
// so an out-of-date phone can't shift the time (ADR 0035).

/** "Thursday, October 8" */
export function eventDay(startsAt: string, timeZone: string): string {
  return formatInZone(startsAt, timeZone, { weekday: 'long', month: 'long', day: 'numeric' });
}

/** "6:30 p.m. to 8:00 p.m." */
export function eventTimes(startsAt: string, endsAt: string, timeZone: string): string {
  const time = (at: string) => formatInZone(at, timeZone, { hour: 'numeric', minute: '2-digit' });
  return `${time(startsAt)} to ${time(endsAt)}`;
}

/** "Oct 3, 11:50 a.m." for lists like the inbox. */
export function shortDateTime(iso: string, timeZone = CITY_TIME_ZONE): string {
  return formatInZone(iso, timeZone, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** The pieces of the event card's date block. */
export function dateBlock(startsAt: string, timeZone: string) {
  const part = (opts: Intl.DateTimeFormatOptions) => formatInZone(startsAt, timeZone, opts);
  return {
    weekday: part({ weekday: 'short' }),
    day: part({ day: 'numeric' }),
    month: part({ month: 'short' }),
    time: part({ hour: 'numeric', minute: '2-digit' }),
  };
}
