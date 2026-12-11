import { createHmac, timingSafeEqual } from 'node:crypto';
import { WebhookSignatureError } from './types.js';

/** Stripe's default tolerance for the signed timestamp, in seconds (UNVERIFIED against current docs). */
export const SIGNATURE_TOLERANCE_S = 300;

/**
 * Stripe's webhook signature scheme: `Stripe-Signature: t=<unix>,v1=<hex>`, where
 * the v1 value is HMAC-SHA256 of `<t>.<raw body>` with the endpoint secret. The
 * fake provider signs and checks its webhooks the same way, so the controller's
 * path is identical in tests. The Stripe provider uses the SDK's own check;
 * a unit test checks this one against the SDK's test header helper.
 */
export function signPayload(
  payload: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
) {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

export function verifySignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  now = Math.floor(Date.now() / 1000),
  toleranceS = SIGNATURE_TOLERANCE_S,
): void {
  if (!header) throw new WebhookSignatureError('Missing signature header');
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '');
  if (!Number.isFinite(t) || !signatures.length) {
    throw new WebhookSignatureError('Malformed signature header');
  }
  if (Math.abs(now - t) > toleranceS)
    throw new WebhookSignatureError('Signature timestamp out of range');
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest();
  const ok = signatures.some((hex) => {
    const given = Buffer.from(hex, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new WebhookSignatureError('No matching signature');
}
