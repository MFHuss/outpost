import {
  addBusinessDays,
  DAY_MS,
  goNoGoAt,
  holdFixDeadline,
  holdWindowOpen,
  holdWindowOpensAt,
  HOUR_MS,
} from './timeline.js';
import { nextPaymentStatus } from './transitions.js';

describe('paid-event timeline', () => {
  const start = new Date('2027-03-12T02:00:00Z'); // Thu 7 pm in Calgary

  it('defaults go/no-go to 48 hours before the start', () => {
    expect(goNoGoAt(start).toISOString()).toBe('2027-03-10T02:00:00.000Z');
    expect(goNoGoAt(start, 2).getTime()).toBe(start.getTime() - 2 * HOUR_MS);
  });

  it('opens the hold window three days before go/no-go', () => {
    const g = goNoGoAt(start);
    expect(holdWindowOpensAt(g).getTime()).toBe(g.getTime() - 3 * DAY_MS);
    expect(holdWindowOpen(g, new Date(g.getTime() - 3 * DAY_MS - 1))).toBe(false);
    expect(holdWindowOpen(g, new Date(g.getTime() - 3 * DAY_MS))).toBe(true);
  });

  it('gives a failed hold 24 hours, never past go/no-go', () => {
    const g = goNoGoAt(start);
    const early = new Date(g.getTime() - 2 * DAY_MS);
    expect(holdFixDeadline(g, early).getTime()).toBe(early.getTime() + DAY_MS);
    const late = new Date(g.getTime() - 3 * HOUR_MS);
    expect(holdFixDeadline(g, late)).toEqual(g);
  });

  it('counts business days, skipping weekends', () => {
    const friday = new Date('2027-03-05T18:00:00Z');
    expect(addBusinessDays(friday, 1).toISOString().slice(0, 10)).toBe('2027-03-08');
    expect(addBusinessDays(friday, 3).toISOString().slice(0, 10)).toBe('2027-03-10');
    expect(addBusinessDays(friday, 0)).toEqual(friday);
  });
});

describe('payment status transitions', () => {
  it('moves forward only', () => {
    expect(nextPaymentStatus('pending', 'requires_capture')).toBe('held');
    expect(nextPaymentStatus('requires_action', 'requires_capture')).toBe('held');
    expect(nextPaymentStatus('held', 'succeeded')).toBe('captured');
    expect(nextPaymentStatus('pending', 'succeeded')).toBe('captured');
    expect(nextPaymentStatus('held', 'canceled')).toBe('canceled');
    expect(nextPaymentStatus('pending', 'failed')).toBe('failed');
  });

  it('ignores late or repeated news', () => {
    expect(nextPaymentStatus('captured', 'requires_capture')).toBeNull();
    expect(nextPaymentStatus('captured', 'succeeded')).toBeNull();
    expect(nextPaymentStatus('captured', 'canceled')).toBeNull();
    expect(nextPaymentStatus('held', 'requires_action')).toBeNull();
    expect(nextPaymentStatus('canceled', 'requires_capture')).toBeNull();
    expect(nextPaymentStatus('held', 'failed')).toBeNull();
    expect(nextPaymentStatus('pending', 'processing')).toBeNull();
  });

  // The one move back: money the provider took is always recorded as a capture.
  it('records a charge that went through on a row given up as canceled or failed', () => {
    expect(nextPaymentStatus('canceled', 'succeeded')).toBe('captured');
    expect(nextPaymentStatus('failed', 'succeeded')).toBe('captured');
    // Nothing else reopens a row that was given up.
    expect(nextPaymentStatus('failed', 'requires_capture')).toBeNull();
    expect(nextPaymentStatus('failed', 'canceled')).toBeNull();
    expect(nextPaymentStatus('canceled', 'failed')).toBeNull();
  });
});
