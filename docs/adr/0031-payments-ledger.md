# ADR 0031: The payments ledger: accounts, postings and database guarantees

- **Status:** Accepted (Fahad accepted it on 2026-12-11)
- **Date:** 2026-12-11
- **Refines:** [payments.md](../architecture/payments.md#internal-ledger), [ADR 0014](0014-host-payout-timing.md)

## Context

payments.md asks for an append-only double-entry ledger and a nightly comparison with Stripe. It names example accounts but not the postings, how a balance is enforced, or how a handler that runs twice avoids posting twice.

## Decision

**Tables.** `ledger_transactions` (kind, event, the provider object it records, an idempotency key, when it happened) and `ledger_entries` (account, signed amount in cents, currency). Debits are positive, credits negative.

**Database guarantees.**
- A deferred constraint trigger refuses, at commit, any transaction whose entries don't sum to zero in each currency.
- Triggers refuse UPDATE and DELETE on both tables, and the app's database role has no UPDATE, DELETE or TRUNCATE on them (checked in CI). Corrections are new transactions.
- `idempotency_key` is unique and inserted with `ON CONFLICT DO NOTHING`. Each money movement has one key (`capture:<payment id>`, `refund:<refund id>`, `transfer:<transfer id>`...), so a webhook and a worker handler that both record a capture post it once.
- A posting is written in the same database transaction as the state change it records.

**Accounts.**

| Account | Meaning |
|---|---|
| `platform_clearing` | Money on the platform's Stripe balance: captured, not yet paid out or refunded |
| `host_payable:<event id>` | What Outpost owes the host for one event. A debit balance means the host owes Outpost (an early payout followed by a cancellation) |
| `revenue:service_fee` | Outpost's fee |
| `stripe_fees` | Stripe's processing fees |
| `dispute_losses` | Disputed money taken off the balance |

One payable account per event (not per connected account) makes "what is left to pay for this event" a single balance, which is what the final payout and the recovery case need.

**Postings.**

| Movement | Entries |
|---|---|
| Capture of the all-in price | clearing +all-in; host_payable −price; service_fee −fee |
| Stripe's fee | stripe_fees +fee; clearing −fee |
| Refund | host_payable +host part; service_fee +fee part; clearing −amount |
| Transfer (early or final) | host_payable +amount; clearing −amount |
| Recovery (transfer reversal) | clearing +amount; host_payable −amount |
| Dispute | dispute_losses +amount; clearing −amount |
| Netting a host's debt against another event | host_payable(other) +amount; host_payable(owing) −amount |

Stripe's processing fee is not returned on refunds (UNVERIFIED), so Outpost carries it, out of the service fee.

**Tax** has no account yet; a `tax` account arrives with the tax columns once the accountant decides.

## Consequences

- Any code path that moves money and forgets its posting shows up in the nightly reconciliation (ADR 0032, written with it).
- The posting builders are pure functions with unit tests that each sums to zero; the database checks again.
- Ledger rows can never be purged by the app. Retention (about six years for CRA records, UNVERIFIED) is handled outside it.

## Alternatives considered

- **A ledger library or service:** overkill at this size, and another vendor.
- **Balances stored on rows (`events.amount_owed`):** fast to read, but a second source of truth that can drift from the entries.
- **A check in application code only:** a bug or a hand-written SQL fix could still write an unbalanced transaction.
