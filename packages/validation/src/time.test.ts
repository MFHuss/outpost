import { addLocalDays, wallTimeIn, zonedTimeToUtc } from './time.js';
import { describe, expect, it } from 'vitest';

// The helpers are zone-generic, so the daylight-saving cases use America/Denver:
// it has the same rules Alberta had (MST/MDT, switching on the same dates) but
// they are not in flux. Edmonton tzdata changed between Node builds (CI's Node
// 22.23.5, tzdata 2026e, keeps Alberta on UTC-6 all year), so a hardcoded
// Edmonton offset made these tests depend on the host's tzdata version.
const TZ = 'America/Denver';
const CALGARY = 'America/Edmonton';

describe('zoned time helpers', () => {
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

  it('round-trips Calgary wall time whatever offset the host tzdata gives it', () => {
    const wall = { year: 2026, month: 12, day: 3, hour: 18, minute: 30 };
    expect(wallTimeIn(zonedTimeToUtc(wall, CALGARY), CALGARY)).toMatchObject(wall);
  });

  it('moves a time inside the spring-forward gap to after it', () => {
    // 8 Mar 2026, 2:30 am does not exist in Denver.
    const t = zonedTimeToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, TZ);
    expect(wallTimeIn(t, TZ).hour).toBe(3);
  });
});
