import { toZonedIso } from '@outpost/validation';
import type { Prisma } from '../generated/prisma/client.js';
import type { MediaUrls } from '../media/media.js';
import type { PrismaService, Tx } from '../prisma/prisma.service.js';
import { personSelect, toPerson, type PersonDto } from '../social/person.js';
import { toTagDto } from '../taxonomy/taxonomy.js';
import type {
  EventSummaryDto,
  PaymentStateValue,
  ViewerDto,
  ViewerParticipationStatus,
} from './dto.js';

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

/** The viewer's own row, as the attendance rules read it. */
export interface OwnSpot {
  status: string;
  paymentState: string | null;
  /** A payment of theirs is still being checked (`PaymentEngine.checkingPayments`). */
  paymentChecking?: boolean;
}

/** What the attendance rules need of an event. */
export interface AttendanceEvent {
  status: string;
  endsAt: Date;
  allInPriceCents: number;
}

/**
 * The viewer's relationship to the event. `own` is their participation (a bare
 * status still works for callers that only need the role, such as the notifier:
 * `wasThere` is then false on paid events, which need the payment state).
 */
export function viewerFor(
  event: { hostUserId: string; cohosts: { userId: string }[] } & AttendanceEvent,
  userId: string | undefined,
  own: OwnSpot | string | null | undefined,
  now = new Date(),
): ViewerDto {
  if (isManager(event, userId)) {
    return {
      role: 'host',
      participationStatus: null,
      wasThere: false,
      primaryHost: event.hostUserId === userId,
      paymentState: null,
    };
  }
  const spot = typeof own === 'string' ? { status: own, paymentState: null } : (own ?? null);
  const status = VISIBLE_STATUSES.includes(spot?.status as ViewerParticipationStatus)
    ? (spot!.status as ViewerParticipationStatus)
    : null;
  return {
    role: status ? 'participant' : 'none',
    participationStatus: status,
    wasThere: wasThere(event, spot, now),
    primaryHost: false,
    // Their own money only: the row is the viewer's (`own`), never someone else's.
    paymentState:
      event.allInPriceCents > 0 && status
        ? ((spot?.paymentState as PaymentStateValue) ?? null)
        : null,
    ...(event.allInPriceCents > 0 && status && spot?.paymentChecking && { paymentChecking: true }),
  };
}

/**
 * Spots someone could take now: capacity minus spots held minus offers still
 * open for other people (data-model.md, "Capacity and concurrency"). 0 sends a
 * paid join to the waitlist. The join (PaidCommit) and the event card (`spots.open`)
 * both use this, so a card never shows a spot that is promised to someone else.
 */
export function openSpots(taken: number, max: number, offersForOthers: number): number {
  return Math.max(max - taken - offersForOthers, 0);
}

/**
 * Which waitlist offers hold a spot: every one that has been made and not yet
 * ended, whether or not its time has run out. An offer that ran out still holds
 * its spot until something under the event's lock ends it (the expiry job, or
 * the next join), so the card, the page and the join count the same offers, for
 * the person holding it and for everyone else. The one rule: `Waitlist`
 * (openOffers, hasOffer) and the event views both read it.
 */
export const OFFER_HELD_WHERE = {
  status: 'waitlisted' as const,
  offerExpiresAt: { not: null },
} satisfies Prisma.ParticipationWhereInput;

export function holdsOffer(
  p: { status: string; offerExpiresAt: Date | null } | null | undefined,
): boolean {
  return !!p && p.status === 'waitlisted' && !!p.offerExpiresAt;
}

/**
 * OQ-21 (decided 2026-12-16): on a paid event a person counts as having gone
 * only once their payment is captured. The completion job marks only those
 * people `attended` (JobRunner); someone whose payment is still open, or failed,
 * stays `going`, and a capture that lands later marks them then
 * (PaymentEngine.apply). Two rules read that:
 *
 * `wasThere`, strict, gives access after the event (the chat link, the
 * after-event panel): the event has ended and wasn't called off, and on a free
 * event the person is `attended`; on a paid one `attended` or `going` with the
 * payment `captured` (`going` covers the minutes between the end and the
 * completion job). A refund after the event ends it, as the payment state moves on.
 */
