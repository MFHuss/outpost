import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';
import { shortDateTime } from './format';

// The host's side of asking a venue (ADR 0049, screen 5.8). Pure, so every state
// is tested without rendering, and the mobile app can copy the same rules.

export type VenueBooking = Schemas['VenueBookingDto'];
export type ManageVenueBooking = Schemas['ManageVenueBookingDto'];

export interface Line {
  key: MessageKey;
  vars?: Record<string, string>;
}

const ACTIVE = ['requested', 'held', 'confirmed'] as const;

export function isActiveBooking(b: Pick<VenueBooking, 'status'> | null | undefined): boolean {
  return !!b && (ACTIVE as readonly string[]).includes(b.status);
}

/** The status line for the latest request: only what the API says happened. */
export function venueBookingLine(b: VenueBooking, timeZone: string): Line {
  const at = (iso: string) => shortDateTime(iso, timeZone);
  switch (b.status) {
    case 'requested':
      if (b.sentAt)
        return { key: 'venueBooking.sent', vars: { sent: at(b.sentAt), by: at(b.respondBy) } };
      if (b.sendFailed) return { key: 'venueBooking.sendFailed', vars: { when: at(b.respondBy) } };
      return { key: 'venueBooking.notSent' };
    case 'held':
      return { key: 'venueBooking.held' };
    case 'confirmed':
      // The date is when they said yes (a paid event confirms later, at go/no-go).
      return b.answeredAt
        ? { key: 'venueBooking.confirmed', vars: { when: at(b.answeredAt) } }
        : { key: 'venueBooking.confirmedNoDate' };
    case 'declined':
      return { key: 'venueBooking.declined' };
    case 'expired':
      return b.endedReason === 'not_sent'
        ? { key: 'venueBooking.notReached' }
        : { key: 'venueBooking.expired' };
    case 'cancelled_by_venue':
      return { key: 'venueBooking.withdrawnByVenue' };
    case 'cancelled':
      if (b.endedReason === 'host_withdrew') return { key: 'venueBooking.hostWithdrew' };
      if (b.endedReason === 'changed_too_late') return { key: 'venueBooking.changedTooLate' };
      if (b.endedReason === 'not_asked') return { key: 'venueBooking.notAsked' };
      if (b.endedReason === 'date_moved') return { key: 'venueBooking.dateMoved' };
      return { key: 'venueBooking.closed' };
  }
}

/** The reason a venue gave for no, when it is one with its own line. */
export function declineReasonLine(b: VenueBooking): Line | null {
  if (b.status !== 'declined') return null;
  switch (b.declineReason) {
    case 'fully_booked':
      return { key: 'venueBooking.reason.fully_booked' };
    case 'too_big':
      return { key: 'venueBooking.reason.too_big' };
    case 'closed':
      return { key: 'venueBooking.reason.closed' };
    default:
      return null;
  }
}

/** "9 to 13 people", or "9 people" when the two are the same. Hosts included. */
export function groupSize(min: number, max: number): Line {
  const vars = { min: String(min), max: String(max) };
  return min === max
    ? { key: 'venueBooking.sizeOne', vars }
    : { key: 'venueBooking.sizeRange', vars };
}

export type SectionMode =
  /** Nothing at all: no venue to ask, the feature off with nothing to show, or a reason with no line. */
  | { kind: 'hidden' }
  | {
      kind: 'shown';
      /** The host may open the ask form. */
      canAsk: boolean;
      /** A line explaining why not, when it has its own copy. */
      reason: Line | null;
      latest: VenueBooking | null;
      /** The host may withdraw the active request (works with the setting off). */
      canWithdraw: boolean;
    };

/**
 * What the manage page shows. Shown only if the host can ask, a request exists,
 * or the reason is one with its own line. "Switched off" is never mentioned:
 * nothing on the page hints at a feature that isn't there.
 */
export function venueSection(
  vb: ManageVenueBooking | null | undefined,
  venueName: string | null,
  /** viewer.primaryHost: false for a co-host. Decided from who the viewer is, not from
   *  cannotAskReason, which reports the feature setting first. */
  primaryHost: boolean,
  now: Date = new Date(),
): SectionMode {
  if (!vb) return { kind: 'hidden' };
  const latest = vb.latest ?? null;
  const name = latest?.venueName ?? venueName ?? '';
  const isCohost = !primaryHost;
  let reason: Line | null = null;
  if (isCohost) {
    if (latest) reason = { key: 'venueBooking.onlyHost' };
  } else if (vb.cannotAskReason === 'too_late_to_ask' && name) {
    reason = { key: 'venueBooking.tooLate', vars: { venue: name } };
  }
  const canAsk = !isCohost && vb.canAsk && !!name;
  if (!canAsk && !latest && !reason) return { kind: 'hidden' };
  return {
    kind: 'shown',
    canAsk,
    reason,
    latest,
    // Once the event has started the booking happened as agreed: nothing to withdraw.
    canWithdraw: !isCohost && !!latest && isActiveBooking(latest) && !isPastBooking(latest, now),
  };
}

/** The API's rule (booking-rules `isPast`): a booking is in the past once its event has started. */
export function isPastBooking(b: Pick<VenueBooking, 'startsAt'>, now: Date): boolean {
  return Date.parse(b.startsAt) <= now.getTime();
}

/** Withdraw confirm: "We'll email the venue." only if something was sent and they can be emailed. */
export function withdrawTellsVenue(b: VenueBooking): boolean {
  return b.venueCanBeEmailed && !!b.sentAt;
}

/** A paid event that hasn't got the venue's final yes: it can still go ahead without it. */
export function showPaidWarning(b: VenueBooking | null, paid: boolean): boolean {
  if (!paid) return false;
  return !b || b.status === 'requested' || b.status === 'held';
}
