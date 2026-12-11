// Wall-clock arithmetic in an IANA time zone without a date library.

/**
 * Zones whose rules changed more recently than the time zone data on many phones
 * and browsers (ADR 0035). From `from` on, the offset below is used and the
 * runtime's own data is not consulted. Earlier instants go through Intl: old and
 * new data agree on them.
 */
const PINNED_OFFSETS: Record<string, { from: number; minutes: number }> = {
  // Alberta's last clock change was 8 March 2026. It has stayed on UTC-6 since.
  'America/Edmonton': { from: Date.UTC(2026, 2, 8, 9), minutes: -360 },
};

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** The local wall time of an instant in a time zone. */
export function wallTimeIn(instant: Date, timeZone: string): WallTime {
  const pinned = PINNED_OFFSETS[timeZone];
  if (pinned && instant.getTime() >= pinned.from) {
    const shifted = new Date(instant.getTime() + pinned.minutes * 60_000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
    };
  }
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

/** Offset of the zone from UTC at an instant, in minutes (Calgary: -360 since March 2026). */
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

/**
 * An instant as the zone's wall clock with its offset: "2026-12-03T18:30:00-06:00".
 * The API sends this next to each event's UTC times, so a client can show the
 * right time without knowing the zone's rules (ADR 0035). To the second.
 */
export function toZonedIso(instant: Date, timeZone: string): string {
  const w = wallTimeIn(instant, timeZone);
  const offset = offsetMinutes(instant, timeZone);
  const abs = Math.abs(offset);
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${w.year}-${two(w.month)}-${two(w.day)}` +
    `T${two(w.hour)}:${two(w.minute)}:${two(instant.getUTCSeconds())}` +
    `${offset < 0 ? '-' : '+'}${two(Math.floor(abs / 60))}:${two(abs % 60)}`
  );
}

const WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?[+-]\d{2}:\d{2}$/;

/**
 * Date and time text for a zone. A string with a numeric offset (the API's
 * `startsAtLocal`) is shown as written. A Date or a UTC string is converted with
 * `wallTimeIn`. Either way Intl only supplies the words: it formats in UTC, so
 * the device's zone rules are never used for a pinned zone.
 */
export function formatInZone(
  at: Date | string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const written = typeof at === 'string' ? WITH_OFFSET.exec(at) : null;
  const w = written
    ? {
        year: Number(written[1]),
        month: Number(written[2]),
        day: Number(written[3]),
        hour: Number(written[4]),
        minute: Number(written[5]),
      }
    : wallTimeIn(new Date(at), timeZone);
  return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' }).format(
    new Date(Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute)),
  );
}

/**
 * What is wrong with this runtime's own time zone data, or null. Asks Intl
 * directly (not the pinned rule above): servers should run tzdata 2026c or newer.
 * scripts/check-tzdata.mjs is the same check for CI and the Docker build.
 */
export function tzDataProblem(): string | null {
  const hour = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Edmonton',
    hourCycle: 'h23',
    hour: '2-digit',
  }).format(new Date('2026-12-15T12:00:00Z'));
  return Number(hour) === 6
    ? null
    : 'Stale time zone data: this runtime does not have Calgary on UTC-6 in December 2026. Use a Node release with tzdata 2026c or newer (see .nvmrc).';
}