export function wasThere(
  event: AttendanceEvent,
  own: OwnSpot | null | undefined,
  now = new Date(),
): boolean {
  if (!own || !eventHasEnded(event, now)) return false;
  if (event.allInPriceCents > 0) {
    return (own.status === 'attended' || own.status === 'going') && own.paymentState === 'captured';
  }
  return own.status === 'attended';
}

/**
 * `countsAsThere`, lenient, is who counts in lists and totals: `going` or
 * `attended`, and once a paid event has ended, a captured payment as well. So
 * before a paid event ends everyone holding a spot counts, whatever their
 * payment is doing; after it, only the people who paid. Free events are as before.
 */
export function countsAsThere(
  event: AttendanceEvent,
  row: OwnSpot | null | undefined,
  now = new Date(),
): boolean {
  if (!row || (row.status !== 'going' && row.status !== 'attended')) return false;
  if (event.allInPriceCents > 0 && eventHasEnded(event, now)) {
    return row.paymentState === 'captured';
  }
  return true;
}

/** `countsAsThere` as a participation filter, for queries. */
export function countsAsThereWhere(event: AttendanceEvent, now = new Date()) {
  return {
    status: { in: ['going' as const, 'attended' as const] },
    ...(event.allInPriceCents > 0 &&
      eventHasEnded(event, now) && { paymentState: 'captured' as const }),
  } satisfies Prisma.ParticipationWhereInput;
}

/**
 * Where a person who held a spot at the end of a paid event stands, for the
 * host who is paid (manage screen). Every state has one place, so each person
 * shows exactly once:
 * - `paid`: captured.
 * - `pending`: a hold or a charge still open (`held`, `hold_pending`); the
 *   after-event job captures or closes it, so it can still be paid.
 * - `unpaid`: known not to have gone through. `capture_failed` and `released`
 *   are final; `committed` (no hold was ever placed) and `hold_failed` (the fix
 *   deadline is never past the start, so no new card can come) are closed as
 *   `capture_failed` by the after-event job.
 * - `refunded`: paid, then refunded in full or in part, or a refund on its way.
 * While a payment of an `unpaid` person is still being checked nobody knows
 * whether it went through (Fahad, 2026-12-22), so they are `pending` until it is
 * settled.
 * A null state (no payment on the row) is `paid`'s list with nothing shown: it
 * is not money owed.
 */
export type AfterEventPayment = 'paid' | 'pending' | 'unpaid' | 'refunded';

export const AFTER_EVENT_PAYMENT = {
  captured: 'paid',
  held: 'pending',
  hold_pending: 'pending',
  committed: 'unpaid',
  hold_failed: 'unpaid',
  capture_failed: 'unpaid',
  released: 'unpaid',
  refund_pending: 'refunded',
  partially_refunded: 'refunded',
  refunded: 'refunded',
} as const satisfies Record<PaymentStateValue, AfterEventPayment>;

export function afterEventPayment(
  state: PaymentStateValue | null,
  checking = false,
): AfterEventPayment {
  const group = state ? AFTER_EVENT_PAYMENT[state] : 'paid';
  return checking && group === 'unpaid' ? 'pending' : group;
}

/**
 * Who may open an invite-link event without the link or an invite: someone on
 * its list, meaning they hold a spot, wait for one, or were there. A request,
 * a decline, or a spot they gave up doesn't count, so asking to join before the
 * host made the event invite-only opens nothing. People keep their own history:
 * an event they went to stays readable after it ends or is cancelled, since
 * those rows stay `going` or become `attended`. The page, its calendar file and
 * join() all use this.
 */
const ON_LIST_STATUSES: readonly string[] = ['going', 'waitlisted', 'attended'];

