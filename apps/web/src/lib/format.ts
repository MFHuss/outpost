import { formatInZone } from '@outpost/validation';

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
