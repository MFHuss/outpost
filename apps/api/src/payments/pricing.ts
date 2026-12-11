/**
 * Prices (payments.md, "Pricing display"). The host sets their price per person;
 * Outpost's service fee is added on top, and people only ever see the sum, the
 * all-in price (Canada's drip-pricing rules). Integer cents throughout.
 */
export function serviceFeeCents(priceCents: number, feeBps: number): number {
  return Math.round((priceCents * feeBps) / 10_000);
}

export function allInPriceCents(priceCents: number, feeBps: number): number {
  return priceCents + serviceFeeCents(priceCents, feeBps);
}

/** Stripe's minimum charge in CAD is 50 cents (UNVERIFIED against current docs). */
export const MIN_PRICE_CENTS = 100;
export const MAX_PRICE_CENTS = 100_000;
