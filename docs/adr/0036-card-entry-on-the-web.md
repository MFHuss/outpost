# ADR 0036: Card entry on the web: Stripe.js from Stripe's host, the card field only, a fake stand-in

- **Status:** Proposed (2026-12-11)
- **Date:** 2026-12-11
- **Relates to:** [ADR 0027](0027-web-session-and-browser-hardening.md) (CSP), [ADR 0034](0034-payment-provider-interface.md) (provider interface and fake)

## Context

The M3 web screens take cards (4.2 commit sheet, 4.7 fix your card, 9.4 payment methods) and finish 3-D Secure. Card numbers must never touch Outpost's servers, so the browser hands them to Stripe directly. Stripe requires Stripe.js to be loaded from its own host rather than bundled (UNVERIFIED against current docs, but this is what its npm loader does too).

The web app runs under a strict, nonce-based CSP with `'strict-dynamic'`. There is no Stripe account yet, so CI and local runs use the fake provider, which has no browser library at all.

## Decision

- **Load Stripe.js with a small loader in our own code** (`apps/web/src/components/payments/stripe-js.ts`) instead of adding `@stripe/stripe-js`. It injects `https://js.stripe.com/v3` on the pages that take a card and types only the three calls we make: the Card Element, `confirmCardSetup` and `confirmCardPayment`. A script added by our nonced bundle is trusted under `'strict-dynamic'`.
- **Only the Card Element for now.** Apple Pay and Google Pay (the Payment Request Button) wait until there is a domain to register with Stripe.
- **The CSP gains Stripe's origins only when `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` is set:** `frame-src` js.stripe.com and hooks.stripe.com, `connect-src` api.stripe.com, and js.stripe.com in `script-src` for browsers without `'strict-dynamic'`. These origins are UNVERIFIED until the first test-mode run in a browser.
- **With the fake provider** the same form shows a choice of test cards (works, declined, not enough funds, asks for 3-D Secure) and calls the API's fake-only endpoints. The fake 3-D Secure step is a button. The API refuses those endpoints unless the fake provider is running.
- **The event page reads one endpoint for the viewer's money,** `GET /v1/events/{id}/payment/me`, rather than widening the shared event detail.

## Consequences

- No new dependency or lockfile change, and nothing from Stripe loads on pages that don't take a card.
- Our types for Stripe.js can drift from Stripe's. The surface is three calls, and the first test-mode run checks it.
- The paid flows can be clicked through locally and in CI without a Stripe account.
- Apple Pay and Google Pay are missing from 4.2 at first; the inventory lists them.

## Alternatives

- **`@stripe/stripe-js` and `@stripe/react-stripe-js`:** the usual choice and better typed. Rejected for now to keep the lockfile out of this change while other sessions edit it; worth switching to once the account exists, and nothing else would change.
- **The Payment Element:** one field for cards, wallets and more. Needs an account to configure payment methods; revisit with Apple Pay and Google Pay.
- **Stripe Checkout (hosted page):** less to build, but it takes people off Outpost for every commit and doesn't fit holds placed days later off-session.
