// What the paid-event panel shows and does, as plain functions so the rules are unit-tested.
// Mirrors apps/mobile/src/lib/paid-state.ts: the two screens say the same things for the same
// state, and the shared wording lives in @outpost/i18n (pay.*).
import type { Schemas } from '@outpost/api-client';
import { isOverStatus } from './event-status';

type Mine = Schemas['MyPaymentDto'];

/**
 * The card to pay with: the one picked just now, else the one used on the last try, else the
 * default, else the first. Only ever an id that is in `cards`, so a card that was removed since
 * the last attempt is never pre-chosen or submitted.
 */
export function chosenCard(
  cards: readonly { id: string; isDefault?: boolean }[],
  picked?: string,
  lastUsed?: string | null,
): string | undefined {
  const has = (id?: string | null) => (id && cards.some((c) => c.id === id) ? id : undefined);
  return has(picked) ?? has(lastUsed) ?? cards.find((c) => c.isDefault)?.id ?? cards[0]?.id;
}

/** What the button charges. Going: the price frozen at commit. Otherwise what joining charges now. */
export function joinAmountCents(
  mine: Pick<Mine, 'status' | 'amountCents' | 'joinPriceCents'>,
): number {
  return mine.status === 'going' ? (mine.amountCents ?? mine.joinPriceCents) : mine.joinPriceCents;
}

/**
 * What the commit view says and what its button does. On a confirmed event (the API's own
 * status, the same one that decides the charge) the card is charged as soon as a spot is taken,
 * so "no charge unless it happens" and a go/no-go date in the past would be false. Joining a
 * full event only waitlists the person: nothing is charged until an offer is taken.
 */
export function commitView(i: {
  eventStatus: string;
  mine: Pick<Mine, 'status' | 'amountCents' | 'joinPriceCents'>;
  price: { allInCents: number };
  /** `open` is the API's count of spots this viewer could take (offers to others held back). */
  spots: { open: number };
}): { amountCents: number; chargesNow: boolean; feePaid: boolean; waitlist: boolean } {
  const amountCents = joinAmountCents(i.mine);
  return {
    amountCents,
    chargesNow: i.eventStatus === 'confirmed',
    // Rejoining after leaving: the fee paid the first time is not charged again (payments.md).
    feePaid: i.mine.joinPriceCents < i.price.allInCents,
    waitlist: i.spots.open === 0,
  };
}

/** What the button showed, sent with the join so the API refuses it if that changed. */
export interface ShownJoin {
  waitlist: boolean;
  amountCents: number;
}

/** The API's 409 `join_changed`: nothing was charged, and this is what is true now. */
export interface JoinChanged {
  waitlist: boolean;
  amountCents: number;
}

/**
 * The line shown above the button after a refused join, before the person presses again. The
 * page has re-read the event, so the button already shows the new state or amount.
 */
export function changedNotice(
  shown: ShownJoin,
  now: JoinChanged,
): { key: 'pay.spotOpened' | 'pay.spotTaken' | 'pay.amountChanged'; amountCents?: number } {
  if (shown.waitlist && !now.waitlist) return { key: 'pay.spotOpened' };
  if (!shown.waitlist && now.waitlist) return { key: 'pay.spotTaken' };
  return { key: 'pay.amountChanged', amountCents: now.amountCents };
}

/**
 * While the event is still open, a person who has committed is waiting to hear whether it
 * happens, and that is when they find out whether they are charged: so the go/no-go time and
 * the minimum stay on screen. Once the event is confirmed or over there is nothing to wait for.
 */
export function goNoGoNote(
  eventStatus: string,
  price: { goNoGoAt?: string | null },
  minSpots: number,
): { min: number; when: string } | null {
  return eventStatus === 'open' && price.goNoGoAt ? { min: minSpots, when: price.goNoGoAt } : null;
}

/**
 * The refund lines. "Waiting for someone to take your spot" is only said while the person's own
 * refund is waiting on a refill: never once the host has cancelled, when everything is refunded
 * in full and a refund pending is simply on its way.
 */
export function refundLines(
  mine: Pick<Mine, 'refundPendingCents' | 'refundedCents' | 'paymentState'>,
  eventStatus: string,
): { refund: 'pending' | 'waiting' | null; refunded: boolean } {
  const onItsWay =
    eventStatus === 'cancelled_by_host' ||
    (mine.refundedCents === 0 && mine.paymentState === 'refund_pending');
  return {
    refund: mine.refundPendingCents > 0 ? (onItsWay ? 'pending' : 'waiting') : null,
    refunded: mine.refundedCents > 0,
  };
}

/** On a cancelled event only the money is still true; null when there is none to say. */
export function cancelledLines(
  mine: Pick<Mine, 'refundPendingCents' | 'refundedCents' | 'paymentState'>,
): { refund: 'pending' | null; refunded: boolean } | null {
  const lines = refundLines(mine, 'cancelled_by_host');
  return lines.refund || lines.refunded
    ? { refund: lines.refund && 'pending', refunded: lines.refunded }
    : null;
}

const CHARGED_STATES = ['captured', 'refund_pending', 'partially_refunded', 'refunded'];
const NOT_CHARGED_STATES = ['capture_failed', 'hold_failed', 'released'];

/**
 * What a person reads about their money once the event is over. The API then reports their spot
 * as `none` (a paid spot that was captured is `attended`, one that was not stays `going`, and
 * neither is a spot to act on), but the payment fields are still true. Null when the event is not
 * over, or there is no money to say anything about.
 */
export function afterEventLines(
  mine: Pick<Mine, 'status' | 'paymentState' | 'refundPendingCents' | 'refundedCents'>,
  eventStatus: string,
): { charged: boolean; notCharged: boolean } | null {
  if (!isOverStatus(eventStatus) || mine.status !== 'none') return null;
  const state = mine.paymentState ?? '';
  const charged = CHARGED_STATES.includes(state);
  const notCharged = NOT_CHARGED_STATES.includes(state);
  const lines = refundLines(mine, eventStatus);
  return charged || notCharged || lines.refund || lines.refunded ? { charged, notCharged } : null;
}

/**
 * The sentence about money when nothing was taken: on an event that is not happening (`off`), once
 * it is over unpaid (`over`), or for a spot given up (`history`). While the payment is being checked
 * (`paymentChecking`) nobody knows yet, so it says we're still checking instead. Null when there is
 * nothing to say.
 */
export function unpaidLine(
  mine: Pick<Mine, 'paymentChecking' | 'paymentState'>,
  where: 'off' | 'over' | 'history',
):
  | 'pay.notHappening'
  | 'pay.notHappeningChecking'
  | 'pay.checking'
  | 'pay.state_notCharged_over'
  | 'pay.state_released'
  | 'pay.state_capture_failed'
  | null {
  if (where === 'off')
    return mine.paymentChecking ? 'pay.notHappeningChecking' : 'pay.notHappening';
  if (where === 'over') return mine.paymentChecking ? 'pay.checking' : 'pay.state_notCharged_over';
  if (mine.paymentState !== 'released' && mine.paymentState !== 'capture_failed') return null;
  if (mine.paymentChecking) return 'pay.checking';
  return mine.paymentState === 'released' ? 'pay.state_released' : 'pay.state_capture_failed';
}

/**
 * Which "you were charged" sentence a going person reads. Once the event is over, "It's
 * happening" is stale: they were charged and it is done.
 */
export function chargedLine(eventStatus: string): 'pay.state_captured' | 'pay.state_captured_over' {
  return eventStatus === 'completed' || eventStatus === 'paid_out'
    ? 'pay.state_captured_over'
    : 'pay.state_captured';
}