export function isOnList(own: { status: string } | null | undefined): boolean {
  return !!own && ON_LIST_STATUSES.includes(own.status);
}

/**
 * The second, narrower rule, for reading only: someone with payment history on
 * the event (they left after go/no-go, their capture failed, or their hold was
 * released) may still open its page, the calendar file and the links in their
 * payment notices, to see what happened to their money. It does not put them on
 * the list: join() still asks them for the link or a standing invite, the page
 * says so (joinNeedsInvite), and they see neither the place nor the address,
 * which need `going` or `attended` (canSeeLocation, canSeeAddress).
 */
export function hasPaymentHistory(own: { paymentState: string | null } | null | undefined) {
  return !!own && own.paymentState !== null;
}

/** The invite rows that can open an event: sent or accepted, never dismissed. */
export function openInviteWhere(eventId: string, userId: string) {
  return {
    eventId,
    toUserId: userId,
    status: { in: ['sent', 'accepted'] },
  } satisfies Prisma.EventInviteWhereInput;
}

/**
 * The earliest in-app invite that still opens an invite-link event for this
 * person, as the link does (social-model.md, "Inviting friends"). It counts only
 * while its sender could still send it: an active account, no block either way
 * with the host, and still the host, a co-host, or going while the host lets
 * guests invite. Turning guest invites off stops guests' invites opening the
 * event. The schema has no relations from invites or blocks to users, so the
 * sender checks are separate reads (only for people who have an invite).
 * `inviteId` narrows it to that one invite, still unanswered (`sent`): the
 * check made before telling someone about it.
 */
export async function standingInvite(
  client: Tx | PrismaService,
  eventId: string,
  userId: string,
  only?: { inviteId: string },
): Promise<{ fromUserId: string } | null> {
  const invites = await client.eventInvite.findMany({
    where: {
      ...openInviteWhere(eventId, userId),
      ...(only && { id: only.inviteId, status: 'sent' as const }),
    },
    orderBy: { createdAt: 'asc' },
    select: { fromUserId: true },
  });
  if (!invites.length) return null;
  const event = await client.event.findUnique({
    where: { id: eventId },
    select: { hostUserId: true, guestsCanInvite: true, cohosts: { select: { userId: true } } },
  });
  if (!event) return null;
  const host = event.hostUserId;
  const senders = [...new Set(invites.map((i) => i.fromUserId))];
  const [active, blocks, going] = await Promise.all([
    client.user.findMany({
      where: { id: { in: senders }, status: 'active' },
      select: { id: true },
    }),
    client.block.findMany({
      where: {
        OR: [
          { blockerId: host, blockedId: { in: senders } },
          { blockedId: host, blockerId: { in: senders } },
        ],
      },
    }),
    event.guestsCanInvite
      ? client.participation.findMany({
          where: { eventId, userId: { in: senders }, status: 'going' },
          select: { userId: true },
        })
      : Promise.resolve([]),
  ]);
  const activeIds = new Set(active.map((u) => u.id));
  const blockedIds = new Set(blocks.flatMap((b) => [b.blockerId, b.blockedId]));
  const goingIds = new Set(going.map((p) => p.userId));
  return (
    invites.find(
      ({ fromUserId: from }) =>
        activeIds.has(from) &&
        !(from !== host && blockedIds.has(from)) &&
        (isManager(event, from) || goingIds.has(from)),
    ) ?? null
  );
}

/** Whether an in-app invite still opens the event for this person (see standingInvite). */
export async function hasOpenInvite(
  client: Tx | PrismaService,
  eventId: string,
  userId: string,
): Promise<boolean> {
  return (await standingInvite(client, eventId, userId)) !== null;
}

