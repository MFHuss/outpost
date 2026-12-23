import { describe, expect, it } from 'vitest';
import { holdOutcome } from './hold-outcome.js';

const captureBefore = new Date('2027-01-05T19:00:00Z');
const confirmedAt = new Date('2027-01-03T19:00:00Z');
const before = new Date('2027-01-02T19:00:00Z');
const after = new Date('2027-01-03T19:05:00Z');
const open = { confirmedAt: null };

type Row = NonNullable<Parameters<typeof holdOutcome>[0]>;
const pay = (row: Partial<Row>): Row => ({
  status: 'failed',
  captureBefore: null,
  idempotencyKey: 'hold:p1',
  updatedAt: before,
  ...row,
});

describe('holdOutcome', () => {
  it('tells a hold that was let go from a payment that never held anything', () => {
    expect(holdOutcome(pay({ status: 'held', captureBefore }), open)).toBe('placed');
    expect(holdOutcome(pay({ status: 'canceled', captureBefore }), open)).toBe('placed');
    // 3-D Secure not finished, or never placed.
    expect(holdOutcome(pay({ status: 'canceled' }), open)).toBe('none');
    expect(holdOutcome(pay({}), open)).toBe('declined');
    expect(holdOutcome(undefined, open)).toBe('none');
  });

  it('says nothing was held only when that is certain', () => {
    // The hold failed, and the event was confirmed later.
    expect(holdOutcome(pay({}), { confirmedAt })).toBe('declined');
    // A capture that failed as the host cancelled, with no deadline from the provider.
    expect(holdOutcome(pay({ updatedAt: after }), { confirmedAt })).toBe('none');
    // A late joiner is charged, never held.
    const charge = pay({ updatedAt: after, idempotencyKey: 'charge:p1' });
    expect(holdOutcome(charge, { confirmedAt })).toBe('declined');
  });

  it('claims nothing while the provider has not answered', () => {
    expect(holdOutcome(pay({ status: 'pending' }), open)).toBe('open');
    expect(holdOutcome(pay({ status: 'requires_action' }), open)).toBe('open');
  });
});
