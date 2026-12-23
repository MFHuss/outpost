import Stripe from 'stripe';
import { signPayload, verifySignature } from './signature.js';
import { StripePaymentProvider } from './stripe.js';
import { WebhookSignatureError } from './types.js';

const secret = 'whsec_test_secret';
const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'payment_intent.succeeded' });

describe('webhook signatures', () => {
  it('accepts its own signature', () => {
    expect(() =>
      verifySignature(Buffer.from(body), signPayload(body, secret), secret),
    ).not.toThrow();
  });

  it('matches what the Stripe SDK produces and accepts', () => {
    const stripe = new Stripe('sk_test_unused');
    const t = Math.floor(Date.now() / 1000);
    const sdkHeader = stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret,
      timestamp: t,
    });
    expect(signPayload(body, secret, t)).toBe(sdkHeader);
    expect(() => verifySignature(Buffer.from(body), sdkHeader, secret)).not.toThrow();
    expect(() =>
      stripe.webhooks.constructEvent(body, signPayload(body, secret), secret),
    ).not.toThrow();
  });

  it.each([
    ['a missing header', undefined],
    ['a malformed header', 'nonsense'],
    ['the wrong secret', signPayload(body, 'whsec_other')],
    ['an old timestamp', signPayload(body, secret, Math.floor(Date.now() / 1000) - 600)],
  ])('refuses %s', (_name, header) => {
    expect(() => verifySignature(Buffer.from(body), header, secret)).toThrow(WebhookSignatureError);
  });

  it('refuses a body changed after signing', () => {
    const header = signPayload(body, secret);
    expect(() =>
      verifySignature(Buffer.from(body.replace('succeeded', 'canceled')), header, secret),
    ).toThrow(WebhookSignatureError);
  });
});

// Stripe signs events of connected accounts with the secret of their own endpoint.
describe('the Stripe provider with a Connect endpoint', () => {
  const connect = 'whsec_test_connect';
  const body = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'account.updated',
    created: 1,
    account: 'acct_1',
    data: { object: { id: 'acct_1' } },
  });
  const provider = new StripePaymentProvider('sk_test_unused', secret, undefined, connect);
  const old = Math.floor(Date.now() / 1000) - 600;

  it('accepts either endpoint', () => {
    for (const s of [secret, connect]) {
      expect(provider.verifyWebhook(Buffer.from(body), signPayload(body, s)).id).toBe('evt_1');
    }
  });

  it.each([
    ['a missing header', undefined],
    ['a third secret', signPayload(body, 'whsec_other')],
    ['an old timestamp', signPayload(body, connect, old)],
  ])('refuses %s', (_name, header) => {
    expect(() => provider.verifyWebhook(Buffer.from(body), header)).toThrow(WebhookSignatureError);
  });

  it('refuses a body that differs by one byte from the signed one', () => {
    expect(() =>
      provider.verifyWebhook(Buffer.from(`${body} `), signPayload(body, connect)),
    ).toThrow(WebhookSignatureError);
  });

  it('refuses the Connect endpoint while its secret is not set', () => {
    for (const unset of [undefined, '']) {
      const one = new StripePaymentProvider('sk_test_unused', secret, undefined, unset);
      for (const s of [connect, 'undefined']) {
        expect(() => one.verifyWebhook(Buffer.from(body), signPayload(body, s))).toThrow(
          WebhookSignatureError,
        );
      }
    }
  });
});
