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

/**
 * The saved cards with any just added on this page. A card saved after a decline is listed (and
 * so can be chosen) at once, not only once the page has been read again: until then `chosenCard`
 * would drop it and fall back to the card that was just declined.
 */
export function withAdded<C extends { id: string }>(cards: readonly C[], added: readonly C[]): C[] {
  return [...cards, ...added.filter((a) => !cards.some((c) => c.id === a.id))];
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

/** What the leave sheet showed (the cancel preview's figures), sent with "Give up my spot". */
export type ShownLeave = Pick<
  Schemas['CancelPreviewDto'],
  'paidCents' | 'refundCents' | 'ifRefilledCents'
>;

/** The leave request's query: all three figures, so the API checks every one of them. */
export function expectedLeave(shown: ShownLeave) {
  return {
    expectedPaidCents: shown.paidCents,
    expectedRefundCents: shown.refundCents,
    expectedIfRefilledCents: shown.ifRefilledCents,
  };
}

/**
 * The API's 409 `leave_changed`: nothing changed, and this is what leaving does now (the same
 * shape as the cancel preview). Null for any other answer.
 */
export function leaveChanged(error: unknown): Schemas['LeaveChangedDto'] | null {
  const e = error as Partial<Schemas['LeaveChangedDto']> | undefined;
  return e?.code === 'leave_changed' &&
    typeof e.paidCents === 'number' &&
    typeof e.refundCents === 'number' &&
    typeof e.ifRefilledCents === 'number' &&
    typeof e.waitsForRefill === 'boolean'
    ? {
        code: 'leave_changed',
        paidCents: e.paidCents,
        refundCents: e.refundCents,
        ifRefilledCents: e.ifRefilledCents,
        waitsForRefill: e.waitsForRefill,
        waitEndsAt: e.waitEndsAt ?? null,
      }
    : null;
}

/**
 * The leave sheet's line when leaving charges nothing. While a payment of this person is being
 * checked again (`paymentChecking`) "nothing is charged" may not be true, so it says we're still
 * checking instead; leaving stays possible. Same rule as the app's `cancelCopy`.
 */
export function freeLeaveLine(
  p: Pick<Schemas['CancelPreviewDto'], 'paymentChecking'> | null,
): 'pay.cancelFree' | 'pay.cancelChecking' {
  return p?.paymentChecking ? 'pay.cancelChecking' : 'pay.cancelFree';
}

/**
 * The sheet's preview after `leave_changed`: the new figures, and the "still checking" flag of
 * the preview it replaces (the 409 does not carry it). Same rule as the app's.
 */
export function withLeaveChanged(
  old: Pick<Schemas['CancelPreviewDto'], 'paymentChecking'> | undefined,
  changed: Schemas['LeaveChangedDto'],
): Schemas['CancelPreviewDto'] {
  return {
    paidCents: changed.paidCents,
    refundCents: changed.refundCents,
    ifRefilledCents: changed.ifRefilledCents,
    waitsForRefill: changed.waitsForRefill,
    waitEndsAt: changed.waitEndsAt ?? null,
    paymentChecking: old?.paymentChecking ?? false,
  };
}

/**
 * The API's 404 `not_participating` on a leave: the person is no longer in the event, most
 * likely because an earlier press went through and its answer was lost. That is the outcome
 * they asked for, so the page is read again as after a leave, not shown "You're not in this
 * event" over a sheet that still says they are. Same rule as the app's.
 */
export function alreadyLeft(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === 'not_participating';
}

/**
 * The money line on the host's cancel sheet. Only the refunds are checked when the cancel goes
 * through (`cancel_changed`), so the line names no count of holds, which can change meanwhile.
 * On a confirmed event a charge can still be on its way, and a cancel stops it or refunds it in
 * full, so "nobody has been charged" is said only while the event is open. Same rule as the app.
 */
export function cancelImpactLine(
  impact: Pick<Schemas['CancelImpactDto'], 'refunded' | 'refundCents'>,
  eventStatus: string,
):
  | { key: 'pay.cancelImpact'; refunded: number; refundCents: number }
  | { key: 'pay.cancelImpactNone' | 'pay.cancelImpactNoneConfirmed' } {
  if (impact.refunded > 0) {
    return { key: 'pay.cancelImpact', refunded: impact.refunded, refundCents: impact.refundCents };
  }
  return { key: eventStatus === 'open' ? 'pay.cancelImpactNone' : 'pay.cancelImpactNoneConfirmed' };
}

/**
 * The refunds the host's cancel sheet showed, from its hidden fields, as the cancel request's
 * expectation. Null when the sheet showed none (a free event, a draft, a co-host).
 */
export function shownImpact(formData: FormData) {
  const read = (name: string) => {
    const raw = formData.get(name);
    const n = typeof raw === 'string' && raw !== '' ? Number(raw) : NaN;
    return Number.isInteger(n) && n >= 0 ? n : null;
  };
  const refunded = read('expectedRefunded');
  const refundCents = read('expectedRefundCents');
  return refunded === null || refundCents === null
    ? null
    : { expectedRefunded: refunded, expectedRefundCents: refundCents };
}

/** The API's 409 `cancel_changed` on the host's cancel: the refunds cancelling gives now. */
export function cancelChanged(error: unknown): Schemas['CancelImpactDto'] | null {
  const e = error as Partial<Schemas['CancelChangedDto']> | undefined;
  return e?.code === 'cancel_changed' &&
    typeof e.refunded === 'number' &&
    typeof e.refundCents === 'number' &&
    typeof e.released === 'number'
    ? { refunded: e.refunded, refundCents: e.refundCents, released: e.released }
    : null;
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
 * over, or there is no money to say anything about. `chargedCents` is the amount charged, or
 * null when the person was not charged or the API sent no amount: then no amount is printed.
 */
export function afterEventLines(
  mine: Pick<
    Mine,
    'status' | 'paymentState' | 'refundPendingCents' | 'refundedCents' | 'amountCents'
  >,
  eventStatus: string,
): { chargedCents: number | null; notCharged: boolean } | null {
  if (!isOverStatus(eventStatus) || mine.status !== 'none') return null;
  const state = mine.paymentState ?? '';
  const chargedCents =
    CHARGED_STATES.includes(state) && typeof mine.amountCents === 'number'
      ? mine.amountCents
      : null;
  const notCharged = NOT_CHARGED_STATES.includes(state);
  const lines = refundLines(mine, eventStatus);
  return chargedCents !== null || notCharged || lines.refund || lines.refunded
    ? { chargedCents, notCharged }
    : null;
}

/**
 * The sentence about money when nothing was taken: on an event that is not happening (`off`), once
 * it is over unpaid (`over`), or for a spot given up or an event the host cancelled (`history`).
 * While the payment is being checked (`paymentChecking`) nobody knows yet, so it says we're still
 * checking instead. "Your hold was released" is only said when there was one (`holdOutcome`). Null
 * when there is nothing to say. Same rule as the app's.
 */
export function unpaidLine(
  mine: Pick<Mine, 'paymentChecking' | 'paymentState'> &
    Partial<Pick<Mine, 'holdOutcome' | 'chargedCents' | 'refundedCents' | 'refundPendingCents'>>,
  where: 'off' | 'over' | 'history',
):
  | 'pay.notHappening'
  | 'pay.notHappeningReleased'
  | 'pay.notHappeningChecking'
  | 'pay.checking'
  | 'pay.state_notCharged_over'
  | 'pay.state_released'
  | 'pay.state_declined'
  | 'pay.state_nothingCharged'
  | 'pay.state_capture_failed'
  | null {
  if (where === 'off') {
    if (mine.paymentChecking) return 'pay.notHappeningChecking';
    return mine.paymentState === 'released' && mine.holdOutcome === 'placed'
      ? 'pay.notHappeningReleased'
      : 'pay.notHappening';
  }
  if (where === 'over') return mine.paymentChecking ? 'pay.checking' : 'pay.state_notCharged_over';
  if (mine.paymentState !== 'released' && mine.paymentState !== 'capture_failed') return null;
  if (mine.paymentChecking) return 'pay.checking';
  if (mine.paymentState === 'capture_failed') return 'pay.state_capture_failed';
  if (mine.holdOutcome === 'placed') return 'pay.state_released';
  if (mine.holdOutcome === 'declined') return 'pay.state_declined';
  if (mine.holdOutcome === 'open') return 'pay.checking';
  // Charged for an earlier spot on this event: only the last payment took nothing.
  const paidBefore =
    (mine.chargedCents ?? 0) + (mine.refundedCents ?? 0) + (mine.refundPendingCents ?? 0) > 0;
  return paidBefore ? 'pay.state_notCharged_over' : 'pay.state_nothingCharged';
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
