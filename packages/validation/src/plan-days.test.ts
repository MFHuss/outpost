import { describe, expect, it } from 'vitest';
import { groupByDay } from './plan-days.js';

const plan = (startsAtLocal: string) => ({ startsAtLocal, timezone: 'America/Edmonton' });

describe('groupByDay', () => {
  it('puts each plan on the day it starts, in the order given', () => {
    const late = plan('2026-12-24T23:30:00-06:00');
    const early = plan('2026-12-25T00:30:00-06:00');
    const lunch = plan('2026-12-25T12:00:00-06:00');
    expect(groupByDay([late, early, lunch])).toEqual([
      { day: 'Thursday, December 24', events: [late] },
      { day: 'Friday, December 25', events: [early, lunch] },
    ]);
  });
});
