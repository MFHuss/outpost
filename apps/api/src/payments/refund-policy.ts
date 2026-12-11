import type { RefundPolicy } from '../generated/prisma/client.js';

/** The line in payments.md's refund policy between "early" and "late" cancellations. */
export const LATE_CANCEL_MS = 48 * 3600_000;

export interface AttendeeRefund {
  /** Refunded now (or when the refill wait ends, if nobody takes the spot). */
  refundCents: number;
  /** Refunded instead if the spot is refilled from the waitlist before the wait ends. */
  ifRefilledCents: number;
  /** True when a refill would give more back, so the refund waits for one. */
  waitsForRefill: boolean;
  /** When the wait ends: 48 hours before the start. */
  waitEndsAt: Date | null;
}

/**
 * What an attendee gets back for cancelling after go/no-go (payments.md, refund
 * policy, draft; recorded as an assumption in open-questions.md):
 * - Outpost's service fee is never refunded when the attendee cancels.
 * - 48 hours or more before the start: the host's whole price back if the spot
 *   is refilled from the waitlist, otherwise the host's policy.
 * - Less than 48 hours before: the host's policy. `none` gives nothing, `half`
 *   half the host's price, `full_until_48h` the whole price until 48 hours
 *   before the start and nothing after.
 */
export function attendeeRefund(input: {
  policy: RefundPolicy;
  paidCents: number;
  serviceFeeCents: number;
  startsAt: Date;
  now?: Date;
}): AttendeeRefund {
  const now = input.now ?? new Date();
  const hostPart = Math.max(0, input.paidCents - input.serviceFeeCents);
  const early = input.startsAt.getTime() - now.getTime() >= LATE_CANCEL_MS;
  const byPolicy =
    input.policy === 'half'
      ? Math.floor(hostPart / 2)
      : input.policy === 'full_until_48h' && early
        ? hostPart
        : 0;
  const waitsForRefill = early && byPolicy < hostPart;
  return {
    refundCents: byPolicy,
    ifRefilledCents: waitsForRefill ? hostPart : byPolicy,
    waitsForRefill,
    waitEndsAt: waitsForRefill ? new Date(input.startsAt.getTime() - LATE_CANCEL_MS) : null,
  };
}
