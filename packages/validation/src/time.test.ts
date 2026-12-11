import { todayIn } from './age.js';
import {
  addLocalDays,
  formatInZone,
  localWeekday,
  startOfLocalDay,
  toZonedIso,
  tzDataProblem,
  wallTimeIn,
  zonedTimeToUtc,
} from './time.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CALGARY = 'America/Edmonton';
const TIME = { hour: 'numeric', minute: '2-digit' } as const;

/** Makes Intl answer for Calgary with another zone's rules. */
function pretendCalgaryIs(zone: string) {
  const Real = Intl.DateTimeFormat;
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
    const timeZone = options?.timeZone === CALGARY ? zone : options?.timeZone;
    return new Real(locales, { ...options, timeZone });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

// The helpers work in any zone, so the clock-change cases use America/Denver,
// which still changes clocks on the dates Alberta used to.
describe('zoned time helpers, in a zone that changes clocks', () => {
  const TZ = 'America/Denver';

  it('converts wall time to UTC in summer and winter', () => {
    expect(
      zonedTimeToUtc({ year: 2026, month: 10, day: 8, hour: 18, minute: 30 }, TZ).toISOString(),
    ).toBe('2026-10-09T00:30:00.000Z');
    expect(
      zonedTimeToUtc({ year: 2026, month: 12, day: 3, hour: 18, minute: 30 }, TZ).toISOString(),
    ).toBe('2026-12-04T01:30:00.000Z');
  });

  it('keeps the local time when a weekly repeat crosses the end of daylight time', () => {
    // 1 Nov 2026 is the switch back to MST.
    const first = new Date('2026-10-30T00:30:00Z'); // Thu 29 Oct, 6:30 pm MDT
    const next = addLocalDays(first, 7, TZ);
    expect(next.toISOString()).toBe('2026-11-06T01:30:00.000Z');
    expect(wallTimeIn(next, TZ)).toMatchObject({ day: 5, hour: 18, minute: 30 });
  });

  it('moves a time inside the spring-forward gap to after it', () => {
    // 8 Mar 2026, 2:30 am does not exist in Denver.
    const t = zonedTimeToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, TZ);
    expect(wallTimeIn(t, TZ).hour).toBe(3);
  });
});

// Alberta stopped changing clocks: UTC-6 all year from March 2026 (ADR 0035).
// Run twice: on the runtime's own data, and as a phone that still has the old
// rules would see it.
describe.each([
  ['the runtime data', undefined],
  ['a device with the old rules', 'America/Denver'],
])('Calgary stays on UTC-6, with %s', (_name, staleZone) => {
  const setUp = () => {
    if (staleZone) pretendCalgaryIs(staleZone);
  };

  it('converts a winter evening', () => {
    setUp();
    const wall = { year: 2026, month: 12, day: 3, hour: 18, minute: 30 };
    const instant = zonedTimeToUtc(wall, CALGARY);
    expect(instant.toISOString()).toBe('2026-12-04T00:30:00.000Z');
    expect(wallTimeIn(instant, CALGARY)).toEqual(wall);
    expect(toZonedIso(instant, CALGARY)).toBe('2026-12-03T18:30:00-06:00');
  });

  it('keeps a weekly series at 6:30 pm and 00:30 UTC past the old switch dates', () => {
    setUp();
    // Thu 29 Oct 2026 to Thu 18 Mar 2027: past 1 November and 14 March.
    let at = new Date('2026-10-30T00:30:00Z');
    for (let week = 1; week <= 20; week += 1) {
      const next = addLocalDays(at, 7, CALGARY);
      expect(next.getTime() - at.getTime()).toBe(7 * 86_400_000);
      expect(next.toISOString().slice(11)).toBe('00:30:00.000Z');
      expect(wallTimeIn(next, CALGARY)).toMatchObject({ hour: 18, minute: 30 });
      at = next;
    }
    expect(at.toISOString()).toBe('2027-03-19T00:30:00.000Z');
  });

  it('has no gap or repeated hour in March 2027 or November 2026', () => {
    setUp();
    const gap = zonedTimeToUtc({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, CALGARY);
    expect(gap.toISOString()).toBe('2027-03-14T08:30:00.000Z');
    const once = zonedTimeToUtc({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, CALGARY);
    expect(once.toISOString()).toBe('2026-11-01T07:30:00.000Z');
  });

  it('puts midnight, the weekday and today on the right day', () => {
    setUp();
    // 11:30 p.m. Thursday in Calgary. The old rules would say 10:30 p.m.
    const late = new Date('2026-12-04T05:30:00Z');
    expect(localWeekday(late, CALGARY)).toBe(4);
    expect(startOfLocalDay(late, CALGARY, 1).toISOString()).toBe('2026-12-04T06:00:00.000Z');
    expect(todayIn(CALGARY, new Date('2026-12-04T06:30:00Z'))).toBe('2026-12-04');
  });

  it('formats both a UTC instant and the API local time', () => {
    setUp();
    expect(formatInZone('2026-12-04T00:30:00Z', CALGARY, TIME)).toBe('6:30 p.m.');
    expect(formatInZone('2026-12-03T18:30:00-06:00', CALGARY, TIME)).toBe('6:30 p.m.');
  });
});

describe('formatInZone', () => {
  it('shows an offset time as written, whatever the zone rules say', () => {
    // A rule change this build has never heard of still displays correctly.
    expect(formatInZone('2030-01-10T18:30:00-07:00', CALGARY, TIME)).toBe('6:30 p.m.');
    expect(formatInZone('2026-12-03T23:30:00-06:00', CALGARY, { weekday: 'long' })).toBe(
      'Thursday',
    );
  });

  it('still uses the old offsets before March 2026', () => {
    expect(formatInZone('2026-01-15T01:30:00Z', CALGARY, TIME)).toBe('6:30 p.m.');
  });
});

describe('tzDataProblem', () => {
  it('flags data that puts Calgary on UTC-7 in December 2026', () => {
    pretendCalgaryIs('America/Denver');
    expect(tzDataProblem()).toMatch(/Stale time zone data/);
  });

  it('accepts data that has UTC-6', () => {
    pretendCalgaryIs('America/Regina');
    expect(tzDataProblem()).toBeNull();
  });
});
