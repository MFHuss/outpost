import { describe, expect, it } from 'vitest';
import {
  dateRange,
  exploreQuery,
  isFiltered,
  NO_FILTERS,
  roundCoordinate,
  nowOnResume,
  sameExploreQuery,
  shelvesFrom,
} from './explore-query';

// Thursday 1 October 2026, 10:00 in Calgary (MDT, UTC-6).
const now = new Date('2026-10-01T16:00:00Z');

describe('explore filters', () => {
  it('today runs to local midnight', () => {
    expect(dateRange('today', now)).toEqual({
      from: '2026-10-01T16:00:00.000Z',
      to: '2026-10-02T06:00:00.000Z',
    });
  });

  it('this weekend is Saturday 00:00 to Monday 00:00 local', () => {
    expect(dateRange('weekend', now)).toEqual({
      from: '2026-10-03T06:00:00.000Z',
      to: '2026-10-05T06:00:00.000Z',
    });
  });

  it('on a Sunday, the weekend already started, so it runs from now', () => {
    const sunday = new Date('2026-10-04T18:00:00Z');
    expect(dateRange('weekend', sunday)).toEqual({
      from: '2026-10-04T18:00:00.000Z',
      to: '2026-10-05T06:00:00.000Z',
    });
  });

  it('rounds location to about a kilometre before it leaves the phone', () => {
    expect(roundCoordinate(51.04473)).toBe(51.04);
    const q = exploreQuery({ ...NO_FILTERS, near: { lat: 51.04473, lng: -114.07189 } }, now);
    expect(q).toMatchObject({ lat: 51.04, lng: -114.07 });
  });

  it('only sends the filters that are set', () => {
    expect(exploreQuery(NO_FILTERS, now)).toEqual({});
    expect(exploreQuery({ ...NO_FILTERS, q: '  pottery ', tag: 'arts' }, now)).toEqual({
      q: 'pottery',
      tag: 'arts',
    });
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, when: 'week' })).toBe(true);
  });

  it('gives a new query a minute later with a date filter, so the start moment is held fixed', () => {
    const later = new Date(now.getTime() + 90_000);
    const week = { ...NO_FILTERS, when: 'week' as const };
    expect(sameExploreQuery(week, now, later)).toBe(false);
    expect(sameExploreQuery(week, now, new Date(now.getTime() + 1_000))).toBe(true);
    expect(sameExploreQuery(NO_FILTERS, now, later)).toBe(true);
  });
});

describe('nowOnResume', () => {
  // Calgary is on UTC-6 (ADR 0035): 05:00Z on the 16th is 23:00 on the 15th.
  const evening = new Date('2026-12-16T05:00:00Z');

  it('moves on once the local day has changed, so "Today" is today again', () => {
    const morning = new Date('2026-12-16T14:00:00Z');
    expect(nowOnResume(evening, morning)).toBe(morning);
    const justAfterMidnight = new Date('2026-12-16T06:01:00Z');
    expect(nowOnResume(new Date('2026-12-16T05:59:00Z'), justAfterMidnight)).toBe(
      justAfterMidnight,
    );
  });

  it('keeps the same moment within the local day, however long the app was away', () => {
    expect(nowOnResume(evening, new Date('2026-12-16T05:59:00Z'))).toBe(evening);
  });
});

describe('the shelves', () => {
  it('hold four plans each, and never the same one twice', () => {
    const plans = (...ids: string[]) => ids.map((id) => ({ id }));
    const { picked, popular } = shelvesFrom(
      plans('a', 'b', 'c', 'd', 'e'),
      plans('b', 'e', 'f', 'a', 'g', 'h', 'i'),
    );
    expect(picked.map((e) => e.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(popular.map((e) => e.id)).toEqual(['e', 'f', 'g', 'h']);
  });
});
