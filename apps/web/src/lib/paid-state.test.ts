import { describe, expect, it } from 'vitest';
import {
  afterEventLines,
  alreadyLeft,
  cancelImpactLine,
  cancelledLines,
  chargedLine,
  chosenCard,
  commitView,
  goNoGoNote,
  joinAmountCents,
  changedNotice,
  cancelChanged,
  expectedLeave,
  freeLeaveLine,
  leaveChanged,
  withLeaveChanged,
  refundLines,
  shownImpact,
  unpaidLine,
  withAdded,
} from './paid-state';

describe('a card added after a decline is the one chosen', () => {
  const declined = { id: 'declined', isDefault: true };
  const fresh = { id: 'fresh', isDefault: false };

  it('is listed and chosen before the page is read again', () => {
    // Without it the new card is not in the list yet, so the declined one would be tried again.
    expect(chosenCard([declined], 'fresh', 'declined')).toBe('declined');
    expect(chosenCard(withAdded([declined], [fresh]), 'fresh', 'declined')).toBe('fresh');
  });

  it('is listed once when the reloaded list has it too', () => {
    expect(withAdded([declined, fresh], [fresh])).toEqual([declined, fresh]);
  });
});

describe('the leave sheet and the host cancel send what they showed (D001)', () => {
  it('sends all three leave figures', () => {
    expect(expectedLeave({ paidCents: 1650, refundCents: 0, ifRefilledCents: 1500 })).toEqual({
      expectedPaidCents: 1650,
      expectedRefundCents: 0,
      expectedIfRefilledCents: 1500,
    });
  });

  it('reads leave_changed and cancel_changed, and nothing else', () => {
    const now = { paidCents: 1650, refundCents: 0, ifRefilledCents: 1500, waitsForRefill: true };
    expect(leaveChanged({ code: 'leave_changed', ...now })).toEqual({
      code: 'leave_changed',
      ...now,
      waitEndsAt: null,
    });
    expect(leaveChanged({ code: 'payment_in_progress' })).toBeNull();
    expect(leaveChanged({ code: 'leave_changed', paidCents: 1650 })).toBeNull();
    const impact = { refunded: 20, refundCents: 33_000, released: 0 };
    expect(cancelChanged({ code: 'cancel_changed', ...impact })).toEqual(impact);
    expect(cancelChanged({ code: 'event_not_cancellable' })).toBeNull();
  });

  it('reads the refunds the cancel sheet showed from its hidden fields', () => {
    const form = new FormData();
    expect(shownImpact(form)).toBeNull();
    form.set('expectedRefunded', '12');
    expect(shownImpact(form)).toBeNull();
    form.set('expectedRefundCents', '19800');
    expect(shownImpact(form)).toEqual({ expectedRefunded: 12, expectedRefundCents: 19_800 });
    form.set('expectedRefundCents', '-5');
    expect(shownImpact(form)).toBeNull();
  });

  it('the cancel line names no count of holds, and says nobody is charged only while open', () => {
    const none = { refunded: 0, refundCents: 0 };
    expect(cancelImpactLine(none, 'open').key).toBe('pay.cancelImpactNone');
    // Confirmed: a capture can still be on its way, so "nobody has been charged" may not hold.
    expect(cancelImpactLine(none, 'confirmed').key).toBe('pay.cancelImpactNoneConfirmed');
    expect(cancelImpactLine({ refunded: 2, refundCents: 3300 }, 'confirmed')).toEqual({
      key: 'pay.cancelImpact',
      refunded: 2,
      refundCents: 3300,
    });
  });

  it('the free leave line says "still checking" while a payment is checked again', () => {
    expect(freeLeaveLine(null)).toBe('pay.cancelFree');
    expect(freeLeaveLine({ paymentChecking: false })).toBe('pay.cancelFree');
    expect(freeLeaveLine({ paymentChecking: true })).toBe('pay.cancelChecking');
    // A leave_changed answer keeps the flag of the preview it replaces.
    const changed = {
      code: 'leave_changed' as const,
      paidCents: 0,
      refundCents: 0,
      ifRefilledCents: 0,
      waitsForRefill: false,
      waitEndsAt: null,
    };
    expect(freeLeaveLine(withLeaveChanged({ paymentChecking: true }, changed))).toBe(
      'pay.cancelChecking',
    );
    expect(withLeaveChanged(undefined, changed)).not.toHaveProperty('code');
  });

  it('a leave answered not_participating already happened', () => {
    expect(alreadyLeft({ code: 'not_participating' })).toBe(true);
    expect(alreadyLeft({ code: 'payment_in_progress' })).toBe(false);
    expect(alreadyLeft(undefined)).toBe(false);
  });
});

