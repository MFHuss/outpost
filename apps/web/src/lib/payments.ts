import 'server-only';
import type { serverApi } from './api';

type Api = Awaited<ReturnType<typeof serverApi>>;

/** Payments settings for the create form (screen 5.4), or undefined when payments are off. */
export async function paymentsSetup(api: Api, locked = false) {
  const [{ data: config }, { data: account }] = await Promise.all([
    api.GET('/v1/payments/config'),
    api.GET('/v1/me/payout-account'),
  ]);
  if (!config?.enabled) return undefined;
  return {
    serviceFeeBps: config.serviceFeeBps,
    payoutsReady: account?.status === 'active',
    locked,
  };
}

/** The browser key for Stripe.js. Unset with the fake provider or when payments are off. */
export function stripePublishableKey(): string | undefined {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
  return key && /^pk_(test|live)_[A-Za-z0-9]+$/.test(key) ? key : undefined;
}

/** What the card form needs, or undefined when payments are off. */
export async function cardProvider(api: Api) {
  const { data: config } = await api.GET('/v1/payments/config');
  if (!config?.enabled || config.provider === 'none') return undefined;
  return {
    provider: config.provider,
    publishableKey: config.provider === 'stripe' ? stripePublishableKey() : undefined,
  };
}
