import type { PaymentIntentStatus } from './provider/types.js';

export type PaymentStatus =
  'pending' | 'requires_action' | 'held' | 'captured' | 'canceled' | 'failed';

/**
 * What a payment row becomes when we learn the provider's status, from the call
 * we made, a webhook, or a refresh. Only forward moves: a late or repeated
 * observation (a webhook arriving after the worker already recorded the
 * capture) changes nothing. Null means "no change".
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
      return from('pending', 'requires_action', 'held') ? 'captured' : null;
    case 'canceled':
      return from('pending', 'requires_action', 'held') ? 'canceled' : null;
    case 'failed':
      return from('pending', 'requires_action') ? 'failed' : null;
    case 'processing':
      return null;
  }
}