describe('unpaidLine', () => {
  type State = Parameters<typeof unpaidLine>[0]['paymentState'];
  const states: State[] = [
    null,
    'committed',
    'hold_pending',
    'held',
    'hold_failed',
    'captured',
    'released',
    'refund_pending',
    'refunded',
    'partially_refunded',
    'capture_failed',
  ];

  it('never says nothing was charged while the payment is being checked, in any state', () => {
    for (const paymentState of states) {
      for (const where of ['off', 'over', 'history'] as const) {
        const line = unpaidLine({ paymentState, paymentChecking: true }, where);
        expect(line ?? 'none').not.toMatch(
          /notCharged|released|capture_failed|^pay\.notHappening$/,
        );
      }
    }
  });

  it('says what is known otherwise', () => {
    const known = (paymentState: State, where: 'off' | 'over' | 'history') =>
      unpaidLine({ paymentState, paymentChecking: false }, where);
    expect(known('released', 'off')).toBe('pay.notHappening');
    expect(known('capture_failed', 'over')).toBe('pay.state_notCharged_over');
    expect(known('capture_failed', 'history')).toBe('pay.state_capture_failed');
    expect(known('refunded', 'history')).toBeNull();
    expect(unpaidLine({ paymentState: 'released', paymentChecking: true }, 'history')).toBe(
      'pay.checking',
    );
    expect(unpaidLine({ paymentState: null, paymentChecking: true }, 'off')).toBe(
      'pay.notHappeningChecking',
    );
  });

  it('says a hold was released only when there was one', () => {
    const released = { paymentState: 'released', paymentChecking: false } as const;
    const line = (holdOutcome?: 'placed' | 'declined' | 'open' | 'none', chargedCents = 0) =>
      unpaidLine({ ...released, holdOutcome, chargedCents }, 'history');
    expect(line('placed')).toBe('pay.state_released');
    expect(line('declined')).toBe('pay.state_declined');
    expect(line('open')).toBe('pay.checking');
    expect(line('none')).toBe('pay.state_nothingCharged');
    // Charged for an earlier spot: "nothing was charged" would be false.
    expect(line('none', 150)).toBe('pay.state_notCharged_over');
    expect(unpaidLine({ ...released, holdOutcome: 'placed' }, 'off')).toBe(
      'pay.notHappeningReleased',
    );
    expect(unpaidLine({ ...released, holdOutcome: 'declined' }, 'off')).toBe('pay.notHappening');
  });
});

const price = { allInCents: 1500 };
const open = { open: 5 };
// Full for this viewer: every spot is taken or offered to someone on the waitlist.
const full = { open: 0 };

describe('chosenCard', () => {
  const cards = [{ id: 'a' }, { id: 'b', isDefault: true }];

  it('prefers the pick, then the last card used, then the default', () => {
    expect(chosenCard(cards, 'a', 'b')).toBe('a');
    expect(chosenCard(cards, undefined, 'a')).toBe('a');
    expect(chosenCard(cards)).toBe('b');
  });

  it('never returns a card that is no longer in the list', () => {
    expect(chosenCard(cards, 'gone', 'also-gone')).toBe('b');
    expect(chosenCard([{ id: 'a' }], undefined, 'gone')).toBe('a');
    expect(chosenCard([], 'gone', 'gone')).toBeUndefined();
  });
});

describe('commitView', () => {
  const mine = { status: 'none' as const, joinPriceCents: 1500 };

  it('says "charged now" only for a confirmed event', () => {
    expect(commitView({ eventStatus: 'confirmed', mine, price, spots: open }).chargesNow).toBe(
      true,
    );
    expect(commitView({ eventStatus: 'open', mine, price, spots: open }).chargesNow).toBe(false);
  });

  it('shows the amount joining charges, with the fee kept on a rejoin', () => {
    const v = commitView({
      eventStatus: 'open',
      mine: { status: 'cancelled', joinPriceCents: 1300 },
      price,
      spots: open,
    });
    expect(v).toMatchObject({ amountCents: 1300, feePaid: true });
    expect(joinAmountCents({ status: 'going', amountCents: 1500, joinPriceCents: 1300 })).toBe(
      1500,
    );
  });

  it('a full event waitlists instead of charging; an open one commits', () => {
    expect(commitView({ eventStatus: 'confirmed', mine, price, spots: full }).waitlist).toBe(true);
    expect(commitView({ eventStatus: 'confirmed', mine, price, spots: open }).waitlist).toBe(false);
  });
});

describe('changedNotice', () => {
  it('says a spot opened when the waitlist button met a free spot', () => {
    expect(changedNotice({ waitlist: true, amountCents: 1500 }, full1500(false))).toEqual({
      key: 'pay.spotOpened',
    });
  });

  it('says the spot was taken when the pay button met a full event', () => {
    expect(changedNotice({ waitlist: false, amountCents: 1500 }, full1500(true))).toEqual({
      key: 'pay.spotTaken',
    });
  });

  it('gives the new amount when only the amount changed', () => {
    expect(
      changedNotice({ waitlist: false, amountCents: 1500 }, { waitlist: false, amountCents: 1300 }),
    ).toEqual({ key: 'pay.amountChanged', amountCents: 1300 });
  });
});

