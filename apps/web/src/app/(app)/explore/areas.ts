import type { Schemas } from '@outpost/api-client';

type Summary = Schemas['EventSummaryDto'];

/**
 * Calgary's address quadrants split roughly at Centre Street / Macleod Trail (east
 * and west) and the Bow River / Centre Avenue (north and south). Straight lines are
 * an approximation that's good enough to group a list; it isn't used for anything
 * a person relies on. Names match CALGARY_AREAS in @outpost/validation.
 */
const CENTRE_LNG = -114.0625;
const CENTRE_LAT = 51.0475;
const DOWNTOWN = { south: 51.038, north: 51.054, west: -114.095, east: -114.045 };
const CITY = { south: 50.84, north: 51.22, west: -114.32, east: -113.85 };

export const AREA_ORDER = ['Downtown', 'NW Calgary', 'NE Calgary', 'SW Calgary', 'SE Calgary'];

export function areaOf(e: Summary): string | null {
  const p = e.location;
  if (!p) return null;
  const inside = (b: typeof CITY) =>
    p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;
  if (!inside(CITY)) return e.cityName;
  if (inside(DOWNTOWN)) return 'Downtown';
  return `${p.lat >= CENTRE_LAT ? 'N' : 'S'}${p.lng >= CENTRE_LNG ? 'E' : 'W'} Calgary`;
}

/** Groups in a stable order: Calgary areas, other towns, then events whose place is hidden. */
export function groupByArea(events: Summary[]): { area: string | null; events: Summary[] }[] {
  const groups = new Map<string | null, Summary[]>();
  for (const e of events) {
    const area = areaOf(e);
    groups.set(area, [...(groups.get(area) ?? []), e]);
  }
  const rank = (a: string | null) => {
    if (a === null) return 1000;
    const i = AREA_ORDER.indexOf(a);
    return i === -1 ? 100 : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || (a ?? '').localeCompare(b ?? ''))
    .map(([area, list]) => ({ area, events: list }));
}
