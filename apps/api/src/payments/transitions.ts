import type { PaymentIntentStatus } from './provider/types.js';

export type PaymentStatus =
  'pending' | 'requires_action' | 'held' | 'captured' | 'canceled' | 'failed';

/**
 * What a payment row becomes when we learn the provider's status, from the call
 * we made, a webhook, or a refresh. Only forward moves: a late or repeated
 * observation (a webhook arriving after the worker already recorded the
 * capture) changes nothing. Null means "no change".
 *
 * One move goes "back": a row we marked `canceled` or `failed` that the
 * provider reports as `succeeded`. The money moved, so it is recorded as a
 * capture whatever we thought. This happens when the spot was released while a
 * late joiner's charge was still in flight (`PaymentEngine.cancel` marks a row
 * that has no PaymentIntent id yet as canceled), and the engine then treats it
 * as a capture with no spot behind it.
 */
export function nextPaymentStatus(
  current: PaymentStatus,
  observed: PaymentIntentStatus,
): PaymentStatus | null {
  const from = (...states: PaymentStatus[]) => states.includes(current);
  switch (observed) {
    case 'requires_action':
      return from('pending') ? 'requires_action' : null;
    case 'requires_capture':
      return from('pending', 'requires_action') ? 'held' : null;
    case 'succeeded':
      return from('pending', 'requires_action', 'held', 'canceled', 'failed') ? 'captured' : null;
    case 'canceled':
      return from('pending', 'requires_action', 'held') ? 'canceled' : null;
    case 'failed':
      return from('pending', 'requires_action') ? 'failed' : null;
    case 'processing':
      return null;
  }
}
