// What the paid-event panel shows, derived from what the API returned. Pure, so
// the rules are unit-tested (the native Stripe module is never imported here).
// Mirrors apps/web's paid-panel.tsx, screens 4.2 and 4.6 to 4.9.
import type { Schemas } from '@outpost/api-client';
import { eventShareUrl } from './event-state';
import { safeExternalUrl } from './safe-url';

type Mine = Schemas['MyPaymentDto'];
export type Preview = Schemas['CancelPreviewDto'];
type Config = Schemas['PaymentsConfigDto'];
type Summary = Pick<Schemas['EventDetailDto'], 'status' | 'price' | 'spots'>;

/** The same shape the web accepts for the browser key. */
const PUBLISHABLE_KEY = /^pk_(test|live)_[A-Za-z0-9]+$/;

/** The publishable key from EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY, or undefined when unset or malformed. */
export function stripeKey(raw: string | undefined): string | undefined {
  const key = raw?.trim();
  return key && PUBLISHABLE_KEY.test(key) ? key : undefined;
}

export type CardMode =
  { kind: 'off' } | { kind: 'fake' } | { kind: 'stripe'; publishableKey: string };

/**
 * How a card gets entered. Stripe needs a key in the app's environment; without
 * one the app says payments are off rather than falling back to test cards.
 */
export function cardMode(config: Pick<Config, 'enabled' | 'provider'>, key?: string): CardMode {
  if (!config.enabled) return { kind: 'off' };
  if (config.provider === 'fake') return { kind: 'fake' };
  if (config.provider === 'stripe' && key) return { kind: 'stripe', publishableKey: key };
  return { kind: 'off' };
}

export type PaidKind =
  | 'notHappening'
  | 'cancelled'
  | 'verify'
  | 'holdFailed'
  | 'going'
  | 'offer'
  | 'waitlisted'
  | 'commit'
  | 'history';

/** Which view of the panel this person is in. */
export function paidKind(i: { eventStatus: string; joinable: boolean; mine: Mine }): PaidKind {
  const { mine } = i;
  if (i.eventStatus === 'not_happening') return 'notHappening';
  // The host called it off: only what happens to the money is still true. Whatever the person's
  // spot said before (going, waitlisted, held) is over.
  if (i.eventStatus === 'cancelled_by_host') return 'cancelled';
  if (mine.status === 'going') {
    if (mine.action) return 'verify';
    if (mine.paymentState === 'hold_failed') return 'holdFailed';
    return 'going';
  }
  if (mine.status === 'waitlisted') return mine.offerExpiresAt ? 'offer' : 'waitlisted';
  return i.joinable ? 'commit' : 'history';
}

/**
 * Which "you're in" line says where the money is. While a payment is being checked
 * (`paymentChecking`) "nothing is charged unless it happens" may not be true, so only what is
 * known is said: a charge, or the hold there is now beside an earlier payment being checked.
 */
export function goingLine(
  mine: Mine,
): 'captured' | 'checking' | 'held' | 'held_checking' | 'hold_pending' | 'committed' {
  const state = mine.paymentState ?? 'committed';
  if (['captured', 'refund_pending', 'partially_refunded', 'refunded'].includes(state)) {
    return 'captured';
  }
  if (state === 'held') return mine.paymentChecking ? 'held_checking' : 'held';
  if (mine.paymentChecking) return 'checking';
  if (state === 'hold_pending') return 'hold_pending';
  return 'committed';
}

/**
 * What the button charges (same rule as the web's commit sheet). Going: the price
 * frozen at commit. Otherwise what joining would charge now, which is the host's price
 * alone for someone who already paid the fee on an earlier try. Falls back to the
 * all-in price only if the API sent no `joinPriceCents`.
 */
export function joinAmountCents(
  mine: Pick<Mine, 'status' | 'amountCents'> & { joinPriceCents?: number | null },
  price: Pick<Schemas['PriceDto'], 'allInCents'>,
): number {
  return mine.status === 'going'
    ? (mine.amountCents ?? mine.joinPriceCents ?? price.allInCents)
    : (mine.joinPriceCents ?? price.allInCents);
}

