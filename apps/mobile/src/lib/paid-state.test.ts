import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import {
  cancelCopy,
  canGiveUp,
  cardMode,
  feePaidEarlier,
  goingLine,
  joinAmountCents,
  historyLines,
  paidKind,
  paidSpotsMode,
  refundLines,
  stripeKey,
} from './paid-state';

type Mine = Schemas['MyPaymentDto'];

function mine(overrides: Partial<Mine> = {}): Mine {
  return {
    status: 'none',
    chargedCents: 0,
    refundedCents: 0,
    refundPendingCents: 0,
    ...overrides,
  } as Mine;
}

const price = { allInCents: 1500, priceCents: 1300, serviceFeeCents: 200 } as never;

describe('card entry mode', () => {
  it('uses Stripe only when the app has a valid publishable key', () => {
    expect(stripeKey('pk_test_abc123')).toBe('pk_test_abc123');
    expect(stripeKey(' pk_live_Z9 ')).toBe('pk_live_Z9');
    expect(stripeKey('sk_test_abc')).toBeUndefined();
    expect(stripeKey('')).toBeUndefined();
    expect(stripeKey(undefined)).toBeUndefined();
  });

  it('says payments are off rather than falling back to test cards', () => {
    expect(cardMode({ enabled: true, provider: 'stripe' }, 'pk_test_x')).toEqual({
      kind: 'stripe',
      publishableKey: 'pk_test_x',
    });
    expect(cardMode({ enabled: true, provider: 'stripe' })).toEqual({ kind: 'off' });
    expect(cardMode({ enabled: true, provider: 'fake' })).toEqual({ kind: 'fake' });
    expect(cardMode({ enabled: true, provider: 'none' }, 'pk_test_x')).toEqual({ kind: 'off' });
    expect(cardMode({ enabled: false, provider: 'fake' })).toEqual({ kind: 'off' });
  });
});

describe('paidKind', () => {
  const base = { eventStatus: 'open', joinable: true };

  it('follows the person through the commit, fix and verify states', () => {
    expect(paidKind({ ...base, mine: mine() })).toBe('commit');
    expect(
      paidKind({ ...base, mine: mine({ status: 'cancelled', paymentState: 'released' }) }),
    ).toBe('commit');
    expect(paidKind({ ...base, mine: mine({ status: 'going', paymentState: 'held' }) })).toBe(
      'going',
    );
    expect(
      paidKind({ ...base, mine: mine({ status: 'going', paymentState: 'hold_failed' }) }),
    ).toBe('holdFailed');
    expect(
      paidKind({
        ...base,
        mine: mine({ status: 'going', action: { paymentId: 'p', clientSecret: 's' } }),
      }),
    ).toBe('verify');
  });

  it('tells a waitlist offer from a place in line', () => {
    expect(paidKind({ ...base, mine: mine({ status: 'waitlisted' }) })).toBe('waitlisted');
    expect(
      paidKind({
        ...base,
        mine: mine({ status: 'waitlisted', offerExpiresAt: '2026-10-07T20:00:00Z' }),
      }),
    ).toBe('offer');
  });

  it('shows only history once the event is closed, and not-happening before anything else', () => {
    expect(paidKind({ eventStatus: 'completed', joinable: false, mine: mine() })).toBe('history');
    expect(
      paidKind({ eventStatus: 'not_happening', joinable: false, mine: mine({ status: 'going' }) }),
    ).toBe('notHappening');
  });
});

