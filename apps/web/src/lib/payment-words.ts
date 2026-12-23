// Payment states in plain words: the host's manage list and a person's own cards. Pure, so every
// state is unit-tested. Mirrors apps/mobile/src/lib/payment-words.ts.
//
// Rules: say nothing for a missing state; never a card detail or a reason; nothing that blames
// anyone for a card that did not go through. "Final" means the event is over or called off, so
// nothing is still about to happen to the money ("not charged yet" would be false).
import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';
import { isCalledOff, isOverStatus } from './event-status';

export type PaymentState = NonNullable<Schemas['AttendeeDto']['paymentState']>;
type Attendee = Schemas['AttendeeDto'];

/** Over (completed, paid out, or past its end time) or called off: the money will not move again by itself. */
export function isFinal(e: { status: string; endsAt: string }, now = new Date()): boolean {
  return isOverStatus(e.status) || isCalledOff(e.status) || new Date(e.endsAt) <= now;
}

// A Record over the enum, so a new state fails typecheck until it has words.
const HOST: Record<PaymentState, { live: MessageKey; final: MessageKey }> = {
  committed: { live: 'manage.pay_committed', final: 'manage.pay_notCharged' },
  hold_pending: { live: 'manage.pay_hold_pending', final: 'manage.pay_hold_pending' },
  held: { live: 'manage.pay_held', final: 'manage.pay_held' },
  hold_failed: { live: 'manage.pay_hold_failed', final: 'manage.pay_notCharged' },
  captured: { live: 'manage.pay_captured', final: 'manage.pay_captured' },
  released: { live: 'manage.pay_notCharged', final: 'manage.pay_notCharged' },
  capture_failed: { live: 'manage.pay_notCharged', final: 'manage.pay_notCharged' },
  refund_pending: { live: 'manage.pay_refund_pending', final: 'manage.pay_refund_pending' },
  refunded: { live: 'manage.pay_refunded', final: 'manage.pay_refunded' },
  partially_refunded: {
    live: 'manage.pay_partially_refunded',
    final: 'manage.pay_partially_refunded',
  },
};

const MINE: Record<PaymentState, { live: MessageKey; final: MessageKey }> = {
  committed: { live: 'plans.pay_committed', final: 'plans.pay_notCharged' },
  hold_pending: { live: 'plans.pay_hold_pending', final: 'plans.pay_hold_pending' },
  held: { live: 'plans.pay_held', final: 'plans.pay_held' },
  hold_failed: { live: 'plans.pay_hold_failed', final: 'plans.pay_notCharged' },
  captured: { live: 'plans.pay_captured', final: 'plans.pay_captured' },
  released: { live: 'plans.pay_notCharged', final: 'plans.pay_notCharged' },
  capture_failed: { live: 'plans.pay_notCharged', final: 'plans.pay_notCharged' },
  refund_pending: { live: 'plans.pay_refund_pending', final: 'plans.pay_refund_pending' },
  refunded: { live: 'plans.pay_refunded', final: 'plans.pay_refunded' },
  partially_refunded: {
    live: 'plans.pay_partially_refunded',
    final: 'plans.pay_partially_refunded',
  },
};

const pick = (
  table: Record<PaymentState, { live: MessageKey; final: MessageKey }>,
  state: string | null | undefined,
  final: boolean,
): MessageKey | null => {
  const row =
    state && Object.prototype.hasOwnProperty.call(table, state)
      ? table[state as PaymentState]
      : undefined;
  return row ? (final ? row.final : row.live) : null;
};

/**
 * While a payment is still being checked (`paymentChecking`) nobody knows whether it went through,
 * so "Not charged" and "Not charged yet" become "still being checked" (Fahad, 2026-12-22). Any
 * other state is known, or asks the person to do something, and keeps its words.
 */
const whileChecking = (
  key: MessageKey | null,
  checking: boolean | undefined,
  unsure: MessageKey[],
  words: MessageKey,
) => (checking && key && unsure.includes(key) ? words : key);

/** The host's words for one person's payment; null for a missing or unknown state. */
export function hostPaymentKey(
  state: string | null | undefined,
  final: boolean,
  checking?: boolean,
): MessageKey | null {
  return whileChecking(
    pick(HOST, state, final),
    checking,
    ['manage.pay_notCharged', 'manage.pay_committed'],
    'manage.pay_checking',
  );
}

/** A person's words for their own payment on a card (Plans); null for a missing or unknown state. */
export function myPaymentKey(
  state: string | null | undefined,
  final: boolean,
  checking?: boolean,
): MessageKey | null {
  return whileChecking(
    pick(MINE, state, final),
    checking,
    ['plans.pay_notCharged', 'plans.pay_committed'],
    'plans.pay_checking',
  );
}

export interface AttendeeGroup {
  id: 'attendees' | 'pending' | 'unpaid' | 'refunded';
  heading: MessageKey;
  /** What an empty group says; groups without one are left out when empty. */
  empty: MessageKey | null;
  people: Attendee[];
  /** Whether each row says its payment state (not when the heading already says it). */
  rowStates: boolean;
}

/**
 * The manage page's people. Money is only for the event's own host on a paid event (co-hosts see
 * nothing about it, not even an empty heading). After such an event ends the API splits everyone
 * who held a spot into exactly one of attendees (paid), pending, unpaid and refunded.
 */
export function attendeeGroups(i: {
  primaryHost: boolean;
  paid: boolean;
  ended: boolean;
  attendees: Attendee[];
  pending: Attendee[];
  unpaid: Attendee[];
  refunded: Attendee[];
}): AttendeeGroup[] {
  const money = i.primaryHost && i.paid;
  if (!money || !i.ended) {
    return [
      {
        id: 'attendees',
        heading: i.ended ? 'manage.went' : 'manage.going',
        empty: i.ended ? 'manage.nobodyWent' : 'manage.noOneYet',
        people: i.attendees,
        rowStates: money,
      },
    ];
  }
  const groups: AttendeeGroup[] = [
    {
      id: 'attendees',
      heading: 'manage.paidGroup',
      empty: 'manage.nobodyPaid',
      people: i.attendees,
      rowStates: false,
    },
    {
      id: 'pending',
      heading: 'manage.pendingGroup',
      empty: null,
      people: i.pending,
      rowStates: true,
    },
    {
      id: 'unpaid',
      heading: 'manage.unpaidGroup',
      empty: null,
      people: i.unpaid,
      rowStates: false,
    },
    {
      id: 'refunded',
      heading: 'manage.refundedGroup',
      empty: null,
      people: i.refunded,
      rowStates: true,
    },
  ];
  return groups.filter((g) => g.empty || g.people.length > 0);
}
