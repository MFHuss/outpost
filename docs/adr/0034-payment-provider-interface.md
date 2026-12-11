# ADR 0034: Payment provider behind an interface, an in-memory fake, and stripe-mock in CI

- **Status:** Accepted (Fahad accepted it on 2026-12-11)
- **Date:** 2026-12-11
- **Related:** [ADR 0005](0005-payments-model.md), [ADR 0006](0006-async-and-scheduling.md)

## Context

M3 is built before the Stripe account exists. The code has to run, and the flows have to be tested, including failures that are hard to cause against a real provider: a duplicate webhook, a worker killed between Stripe capturing and our database recording it, a hold that expired. The Taggr lesson is that integrations go behind one interface plus a registry.

## Decision

- **`PaymentProvider`** (`apps/api/src/payments/provider/types.ts`): customers, SetupIntents, PaymentIntents (hold, charge, capture, cancel), refunds, Connect accounts and onboarding links, transfers and reversals, balance history, and webhook verification. Results are reduced to what the flows read; nothing outside `provider/` imports the Stripe SDK.
- **Registry** (`provider/registry.ts`), chosen by `PAYMENTS_PROVIDER`:
  - `stripe`: the official `stripe` SDK. Needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
  - `fake`: in memory, allowed only when `APP_ENV=local` (env validation refuses it elsewhere).
  - `none` (the default): paid events are off, and the API and the web say so. Deployed environments stay on `none` until the account exists, so a deploy doesn't fail and nothing pretends to take money.
- **Idempotency keys** are built from our row id and the operation (`hold:<payment id>`, `capture:<payment id>`), stored on the row, and sent with every call that creates or moves something. A retry after a crash repeats the same call.
- **The fake** replays the first response for a repeated key (and refuses a key reused with other parameters), mimics Stripe's test cards (declined, insufficient funds, 3-D Secure), lets a test expire a hold, inject a failure before a call, or "crash" after a call took effect, keeps a balance history, and signs its webhooks with Stripe's scheme so they go through the same endpoint and signature check.
- **stripe-mock** (Stripe's official mock server, pinned by digest) runs as a CI service. A contract test points the Stripe provider at it, which checks every request shape against Stripe's OpenAPI description. stripe-mock is stateless, so the flows are tested on the fake, not on it.
- **Webhook signatures** are checked over the raw body (`rawBody: true` in Nest): the SDK's check for Stripe, the same HMAC scheme for the fake. A unit test checks our implementation against the SDK's test-header helper.

## Consequences

- Every payment flow runs end to end in CI with no account, including the failure cases.
- What the fake gets wrong about Stripe, the tests get wrong too. The behaviour it mimics is listed in its file, and each item is UNVERIFIED until checked in Stripe's test mode: hold windows and `capture_before`, the status of a declined off-session payment, transfer reversals, balance transaction types, and the fee on refunds.
- Moving to another provider means one class and one registry line, plus the Connect equivalent.

## Alternatives considered

- **Test against Stripe test mode in CI:** needs the account and network access, is slow, and can't simulate a crash between Stripe and the database.
- **stripe-mock only:** it can't hold state, so a hold followed by a capture can't be tested.
- **Mock the SDK in each test:** ties tests to SDK call shapes and repeats the fake's work in every file.
