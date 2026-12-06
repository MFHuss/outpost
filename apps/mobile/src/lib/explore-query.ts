// Explore filters (screens 3.1 to 3.4) as API query parameters. The date
// ranges match the web's Explore page.
import { localWeekday, startOfLocalDay } from '@outpost/validation';
import { CITY_TIME_ZONE } from './format';

export const WHEN_OPTIONS = ['any', 'today', 'weekend', 'week'] as const;
export type When = (typeof WHEN_OPTIONS)[number];

export function dateRange(
  when: When,
  now = new Date(),
  tz = CITY_TIME_ZONE,
): { from?: string; to?: string } {
  if (when === 'today') {
    return { from: now.toISOString(), to: startOfLocalDay(now, tz, 1).toISOString() };
  }
  if (when === 'week') {
    return { from: now.toISOString(), to: new Date(now.getTime() + 7 * 86_400_000).toISOString() };
  }
  if (when === 'weekend') {
    const day = localWeekday(now, tz); // 0 Sunday ... 6 Saturday
    const toSaturday = day === 0 ? -1 : 6 - day;
    const saturday = startOfLocalDay(now, tz, toSaturday);
    const monday = startOfLocalDay(now, tz, toSaturday + 2);
    return { from: (saturday > now ? saturday : now).toISOString(), to: monday.toISOString() };
  }
  return {};
}

export interface ExploreFilters {
  q: string;
  tag: string | null;
  when: When;
  /** Rounded to about 1 km before it leaves the phone. */
  near: { lat: number; lng: number } | null;
}

export const NO_FILTERS: ExploreFilters = { q: '', tag: null, when: 'any', near: null };

/** Two decimal places is roughly 1 km at Calgary's latitude. */
export function roundCoordinate(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isFiltered(f: ExploreFilters): boolean {
  return !!(f.q.trim() || f.tag || f.near || f.when !== 'any');
}

/**
 * Query parameters for GET /v1/explore. `now` is rounded down to the minute so
 * the query key stays stable between renders.
 */
export function exploreQuery(f: ExploreFilters, now = new Date()) {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const q = f.q.trim();
  return {
    ...dateRange(f.when, minute),
    ...(q && { q: q.slice(0, 100) }),
    ...(f.tag && { tag: f.tag }),
    ...(f.near && { lat: roundCoordinate(f.near.lat), lng: roundCoordinate(f.near.lng) }),
  };
}
