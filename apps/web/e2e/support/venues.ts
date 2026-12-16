// Set-up for the venue request tests (ADR 0049). Each test gets its own place and
// venue business through the stack's control port (e2e/stack-venues.mjs): a place
// has at most one, and other specs share the seeded place.
import { randomBytes, randomUUID } from 'node:crypto';
import { api, control, tagIds, type CreatedEvent, type Person } from './api';

export interface TestVenue {
  placeId: string;
  /** The place's name, unique per call, so searches find only this one. */
  place: string;
  /** The venue business's name, as the venue page and the host's status show it. */
  vendor: string;
}

const short = () => randomUUID().slice(0, 8);

/** A new public place. With `vendor`, also a checked venue business that hosts can ask. */
export async function testVenue(opts: { vendor?: boolean; name?: string } = {}) {
  const tag = short();
  const place = opts.name ?? `Inglewood Hall ${tag}`;
  const { id } = await control<{ id: string }>('venue-place', { name: place });
  const vendor = `Inglewood Community Association ${tag}`;
  if (opts.vendor !== false) {
    await control('venue-vendor', {
      venueId: id,
      name: vendor,
      email: `bookings-${tag}@example.com`,
    });
  }
  return { placeId: id, place, vendor } satisfies TestVenue;
}

/** A published free event at a given place, two weeks out so the venue has time to answer. */
export async function eventAt(host: Person, venueId: string, title = 'Saturday board games') {
  const draft = await api<{ id: string; slug: string }>('/v1/events', {
    token: host.token,
    method: 'POST',
    body: {
      title,
      description: 'Catan, Azul and Codenames. Bring a game if you like.',
      startsAt: new Date(Date.now() + 14 * 24 * 3600e3).toISOString(),
      durationMinutes: 180,
      minSpots: 3,
      maxSpots: 10,
      visibility: 'open',
      locationReveal: 'public',
      tagIds: await tagIds(['board-games']),
      repeat: 'none',
      venueId,
    },
  });
  const pub = await api<{ slug?: string }>(`/v1/events/${draft.id}/publish`, {
    token: host.token,
    method: 'POST',
  });
  return { id: draft.id, slug: pub.slug ?? draft.slug } satisfies CreatedEvent;
}

/** The host asks the venue through the API (for tests about what comes after). */
export const askVenue = (host: Person, eventId: string, note?: string) =>
  api(`/v1/events/${eventId}/venue-booking`, {
    token: host.token,
    method: 'POST',
    body: { shareEmail: false, ...(note && { note }) },
  });

/** A token of the real shape, and a link row for it on the event's latest request. */
export async function venueLink(
  eventId: string,
  o: { purpose?: 'answer' | 'withdraw'; expiresInHours?: number } = {},
) {
  const token = randomBytes(32).toString('base64url');
  await control('venue-link', { eventId, token, ...o });
  return { token, url: `/venue/answer/${token}` };
}

/** The latest request's status, read from the database. */
export const bookingStatus = async (eventId: string) =>
  (await control<{ status: string }>('venue-booking', { eventId })).status;

export const grantRole = (p: Person, role: 'admin' | 'moderator') =>
  control('grant-role', { email: p.email, role });

export const makeCohost = (eventId: string, p: Person) =>
  control('cohost', { eventId, email: p.email });

/**
 * Makes one event's manage page answer as if VENUE_REQUESTS were on or off, as
 * the API does with the setting off. Only that event: other tests keep it on.
 */
export const venueRequests = (eventId: string, on: boolean) =>
  control('venue-requests', { eventId, on });
