// What the paid-event panel shows, derived from what the API returned. Pure, so
// the rules are unit-tested (the native Stripe module is never imported here).
// Mirrors apps/web's paid-panel.tsx, screens 4.2 and 4.6 to 4.9.
import type { Schemas } from '@outpost/api-client';

type Mine = Schemas['MyPaymentDto'];
type Preview = Schemas['CancelPreviewDto'];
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
  if (mine.status === 'going') {
    if (mine.action) return 'verify';
    if (mine.paymentState === 'hold_failed') return 'holdFailed';
    return 'going';
  }
  if (mine.status === 'waitlisted') return mine.offerExpiresAt ? 'offer' : 'waitlisted';
  return i.joinable ? 'commit' : 'history';
}

/** Which "you're in" line says where the money is. */
export function goingLine(mine: Mine): 'captured' | 'held' | 'hold_pending' | 'committed' {
  const state = mine.paymentState ?? 'committed';
  if (['captured', 'refund_pending', 'partially_refunded', 'refunded'].includes(state)) {
    return 'captured';
  }
  if (state === 'held') return 'held';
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

/** The refund lines, shown to people who are in and to people who left. */
export function refundLines(mine: Mine): {
  refund: 'pending' | 'waiting' | null;
  refunded: boolean;
} {
  return {
    refund:
      mine.refundPendingCents > 0
        ? mine.refundedCents === 0 && mine.paymentState === 'refund_pending'
          ? 'pending'
          : 'waiting'
        : null,
    refunded: mine.refundedCents > 0,
  };
}

/** What happened to the money, for someone who gave their spot up. */
export function historyLines(mine: Mine) {
  const cancelled = mine.status === 'cancelled' && !!mine.paymentState;
  return {
    released: cancelled && mine.paymentState === 'released',
    captureFailed: cancelled && mine.paymentState === 'capture_failed',
    ...(cancelled ? refundLines(mine) : { refund: null, refunded: false }),
  };
}

/** The leave sheet (4.9): what the policy gives back, from the API's preview. */
export function cancelCopy(
  p: Preview | null,
): { kind: 'free' } | { kind: 'refund' | 'noRefund'; refill: boolean } {
  if (!p || p.paidCents === 0) return { kind: 'free' };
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