/** True when joining again would not charge the Outpost fee a second time. */
export function feePaidEarlier(
  mine: { joinPriceCents?: number | null },
  price: Pick<Schemas['PriceDto'], 'allInCents'>,
): boolean {
  return mine.joinPriceCents != null && mine.joinPriceCents < price.allInCents;
}

/** Giving up a spot is offered while the event can still be joined, or after it confirmed. */
export function canGiveUp(i: { eventStatus: string; joinable: boolean }): boolean {
  return i.joinable || i.eventStatus === 'confirmed';
}

/**
 * The refund lines, shown to people who are in and to people who left. Once the host has
 * cancelled, a pending refund is always on its way: "if someone takes your spot" is never true.
 */
export function refundLines(
  mine: Pick<Mine, 'refundPendingCents' | 'refundedCents' | 'paymentState'>,
  eventStatus?: string,
): {
  refund: 'pending' | 'waiting' | null;
  refunded: boolean;
} {
  return {
    refund:
      mine.refundPendingCents > 0
        ? eventStatus === 'cancelled_by_host' ||
          (mine.refundedCents === 0 && mine.paymentState === 'refund_pending')
          ? 'pending'
          : 'waiting'
        : null,
    refunded: mine.refundedCents > 0,
  };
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

/**
 * The sentence about money when nothing was taken: on an event that is not happening (`off`), or
 * for a spot given up or an event the host cancelled (`history`). While the payment is being
 * checked (`paymentChecking`) nobody knows yet, so it says we're still checking instead. "Your
 * hold was released" is only said when there was one (`holdOutcome`). Null when there is nothing
 * to say. Same rule as the web's.
 */
export function unpaidLine(
  mine: Mine,
  where: 'off' | 'history',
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
  if (mine.paymentState !== 'released' && mine.paymentState !== 'capture_failed') return null;
  if (mine.paymentChecking) return 'pay.checking';
  if (mine.paymentState === 'capture_failed') return 'pay.state_capture_failed';
  if (mine.holdOutcome === 'placed') return 'pay.state_released';
  if (mine.holdOutcome === 'declined') return 'pay.state_declined';
  if (mine.holdOutcome === 'open') return 'pay.checking';
  // Charged for an earlier spot on this event: only the last payment took nothing.
  const paidBefore = mine.chargedCents + mine.refundedCents + mine.refundPendingCents > 0;
  return paidBefore ? 'pay.state_notCharged_over' : 'pay.state_nothingCharged';
}

/** What happened to the money, for someone who gave their spot up. */
export function historyLines(mine: Mine) {
  const cancelled = mine.status === 'cancelled' && !!mine.paymentState;
  return {
    unpaid: cancelled ? unpaidLine(mine, 'history') : null,
    ...(cancelled ? refundLines(mine) : { refund: null, refunded: false }),
  };
}

const CHARGED_STATES = ['captured', 'refund_pending', 'partially_refunded', 'refunded'];
const NOT_CHARGED_STATES = ['capture_failed', 'hold_failed', 'released'];

/**
 * What a person reads about their money once the event is over (the web's `afterEventLines`).
 * The API then reports their spot as `none`, but the payment fields are still true. Null when
 * the event is not over or there is nothing to say. `chargedCents` is null when they were not
 * charged or the API sent no amount: no amount is ever made up. While the payment is being
 * checked (`paymentChecking`) "not charged" may not be true: `notChargedLine` says we're still
 * checking instead (the web's `unpaidLine(mine, 'over')`).
 */
export function afterEventLines(
  mine: Pick<
    Mine,
    | 'status'
    | 'paymentState'
    | 'paymentChecking'
    | 'refundPendingCents'
    | 'refundedCents'
    | 'amountCents'
  >,
  eventStatus: string,
): {
  chargedCents: number | null;
  notCharged: boolean;
  notChargedLine: 'pay.checking' | 'pay.state_notCharged_over';
} | null {
  if ((eventStatus !== 'completed' && eventStatus !== 'paid_out') || mine.status !== 'none') {
    return null;
  }
  const state = mine.paymentState ?? '';
  const chargedCents =
    CHARGED_STATES.includes(state) && typeof mine.amountCents === 'number'
      ? mine.amountCents
      : null;
  const notCharged = NOT_CHARGED_STATES.includes(state);
  const lines = refundLines(mine, eventStatus);
  return chargedCents !== null || notCharged || lines.refund || lines.refunded
    ? {
        chargedCents,
        notCharged,
        notChargedLine: mine.paymentChecking ? 'pay.checking' : 'pay.state_notCharged_over',
      }
    : null;
}

/**
 * The leave sheet (4.9): what the policy gives back, from the API's preview. While a payment of
 * this person is being checked again (`paymentChecking`), "nothing is charged" may not be true,
 * so it says we're still checking instead (leaving stays possible). Same rule as the web's.
 */
export function cancelCopy(
  p: Preview | null,
): { kind: 'free' | 'checking' } | { kind: 'refund' | 'noRefund'; refill: boolean } {
  if (!p || p.paidCents === 0) return { kind: p?.paymentChecking ? 'checking' : 'free' };
  return {
    kind: p.refundCents > 0 ? 'refund' : 'noRefund',
    refill: p.waitsForRefill && !!p.waitEndsAt,
  };
}

/**
 * The spots bar's wording. "N more needed" is only said before the minimum is
 * met; "happening" only once the API has confirmed the event, because the
 * minimum is checked against holds that worked, not against who committed.
 */
export function paidSpotsMode(event: Summary): 'threshold' | 'free' {
  if (!event.price) return 'free';
  const met = event.spots.taken >= event.spots.min;
  // After go/no-go someone can give a spot up, leaving fewer than the minimum on a confirmed
  // event; the bar must not say more are needed then.
  if (event.status === 'confirmed') return met ? 'threshold' : 'free';
  return event.status === 'open' && !met ? 'threshold' : 'free';
}

/**
 * The card to pay with: the one picked just now, else the one used on the last try, else
 * the default, else the first. Only ever an id that is in `cards`, so a card that was
 * removed since the last attempt is never pre-chosen or submitted.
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
 * What the commit view says and what its button does. One place for the amount, whether the card
 * is charged straight away (the API has confirmed the event, so joining charges now and the
 * "no charge unless it happens" line would be false), and whether the button joins the waitlist.
 */
export function commitView(i: {
  eventStatus: string;
  mine: Pick<Mine, 'status' | 'amountCents'> & { joinPriceCents?: number | null };
  price: Pick<Schemas['PriceDto'], 'allInCents'>;
  /** `open` is the API's count of spots this viewer could take (offers to others held back). */
  spots: { open: number };
}): { amountCents: number; chargesNow: boolean; feePaid: boolean; waitlist: boolean } {
  const waitlist = i.spots.open === 0;
  return {
    amountCents: joinAmountCents(i.mine, i.price),
    // On a confirmed event the card is charged as soon as a spot is taken: now, or on the
    // waitlist when an offer is taken. Joining a full waitlist itself charges nothing.
    chargesNow: i.eventStatus === 'confirmed',
    feePaid: feePaidEarlier(i.mine, i.price),
    waitlist,
  };
}

/**
 * The price block's line about the charge. "No charge unless it happens" is not promised while an
 * earlier payment is being checked: nobody knows yet (same rule as the web's `promisesNoCharge`).
 */
export function chargeLine(i: {
  chargesNow?: boolean;
  waitlist?: boolean;
  checking?: boolean;
}): 'pay.waitlistChargeLater' | 'pay.chargedNow' | 'pay.noChargeUnless' | null {
  if (i.chargesNow) return i.waitlist ? 'pay.waitlistChargeLater' : 'pay.chargedNow';
  return i.checking ? null : 'pay.noChargeUnless';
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

/** Reads a `join_changed` refusal out of the API's error body; null for anything else. */
export function joinChanged(error: unknown): JoinChanged | null {
  const e = error as { code?: unknown; waitlist?: unknown; amountCents?: unknown } | undefined;
  return e?.code === 'join_changed' &&
    typeof e.waitlist === 'boolean' &&
    typeof e.amountCents === 'number'
    ? { waitlist: e.waitlist, amountCents: e.amountCents }
    : null;
}

/**
 * The line shown above the button after a refused join, before the person taps again. The
 * event has been read again by then, so the button already shows the new state or amount.
 * The same rule as the web's.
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
export type ShownLeave = Pick<Preview, 'paidCents' | 'refundCents' | 'ifRefilledCents'>;

/** The leave request's query: all three figures, so the API checks every one (as the web). */
export function expectedLeave(shown: ShownLeave) {
  return {
    expectedPaidCents: shown.paidCents,
    expectedRefundCents: shown.refundCents,
    expectedIfRefilledCents: shown.ifRefilledCents,
  };
}

/** The API's 409 `leave_changed`: nothing changed, and this is what leaving does now. */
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
 * The API's 404 `not_participating` on a leave: the person is no longer in the event, most
 * likely because an earlier press went through and its answer was lost. That is what they
 * asked for, so the event is read again as after a leave, not shown "You're not in this event"
 * over a sheet that still says they are. Same rule as the web's.
 */
export function alreadyLeft(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === 'not_participating';
}

/**
 * The leave sheet after "Give up my spot" answered. `changed`: the API's figures are on screen
 * now, with a line saying so. `refused` (a capture still on its way, a network error): the
 * figures on screen may no longer be what leaving does, so the sheet counts as opened again at
 * `now` and Confirm waits for a preview read after it (`previewState`). The web reads it again
 * the same way.
 */
export function afterLeave(
  outcome: 'done' | 'changed' | 'refused',
  now: number,
): { reopenedAt: number | null; changed: boolean } {
  return { reopenedAt: outcome === 'refused' ? now : null, changed: outcome === 'changed' };
}

/**
 * The sheet's preview after `leave_changed`: the new figures, and the "still checking" flag of
 * the preview it replaces (the 409 does not carry it). Same rule as the web's.
 */
export function withLeaveChanged(
  old: Pick<Preview, 'paymentChecking'> | undefined,
  changed: Schemas['LeaveChangedDto'],
): Preview {
  return {
    paidCents: changed.paidCents,
    refundCents: changed.refundCents,
    ifRefilledCents: changed.ifRefilledCents,
    waitsForRefill: changed.waitsForRefill,
    waitEndsAt: changed.waitEndsAt ?? null,
    paymentChecking: old?.paymentChecking ?? false,
  };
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
 * Is the refund preview on screen one fetched after the leave sheet opened? A fetch cancelled
 * by a newer one resolves early with no error, so "the promise resolved" is not enough: only
 * data stamped after the open counts.
 */
export function previewState(i: {
  openedAt: number;
  dataUpdatedAt: number;
  isFetching: boolean;
  isError: boolean;
}): 'loading' | 'ready' | 'failed' {
  if (i.dataUpdatedAt >= i.openedAt) return 'ready';
  if (i.isFetching) return 'loading';
  return i.isError ? 'failed' : 'loading';
}

/**
 * The event's page on the website, for finishing a card step this build cannot do. Same page
 * as the share link; null unless it is plain https (so never in a local dev build).
 */
export function webEventUrl(
  webUrl: string,
  event: Parameters<typeof eventShareUrl>[1],
  invite?: string,
): string | null {
  return safeExternalUrl(eventShareUrl(webUrl, event, invite));
}

/**
 * True when any of these request errors is the API's `onboarding_required`: the person is
 * signed in but has not finished onboarding, so a retry can never work. The panel sends them
 * to onboarding and back, as a free event's join does.
 */
export function onboardingRequired(...errors: unknown[]): boolean {
  return errors.some(
    (e) =>
      typeof e === 'object' &&
      e !== null &&
      (e as { code?: unknown }).code === 'onboarding_required',
  );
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
