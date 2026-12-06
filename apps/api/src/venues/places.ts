// Venue search behind one interface (the Taggr lesson: plugins go behind an
// interface plus a registry). Google Places in deployed environments; the
// venues already in our database everywhere else.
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
    return {
      placeId: p.id,
      name: p.displayName.text,
      address: p.formattedAddress ?? '',
      lat: p.location.latitude,
      lng: p.location.longitude,
    };
  }

  async search(query: string, near: { lat: number; lng: number }): Promise<PlaceCandidate[]> {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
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
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Place details returned ${res.status}`);
    return this.toCandidate((await res.json()) as GooglePlace);
  }
}
