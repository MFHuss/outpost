# ADR 0048: Transfers whose outcome is unknown, reversals capped at the open debt, and a sweeper

- **Status:** Proposed (2026-12-12)
- **Date:** 2026-12-12
- **Refines:** [ADR 0033](0033-early-payout-implementation.md), [payments.md](../architecture/payments.md#payout-timing)

## Context

ADR 0033 writes a transfer row first, then calls Stripe, then records the answer. Review of PR #49 found two sequences where that still loses or doubles money.

1. **A reversal and netting recover the same debt.** The host cancels event A after a 1500 early payout, and the refunds leave A with a 1500 debt. The reversal's call fails for a transient reason and waits for the queue's retry. Meanwhile event B's final payout nets the 1500 from A (netting runs under the per-host lock; `recover` took no lock and had no cap). Then the reversal succeeds, and A shows the host owed 1500 on a cancelled event: the host paid the debt twice.
2. **A transfer that lands after the cancel looked for it is never recorded.** `send` reads the event as confirmed and calls Stripe. While that call is on its way, the host cancels; `recover` asks Stripe (`findTransfer`), finds nothing yet, and marks the row `failed`. Then the transfer lands, but the worker dies before recording it. The job's retry reaches `early()`, which does nothing for a `failed` row, so the money is never recorded or taken back.

Two rules constrain any fix. Stripe is never called inside a database transaction (a slow call would hold row locks for seconds). So the host's lock cannot be held across the call either.

## Decision

- **Two new transfer states that mean "outcome unknown"** (migration `20261212100000_transfer_outcome_unknown`):
  - `sending`: a call to Stripe may have been made and its answer is not recorded;
  - `reversing`: a reversal of `reversal_cents` was asked for and its answer is not recorded.
  - Rows in these states are settled only by asking Stripe. The payout history shows them as `pending` and `paid`, so the API contract does not change.
  - Earlier code wrote `pending` before calling Stripe, so a `pending` row it left may have been sent. A data-only migration (`20261212120000_transfer_pending_rows_to_sending`, separate because Postgres does not allow a new enum value in the transaction that added it) moves existing `pending` rows to `sending`, so they are settled by asking.
- **`send` claims the row before the call.** Under the event's row lock, after checking the event still stands, it moves the row from `pending` to `sending`, commits, then calls Stripe. The cancel takes the same lock.
  - A `pending` row on a cancelled event therefore never reached Stripe, and is dropped (`failed`) without asking.
  - A `sending` row may have. A retry of a `sending` row asks Stripe first (`findTransfer`, by transfer group and our row id) and only sends again under the same key if nothing is there. Before that second call it claims the row again, as the first claim does: under the event's row lock, after checking the event still stands, with a new claim time. Asking first also covers a retry after Stripe has forgotten the key (24 hours, UNVERIFIED).
- **Not found is only final after a grace period.** On a cancelled event, a `sending` row that Stripe has no record of is dropped only once its latest claim is more than `TRANSFER_STALE_MS` (15 minutes) old. The grace period counts from the latest call, not the first: a message redriven from the dead-letter queue long after the first claim makes a new call (review of #51). Until then a call may still be on its way and land after the lookup, which is sequence 2. The row stays `sending`, and the sweeper looks again. 15 minutes is far longer than one call with the SDK's own retries (stripe-node's default timeout is 80 seconds, UNVERIFIED).
- **A reversal is capped at the debt still open, decided under the host's lock.** `recover` works out the amount in a transaction under the same per-host advisory lock that final payouts and netting take, then writes it (`reversal_cents`, status `reversing`) and commits. Only then does it call Stripe. The answer is recorded under the lock again.
  - The open debt is the event's `host_payable` balance, plus the host's part of refunds written but not yet posted (they post when Stripe answers, which may be after the reversal is decided), less what other in-flight reversals on the event already cover. What netting has moved out is already in the balance.
  - The amount is `min(transfer not yet reversed, open debt)`. If that is 0, `reversal_cents` is set to 0 and nothing is called: netting already recovered it.
  - Netting skips the part of a debt that a `reversing` row covers. If Stripe refuses the reversal, the row goes back to `paid` with `reversal_cents` kept (so it is not asked again), and the debt is nettable again.
  - A retry of a `reversing` row asks Stripe for the transfer's reversed amount first, and records it if the reversal already went through.
- **An hourly sweeper** (`pay_transfer_sweep`, `TransferSweeper`) settles rows the queue lost track of, including those whose message went to the dead-letter queue. It takes up to 50 rows of each kind, oldest first:
  - `pending` or `sending` rows not touched for `TRANSFER_STALE_MS`: a `sending` row is looked up at Stripe and recorded if found. If not found, it goes back to `pending`. Then `send` sends it, or drops it if the event no longer stands.
  - `reversing` rows not touched for `TRANSFER_STALE_MS`: resumed as above.
  - `paid` transfers on a cancelled event with no reversal decided: `recover` runs.

  It uses the same code paths as the queue. Each asks Stripe before calling it again, so a sweep that races a redelivered message is harmless. A failure on one row is logged (`payout_transfer_sweep_failed`) and does not stop the run.

## Consequences

- No new provider call happens inside a transaction, and no lock is held across one.
- An early payout whose outcome is unknown on a cancelled event can take up to about 75 minutes (the grace period plus one sweep interval) to be settled. The money is correct throughout: the row is never counted as paid until Stripe says so.
- An early transfer still `pending` or `sending` holds up the final payout until the row is settled. The final job does not throw (the queue's retries would end in the dead-letter queue within minutes, long before the sweeper settles the row, and nothing would book the job again). It books itself again an hour later, at most 24 times (`FINAL_WAITS`); after that it logs `payout_final_blocked` at error level. When the sweeper later settles the early row on a completed event that has no final transfer and no final job booked, it books the final job again (`payout_final_booked_by_sweep`). A redelivered `payments.job_due` message for a job booked again for later does nothing, so it cannot use up the waits. A retried `send` whose row's key or amount changed while it asked Stripe throws, and the retry reads the row again (reviews of #51).
- Stripe's transfer list must filter by `transfer_group` and show a transfer made a moment ago (UNVERIFIED, as in ADR 0033). If the list lagged by more than the grace period, a transfer could be sent twice. The nightly reconciliation would report it as a difference.
- **Open item (review of #51): a lagging list on a cancelled event.** A `sending` row that Stripe's list does not show after the grace period goes to `failed`, which is final: the sweeper never looks at `failed` rows. If the list lagged by more than 15 minutes and the transfer did land, a transfer on a cancelled event is never recorded or taken back; only the nightly reconciliation's balance difference would show it. A second lookup about 24 hours later would close this, but only for rows that had been `sending`, and without a schema change those cannot be told apart from rows dropped while still `pending` (never sent) or refused by Stripe: all three are `failed` with no provider id. Not done in #51, which leaves `schema.prisma` alone. Options: a nullable `failed_unseen_at` column written when "not found" drops a `sending` row, which the sweeper asks about once after 24 hours (recommended); or ask about every `failed` row on an event that no longer stands, once, in a window 24 to 26 hours after it failed (a read-only call, but bounded only by the sweep window, and it also asks about rows that never reached Stripe).
- The cap reads refunds that are still `pending`. If one of those refunds then fails (rare for cards), the host was asked for slightly more than their final debt. The refund failure is already logged for a person to follow up.
- **Rollback.** Postgres cannot drop an enum value. The migration's header gives the steps: settle every `sending` and `reversing` row first (the sweeper does it), then recreate `transfer_status` without the two values, drop `reversal_cents` and the index, and deploy the earlier code. Before that, check that no `payments.recover_transfer` message is queued: the earlier code would reverse again a transfer that netting already recovered.

## Alternatives

- **Hold the host's lock across the reversal call.** This is simplest, but it breaks the rule that Stripe is never called inside a transaction. A slow Stripe call would hold up every payout for that host.
- **Cap the reversal at the ledger balance alone, without pending refunds.** A reversal decided before the refunds post would then take nothing back. The host would keep the early payout until a later event netted it, or for good if they never host again.
- **Treat "not found" as final straight away, as before.** This is sequence 2: a call still on its way lands after the lookup and is never recorded.
- **Reconcile only through the nightly job.** That job compares Stripe's balance history with the ledger and reports differences. It does not know which row a transfer belongs to and does not settle anything. The sweeper does that work, and the nightly job stays a check on it.
