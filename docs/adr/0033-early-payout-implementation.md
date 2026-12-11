# ADR 0033: Implementing host payouts: two transfers, trust by record or by hand, recovery and netting

- **Status:** Proposed (2026-12-11)
- **Date:** 2026-12-11
- **Refines:** [ADR 0014](0014-host-payout-timing.md), [payments.md](../architecture/payments.md#payout-timing)

## Context

ADR 0014 decided the payout timing: an early part for trusted hosts and the rest after the event plus a dispute buffer. Building it raised questions that ADR doesn't answer:
- when "the captured funds are available";
- what "identity verified" means in code;
- how founding hosts with no history can qualify, as payments.md asks;
- what happens when an early payout can't be taken back.

## Decision

- **Two transfers per event at most,** one row each in `transfers`, unique on `(event_id, part)`. The idempotency key is `transfer:<event>:<part>`.
  - The amount is fixed when the row is written, before the provider is called, so a retry after a crash replays the same transfer.
  - Ledger postings are `early_transfer` and `transfer`, keyed per transfer row.
- **What the host is owed** is the balance of the event's `host_payable` ledger account. Captures add to it; refunds, transfers and recoveries take from it. Nothing else is computed separately.
- **Early part:** a `pay_payout_early` job is booked when go/no-go confirms the event, if the host is trusted at that moment.
  - It runs `PAYOUT_FUNDS_DELAY_BUSINESS_DAYS` business days later (default 3, from payments.md; UNVERIFIED for our account, and holidays aren't counted).
  - When it runs it checks again that the event is confirmed and the host still trusted.
  - The amount is `PAYOUT_EARLY_SHARE_BPS` of what's owed (default 50%), capped at `PAYOUT_EARLY_CAP_CENTS` (default CAD 500).
- **Final part:** `pay_payout_final` runs at the event's end plus `PAYOUT_DISPUTE_BUFFER_DAYS` (default 7).
  - It pays what's still owed, less any debt the host has on another event (netting, below), and then marks the event `paid_out`.
  - If the payout account can't take payouts at that moment, the job tries again a day later.
- **Trusted** means:
  - the payout account is `active` with payouts enabled. That is how "identity verified" is read: Stripe enables payouts only after its own identity checks (UNVERIFIED for Express accounts in Canada);
  - and either at least `PAYOUT_EARLY_MIN_EVENTS` (default 2) paid events completed with no paid event cancelled by the host after it confirmed, or `trusted_override` set by an operator.
- **Founding hosts are trusted by hand.** `pnpm --filter @outpost/api admin:trust-host <email or @username> [--revoke]` sets `payment_accounts.trusted_override` and writes the audit log. There is no admin screen for it yet (M5).
- **Host cancels after an early payout:**
  - attendees are refunded in full by the refunds code;
  - the early transfer is reversed through a `payments.recover_transfer` message, posted as `transfer_recovery`;
  - the payout jobs are cancelled.
- **A reversal that fails** (the connected account has already paid the money out) leaves the event's `host_payable` positive: the host owes it. The host's next final payout nets it off with an `adjustment` posting before transferring the rest. Nothing chases the debt outside payouts yet.
- **Onboarding** uses Stripe-hosted Connect Express onboarding:
  - a link from `POST /v1/me/payout-account/onboarding`;
  - status from the `account.updated` webhook, or from `POST /v1/me/payout-account/refresh` when the host comes back;
  - accounts created with country CA and the transfers capability (UNVERIFIED parameters, checked against stripe-mock only).

## Consequences

- Nobody qualifies for early payout at launch without the override, as payments.md predicted; founding hosts need an operator to run the CLI.
- With the 48-hour go/no-go default, the early job usually runs after the event, as payments.md's table shows. It is harmless then (it just pays the share sooner than the final part).
- Debts are bounded by the early cap per event, and they come off future payouts automatically. A host who never hosts again keeps the money: that loss is Outpost's, within the cap.
- Disputes are not handled yet. The dispute buffer delays the final payout, but a dispute arriving after it is not recovered. Recorded in open-questions.

## Alternatives

- **Stripe's destination charges or `source_transaction` on transfers.** These would tie each transfer to a charge's availability, but they don't fit one transfer for many charges. Our separate charges and transfers model is already decided (payments.md).
- **Computing "owed" from payments and refunds.** That would duplicate the ledger and drift from it; the ledger is the record.
- **Trust as a role in `user_roles`.** That mixes moderation roles with money, and trust belongs to the payout account, not the person.
