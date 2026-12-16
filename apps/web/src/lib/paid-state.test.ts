import { describe, expect, it } from 'vitest';
import {
  afterEventLines,
  cancelledLines,
  chargedLine,
  chosenCard,
  commitView,
  goNoGoNote,
  joinAmountCents,
  changedNotice,
  refundLines,
  unpaidLine,
} from './paid-state';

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
    expect(known('released', 'history')).toBe('pay.state_released');
    expect(known('capture_failed', 'history')).toBe('pay.state_capture_failed');
    expect(known('refunded', 'history')).toBeNull();
    expect(unpaidLine({ paymentState: 'released', paymentChecking: true }, 'history')).toBe(
      'pay.checking',
    );
    expect(unpaidLine({ paymentState: null, paymentChecking: true }, 'off')).toBe(
      'pay.notHappeningChecking',
    );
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
  const row = (paymentState: string | null, refundedCents = 0, refundPendingCents = 0) =>
    ({ status: 'none', paymentState, refundedCents, refundPendingCents }) as {
      status: 'none' | 'going';
      paymentState: never;
      refundedCents: number;
      refundPendingCents: number;
    };

  it('keeps the charge, the failure and the refund on show after the event', () => {
    expect(afterEventLines(row('captured'), 'completed')).toEqual({
      charged: true,
      notCharged: false,
    });
    expect(afterEventLines(row('capture_failed'), 'paid_out')).toEqual({
      charged: false,
      notCharged: true,
    });
    expect(afterEventLines(row('refund_pending', 0, 800), 'completed')?.charged).toBe(true);
    expect(afterEventLines(row('refunded', 1650), 'completed')?.charged).toBe(true);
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
