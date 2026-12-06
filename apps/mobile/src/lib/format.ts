// Date and time copy, matching apps/web/src/lib/format.ts. Words rather than
// dashes between times (design-system.md).

export const CITY_TIME_ZONE = 'America/Edmonton';

const fmt = (timeZone: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, ...opts });

/** "Thursday, October 8" */
export function eventDay(startsAt: string, timeZone: string): string {
  return fmt(timeZone, { weekday: 'long', month: 'long', day: 'numeric' }).format(
    new Date(startsAt),
  );
}

/** "6:30 p.m. to 8:00 p.m." */
export function eventTimes(startsAt: string, endsAt: string, timeZone: string): string {
  const time = fmt(timeZone, { hour: 'numeric', minute: '2-digit' });
  return `${time.format(new Date(startsAt))} to ${time.format(new Date(endsAt))}`;
}

/** "Oct 3, 11:50 a.m." for lists like the inbox. */
export function shortDateTime(iso: string, timeZone = CITY_TIME_ZONE): string {
  return fmt(timeZone, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** The pieces of the event card's date block. */
export function dateBlock(startsAt: string, timeZone: string) {
  const d = new Date(startsAt);
  return {
    weekday: fmt(timeZone, { weekday: 'short' }).format(d),
    day: fmt(timeZone, { day: 'numeric' }).format(d),
    month: fmt(timeZone, { month: 'short' }).format(d),
    time: fmt(timeZone, { hour: 'numeric', minute: '2-digit' }).format(d),
  };
}
