import Stripe from 'stripe';
import { signPayload, verifySignature } from './signature.js';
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
