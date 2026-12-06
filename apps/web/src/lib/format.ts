const fmt = (timeZone: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, ...opts });

/** "Thursday, October 8" */
export function eventDay(startsAt: string, timeZone: string): string {
  return fmt(timeZone, { weekday: 'long', month: 'long', day: 'numeric' }).format(
    new Date(startsAt),
  );
}

/** "6:30 p.m. to 8:00 p.m." (words, not a dash; see design-system.md) */
export function eventTimes(startsAt: string, endsAt: string, timeZone: string): string {
  const time = fmt(timeZone, { hour: 'numeric', minute: '2-digit' });
  return `${time.format(new Date(startsAt))} to ${time.format(new Date(endsAt))}`;
}

/** "Oct 3, 11:50 a.m.": for lists like the inbox. */
export function shortDateTime(iso: string, timeZone = 'America/Edmonton'): string {
  return fmt(timeZone, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}
