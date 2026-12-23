import { describe, expect, it } from 'vitest';
import { holdOutcome } from './hold-outcome.js';

const captureBefore = new Date('2027-01-05T19:00:00Z');

describe('holdOutcome', () => {
  it('tells a hold that was let go from a payment that never held anything', () => {
    expect(holdOutcome({ status: 'held', captureBefore })).toBe('placed');
    expect(holdOutcome({ status: 'canceled', captureBefore })).toBe('placed');
    // 3-D Secure not finished, or never placed.
    expect(holdOutcome({ status: 'canceled', captureBefore: null })).toBe('none');
    expect(holdOutcome({ status: 'failed', captureBefore: null })).toBe('declined');
    expect(holdOutcome(undefined)).toBe('none');
  });

  it('claims nothing while the provider has not answered', () => {
    expect(holdOutcome({ status: 'pending', captureBefore: null })).toBe('open');
    expect(holdOutcome({ status: 'requires_action', captureBefore: null })).toBe('open');
  });
});
