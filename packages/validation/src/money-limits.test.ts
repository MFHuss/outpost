import { describe, expect, it } from 'vitest';
import {
  ALL_IN_PRICE_MAX_CENTS,
  cancelEventSchema,
  EVENT_FULL_PRICE_MAX_CENTS,
  EVENT_PRICE_MAX_CENTS,
  EVENT_SPOTS_MAX,
  joinEventSchema,
  leaveEventSchema,
} from './events.js';

describe('money limits (E001)', () => {
  it('derives the dearest spot and the largest event from the event limits', () => {
    // $1,000 host price plus a 50% fee, times 500 spots.
    expect(ALL_IN_PRICE_MAX_CENTS).toBe(150_000);
    expect(EVENT_FULL_PRICE_MAX_CENTS).toBe(EVENT_SPOTS_MAX * 150_000);
    expect(ALL_IN_PRICE_MAX_CENTS).toBeGreaterThan(EVENT_PRICE_MAX_CENTS);
  });

  it('lets the host cancel the largest event, refunds waiting for a refill on top', () => {
    const full = {
      expectedRefunded: EVENT_SPOTS_MAX,
      expectedRefundCents: EVENT_FULL_PRICE_MAX_CENTS,
    };
    expect(cancelEventSchema.safeParse(full).success).toBe(true);
    // 500 people going and 300 cancellations waiting for a refill at the host's price.
    const more = {
      expectedRefunded: EVENT_SPOTS_MAX + 300,
      expectedRefundCents: EVENT_FULL_PRICE_MAX_CENTS + 300 * EVENT_PRICE_MAX_CENTS,
    };
    expect(cancelEventSchema.safeParse(more).success).toBe(true);
    // Was 400 before E001: anything above $100,000.
    expect(
      cancelEventSchema.safeParse({ expectedRefunded: 91, expectedRefundCents: 10_010_000 })
        .success,
    ).toBe(true);
  });

  it('still refuses a total that is not a whole number of cents', () => {
    expect(cancelEventSchema.safeParse({ expectedRefundCents: -1 }).success).toBe(false);
    expect(cancelEventSchema.safeParse({ expectedRefundCents: 1.5 }).success).toBe(false);
    expect(cancelEventSchema.safeParse({ expectedRefundCents: 2 ** 53 }).success).toBe(false);
  });

  it("fits one person's figures for the dearest spot", () => {
    const one = String(ALL_IN_PRICE_MAX_CENTS);
    expect(
      leaveEventSchema.safeParse({
        expectedPaidCents: one,
        expectedRefundCents: one,
        expectedIfRefilledCents: one,
      }).success,
    ).toBe(true);
    expect(
      joinEventSchema.safeParse({
        expectWaitlist: false,
        expectedAmountCents: ALL_IN_PRICE_MAX_CENTS,
      }).success,
    ).toBe(true);
  });
});