/**
 * Whether this viewer may see the event at all, and how; anyone else gets a
 * 404, so the page never confirms that a hidden event exists. The event page
 * and every notice about an event use this one rule:
 * - hosts see it, drafts are for them only;
 * - a block either way with the host hides it, as their profile is hidden (T03,
 *   API-3; OQ-3, stricter reading);
 * - an invite-link event needs a place on the list (isOnList), the link, or an
 *   in-app invite that still stands (`hasOpenInvite`, asked last as it costs reads);
 * - failing those, payment history opens it for reading only ('payment_history',
 *   see hasPaymentHistory): joining again needs the link or an invite.
 * Removed events (ADR 0056) are checked before this, by the caller.
 */
export async function mayViewEvent(
  event: { status: string; visibility: string },
  viewer: ViewerDto,
  access: {
    blockedWithHost: boolean;
    onList: boolean;
    paymentHistory: boolean;
    hasInviteToken: boolean;
    hasOpenInvite: () => Promise<boolean>;
  },
): Promise<'full' | 'payment_history' | null> {
  if (viewer.role === 'host') return 'full';
  if (event.status === 'draft') return null;
  if (access.blockedWithHost) return null;
  if (event.visibility !== 'invite_link' || access.onList || access.hasInviteToken) return 'full';
  if (await access.hasOpenInvite()) return 'full';
  return access.paymentHistory ? 'payment_history' : null;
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

/**
 * Whether this viewer is given the exact place, public venue or private address:
 * the one rule behind `place` and the arrival note. False when there is no place
 * left to give (a private one goes when the event is cancelled or removed, ADR 0023).
 */
export function canSeeExactPlace(
  event: { venueId: string | null; privatePlace: object | null; locationReveal: string },
  viewer: ViewerDto,
): boolean {
  if (event.privatePlace) return canSeeAddress(viewer);
  return event.venueId !== null && canSeeLocation(event, viewer);
}

/**
 * The host's arrival note (ADR 0062) can say which door or which house, so it
 * follows the exact place: whoever is given one is given the other, and the hosts
 * always see what they wrote. Staff reading a reported or removed event see it
 * too, audited (EventsService.arrivalNoteFor). It is on the event page only, never
 * in a summary, a calendar file, a notice or search.
 */
export function canSeeArrivalNote(
  event: Parameters<typeof canSeeExactPlace>[0],
  viewer: ViewerDto,
): boolean {
  return viewer.role === 'host' || canSeeExactPlace(event, viewer);
}

/**
 * What an edit does to the arrival note. Sent, it is what the host sent. Left out
 * (an older app, or an edit of something else), it stays, except when the edit
 * replaces a private place (with a venue or another address), so the note is about
 * somewhere else, or shows a hidden place to everyone, so a note written for the
 * people going would reach strangers. Then it is cleared.
 */
export function arrivalNoteAfterEdit(
  before: { venueId: string | null; locationReveal: string },
  input: { arrivalNote?: string | null; venueId?: string },
  after: { locationReveal: string; newAddress: boolean },
): string | null | undefined {
  if (input.arrivalNote !== undefined) return input.arrivalNote;
  const replacesPrivatePlace = before.venueId === null && (!!input.venueId || after.newAddress);
  const opensUp = before.locationReveal !== 'public' && after.locationReveal === 'public';
  return replacesPrivatePlace || opensUp ? null : undefined;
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
 * always see it. Anyone else needs an active account and to have been there
 * (`wasThere`: the event has ended and wasn't cancelled; on a paid event the
 * payment was captured, OQ-21).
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
  if (!user || user.status !== 'active') return false;
  return wasThere(event, own, now);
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
    /** Open waitlist offers, and whether one of them is the viewer's own. */
    offers?: { open: number; viewerHasOne: boolean };
  },
): EventSummaryDto {
  const offered = extras.offers?.open ?? 0;
  const offersForOthers = offered - (extras.offers?.viewerHasOne ? 1 : 0);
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
    spots: {
      taken: event.committedCount,
      min: event.minSpots,
      max: event.maxSpots,
      open: openSpots(event.committedCount, event.maxSpots, offersForOthers),
    },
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
    // The arrival note is never here: a card goes to people who may not see the place.
    hostNote: event.hostNote,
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
