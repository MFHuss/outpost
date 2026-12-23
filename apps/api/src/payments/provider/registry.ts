import type { Env } from '../../config/env.js';
import { FakePaymentProvider } from './fake.js';
import { StripePaymentProvider } from './stripe.js';
import type { PaymentProvider, ProviderName } from './types.js';

type Factory = (env: Env) => PaymentProvider;

/**
 * Every payment provider the app can run with (ADR 0034). Adding one means a
 * class implementing PaymentProvider and a line here; nothing else names Stripe.
 */
export const PAYMENT_PROVIDERS: Record<ProviderName, Factory> = {
  stripe: (env) =>
    new StripePaymentProvider(
      env.STRIPE_SECRET_KEY!,
      env.STRIPE_WEBHOOK_SECRET!,
      env.STRIPE_API_BASE,
      env.STRIPE_CONNECT_WEBHOOK_SECRET,
    ),
  fake: (env) => new FakePaymentProvider(env.FAKE_WEBHOOK_SECRET),
};

/** Null when PAYMENTS_PROVIDER=none: paid events are switched off and say so. */
export function createPaymentProvider(env: Env): PaymentProvider | null {
  if (env.PAYMENTS_PROVIDER === 'none') return null;
  return PAYMENT_PROVIDERS[env.PAYMENTS_PROVIDER](env);
}
