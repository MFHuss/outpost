/**
 * The fixed rules for asking a venue to hold the space (ADR 0049). Pure: no
 * database, no clock. Every time is passed in.
 */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/** The venue always gets at least this long to answer, and never more than MAX. */
export const MIN_ANSWER_MS = 2 * HOUR;
export const MAX_ANSWER_MS = 72 * HOUR;
/** A paid event's request closes this long before go/no-go (2 h when 6 h leaves too little). */
export const CLOSE_BEFORE_GO_NO_GO_MS = 6 * HOUR;
export const CLOSE_BEFORE_GO_NO_GO_LATE_MS = 2 * HOUR;
/** A free event's request closes this long before it starts. */
export const CLOSE_BEFORE_START_MS = 3 * HOUR;
/** After an edit the new request waits this long, so several edits make one email. */
export const REASK_DELAY_MS = 10 * MINUTE;
/** A request with this little time left is not sent; it expires as `not_sent`. */
export const SEND_CUTOFF_MS = 30 * MINUTE;
/** A reminder goes at the window's midpoint, only when the window is at least this long. */
export const NUDGE_MIN_WINDOW_MS = 24 * HOUR;
/** The free-event head count goes this long before the start. */
export const COUNT_BEFORE_START_MS = 24 * HOUR;
/** Versions of one request, the first included. */
export const MAX_REVISION = 4;

export const LIMITS = {
  /** `requested` bookings one host may have open at once. */
  openPerHost: 5,
  /** New bookings per host per 24 hours. */
  newPerHostPerDay: 10,
  /** New bookings per host and vendor per 24 hours. */
  perHostAndVendorPerDay: 2,
  /** Bookings ever made for one event at one vendor. */
  perEventAndVendor: 2,
  /** New bookings per vendor per 24 hours. */
  newPerVendorPerDay: 20,
} as const;

export const ACTIVE_STATUSES = ['requested', 'held', 'confirmed'] as const;
export type BookingStatus =
  'requested' | 'held' | 'confirmed' | 'declined' | 'expired' | 'cancelled' | 'cancelled_by_venue';

export function isActive(status: BookingStatus): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/**
 * The one rule for "this booking is in the past": its event has started. A past
 * booking happened as agreed (or not at all) and stays as it is. Nothing ends it,
 * neither the venue nor the host is sent anything about it, and it holds nothing
 * up (a vendor's venues can move, a vendor can be suspended without closing it).
 */
export function isPast(booking: { startsAt: Date }, now: Date): boolean {
  return booking.startsAt.getTime() <= now.getTime();
}

/**
 * Whether a started event's new start is a different date from the one the venue
 * agreed to: at or after the agreed end. A delay inside the agreed time, even one
 * past midnight, is not; every real move to another day starts after that end.
 */
export function movedToAnotherDate(booking: { endsAt: Date }, event: { startsAt: Date }): boolean {
  return event.startsAt.getTime() >= booking.endsAt.getTime();
}

/** The database form of `isActive(status) && !isPast(booking, now)`. */
export function activeAndUpcoming(now: Date) {
  return { status: { in: [...ACTIVE_STATUSES] }, startsAt: { gt: now } };
}

export const ENDED_REASONS = [
  'host_withdrew',
  'host_cancelled',
  'removed_by_staff',
  'host_suspended',
  'account_deleted',
  'not_happening',
  'place_changed',
  'changed_too_late',
  'no_answer',
  'not_sent',
  'wrong_contact',
  'vendor_suspended',
  // The vendor checks a first ask makes (vendor active, address usable, host not
  // muted, not a host's own address) failed for a re-ask or a queued send. The
  // host is told only that it can't go ahead; the venue is told nothing.
  'not_asked',
  // The event had started and was then moved to a later date: the agreed date is
  // over and the booking does not carry over. Nobody is told.
  'date_moved',
  // Declines that came from "Something wrong?", not from the no button. Only the
  // venue's own page tells them apart from a no. `venue_flagged`: "this request
  // isn't OK" on this request. `venue_stopped_emails`: the address asked for no
  // more email, which also declines requests at that address nobody opened.
  'venue_flagged',
  'venue_stopped_emails',
] as const;
export type EndedReason = (typeof ENDED_REASONS)[number];