function full1500(waitlist: boolean) {
  return { waitlist, amountCents: 1500 };
}

describe('goNoGoNote', () => {
  const when = '2026-12-15T01:30:00Z';
  it('keeps the decision time while the event is open, and only then', () => {
    expect(goNoGoNote('open', { goNoGoAt: when }, 4)).toEqual({ min: 4, when });
    expect(goNoGoNote('confirmed', { goNoGoAt: when }, 4)).toBeNull();
    expect(goNoGoNote('cancelled_by_host', { goNoGoAt: when }, 4)).toBeNull();
    expect(goNoGoNote('open', { goNoGoAt: null }, 4)).toBeNull();
  });
});

const statuses = [
  'draft',
  'open',
  'confirmed',
  'not_happening',
  'cancelled_by_host',
  'completed',
  'paid_out',
];
const paymentStates = [
  'committed',
  'hold_pending',
  'held',
  'hold_failed',
  'captured',
  'refund_pending',
  'partially_refunded',
  'refunded',
  'released',
  'capture_failed',
] as const;

describe('refund lines on every status and payment state', () => {
  for (const eventStatus of statuses) {
    for (const paymentState of paymentStates) {
      for (const refundedCents of [0, 500]) {
        it(`${eventStatus} / ${paymentState} / refunded ${refundedCents}`, () => {
          const mine = { refundPendingCents: 700, refundedCents, paymentState };
          const lines = refundLines(mine, eventStatus);
          if (eventStatus === 'cancelled_by_host') {
            // The host called it off: never "if someone takes your spot".
            expect(lines.refund).toBe('pending');
            expect(cancelledLines(mine)?.refund).toBe('pending');
          } else {
            expect(lines.refund).toBe(
              refundedCents === 0 && paymentState === 'refund_pending' ? 'pending' : 'waiting',
            );
          }
          expect(lines.refunded).toBe(refundedCents > 0);
          expect(refundLines({ ...mine, refundPendingCents: 0 }, eventStatus).refund).toBeNull();
        });
      }
    }
  }

  it('a cancelled event with no money moving says nothing', () => {
    const none = { refundPendingCents: 0, refundedCents: 0, paymentState: 'released' as const };
    expect(cancelledLines(none)).toBeNull();
    expect(cancelledLines({ ...none, refundedCents: 900 })).toEqual({
      refund: null,
      refunded: true,
    });
  });
});

describe('afterEventLines', () => {
  // The API reports an attended (or unpaid, still going) spot as 'none' once the event is over.
  const row = (
    paymentState: string | null,
    refundedCents = 0,
    refundPendingCents = 0,
    amountCents: number | null = 1650,
  ) =>
    ({ status: 'none', paymentState, refundedCents, refundPendingCents, amountCents }) as {
      status: 'none' | 'going';
      paymentState: never;
      refundedCents: number;
      refundPendingCents: number;
      amountCents: number | null;
    };

  it('keeps the charge, the failure and the refund on show after the event', () => {
    expect(afterEventLines(row('captured'), 'completed')).toEqual({
      chargedCents: 1650,
      notCharged: false,
    });
    expect(afterEventLines(row('capture_failed'), 'paid_out')).toEqual({
      chargedCents: null,
      notCharged: true,
    });
    expect(afterEventLines(row('refund_pending', 0, 800), 'completed')?.chargedCents).toBe(1650);
    expect(afterEventLines(row('refunded', 1650), 'completed')?.chargedCents).toBe(1650);
  });

  it('never prints an amount the API did not send', () => {
    // Captured with no amount: there is no true charged line, so nothing at all.
    expect(afterEventLines(row('captured', 0, 0, null), 'completed')).toBeNull();
    // The refund is still true and still said; the charged line is not.
    expect(afterEventLines(row('refunded', 1650, 0, null), 'completed')).toEqual({
      chargedCents: null,
      notCharged: false,
    });
  });

  it('says nothing while the event is still on, or when there was no money', () => {
    expect(afterEventLines(row('captured'), 'confirmed')).toBeNull();
    expect(afterEventLines(row(null), 'completed')).toBeNull();
    expect(afterEventLines({ ...row('captured'), status: 'going' }, 'completed')).toBeNull();
  });
});

describe('chargedLine', () => {
  it('stops saying it is happening once the event is over', () => {
    for (const s of statuses) {
      expect(chargedLine(s)).toBe(
        s === 'completed' || s === 'paid_out' ? 'pay.state_captured_over' : 'pay.state_captured',
      );
    }
  });
});
