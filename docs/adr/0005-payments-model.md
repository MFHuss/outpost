# ADR 0005: Payments: commit → hold → charge at go/no-go, separate charges and transfers

- **Status:** Accepted (design). The Stripe facts must be verified before implementation. Payout timing is refined by [ADR 0014](0014-host-payout-timing.md).
- **Date:** 2026-09-29

## Context

v1 placed a card hold when someone joined, but holds expire within roughly 5–7 days, so events planned further ahead can't keep one. v1 also routed money to the creator when the hold was placed, which conflicts with paying venues directly. Canada's drip-pricing rules also require all-in prices.

## Decision

- **Stripe** is the payment provider (PaymentIntents, SetupIntents, Connect Express, Identity).
- **Joining saves the card** (SetupIntent). **Holds are placed off-session at most 3 days before capture.** **Capture or release happens at a go/no-go time** set on every paid event.
- **Separate charges and transfers:** charges land on the platform; transfers go to the host's or venue's connected accounts after the event plus a buffer.
- **An internal double-entry ledger** plus nightly reconciliation against Stripe.
- **All-in prices everywhere;** no fees added at checkout.

Full design: [../architecture/payments.md](../architecture/payments.md).

## Consequences

- The hold-expiry problem goes away, and one flow supports every payout target.
- Outpost is closer to merchant of record. That affects Stripe platform review, disputes and GST. **Legal and accounting sign-off needed.**
- More moving parts (scheduler, ledger) to build. They are also the strongest technical portfolio material.

## Alternatives considered

- **Charge on join, refund if the event doesn't happen:** simpler, but refunds don't return Stripe's fees, and "you were charged" undercuts the promise.
- **Destination charges to the creator (v1):** blocks venue payouts and multi-party splits.
