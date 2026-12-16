# ADR 0032: Nightly payments reconciliation against the provider's balance history

- **Status:** Proposed (2026-12-11)
- **Date:** 2026-12-11
- **Refines:** [payments.md](../architecture/payments.md#internal-ledger), [ADR 0031](0031-payments-ledger.md)

## Context

payments.md asks for a nightly job that compares the ledger with Stripe's balance transactions and raises an alert on any difference. It doesn't say which provider objects match which postings, how to handle money that moves near midnight, where results are kept, or how the alert reaches a person.

## Decision

- **A scheduled job in the worker.** `pay_reconcile` runs at 10:00 UTC (3 or 4 a.m. in Calgary) and checks the previous UTC day. Each run books the next one. When the worker starts it books the first run if none is scheduled. Like every payment job it goes through `scheduled_jobs` and the payments queue, never the web process.
- **What matches what.** The provider's balance lines for the window are matched to ledger transactions by the provider id stored in `external_id`:

  | Provider line | Ledger posting | Compared on |
  |---|---|---|
  | payment / charge (source = charge) | `capture` | `platform_clearing` |
  | the same line's fee | `fee` | `stripe_fees` |
  | refund / payment_refund (source = refund) | `refund` | `platform_clearing` |
  | refund_failure (a refund the bank returned; source = refund) | the `adjustment` that reversed it | `platform_clearing` |
  | transfer | `transfer` or `early_transfer` | `platform_clearing` |
  | transfer reversal (transfer_refund; source = the transfer) | `transfer_recovery` | `platform_clearing` |

  Lines of other kinds (the provider's own adjustments, disputes) are counted as "ignored" until the ledger tracks them.

  Some `adjustment` postings have no provider line, because no money moved there: debt netted between a host's events, credit carried to their next payout, and a failed refund that staff settled outside the app (`admin:settle-refund`, added 2026-12-16). They carry no `external_id`, so the comparison skips them.
- **Three kinds of difference:** missing in the ledger, missing at the provider, and an amount that differs.
- **Midnight.** Both sides are read with an hour of slack on each side of the window. An item counts only in the window its own timestamp falls in, but it can be matched against the other side's item just across the boundary. A capture that Stripe dates 23:59 and the ledger dates 00:01 is therefore not a difference.
- **Results are kept.** Each run is upserted into `reconciliation_runs`, one row per window, holding totals and every difference. Re-running a window replaces its row. A job with `windowStart` and `windowEnd` in its payload re-checks a chosen window.
- **The alert is a log line.** A mismatch is logged at error level with the fixed message `payments_reconciliation_mismatch`, and a failed run with `payments_reconciliation_failed`. A CloudWatch metric filter and alarm on each message tells a person (`infra/modules/environment/alarms.tf`; written, not deployed).
- **The matching rules are a pure function** (`compare` in `reconciliation.ts`), unit tested without a database or provider. An e2e test runs a real window against the fake provider.

## Consequences

- Every money movement the provider knows about and the ledger doesn't (or the reverse) shows up within a day.
- The ledger must store the provider's id on every posting that moves money: the charge id for captures and fees, the refund id for refunds, and the transfer id for transfers. The payment code already does this.
- Disputes and the provider's own adjustments are not reconciled yet. They are counted, not matched. This table grows when dispute handling is built.
- The fake provider's balance history follows the same rules, so the e2e tests exercise the matching.

## Alternatives

- **Compare per-day totals only.** Simpler, but it can't say which payment is wrong, and amounts that cancel out hide each other.
- **Stripe's reconciliation reports (Sigma or the payout reconciliation report).** These are useful for the accountant, but they are not an alert, and the API for them is UNVERIFIED for our account type.
- **Reconcile in real time from webhooks.** Webhooks are what we would be checking, so they can't be the check.