const FLAG_REASONS: readonly (string | null)[] = ['venue_flagged', 'venue_stopped_emails'];

/**
 * Why a booking ended, as its host (and the host's data export) may see it: a
 * decline reads the same whether the venue pressed no or flagged the request.
 */
export function hostEndedReason(b: { endedReason: string | null }): string | null {
  return FLAG_REASONS.includes(b.endedReason) ? null : b.endedReason;
}

/** What happened to the host's account, or a staff action on their event. */
const HOST_ONLY_REASONS: readonly (string | null)[] = [
  'host_suspended',
  'removed_by_staff',
  'account_deleted',
];

/**
 * As `hostEndedReason`, for a co-host: without the reasons that say what happened
 * to the host. Null, not `host_cancelled`: the host didn't cancel, and the event
 * page says only that they are no longer available (F012).
 */
export function cohostEndedReason(b: { endedReason: string | null }): string | null {
  return HOST_ONLY_REASONS.includes(b.endedReason) ? null : hostEndedReason(b);
}

/** How a request ended, for the venue's own page (ADR 0049). */
export type LinkEnding =
  'said_no' | 'flagged' | 'emails_stopped' | 'withdrew' | 'no_answer' | 'called_off';

/**
 * The venue's own view of an ending. Everything on Outpost's side (the host
 * cancelled, their account went, staff closed it) is one `called_off`, so the page
 * never says anything about the host's account or what staff did.
 */
export function linkEnding(
  state: LinkState,
  b: { status: BookingStatus; endedReason: string | null; flaggedAt: Date | null },
): LinkEnding | null {
  if (state === 'changed') return null;
  switch (b.status) {
    case 'declined':
      if (b.endedReason === 'venue_flagged') return 'flagged';
      if (b.endedReason === 'venue_stopped_emails') return 'emails_stopped';
      return 'said_no';
    case 'cancelled_by_venue':
      return 'withdrew';
    case 'expired':
      return 'no_answer';
    case 'cancelled':
      // The agreed date happened (or began) before the event moved: nothing was called off.
      if (b.endedReason === 'date_moved') return null;
      // "We're not this venue" closes with the same reason staff use for a wrong
      // contact; only the venue's own flag marks the booking.
      return b.endedReason === 'wrong_contact' && b.flaggedAt ? 'flagged' : 'called_off';
    default:
      return null;
  }
}

/** Early endings of the event itself (all four close the booking, with no title in the email). */
export type EventEnding =
  'host_cancelled' | 'removed_by_staff' | 'host_suspended' | 'account_deleted';

/**
 * When the venue must answer by. Null: too late to ask. `goNoGoAt` is passed only
 * for a paid event still `open` (see goNoGoFor).
 */
export function answerBy(askAt: Date, startsAt: Date, goNoGoAt: Date | null): Date | null {
  let latest: number;
  if (goNoGoAt) {
    latest = goNoGoAt.getTime() - CLOSE_BEFORE_GO_NO_GO_MS;
    if (latest - askAt.getTime() < MIN_ANSWER_MS) {
      latest = goNoGoAt.getTime() - CLOSE_BEFORE_GO_NO_GO_LATE_MS;
    }
  } else {
    latest = startsAt.getTime() - CLOSE_BEFORE_START_MS;
  }
  const by = Math.min(latest, askAt.getTime() + MAX_ANSWER_MS);
  return by - askAt.getTime() < MIN_ANSWER_MS ? null : new Date(by);
}

