// Venue search behind one interface (the Taggr lesson: plugins go behind an
// interface plus a registry). Google Places in deployed environments; the
// venues already in our database everywhere else.
import { singleLine } from '@outpost/validation';
import type { PrismaService } from '../prisma/prisma.service.js';

export interface PlaceCandidate {
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface PlacesProvider {
  readonly name: string;
  search(query: string, near: { lat: number; lng: number }): Promise<PlaceCandidate[]>;
  details(placeId: string): Promise<PlaceCandidate | null>;
}

export const PLACES_PROVIDER = Symbol('PLACES_PROVIDER');

/** Google calls give up after this, rather than holding a request open (WRK-12). */
export const PLACES_TIMEOUT_MS = 8_000;

/**
 * Searches venues already stored (dev sample venues, and every venue a host
 * picked before). Their place id is the stored google_place_id.
 */
export class DatabasePlacesProvider implements PlacesProvider {
  readonly name = 'database';

  constructor(private readonly prisma: PrismaService) {}

  async search(query: string): Promise<PlaceCandidate[]> {
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return this.prisma.$queryRaw<PlaceCandidate[]>`
      SELECT google_place_id AS "placeId", name, address,
             ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
      FROM venues
      WHERE google_place_id IS NOT NULL AND (name ILIKE ${pattern} OR address ILIKE ${pattern})
      ORDER BY name
      LIMIT 10`;
  }

  async details(placeId: string): Promise<PlaceCandidate | null> {
    const rows = await this.prisma.$queryRaw<PlaceCandidate[]>`
      SELECT google_place_id AS "placeId", name, address,
             ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
      FROM venues WHERE google_place_id = ${placeId}`;
    return rows[0] ?? null;
  }
}

interface GooglePlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
}

/**
 * Google Places API (New): Text Search and Place Details. Request shapes follow
 * Google's docs; UNVERIFIED against a live key until the account exists.
 */
export class GooglePlacesProvider implements PlacesProvider {
  readonly name = 'google';
  private static readonly FIELDS = 'id,displayName,formattedAddress,location';

  constructor(private readonly apiKey: string) {}

  private toCandidate(p: GooglePlace): PlaceCandidate | null {
    if (!p.location || !p.displayName) return null;
    // Names come from whoever edited the map listing: the same direction and
    // control characters are dropped as from text people type here (#103).
    const name = singleLine(p.displayName.text).trim();
    if (!name) return null;
    return {
      placeId: p.id,
      name,
      address: singleLine(p.formattedAddress ?? '').trim(),
      lat: p.location.latitude,
      lng: p.location.longitude,
    };
  }

  async search(query: string, near: { lat: number; lng: number }): Promise<PlaceCandidate[]> {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(PLACES_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': this.apiKey,
        'x-goog-fieldmask': GooglePlacesProvider.FIELDS.split(',')
          .map((f) => `places.${f}`)
          .join(','),
      },
      body: JSON.stringify({
        textQuery: query,
        pageSize: 10,
        regionCode: 'CA',
        locationBias: {
          circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 40000 },
        },
      }),
    });
    if (!res.ok) throw new Error(`Places search returned ${res.status}`);
    const body = (await res.json()) as { places?: GooglePlace[] };
    return (body.places ?? []).map((p) => this.toCandidate(p)).filter((c) => c !== null);
  }

  async details(placeId: string): Promise<PlaceCandidate | null> {
    const res = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
      {
        headers: { 'x-goog-api-key': this.apiKey, 'x-goog-fieldmask': GooglePlacesProvider.FIELDS },
        signal: AbortSignal.timeout(PLACES_TIMEOUT_MS),
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Place details returned ${res.status}`);
    return this.toCandidate((await res.json()) as GooglePlace);
  }
}

/**
 * Remembers recent searches, so typing the same thing again (or many people
 * looking up the same hall) doesn't cost another paid Google call (T11,
 * API-7). Per process, bounded, ten minutes. Details are not cached: a host
 * picks a place once and it is stored as a venue.
 */
export class CachedPlacesProvider implements PlacesProvider {
  readonly name: string;
  private readonly cache = new Map<string, { at: number; result: PlaceCandidate[] }>();

  constructor(
    private readonly inner: PlacesProvider,
    private readonly ttlMs = 10 * 60_000,
    private readonly maxEntries = 500,
    private readonly now: () => number = Date.now,
  ) {
    this.name = inner.name;
  }

  async search(query: string, near: { lat: number; lng: number }): Promise<PlaceCandidate[]> {
    const key = `${query.trim().toLowerCase()}|${near.lat.toFixed(2)},${near.lng.toFixed(2)}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.result;
    const result = await this.inner.search(query, near);
    this.cache.delete(key);
    this.cache.set(key, { at: this.now(), result });
    // Map keeps insertion order: the first key is the oldest.
    if (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }

  details(placeId: string): Promise<PlaceCandidate | null> {
    return this.inner.details(placeId);
  }
}
