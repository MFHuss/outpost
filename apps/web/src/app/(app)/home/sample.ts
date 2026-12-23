import type { Schemas } from '@outpost/api-client';
import { toZonedIso } from '@outpost/validation';

// Sample content for the stories and tests of Home. Wednesday, May 12, 2027, 10:00 a.m. in
// Calgary.
export const NOW = new Date('2027-05-12T10:00:00-06:00');

type Plan = Schemas['EventSummaryDto'];
const CALGARY = 'America/Edmonton';

const person = (displayName: string): Plan['host'] => ({
  username: displayName.toLowerCase().replace(/\W+/g, '_'),
  displayName,
  avatarUrl: null,
});

const GOING = { role: 'participant', participationStatus: 'going' };

/** A plan as the API sends it. `start` is an instant with its offset. */
export function plan(
  title: string,
  start: string,
  { hours = 2, host = 'Dev Patel', ...o }: Record<string, unknown> & { hours?: number } = {},
): Plan {
  const startsAt = new Date(start);
  const endsAt = new Date(startsAt.getTime() + hours * 3_600_000);
  const slug = title.toLowerCase().replace(/\W+/g, '-');
  return {
    id: slug,
    slug,
    title,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    startsAtLocal: toZonedIso(startsAt, CALGARY),
    endsAtLocal: toZonedIso(endsAt, CALGARY),
    timezone: CALGARY,
    status: 'open',
    visibility: 'open',
    placeName: 'Riley Park',
    placePrivate: false,
    cityName: 'Calgary',
    host: person(host as string),
    hostNote: null,
    community: null,
    spots: { taken: 4, min: 1, max: 12, open: 8 },
    price: null,
    tags: [],
    friendsGoing: [],
    coverUrl: null,
    viewer: { role: 'none', participationStatus: null, wasThere: false },
    ...o,
  } as unknown as Plan;
}

export const games = plan('Board games and tea', '2027-05-13T19:00:00-06:00', {
  host: 'Lena Cho',
  placeName: 'Bridgeland community hall',
  spots: { taken: 5, min: 1, max: 8, open: 3 },
  viewer: GOING,
});
export const frisbee = plan('After-work frisbee', '2027-05-14T18:00:00-06:00', {
  hostNote: 'No teams, no score. We just throw.',
  spots: { taken: 4, min: 6, max: 12, open: 8 },
});
export const ski = plan('Ski day at Sunshine', '2027-05-15T07:00:00-06:00', {
  hours: 11,
  host: 'Sam Okafor',
  placeName: 'Sunalta LRT station',
  hostNote: 'Green and blue runs. We wait at the lifts.',
  spots: { taken: 6, min: 8, max: 11, open: 5 },
  price: { allInCents: 3300, currency: 'CAD', goNoGoAt: '2027-05-14T01:00:00Z' },
  friendsGoing: [person('Dev Patel')],
});
export const coffee = plan('Coffee and crosswords', '2027-05-15T10:30:00-06:00', {
  host: 'Maya Lin',
  placeName: 'Near Bridgeland',
  placePrivate: true,
  hostNote: 'Pencils only.',
  spots: { taken: 3, min: 1, max: 6, open: 3 },
});
export const run = plan('Easy trail run', '2027-05-16T09:00:00-06:00', {
  community: { slug: 'bow-river-run-club', name: 'Bow River Run Club' },
  hostNote: 'Nobody gets left behind.',
  placeName: 'Fish Creek, Bebo Grove',
  spots: { taken: 5, min: 1, max: 10, open: 5 },
});
export const campfire = plan('Campfire and s’mores', '2027-05-29T19:00:00-06:00', {
  viewer: GOING,
});

export const community = (name: string, joinPolicy: 'open' | 'request' = 'open') =>
  ({
    id: name,
    slug: name.toLowerCase().replace(/\W+/g, '-'),
    name,
    description: '',
    neighbourhood: 'Bridgeland',
    coverUrl: null,
    tags: [],
    joinPolicy,
    memberCount: 24,
    friendsInIt: [],
    viewer: { role: 'none', privateFollow: false },
  }) as unknown as Schemas['CommunitySummaryDto'];

/** Home's answer, empty unless told otherwise. */
export const home = (o: Partial<Schemas['HomeDto']> = {}): Schemas['HomeDto'] => ({
  yours: [],
  events: [],
  announcements: [],
  openToPlans: [],
  newHere: false,
  picks: [],
  ...o,
});

export const FULL = home({
  yours: [games, campfire],
  events: [frisbee, ski, coffee, run],
  openToPlans: [
    {
      person: person('Maya Lin'),
      text: 'Free Sunday afternoon. A walk or a late brunch.',
      until: '2027-05-16T21:00:00Z',
    },
  ],
  announcements: [
    {
      id: 'a1',
      community: { slug: 'bow-river-run-club', name: 'Bow River Run Club' },
      body: 'We start from Bebo Grove this month, not Shannon Terrace.',
      createdAt: '2027-05-11T18:00:00Z',
    },
  ],
});
