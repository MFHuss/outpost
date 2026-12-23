import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import {
  afterEventLines,
  afterLeave,
  alreadyLeft,
  cancelCopy,
  canGiveUp,
  cardMode,
  chosenCard,
  commitView,
  feePaidEarlier,
  chargedLine,
  goingLine,
  joinAmountCents,
  historyLines,
  goNoGoNote,
  onboardingRequired,
  paidKind,
  paidSpotsMode,
  previewState,
  refundLines,
  changedNotice,
  joinChanged,
  cancelChanged,
  expectedLeave,
  leaveChanged,
  stripeKey,
  chargeLine,
  unpaidLine,
  webEventUrl,
  withLeaveChanged,
} from './paid-state';

describe('the leave sheet and the host cancel send what they showed (D001, as the web)', () => {
  it('sends all three leave figures from the preview on screen', () => {
    const shown = {
      paidCents: 0,
      refundCents: 0,
      ifRefilledCents: 0,
      waitsForRefill: false,
      waitEndsAt: null,
    };
    expect(expectedLeave(shown)).toEqual({
      expectedPaidCents: 0,
      expectedRefundCents: 0,
      expectedIfRefilledCents: 0,
    });
  });

  it('reads leave_changed as the new sheet, and nothing else', () => {
    const now = {
      paidCents: 1650,
      refundCents: 0,
      ifRefilledCents: 1500,
      waitsForRefill: true,
      waitEndsAt: '2026-12-17T02:00:00.000Z',
    };
    expect(leaveChanged({ code: 'leave_changed', ...now })).toEqual({
      code: 'leave_changed',
      ...now,
    });
    expect(leaveChanged({ code: 'payment_in_progress' })).toBeNull();
    expect(leaveChanged({ code: 'leave_changed', paidCents: 1650 })).toBeNull();
    expect(leaveChanged(undefined)).toBeNull();
  });

  it('reads cancel_changed as the new impact, and nothing else', () => {
    const impact = { refunded: 20, refundCents: 33_000, released: 0 };
    expect(cancelChanged({ code: 'cancel_changed', ...impact })).toEqual(impact);
    expect(cancelChanged({ code: 'cancel_changed', refunded: 20 })).toBeNull();
    expect(cancelChanged({ code: 'join_changed', waitlist: false, amountCents: 1 })).toBeNull();
  });
});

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

  it('after a host cancel shows the money only, whatever the spot said before', () => {
    for (const status of ['going', 'waitlisted', 'cancelled', 'none'] as const) {
      expect(
        paidKind({
          eventStatus: 'cancelled_by_host',
          joinable: false,
          mine: mine({ status, paymentState: 'refund_pending', offerExpiresAt: null }),
        }),
      ).toBe('cancelled');
    }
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

  it('promises nothing about a charge while a payment is being checked', () => {
    for (const paymentState of ['committed', 'hold_pending'] as const) {
      expect(goingLine(mine({ paymentState, paymentChecking: true }))).toBe('checking');
    }
    // The hold there is now is known: said, with the earlier payment being checked.
    expect(goingLine(mine({ paymentState: 'held', paymentChecking: true }))).toBe('held_checking');
    expect(chargeLine({ checking: true })).toBeNull();
    expect(chargeLine({ checking: false })).toBe('pay.noChargeUnless');
    expect(chargeLine({ chargesNow: true, checking: true })).toBe('pay.chargedNow');
    // A charge that is known is still said.
    expect(goingLine(mine({ paymentState: 'captured', paymentChecking: true }))).toBe('captured');
  });

  it('says a hold was released only when there was one', () => {
    const line = (extra: Partial<Mine>, where: 'off' | 'history' = 'history') =>
      unpaidLine(mine({ status: 'going', paymentState: 'released', ...extra }), where);
    expect(line({ holdOutcome: 'placed' })).toBe('pay.state_released');
    expect(line({ holdOutcome: 'declined' })).toBe('pay.state_declined');
    expect(line({ holdOutcome: 'open' })).toBe('pay.checking');
    expect(line({ holdOutcome: 'none' })).toBe('pay.state_nothingCharged');
    // Charged for an earlier spot: "nothing was charged" would be false.
    expect(line({ holdOutcome: 'none', chargedCents: 150 })).toBe('pay.state_notCharged_over');
    expect(line({ holdOutcome: 'placed' }, 'off')).toBe('pay.notHappeningReleased');
    expect(line({ holdOutcome: 'declined' }, 'off')).toBe('pay.notHappening');
    expect(line({ holdOutcome: 'placed', paymentChecking: true }, 'off')).toBe(
      'pay.notHappeningChecking',
    );
    // Charged: the refund lines say it, not this.
    expect(line({ paymentState: 'refunded', refundedCents: 1500 })).toBeNull();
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

  it('on a host cancel a pending refund is always on its way', () => {
    for (const paymentState of ['captured', 'held', 'released', 'refund_pending'] as const) {
      for (const refundedCents of [0, 500]) {
        const m = mine({ refundPendingCents: 500, refundedCents, paymentState });
        expect(refundLines(m, 'cancelled_by_host').refund).toBe('pending');
      }
    }
    const left = mine({ refundPendingCents: 500, paymentState: 'captured' });
    expect(refundLines(left, 'confirmed').refund).toBe('waiting');
    expect(refundLines(mine({ paymentState: 'captured' }), 'cancelled_by_host').refund).toBeNull();
  });

  it('stops saying it is happening once the event is over', () => {
    for (const s of ['open', 'confirmed', 'not_happening', 'cancelled_by_host']) {
      expect(chargedLine(s)).toBe('pay.state_captured');
    }
    expect(chargedLine('completed')).toBe('pay.state_captured_over');
    expect(chargedLine('paid_out')).toBe('pay.state_captured_over');
  });

  it('after the event, says what happened to the money for every state', () => {
    const over = (paymentState: Mine['paymentState'], extra: Partial<Mine> = {}) =>
      afterEventLines(mine({ paymentState, amountCents: 1650, ...extra }), 'completed');
    for (const s of ['captured', 'refund_pending', 'partially_refunded', 'refunded'] as const) {
      expect(over(s)).toMatchObject({ chargedCents: 1650, notCharged: false });
    }
    for (const s of ['capture_failed', 'hold_failed', 'released'] as const) {
      expect(over(s)).toEqual({
        chargedCents: null,
        notCharged: true,
        notChargedLine: 'pay.state_notCharged_over',
      });
      // Being checked again: "not charged" may not be true yet (same rule as the web).
      expect(over(s, { paymentChecking: true })?.notChargedLine).toBe('pay.checking');
    }
    // Still open or never held: nothing true to say about a charge.
    for (const s of ['committed', 'hold_pending', 'held', null] as const) {
      expect(over(s)).toBeNull();
    }
    expect(
      afterEventLines(mine({ paymentState: 'captured', amountCents: 1650 }), 'paid_out'),
    ).not.toBeNull();
  });

  it('after the event, never prints an amount the API did not send', () => {
    expect(
      afterEventLines(mine({ paymentState: 'captured', amountCents: null }), 'completed'),
    ).toBeNull();
    expect(
      afterEventLines(
        mine({ paymentState: 'refunded', amountCents: null, refundedCents: 1650 }),
        'completed',
      ),
    ).toMatchObject({ chargedCents: null, notCharged: false });
  });

  it('says nothing after-the-event while it is on, or for a spot still in play', () => {
    const m = mine({ paymentState: 'captured', amountCents: 1650 });
    for (const s of ['open', 'confirmed', 'cancelled_by_host', 'not_happening']) {
      expect(afterEventLines(m, s)).toBeNull();
    }
    expect(afterEventLines({ ...m, status: 'going' }, 'completed')).toBeNull();
    // A finished event reaches the panel as `history`, which now has these lines to show.
    expect(paidKind({ eventStatus: 'completed', joinable: false, mine: m })).toBe('history');
  });

  it('reports history only for someone who gave the spot up', () => {
    const unpaid = (extra: Partial<Mine>) => historyLines(mine(extra)).unpaid;
    expect(unpaid({ status: 'cancelled', paymentState: 'released', holdOutcome: 'placed' })).toBe(
      'pay.state_released',
    );
    expect(unpaid({ status: 'cancelled', paymentState: 'capture_failed' })).toBe(
      'pay.state_capture_failed',
    );
    expect(unpaid({ status: 'going', paymentState: 'released' })).toBeNull();
  });

  it('says "still checking", never "nothing was charged", while the payment is being checked', () => {
    for (const paymentState of ['released', 'capture_failed'] as const) {
      const checking = historyLines(
        mine({ status: 'cancelled', paymentState, paymentChecking: true }),
      );
      expect(checking.unpaid).toBe('pay.checking');
      const known = historyLines(
        mine({ status: 'cancelled', paymentState, paymentChecking: false }),
      );
      expect(known.unpaid).not.toBe('pay.checking');
    }
    expect(
      historyLines(mine({ status: 'cancelled', paymentState: 'refunded', paymentChecking: true }))
        .unpaid,
    ).toBeNull();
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
    paymentChecking: false,
  };

  it('is free before anything was charged, or when there is no preview', () => {
    expect(cancelCopy(null)).toEqual({ kind: 'free' });
    expect(cancelCopy({ ...preview, paidCents: 0, refundCents: 0 })).toEqual({ kind: 'free' });
  });

  it('says "still checking", not "nothing is charged", while a payment is checked again', () => {
    const free = { ...preview, paidCents: 0, refundCents: 0, paymentChecking: true };
    expect(cancelCopy(free)).toEqual({ kind: 'checking' });
    // A leave_changed answer keeps the flag of the preview it replaces.
    const changed = {
      code: 'leave_changed' as const,
      paidCents: 0,
      refundCents: 0,
      ifRefilledCents: 0,
      waitsForRefill: false,
      waitEndsAt: null,
    };
    expect(cancelCopy(withLeaveChanged(free, changed))).toEqual({ kind: 'checking' });
    expect(withLeaveChanged(undefined, changed)).not.toHaveProperty('code');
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
  const spots = { taken: 3, min: 5, max: 10, open: 7 };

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

describe('a waitlist offer', () => {
  const offer = mine({
    status: 'waitlisted',
    offerExpiresAt: '2026-10-08T20:00:00-06:00',
    joinPriceCents: 1300,
  });

  it('is the offer view, charging what joining charges now (not the frozen or all-in price)', () => {
    expect(paidKind({ eventStatus: 'confirmed', joinable: true, mine: offer })).toBe('offer');
    expect(joinAmountCents(offer, { allInCents: 1500 })).toBe(1300);
  });

  it('on a confirmed event says the card is charged when the spot is taken', () => {
    const v = commitView({
      eventStatus: 'confirmed',
      mine: offer,
      price: { allInCents: 1500 },
      // The offered spot is this person's own, so it is open to them.
      spots: { open: 1 },
    });
    expect(v).toMatchObject({ amountCents: 1300, chargesNow: true, feePaid: true });
  });
});

describe('commitView', () => {
  const base = { mine: mine({ joinPriceCents: 1500 }), price: { allInCents: 1500 } };

  it('a confirmed event charges now; an open one does not', () => {
    const spots = { open: 5 };
    expect(commitView({ ...base, eventStatus: 'confirmed', spots }).chargesNow).toBe(true);
    expect(commitView({ ...base, eventStatus: 'open', spots }).chargesNow).toBe(false);
  });

  it('a full event waitlists; a spot opening turns the button back into a commit', () => {
    const args = { ...base, eventStatus: 'confirmed' };
    // `open` is 0 when every spot is taken or offered to someone on the waitlist.
    expect(commitView({ ...args, spots: { open: 0 } }).waitlist).toBe(true);
    expect(commitView({ ...args, spots: { open: 1 } }).waitlist).toBe(false);
  });
});

describe('join_changed', () => {
  it('reads only a well-formed refusal', () => {
    expect(joinChanged({ code: 'join_changed', waitlist: true, amountCents: 1650 })).toEqual({
      waitlist: true,
      amountCents: 1650,
    });
    expect(joinChanged({ code: 'event_full' })).toBeNull();
    expect(joinChanged({ code: 'join_changed' })).toBeNull();
    expect(joinChanged(undefined)).toBeNull();
  });

  it('says what changed, the same way as the web', () => {
    const shownWaitlist = { waitlist: true, amountCents: 1650 };
    const shownPay = { waitlist: false, amountCents: 1650 };
    expect(changedNotice(shownWaitlist, { waitlist: false, amountCents: 1650 }).key).toBe(
      'pay.spotOpened',
    );
    expect(changedNotice(shownPay, { waitlist: true, amountCents: 1650 }).key).toBe(
      'pay.spotTaken',
    );
    expect(changedNotice(shownPay, { waitlist: false, amountCents: 1500 })).toEqual({
      key: 'pay.amountChanged',
      amountCents: 1500,
    });
  });
});

describe('the panel sends an unfinished onboarding to onboarding', () => {
  it('checks the refusal and returns to the event, not an error with a useless retry', () => {
    const source = readFileSync(new URL('../components/paid-panel.tsx', import.meta.url), 'utf8');
    expect(source).toContain('onboardingRequired(mineQuery.error, cardsQuery.error)');
    expect(source).toContain('setPendingPath(returnPath)');
  });
});

describe('the panel uses the amount helper', () => {
  const panel = readFileSync(new URL('../components/paid-panel.tsx', import.meta.url), 'utf8');
  const state = readFileSync(new URL('./paid-state.ts', import.meta.url), 'utf8');

  it('takes the amount from commitView, which takes it from joinAmountCents', () => {
    expect(panel).toMatch(/commitView\(/);
    expect(state).toMatch(/amountCents: joinAmountCents\(/);
  });

  it('never reads the amount fields off the API object itself', () => {
    expect(panel).not.toMatch(/mine\.(amountCents|joinPriceCents)/);
  });
});

describe('chosenCard', () => {
  const cards = [{ id: 'a' }, { id: 'b', isDefault: true }];

  it('falls back to the default, or to none, when the last card was removed', () => {
    expect(chosenCard(cards, undefined, 'removed')).toBe('b');
    expect(chosenCard(cards, 'removed', 'removed')).toBe('b');
    expect(chosenCard([], undefined, 'removed')).toBeUndefined();
  });

  it('keeps the last card used while it is still in the list, and a fresh pick over it', () => {
    expect(chosenCard(cards, undefined, 'a')).toBe('a');
    expect(chosenCard(cards, 'b', 'a')).toBe('b');
  });
});

describe('previewState', () => {
  const at = (over: object) => ({
    openedAt: 1000,
    dataUpdatedAt: 500,
    isFetching: false,
    isError: false,
    ...over,
  });

  it('cached data from before the open is not ready, even when a cancelled fetch ended quietly', () => {
    expect(previewState(at({}))).toBe('loading');
    expect(previewState(at({ isFetching: true }))).toBe('loading');
  });

  it('is ready once data newer than the open arrives, and failed after a failed fetch', () => {
    expect(previewState(at({ dataUpdatedAt: 1200 }))).toBe('ready');
    expect(previewState(at({ isError: true }))).toBe('failed');
    expect(previewState(at({ isError: true, isFetching: true }))).toBe('loading');
  });

  it('after a refused leave (payment_in_progress) the old figures no longer enable Confirm', () => {
    // The sheet was ready with figures read at 1200; the leave is refused at 5000.
    const refused = afterLeave('refused', 5000);
    expect(refused).toEqual({ reopenedAt: 5000, changed: false });
    const openedAt = refused.reopenedAt ?? 1000;
    expect(previewState(at({ openedAt, dataUpdatedAt: 1200 }))).toBe('loading');
    expect(previewState(at({ openedAt, dataUpdatedAt: 5100 }))).toBe('ready');
    // leave_changed brings the figures with it: nothing to wait for, and a line says so.
    expect(afterLeave('changed', 5000)).toEqual({ reopenedAt: null, changed: true });
    expect(afterLeave('done', 5000)).toEqual({ reopenedAt: null, changed: false });
  });
});

describe('alreadyLeft', () => {
  it('reads a leave answered not_participating as already done, and nothing else', () => {
    expect(alreadyLeft({ code: 'not_participating' })).toBe(true);
    expect(alreadyLeft({ code: 'payment_in_progress' })).toBe(false);
    expect(alreadyLeft(undefined)).toBe(false);
  });
});

describe('webEventUrl', () => {
  const event = { slug: 'pickup-soccer', visibility: 'public', inviteLinkToken: null } as never;

  it('opens the event page on the https web origin', () => {
    expect(webEventUrl('https://outpost.example/', event)).toBe(
      'https://outpost.example/e/pickup-soccer',
    );
  });

  it('gives no link for a local http origin', () => {
    expect(webEventUrl('http://localhost:3000', event)).toBeNull();
  });
});

describe('onboardingRequired', () => {
  it('is true for the API refusal of someone who has not finished onboarding', () => {
    expect(onboardingRequired(null, { code: 'onboarding_required' })).toBe(true);
  });
  it('is false for other errors and for none', () => {
    expect(onboardingRequired()).toBe(false);
    expect(onboardingRequired(null, undefined, new Error('x'), { code: 'forbidden' })).toBe(false);
  });
});

describe('goNoGoNote', () => {
  const when = '2026-12-15T01:30:00Z';
  it('keeps the decision time while the event is open, and only then', () => {
    expect(goNoGoNote('open', { goNoGoAt: when }, 4)).toEqual({ min: 4, when });
    expect(goNoGoNote('confirmed', { goNoGoAt: when }, 4)).toBeNull();
    expect(goNoGoNote('cancelled_by_host', { goNoGoAt: when }, 4)).toBeNull();
    expect(goNoGoNote('open', { goNoGoAt: null }, 4)).toBeNull();
  });
});
