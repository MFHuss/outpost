import { describe, expect, it } from 'vitest';
import type { WeekStripDay } from '@outpost/validation';
import { DAY_WIDTH, dayLabel, markOf, marksIn, stripBleed } from './week-strip';

const day = (over: Partial<WeekStripDay> = {}): WeekStripDay => ({
  date: '2027-05-13',
  isToday: false,
  in: 0,
  people: 0,
  decisions: 0,
  ...over,
});

describe('week strip', () => {
  it('shows one mark a day and says everything', () => {
    const busy = day({ in: 1, people: 2, decisions: 1 });
    expect(markOf(busy)).toBe('in');
    expect(markOf(day())).toBeNull();
    expect(marksIn([day(), day({ decisions: 1 }), busy])).toEqual(['in', 'decision']);
    expect(dayLabel(busy, false)).toBe(
      "Thursday, May 13. You're in for 1 plan. 2 plans from your people. 1 go or no-go.",
    );
    expect(dayLabel(day({ isToday: true }), true)).toBe('Today, Thursday, May 13. Chosen day.');
  });

  it('fits seven finger-wide days on a 360-point phone and leaves wider ones alone', () => {
    expect(stripBleed(412, 20)).toBe(0);
    expect(360 - 2 * (20 - stripBleed(360, 20))).toBe(7 * DAY_WIDTH);
    expect(stripBleed(320, 20)).toBe(12);
  });
});
