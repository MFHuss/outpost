import { addLocalDays } from '@outpost/validation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dateBlock, eventDay, eventTimes, shortDateTime } from './format';

const TZ = 'America/Edmonton';

// A phone whose time zone data still turns Calgary's clocks back in November.
beforeEach(() => {
  const Real = Intl.DateTimeFormat;
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
    const timeZone = options?.timeZone === TZ ? 'America/Denver' : options?.timeZone;
    return new Real(locales, { ...options, timeZone });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('event times on a phone with old time zone data', () => {
  it('shows the local time the API sent', () => {
    const start = '2026-12-03T18:30:00-06:00';
    expect(eventDay(start, TZ)).toBe('Thursday, December 3');
    expect(eventTimes(start, '2026-12-03T20:00:00-06:00', TZ)).toBe('6:30 p.m. to 8:00 p.m.');
    expect(dateBlock(start, TZ)).toMatchObject({ day: '3', time: '6:30 p.m.' });
  });

  it('shows other timestamps in Calgary time too', () => {
    expect(shortDateTime('2026-12-04T00:30:00Z')).toContain('6:30 p.m.');
  });

  it('keeps a weekly series at 6:30 p.m. past November and March', () => {
    let at = new Date('2026-10-30T00:30:00Z');
    for (let week = 1; week <= 20; week += 1) {
      at = addLocalDays(at, 7, TZ);
      expect(at.toISOString().slice(11)).toBe('00:30:00.000Z');
      expect(dateBlock(at.toISOString(), TZ).time).toBe('6:30 p.m.');
    }
  });
});
