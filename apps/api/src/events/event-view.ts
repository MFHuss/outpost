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

/**
 * An in-app invite that still stands opens an invite-link event for the person
 * invited, as the link does: they may open the page and join (social-model.md,
 * "Inviting friends"). A dismissed invite does not. The page (and its calendar
 * file) and join() both use this, so the two can't disagree.
 */
export function openInviteWhere(eventId: string, userId: string) {
  return {
    eventId,
    toUserId: userId,
    status: { in: ['sent', 'accepted'] },
  } satisfies Prisma.EventInviteWhereInput;
}

const VISIBILITY_ORDER = ['quiet', 'friends', 'public'] as const;
type AttendanceVisibility = (typeof VISIBILITY_ORDER)[number];

/**
 * The attendance visibility for someone coming back to an event: the stricter of
 * what their old row says and what their settings give now. A per-event "go
 * quietly" survives leaving and rejoining, and a new "always go quietly" rule for
 * the event's tags applies to the new spot.
 */
export function stricterVisibility(
  stored: AttendanceVisibility | null | undefined,
  computed: AttendanceVisibility,
): AttendanceVisibility {
  if (!stored) return computed;
  return VISIBILITY_ORDER.indexOf(stored) < VISIBILITY_ORDER.indexOf(computed) ? stored : computed;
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
 * The events whose chat link belongs to someone: they host the event, or they set
 * the link (as a co-host). Suspension and account deletion clear these (ADR 0047).
 */
export function chatLinksOf(userId: string) {
  return {
    chatLink: { not: null },
    OR: [{ hostUserId: userId }, { chatLinkSetByUserId: userId }],
  } satisfies Prisma.EventWhereInput;
}

/** The accounts behind an event's chat link, as canSeeChatLink needs them. */
export interface ChatLinkOwners {
  /** The event host's account status. */
  hostStatus: string | undefined;
  /** Whoever set the link; null when nobody is recorded (their row is gone). */
  setter: {
    status: string | undefined;
    /** Still the host or a co-host of this event. */
    stillManages: boolean;
    /** A block either way between the viewer and the setter. */
    blocked: boolean;
  } | null;
}

/**
 * The after-event chat link (ADR 0047; phase 1 spec, section 2). Hosts and co-hosts
 * always see it. Anyone else needs an active account, an event that has ended and
 * wasn't cancelled, and to have been there: on a free event `attended`; on a paid
 * event `attended` or `going` and the payment `captured` (the completion job marks
 * everyone going as attended, whether or not the charge went through).
 *
 * The link points into the group of whoever set it, so both the host and that
 * person must have active accounts, the setter must still host or co-host the
 * event, and there must be no block either way between the viewer and the setter
 * (reviews of PR #52). A link with no recorded setter is for the hosts only. A
 * block either way with the host never gets here (the event is a 404), and
 * suspended viewers are anonymous on optional-auth routes; the account check is a
 * second line. Everyone else gets null.
 */
export function canSeeChatLink(
  event: { status: string; endsAt: Date; allInPriceCents: number },
  viewer: ViewerDto,
  own: { status: string; paymentState: string | null } | null,
  user: { status: string } | undefined,
  owners: ChatLinkOwners | null,
  now = new Date(),
): boolean {
  if (viewer.role === 'host') return true;
  if (!owners || owners.hostStatus !== 'active') return false;
  const setter = owners.setter;
  if (!setter || setter.status !== 'active' || !setter.stillManages || setter.blocked) return false;
  if (!user || user.status !== 'active' || !own) return false;
  if (!eventHasEnded(event, now)) return false;
  if (event.allInPriceCents > 0) {
    return (own.status === 'attended' || own.status === 'going') && own.paymentState === 'captured';
  }
  return own.status === 'attended';
}

/**
 * Who a chat link belongs to after a write: the person who saved a new link. The
 * same link sent again (an unrelated save) keeps its setter, so re-saving a
 * co-host's link does not move it onto the host. A cleared link has no setter.
 */
export function chatLinkSetter(
  before: { chatLink: string | null; chatLinkSetByUserId: string | null },
  next: string | null,
  actorId: string,
): string | null {
  if (!next) return null;
  if (next === before.chatLink) return before.chatLinkSetByUserId ?? actorId;
  return actorId;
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
