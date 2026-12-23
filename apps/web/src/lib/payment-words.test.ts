import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  attendeeGroups,
  hostPaymentKey,
  isFinal,
  myPaymentKey,
  type PaymentState,
} from './payment-words';

const STATES: PaymentState[] = [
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

// What each state may say, live and final. Words, not keys, so a reworded key still has to be
// true for its state; the checks are on meaning (charged or not, refund, still open).
const NOT_CHARGED = new Set(['released', 'capture_failed']);
const REFUND = new Set(['refund_pending', 'refunded', 'partially_refunded']);

describe('hostPaymentKey / myPaymentKey', () => {
  it('has words for every state, live and final, on both sides', () => {
    for (const s of STATES) {
      for (const final of [false, true]) {
        expect(hostPaymentKey(s, final)).toMatch(/^manage\.pay_/);
        expect(myPaymentKey(s, final)).toMatch(/^plans\.pay_/);
      }
    }
  });

  it('says nothing for a missing or unknown state', () => {
    for (const s of [null, undefined, '', 'chargeback', 'toString']) {
      expect(hostPaymentKey(s, false)).toBeNull();
      expect(myPaymentKey(s, true)).toBeNull();
    }
  });

  it('says not charged for a released hold or a failed charge, whenever', () => {
    for (const s of NOT_CHARGED) {
      expect(hostPaymentKey(s, false)).toBe('manage.pay_notCharged');
      expect(hostPaymentKey(s, true)).toBe('manage.pay_notCharged');
      expect(myPaymentKey(s, false)).toBe('plans.pay_notCharged');
    }
  });

  it('never says "yet" or "needs attention" once nothing will happen to the money', () => {
    expect(hostPaymentKey('committed', false)).toBe('manage.pay_committed');
    expect(hostPaymentKey('committed', true)).toBe('manage.pay_notCharged');
    expect(hostPaymentKey('hold_failed', false)).toBe('manage.pay_hold_failed');
    expect(hostPaymentKey('hold_failed', true)).toBe('manage.pay_notCharged');
    expect(myPaymentKey('committed', true)).toBe('plans.pay_notCharged');
    expect(myPaymentKey('hold_failed', false)).toBe('plans.pay_hold_failed');
    expect(myPaymentKey('hold_failed', true)).toBe('plans.pay_notCharged');
  });

  it('keeps paid, open and refund states the same before and after', () => {
    for (const s of ['captured', 'held', 'hold_pending', ...REFUND]) {
      expect(hostPaymentKey(s, true)).toBe(hostPaymentKey(s, false));
      expect(myPaymentKey(s, true)).toBe(myPaymentKey(s, false));
    }
    expect(hostPaymentKey('captured', true)).toBe('manage.pay_captured');
    expect(hostPaymentKey('refund_pending', true)).toBe('manage.pay_refund_pending');
    expect(hostPaymentKey('refunded', true)).toBe('manage.pay_refunded');
    expect(hostPaymentKey('partially_refunded', true)).toBe('manage.pay_partially_refunded');
  });

  // Em dashes are caught for every string by `pnpm check:copy`.
  it('never names a card, a reason or a fault', () => {
    for (const s of STATES) {
      for (const final of [false, true]) {
        for (const key of [hostPaymentKey(s, final)!, myPaymentKey(s, final)!]) {
          expect(t(key)).not.toMatch(/declin|insufficient|expired|didn't pay|failed/i);
        }
      }
    }
  });
});

describe('isFinal', () => {
  const now = new Date('2026-12-16T18:00:00Z');
  const later = '2026-12-17T03:00:00Z';
  it('is true once over, called off or past the end, and not before', () => {
    expect(isFinal({ status: 'open', endsAt: later }, now)).toBe(false);
    expect(isFinal({ status: 'confirmed', endsAt: later }, now)).toBe(false);
    expect(isFinal({ status: 'confirmed', endsAt: '2026-12-16T17:00:00Z' }, now)).toBe(true);
    for (const status of ['completed', 'paid_out', 'cancelled_by_host', 'not_happening']) {
      expect(isFinal({ status, endsAt: later }, now)).toBe(true);
    }
  });
});

describe('a payment still being checked', () => {
  it('is never "Not charged", for the host or the person', () => {
    for (const s of ['committed', 'hold_failed', 'released', 'capture_failed']) {
      expect(hostPaymentKey(s, true, true)).toBe('manage.pay_checking');
      expect(myPaymentKey(s, true, true)).toBe('plans.pay_checking');
    }
    expect(hostPaymentKey('committed', false, true)).toBe('manage.pay_checking');
    expect(myPaymentKey('committed', false, true)).toBe('plans.pay_checking');
  });

  it('leaves a known state, a missing one and a card to fix alone', () => {
    expect(hostPaymentKey('captured', true, true)).toBe('manage.pay_captured');
    expect(myPaymentKey('refunded', true, true)).toBe('plans.pay_refunded');
    expect(myPaymentKey('hold_failed', false, true)).toBe('plans.pay_hold_failed');
    expect(myPaymentKey(null, true, true)).toBeNull();
  });
});

describe('attendeeGroups', () => {
  const person = (id: string, paymentState: PaymentState | null = null) =>
    ({
      participationId: id,
      person: { id, username: id, displayName: id },
      joinedAt: '2026-12-01T00:00:00Z',
      paymentState,
    }) as Schemas['AttendeeDto'];
  const lists = {
    attendees: [person('a', 'captured')],
    pending: [person('p', 'held')],
    unpaid: [person('u', 'capture_failed')],
    refunded: [person('r', 'partially_refunded')],
  };

  it('after a paid event, the host sees each list once, with rows saying what the heading does not', () => {
    const groups = attendeeGroups({ primaryHost: true, paid: true, ended: true, ...lists });
    expect(groups.map((g) => [g.id, g.heading, g.people.length, g.rowStates])).toEqual([
      ['attendees', 'manage.paidGroup', 1, false],
      ['pending', 'manage.pendingGroup', 1, true],
      ['unpaid', 'manage.unpaidGroup', 1, false],
      ['refunded', 'manage.refundedGroup', 1, true],
    ]);
  });

  it('leaves out empty extra lists but keeps the paid list with its empty line', () => {
    const groups = attendeeGroups({
      primaryHost: true,
      paid: true,
      ended: true,
      attendees: [],
      pending: [],
      unpaid: lists.unpaid,
      refunded: [],
    });
    expect(groups.map((g) => g.id)).toEqual(['attendees', 'unpaid']);
    expect(groups[0]!.empty).toBe('manage.nobodyPaid');
  });

  it('shows the host the state of each person while a paid event is on', () => {
    const [g, ...rest] = attendeeGroups({
      primaryHost: true,
      paid: true,
      ended: false,
      ...lists,
    });
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ id: 'attendees', heading: 'manage.going', rowStates: true });
  });

  it('shows a co-host nothing about money, not even an empty heading', () => {
    for (const ended of [false, true]) {
      const groups = attendeeGroups({ primaryHost: false, paid: true, ended, ...lists });
      expect(groups).toHaveLength(1);
      expect(groups[0]).toMatchObject({
        id: 'attendees',
        heading: ended ? 'manage.went' : 'manage.going',
        rowStates: false,
      });
    }
  });

  it('says nothing about money on a free event', () => {
    const groups = attendeeGroups({ primaryHost: true, paid: false, ended: true, ...lists });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ heading: 'manage.went', rowStates: false });
  });
});