/** The go/no-go time that matters for a deadline: a paid event that has not reached it. */
export function goNoGoFor(event: {
  status: string;
  allInPriceCents: number;
  goNoGoAt: Date | null;
}): Date | null {
  return event.status === 'open' && event.allInPriceCents > 0 ? event.goNoGoAt : null;
}

/** A yes now holds the space until go/no-go instead of confirming it. */
export function isPaidAndOpen(event: { status: string; allInPriceCents: number }): boolean {
  return event.status === 'open' && event.allInPriceCents > 0;
}

/** Group size, hosts included: the host plus every co-host. */
export function partySize(event: { minSpots: number; maxSpots: number }, cohosts: number) {
  const hosts = 1 + cohosts;
  return { hosts, partyMin: event.minSpots + hosts, partyMax: event.maxSpots + hosts };
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

export type Answer = 'yes' | 'no';
export type AnswerOutcome =
  | { kind: 'move'; to: 'held' | 'confirmed' | 'declined' }
  | { kind: 'same' }
  | { kind: 'refuse'; code: 'already_answered' | 'request_closed' | 'answer_too_late' };

/**
 * What an answer does to a booking at the link's own revision. The caller has
 * already refused a link for an older revision (`request_changed`).
 */
export function answerOutcome(
  booking: { status: BookingStatus; respondBy: Date },
  answer: Answer,
  paidAndOpen: boolean,
  now: Date,
): AnswerOutcome {
  const agreed = booking.status === 'held' || booking.status === 'confirmed';
  if (agreed)
    return answer === 'yes' ? { kind: 'same' } : { kind: 'refuse', code: 'already_answered' };
  if (booking.status === 'declined') {
    return answer === 'no' ? { kind: 'same' } : { kind: 'refuse', code: 'already_answered' };
  }
  if (booking.status !== 'requested') return { kind: 'refuse', code: 'request_closed' };
  if (now.getTime() >= booking.respondBy.getTime()) {
    return { kind: 'refuse', code: 'answer_too_late' };
  }
  if (answer === 'no') return { kind: 'move', to: 'declined' };
  return { kind: 'move', to: paidAndOpen ? 'held' : 'confirmed' };
}

export type WithdrawOutcome =
  | { kind: 'move' }
  | { kind: 'same' }
  | { kind: 'refuse'; code: 'request_closed' | 'event_started' };

export function withdrawOutcome(
  booking: { status: BookingStatus; startsAt: Date },
  now: Date,
): WithdrawOutcome {
  if (booking.status === 'cancelled_by_venue') return { kind: 'same' };
  if (booking.status !== 'held' && booking.status !== 'confirmed') {
    return { kind: 'refuse', code: 'request_closed' };
  }
  if (isPast(booking, now)) return { kind: 'refuse', code: 'event_started' };
  return { kind: 'move' };
}

// ---------------------------------------------------------------------------
// What a link shows
// ---------------------------------------------------------------------------

export type LinkState =
  | 'open'
  | 'accepted'
  | 'declined'
  | 'withdrawable'
  | 'withdrawn'
  | 'changed'
  | 'expired'
  | 'closed'
  /** The link went to an address that staff have since replaced as the venue's contact. */
  | 'moved';

/** Only these states carry the event's details; every other state is a status line. */
export const STATES_WITH_DETAILS: readonly LinkState[] = ['open', 'accepted', 'withdrawable'];

export function linkState(
  link: { revision: number; purpose: 'answer' | 'withdraw'; revokedAt: Date | null },
  booking: {
    status: BookingStatus;
    revision: number;
    respondBy: Date;
    startsAt: Date;
    endedReason: string | null;
  },
  now: Date,
): LinkState {
  if (link.revision < booking.revision) return 'changed';
  if (booking.status === 'cancelled_by_venue') return 'withdrawn';
  if (booking.status === 'cancelled') {
    return booking.endedReason === 'changed_too_late' ? 'changed' : 'closed';
  }
  if (link.purpose === 'withdraw') {
    const agreed = booking.status === 'held' || booking.status === 'confirmed';
    // An agreed booking's withdraw link is revoked only when staff change the
    // venue's contact: the old address can no longer act or read the details.
    if (agreed && link.revokedAt) return 'moved';
    return agreed && !isPast(booking, now) ? 'withdrawable' : 'closed';
  }
  switch (booking.status) {
    case 'requested':
      if (now.getTime() >= booking.respondBy.getTime()) return 'expired';
      return link.revokedAt ? 'changed' : 'open';
    case 'held':
    case 'confirmed':
      return 'accepted';
    case 'declined':
      return 'declined';
    case 'expired':
      return 'expired';
    default:
      return 'closed';
  }
}

// ---------------------------------------------------------------------------
// Event edits
// ---------------------------------------------------------------------------

export interface AskedValues {
  eventTitle: string;
  startsAt: Date;
  endsAt: Date;
  partyMin: number;
  partyMax: number;
  venueId: string;
}

export interface EventNow {
  title: string;
  startsAt: Date;
  endsAt: Date;
  venueId: string | null;
  minSpots: number;
  maxSpots: number;
  hosts: number;
}

export type ChangeEffect =
  | { kind: 'none' }
  | { kind: 'place_changed' }
  | { kind: 'reask'; partyMin: number; partyMax: number; eventTitle: string }
  | { kind: 'update'; eventTitle: string; partyMin: number; renamed: boolean };

/** What an edit to a published event does to its active booking (compared with what the venue was asked). */
export function changeEffect(asked: AskedValues, event: EventNow): ChangeEffect {
  if (event.venueId !== asked.venueId) return { kind: 'place_changed' };
  const partyMin = event.minSpots + event.hosts;
  const partyMax = event.maxSpots + event.hosts;
  const timeChanged =
    event.startsAt.getTime() !== asked.startsAt.getTime() ||
    event.endsAt.getTime() !== asked.endsAt.getTime();
  if (timeChanged || partyMax > asked.partyMax) {
    return { kind: 'reask', partyMin, partyMax, eventTitle: event.title };
  }
  const renamed = event.title !== asked.eventTitle;
  // A smaller group keeps the agreed maximum; the minimum follows the event.
  const min = Math.min(partyMin, asked.partyMax);
  if (!renamed && min === asked.partyMin) return { kind: 'none' };
  return { kind: 'update', eventTitle: event.title, partyMin: min, renamed };
}

/**
 * The revision a re-ask would use: the same one if the current revision never
 * went out (several edits in the 10 minutes make one email), else the next.
 */
export function nextRevision(booking: { revision: number; sentAt: Date | null }): number {
  return booking.sentAt ? booking.revision + 1 : booking.revision;
}

/** When a re-ask would go out and be due, or null when it is impossible. */
export function reaskPlan(
  booking: { revision: number; sentAt: Date | null },
  event: { startsAt: Date; goNoGoAt: Date | null },
  contactUsable: boolean,
  now: Date,
): { revision: number; askAt: Date; respondBy: Date } | null {
  if (!contactUsable) return null;
  const revision = nextRevision(booking);
  if (revision > MAX_REVISION) return null;
  const askAt = new Date(now.getTime() + REASK_DELAY_MS);
  const respondBy = answerBy(askAt, event.startsAt, event.goNoGoAt);
  return respondBy ? { revision, askAt, respondBy } : null;
}

/** The reminder's time, or null when the window is shorter than a day. */
export function nudgeAt(askAt: Date, respondBy: Date): Date | null {
  const window = respondBy.getTime() - askAt.getTime();
  return window >= NUDGE_MIN_WINDOW_MS ? new Date(askAt.getTime() + window / 2) : null;
}

/** Whether a request may still be emailed now (more than 30 minutes left). */
export function stillSendable(respondBy: Date, now: Date): boolean {
  return respondBy.getTime() - now.getTime() > SEND_CUTOFF_MS;
}
