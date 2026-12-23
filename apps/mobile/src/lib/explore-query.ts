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
 * Query parameters for GET /v1/explore. The caller keeps `now` fixed while the filters
 * stay the same (Explore holds it in state): computed afresh on each render, the key
 * changed once the minute rolled over, and "Show more" fell back to page one. `now` is
 * also rounded down to the minute.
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

/** Four plans on a shelf, as on the web. */
const SHELF = 4;

/** The two rows of picks on top. A plan in the first isn't repeated in the second. */
export function shelvesFrom<E extends { id: string }>(
  forYou: E[],
  popular: E[],
): { picked: E[]; popular: E[] } {
  const picked = forYou.slice(0, SHELF);
  const others = popular.filter((e) => !picked.some((p) => p.id === e.id));
  return { picked, popular: others.slice(0, SHELF) };
}

/** True when two moments give the same query for these filters (always, with no date filter). */
export function sameExploreQuery(f: ExploreFilters, a: Date, b: Date): boolean {
  return JSON.stringify(exploreQuery(f, a)) === JSON.stringify(exploreQuery(f, b));
}

/**
 * The moment the date range starts from when the app comes back to the foreground: the
 * current time once the local day (in the city's time zone) has changed, so "Today" is
 * today again; otherwise the same `now`, so the pages loaded with "Show more" are kept.
 */
export function nowOnResume(now: Date, current = new Date(), tz = CITY_TIME_ZONE): Date {
  return startOfLocalDay(now, tz).getTime() === startOfLocalDay(current, tz).getTime()
    ? now
    : current;
}
