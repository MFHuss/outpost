import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { mapStripeError, StripePaymentProvider } from './stripe.js';
import { ProviderError, ProviderUnknownOutcome } from './types.js';

describe('mapStripeError', () => {
  it('a decline is a definite no', () => {
    const e = mapStripeError(
      new Stripe.errors.StripeCardError({
        type: 'card_error',
        message: 'Your card was declined.',
        code: 'card_declined',
      }),
    );
    expect(e).toBeInstanceOf(ProviderError);
    expect(e).toMatchObject({ code: 'card_declined', declined: true });
  });

  it('an invalid request is a definite no', () => {
    const e = mapStripeError(
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: 'No such payment_intent',
        code: 'resource_missing',
      }),
    );
    expect(e).toBeInstanceOf(ProviderError);
    expect(e).toMatchObject({ code: 'resource_missing' });
  });

  // Review of 2026-12-11, finding C: two copies of one capture or transfer
  // message at once. The loser must not record a failure for money that moved.
  it('a key still in use is an unknown outcome, never a refusal', () => {
    const e = mapStripeError(
      new Stripe.errors.StripeIdempotencyError({
        type: 'idempotency_error',
        message: 'There is currently another in-progress request using this Idempotent Key.',
      }),
    );
    expect(e).toBeInstanceOf(ProviderUnknownOutcome);
    expect(e).not.toBeInstanceOf(ProviderError);
  });

  it('leaves connection errors for the caller to retry', () => {
    const raw = new Stripe.errors.StripeConnectionError({
      type: 'api_error',
      message: 'socket hang up',
    });
    expect(mapStripeError(raw)).toBe(raw);
  });

  it('a capture that meets a key in use rejects as unknown, not as a ProviderError', async () => {
    const provider = new StripePaymentProvider('sk_test_x', 'whsec_x');
    const inUse = new Stripe.errors.StripeIdempotencyError({
      type: 'idempotency_error',
      message: 'There is currently another in-progress request using this Idempotent Key.',
    });
    (provider as unknown as { stripe: unknown }).stripe = {
      paymentIntents: { capture: () => Promise.reject(inUse) },
    };
    const outcome = provider.capturePayment('pi_123', 'capture:abc').catch((e: unknown) => e);
    expect(await outcome).toBeInstanceOf(ProviderUnknownOutcome);
    expect(await outcome).not.toBeInstanceOf(ProviderError);
  });
});
