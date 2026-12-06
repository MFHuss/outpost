// Wall-clock arithmetic in an IANA time zone without a date library.

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** The local wall time of an instant in a time zone. */
export function wallTimeIn(instant: Date, timeZone: string): WallTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/** Offset of the zone from UTC at an instant, in minutes (Calgary: -360 or -420). */
function offsetMinutes(instant: Date, timeZone: string): number {
  const w = wallTimeIn(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return Math.round((asUtc - Math.floor(instant.getTime() / 60_000) * 60_000) / 60_000);
}

/**
 * The instant at which the zone's clocks show this wall time. Two passes settle
 * daylight-saving edges; a time that doesn't exist (the spring-forward hour)
 * moves forward by the gap, as calendars do.
 */
export function zonedTimeToUtc(w: WallTime, timeZone: string): Date {
  const guess = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  const first = new Date(guess - offsetMinutes(new Date(guess), timeZone) * 60_000);
  const second = new Date(guess - offsetMinutes(first, timeZone) * 60_000);
  const shows = (d: Date) => {
    const x = wallTimeIn(d, timeZone);
    return x.day === w.day && x.hour === w.hour && x.minute === w.minute;
  };
  if (shows(second)) return second;
  if (shows(first)) return first;
  return first > second ? first : second;
}

/** Same local time, `days` calendar days later (weekly repeats keep 6:30 pm across DST). */
export function addLocalDays(instant: Date, days: number, timeZone: string): Date {
  const w = wallTimeIn(instant, timeZone);
  const date = new Date(Date.UTC(w.year, w.month - 1, w.day + days));
  const subMinute = instant.getTime() % 60_000;
  const result = zonedTimeToUtc(
    {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: w.hour,
      minute: w.minute,
    },
    timeZone,
  );
  return new Date(result.getTime() + subMinute);
}

/** Event times are kept to the minute. */
export function toMinute(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 60_000) * 60_000);
}

/** Midnight at the start of the local day `days` after `instant`'s day. */
export function startOfLocalDay(instant: Date, timeZone: string, days = 0): Date {
  const w = wallTimeIn(instant, timeZone);
  const date = new Date(Date.UTC(w.year, w.month - 1, w.day + days));
  return zonedTimeToUtc(
    {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: 0,
      minute: 0,
    },
    timeZone,
  );
}

/** Day of the week in the zone, 0 = Sunday. */
export function localWeekday(instant: Date, timeZone: string): number {
  const w = wallTimeIn(instant, timeZone);
  return new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay();
}
