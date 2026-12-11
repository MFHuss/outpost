import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventDay, eventTimes, shortDateTime } from './format';

const TZ = 'America/Edmonton';

// A browser whose time zone data still turns Calgary's clocks back in November.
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

describe('event times in a browser with old time zone data', () => {
  it('shows the local time the API sent', () => {
    const start = '2026-12-03T18:30:00-06:00';
    expect(eventDay(start, TZ)).toBe('Thursday, December 3');
    expect(eventTimes(start, '2026-12-03T20:00:00-06:00', TZ)).toBe('6:30 p.m. to 8:00 p.m.');
  });

  it('shows UTC timestamps in Calgary time, summer and winter', () => {
    expect(shortDateTime('2026-12-04T00:30:00Z')).toContain('6:30 p.m.');
    expect(shortDateTime('2027-07-02T00:30:00Z')).toContain('6:30 p.m.');
  });
});
