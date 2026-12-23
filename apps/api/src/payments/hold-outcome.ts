import type { Payment } from '../generated/prisma/client.js';

/**
 * What a person's newest payment came to, for what they are told once their
 * money is `released`. The payment state alone can't say it: a declined card, a
 * hold that was let go and a spot given up before any hold are all `released`.
 */
export const HOLD_OUTCOMES = ['placed', 'declined', 'open', 'none'] as const;
export type HoldOutcome = (typeof HOLD_OUTCOMES)[number];

/**
 * Read only; it decides nothing about the money. `captureBefore` is the
 * provider's own deadline for a hold on the card and stays on the row after the
 * hold is cancelled, so it tells a hold that was let go from a payment that
 * never got that far (3-D Secure not finished, never placed).
 *
 * `declined` promises that nothing was ever held, so it needs to be certain. A
 * failed row can also be a hold whose capture failed, and the provider may not
 * have sent `captureBefore`. Captures only happen once the event is confirmed:
 * a charge, or a payment last touched before that, never was a hold. Anything
 * else is `none`, which says only that nothing was charged.
 */
export function holdOutcome(
  latest: Pick<Payment, 'status' | 'captureBefore' | 'idempotencyKey' | 'updatedAt'> | undefined,
  event: { confirmedAt: Date | null } | null,
): HoldOutcome {
  if (!latest) return 'none';
  if (latest.captureBefore || latest.status === 'held' || latest.status === 'captured') {
    return 'placed';
  }
  if (latest.status === 'pending' || latest.status === 'requires_action') return 'open';
  const neverHeld =
    latest.idempotencyKey.startsWith('charge:') ||
    (!!event && (!event.confirmedAt || latest.updatedAt < event.confirmedAt));
  return latest.status === 'failed' && neverHeld ? 'declined' : 'none';
}
