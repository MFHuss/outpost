import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { mapStripeError, StripePaymentProvider } from './stripe.js';
import { ProviderError, ProviderUnknownOutcome } from './types.js';

const invalid = (code: string) =>
  new Stripe.errors.StripeInvalidRequestError({
    type: 'invalid_request_error',
    message: 'Refused',
    code,
  });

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
  // Which form Stripe sends is UNVERIFIED, so every form counts.
  const IN_USE = 'There is currently another in-progress request using this Idempotent Key.';
  it.each([
    [
      'a 409 (stripe-node retries it, then throws StripeAPIError)',
      new Stripe.errors.StripeAPIError({
        type: 'api_error',
        message: IN_USE,
        statusCode: 409,
      } as ConstructorParameters<typeof Stripe.errors.StripeAPIError>[0]),
    ],
    [
      'the code idempotency_key_in_use on an invalid request',
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: IN_USE,
        code: 'idempotency_key_in_use',
      }),
    ],
    [
      'an idempotency error',
      new Stripe.errors.StripeIdempotencyError({ type: 'idempotency_error', message: IN_USE }),
    ],
  ])('a key still in use is an unknown outcome, never a refusal: %s', (_, raw) => {
    const e = mapStripeError(raw);
    expect(e).toBeInstanceOf(ProviderUnknownOutcome);
    expect(e).not.toBeInstanceOf(ProviderError);
  });

  it('another 5xx is left for the caller to retry', () => {
    const raw = new Stripe.errors.StripeAPIError({
      type: 'api_error',
      message: 'Internal error',
      statusCode: 500,
    } as ConstructorParameters<typeof Stripe.errors.StripeAPIError>[0]);
    expect(mapStripeError(raw)).toBe(raw);
  });

  it('leaves connection errors for the caller to retry', () => {
    const raw = new Stripe.errors.StripeConnectionError({
      type: 'api_error',
      message: 'socket hang up',
    });
    expect(mapStripeError(raw)).toBe(raw);
  });

  it.each([
    ['gone', () => Promise.reject(invalid('resource_missing')), false],
    ['no longer on a customer', () => Promise.resolve({ customer: null }), false],
    ['still attached', () => Promise.resolve({ customer: 'cus_1' }), true],
  ])('a refused detach of a card that is %s', async (_, retrieve, refused) => {
    const provider = new StripePaymentProvider('sk_test_x', 'whsec_x');
    (provider as unknown as { stripe: unknown }).stripe = {
      paymentMethods: { detach: () => Promise.reject(invalid('some_code')), retrieve },
    };
    const outcome = await provider.detachPaymentMethod('pm_1').catch((e: unknown) => e);
    if (refused) expect(outcome).toMatchObject({ code: 'some_code' });
    else expect(outcome).toBeUndefined();
  });

  it('a capture that meets a key in use rejects as unknown, not as a ProviderError', async () => {
    const provider = new StripePaymentProvider('sk_test_x', 'whsec_x');
    // What stripe-node 23 throws after its own retries of a 409.
    const inUse = new Stripe.errors.StripeAPIError({
      type: 'api_error',
      message: IN_USE,
      statusCode: 409,
    } as ConstructorParameters<typeof Stripe.errors.StripeAPIError>[0]);
    (provider as unknown as { stripe: unknown }).stripe = {
      paymentIntents: { capture: () => Promise.reject(inUse) },
    };
    const outcome = provider.capturePayment('pi_123', 'capture:abc').catch((e: unknown) => e);
    expect(await outcome).toBeInstanceOf(ProviderUnknownOutcome);
    expect(await outcome).not.toBeInstanceOf(ProviderError);
  });
});
