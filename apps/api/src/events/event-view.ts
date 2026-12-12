import { toZonedIso } from '@outpost/validation';
import type { Prisma } from '../generated/prisma/client.js';
import type { MediaUrls } from '../media/media.js';
import { personSelect, toPerson, type PersonDto } from '../social/person.js';
import { toTagDto } from '../taxonomy/taxonomy.js';
import type { EventSummaryDto, ViewerDto, ViewerParticipationStatus } from './dto.js';

const mediaSelect = { select: { id: true, mime: true, moderationStatus: true } } as const;

/** What every event card needs, in one query. */
export const summaryInclude = {
  venue: { select: { name: true } },
  /** Never the address: that is read separately, after the viewer is checked. */
  privatePlace: { select: { areaName: true, areaLat: true, areaLng: true } },
  city: { select: { name: true } },
  host: { select: personSelect },
  tags: { include: { tag: { include: { parent: { select: { slug: true } } } } } },
  cohosts: { select: { userId: true } },
  community: { select: { slug: true, name: true, status: true } },
  coverMedia: mediaSelect,
} satisfies Prisma.EventInclude;

export type SummaryEvent = Prisma.EventGetPayload<{ include: typeof summaryInclude }>;

const VISIBLE_STATUSES: ViewerParticipationStatus[] = [
  'requested',
  'going',
  'waitlisted',
  'declined',
  'cancelled',
  'attended',
];

export function isManager(
  event: { hostUserId: string; cohosts: { userId: string }[] },
  userId?: string,
) {
  return (
    !!userId && (event.hostUserId === userId || event.cohosts.some((c) => c.userId === userId))
  );
}

export function viewerFor(
  event: SummaryEvent,
  userId: string | undefined,
  participationStatus: string | undefined,
): ViewerDto {
  if (isManager(event, userId)) return { role: 'host', participationStatus: null };
  const status = VISIBLE_STATUSES.includes(participationStatus as ViewerParticipationStatus)
    ? (participationStatus as ViewerParticipationStatus)
    : null;
  return { role: status ? 'participant' : 'none', participationStatus: status };
}

/** The place is shown when it's public, to the hosts, and to people who are in. */
export function canSeeLocation(event: { locationReveal: string }, viewer: ViewerDto): boolean {
  return (
    event.locationReveal === 'public' ||
    viewer.role === 'host' ||
    viewer.participationStatus === 'going' ||
    viewer.participationStatus === 'attended'
  );
}

/** The street address of a private place: hosts and people who are going, nobody else. */
export function canSeeAddress(viewer: ViewerDto): boolean {
  return (
    viewer.role === 'host' ||
    viewer.participationStatus === 'going' ||
    viewer.participationStatus === 'attended'
  );
}

/** Over and not called off: what "after the event" means for the chat link and recaps. */
export function eventHasEnded(event: { status: string; endsAt: Date }, now = new Date()): boolean {
  if (event.status === 'completed' || event.status === 'paid_out') return true;
  // The status job may not have run yet; the end time is an instant, so no time zone maths.
  return (event.status === 'open' || event.status === 'confirmed') && event.endsAt <= now;
}

/**
 * The after-event chat link (ADR 0047; phase 1 spec, section 2). Hosts and co-hosts
 * always see it. Anyone else needs an active account, an event that has ended and
 * wasn't cancelled, a host whose account is still active (the link points into
 * their group; review of PR #52), and to have been there: on a free event
 * `attended`; on a paid event `attended` or `going` and the payment `captured` (the
 * completion job marks everyone going as attended, whether or not the charge went
 * through). A block either way with the host never gets here (the event is a 404),
 * and suspended accounts are anonymous on optional-auth routes; the account check
 * is a second line. Everyone else gets null.
 */
export function canSeeChatLink(
  event: { status: string; endsAt: Date; allInPriceCents: number },
  viewer: ViewerDto,
  own: { status: string; paymentState: string | null } | null,
  user: { status: string } | undefined,
  hostStatus: string | undefined,
  now = new Date(),
): boolean {
  if (viewer.role === 'host') return true;
  if (hostStatus !== 'active') return false;
  if (!user || user.status !== 'active' || !own) return false;
  if (!eventHasEnded(event, now)) return false;
  if (event.allInPriceCents > 0) {
    return (own.status === 'attended' || own.status === 'going') && own.paymentState === 'captured';
  }
  return own.status === 'attended';
}

export function toSummary(
  event: SummaryEvent,
  viewer: ViewerDto,
  extras: {
    urls: MediaUrls;
    friendsGoing?: PersonDto[];
    location?: { lat: number; lng: number } | null;
  },
): EventSummaryDto {
  const placeVisible = canSeeLocation(event, viewer);
  const area = event.privatePlace;
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    startsAtLocal: toZonedIso(event.startsAt, event.timezone),
    endsAtLocal: toZonedIso(event.endsAt, event.timezone),
    timezone: event.timezone,
    status: event.status,
    visibility: event.visibility,
    placeName: area ? `Near ${area.areaName}` : placeVisible ? (event.venue?.name ?? null) : null,
    placePrivate: !!area,
    location: area
      ? { lat: area.areaLat, lng: area.areaLng }
      : placeVisible
        ? (extras.location ?? null)
        : null,
    cityName: event.city.name,
    spots: { taken: event.committedCount, min: event.minSpots, max: event.maxSpots },
    price:
      event.allInPriceCents > 0
        ? {
            allInCents: event.allInPriceCents,
            priceCents: event.priceCents,
            serviceFeeCents: event.allInPriceCents - event.priceCents,
            refundPolicy: event.refundPolicy,
            currency: event.currency,
            goNoGoAt: event.goNoGoAt?.toISOString() ?? null,
          }
        : null,
    tags: event.tags.map((et) => toTagDto(et.tag)),
    host: toPerson(event.host.profile, extras.urls),
    community:
      event.community && event.community.status === 'active'
        ? { slug: event.community.slug, name: event.community.name }
        : null,
    coverUrl: extras.urls.url(event.coverMedia),
    friendsGoing: extras.friendsGoing ?? [],
    recurring: event.seriesId !== null,
    viewer,
  };
}

export function repeatFromRrule(rrule: string | undefined): 'none' | 'weekly' | 'biweekly' {
  if (!rrule) return 'none';
  return /INTERVAL=2/.test(rrule) ? 'biweekly' : 'weekly';
}

export function rruleFor(repeat: 'weekly' | 'biweekly'): string {
  return repeat === 'weekly' ? 'FREQ=WEEKLY;INTERVAL=1' : 'FREQ=WEEKLY;INTERVAL=2';
}