describe('money lines', () => {
  it('names where the money is', () => {
    expect(goingLine(mine({ paymentState: 'held' }))).toBe('held');
    expect(goingLine(mine({ paymentState: 'hold_pending' }))).toBe('hold_pending');
    expect(goingLine(mine({ paymentState: 'captured' }))).toBe('captured');
    expect(goingLine(mine({ paymentState: 'partially_refunded' }))).toBe('captured');
    expect(goingLine(mine())).toBe('committed');
  });

  it('separates a refund on its way from one waiting on the waitlist', () => {
    expect(refundLines(mine({ refundPendingCents: 500, paymentState: 'refund_pending' }))).toEqual({
      refund: 'pending',
      refunded: false,
    });
    expect(refundLines(mine({ refundPendingCents: 500, paymentState: 'captured' })).refund).toBe(
      'waiting',
    );
    expect(refundLines(mine({ refundedCents: 500 }))).toEqual({ refund: null, refunded: true });
  });

  it('reports history only for someone who gave the spot up', () => {
    expect(historyLines(mine({ status: 'cancelled', paymentState: 'released' })).released).toBe(
      true,
    );
    expect(
      historyLines(mine({ status: 'cancelled', paymentState: 'capture_failed' })).captureFailed,
    ).toBe(true);
    expect(historyLines(mine({ status: 'going', paymentState: 'released' })).released).toBe(false);
  });

  it('offers to give up a spot only while that can still happen', () => {
    expect(canGiveUp({ eventStatus: 'open', joinable: true })).toBe(true);
    expect(canGiveUp({ eventStatus: 'confirmed', joinable: false })).toBe(true);
    expect(canGiveUp({ eventStatus: 'completed', joinable: false })).toBe(false);
  });
});

describe('cancelCopy', () => {
  const preview = {
    paidCents: 1500,
    refundCents: 1300,
    ifRefilledCents: 1500,
    waitsForRefill: false,
  };

  it('is free before anything was charged, or when there is no preview', () => {
    expect(cancelCopy(null)).toEqual({ kind: 'free' });
    expect(cancelCopy({ ...preview, paidCents: 0, refundCents: 0 })).toEqual({ kind: 'free' });
  });

  it('says what the policy gives back, and the refill bonus only with a deadline', () => {
    expect(cancelCopy(preview)).toEqual({ kind: 'refund', refill: false });
    expect(cancelCopy({ ...preview, refundCents: 0 })).toEqual({ kind: 'noRefund', refill: false });
    expect(
      cancelCopy({ ...preview, waitsForRefill: true, waitEndsAt: '2026-10-07T20:00:00Z' }),
    ).toEqual({ kind: 'refund', refill: true });
    expect(cancelCopy({ ...preview, waitsForRefill: true })).toEqual({
      kind: 'refund',
      refill: false,
    });
  });
});

describe('paidSpotsMode', () => {
  const spots = { taken: 3, min: 5, max: 10 };

  it('says how many are needed only before the minimum is met', () => {
    expect(paidSpotsMode({ status: 'open', price, spots })).toBe('threshold');
    expect(paidSpotsMode({ status: 'open', price, spots: { ...spots, taken: 5 } })).toBe('free');
  });

  it('says it is happening only when the API confirmed the event', () => {
    expect(paidSpotsMode({ status: 'confirmed', price, spots: { ...spots, taken: 5 } })).toBe(
      'threshold',
    );
  });

  it('does not say more are needed on a confirmed event that dropped below the minimum', () => {
    expect(paidSpotsMode({ status: 'confirmed', price, spots })).toBe('free');
  });

  it('leaves free events alone', () => {
    expect(paidSpotsMode({ status: 'open', price: null, spots })).toBe('free');
  });
});

describe('what joining charges', () => {
  const p = { allInCents: 1500 };

  it('first join: the all-in price the API says joining costs', () => {
    const m = mine({ joinPriceCents: 1500 });
    expect(joinAmountCents(m, p)).toBe(1500);
    expect(feePaidEarlier(m, p)).toBe(false);
  });

  it('rejoin after paying the fee: the host price alone, with the fee-paid wording', () => {
    const m = mine({ status: 'cancelled', joinPriceCents: 1300 });
    expect(joinAmountCents(m, p)).toBe(1300);
    expect(feePaidEarlier(m, p)).toBe(true);
  });

  it('already going: the price frozen at commit, not the current join price', () => {
    expect(
      joinAmountCents(mine({ status: 'going', amountCents: 1500, joinPriceCents: 1300 }), p),
    ).toBe(1500);
    expect(joinAmountCents(mine({ status: 'going', joinPriceCents: 1300 }), p)).toBe(1300);
  });

  it('falls back to the all-in price when the field is absent', () => {
    expect(joinAmountCents(mine(), p)).toBe(1500);
    expect(feePaidEarlier(mine(), p)).toBe(false);
  });
});
