# Payments alarms runbook

What each payments alarm means and the first three things to check. Last reviewed 2026-12-16. Nothing here has run against live Stripe yet; every Stripe Dashboard detail is **UNVERIFIED**.

## How the alarms work

The payments code in `apps/api/src/payments` logs a fixed pino message (`msg`) at error level when something needs a person. `infra/modules/environment/alarms.tf` has one CloudWatch metric filter per message on both the API and the worker log groups (the API handles webhooks, the worker runs the jobs), and one alarm per message in the `Outpost/<env>` namespace. A single matching line in 5 minutes sets the alarm off. It goes to the environment's alerts topic like every other alarm ([ADR 0043](../adr/0043-alarms-and-on-call-routing.md)): email, plus the on-call tool once one is set.

The alarm returns to OK 5 minutes later on its own. **OK does not mean fixed**: these are one-off events, so work the case until it is closed.

The same lines also count towards the generic `<env>-api-errors` or `<env>-worker-errors` alarm, so expect that one too.

Each log line carries ids (event, transfer, refund, payment or reconciliation run). To find the line, open CloudWatch Logs Insights on `/ecs/outpost-<env>-api` and `/ecs/outpost-<env>-worker` and run:

```
fields @timestamp, @message
| filter level >= 50 and msg = "payout_transfer_refused"
| sort @timestamp desc
| limit 20
```

Log group names are as the `ecs-service` module creates them; check them in the console the first time.

If a message is renamed in the app, its alarm would stop firing. The offline `terraform test` in `infra/modules/environment/tests` fails when any alarmed message no longer appears in `apps/api/src/payments`.

## `reconciliation-mismatch`

Message `payments_reconciliation_mismatch`. The nightly job ([ADR 0032](../adr/0032-nightly-payments-reconciliation.md), `reconciliation.ts`) compared a day of the provider's balance with the ledger and they differ. The line has `runId`, `count` and the first 20 `differences`.

1. Read the run: `select status, summary from reconciliation_runs where id = '<runId>'`. Each difference is `missing_in_ledger` (the provider moved money we did not record), `missing_at_provider` (we recorded money the provider has no line for) or `amount_differs`.
2. For each `externalId`, find the object in the Stripe Dashboard (UNVERIFIED) and the matching `ledger_transactions` row. A webhook that has not been processed yet, or a line near the window edge, explains most one-off differences; the next night's run should then be clean.
3. If it is still different after the next run, treat it as a bug: do not post correcting entries by hand without a second person, and open an incident.

## `reconciliation-failed`

Message `payments_reconciliation_failed`. The nightly job threw before it could compare (provider API or database error), so that window was not checked. The line has `err` and `window`.

1. Read `err`: a provider error (keys, rate limit, outage) or a database one.
2. Check the provider's status page and the database alarms for the same time.
3. The run is stored as `failed` for that window, and the next nightly run covers only its own day. Once the cause is gone, run the missed window again: a `pay_reconcile` job with `windowStart` and `windowEnd` in its payload reruns that window and overwrites its row. There is no operator command for this yet.

## `captured-without-spot`

Message `payment_captured_without_spot`. The provider reported a capture for someone who no longer has a spot (the host cancelled while it was in flight, or it was an earlier attempt). `engine.ts` books a refund straight away through the refunds hook. The line has `paymentId`, `participationId`, `eventId` and the states involved.

1. Check the refund was created and succeeded: `select status from refunds where payment_id = '<paymentId>'`.
2. Check the event's and participation's states in the line: an unexpected pair is a state machine bug worth a ticket.
3. If no refund exists, do not refund from the Stripe Dashboard alone: the app ignores refunds it did not create (`refundObject` in `payment-webhooks.ts`), so the ledger never records it, the next reconciliation reports `missing_in_ledger`, and a later app refund would pay the person twice. Open an incident with a second person.

## Holds and refunds during a provider outage

A hold placed by the hold window and every refund go out as one queue message each. The queue tries a message five times in about five minutes, then moves it to the payments dead-letter queue, so an outage longer than that sets off the DLQ alarm. The app does not rely on that message: each hold and refund also has a job (`pay_hold_retry`, `pay_refund_retry`) that sends it again under the same idempotency key every 15 minutes, starting after the queue has given up, for 12 hours from the first send. Redriving those dead-lettered messages is safe (the same key, and a payment or refund that already has an answer is skipped) but not needed. Go/no-go waits while holds are still being tried (`payment_go_no_go_waiting`, a warning), never closer than an hour to the start. The 12 hours stay inside the time the provider remembers a key (24 hours for Stripe, UNVERIFIED): a try after that could make a second refund or hold.

## `hold-retry-given-up`

Message `payment_hold_retry_given_up`. A hold the hold window placed got no answer from the provider for 12 hours (`PaymentEngine.retryHold`), so nothing places it any more. The person keeps their spot until go/no-go, which then counts them as having no hold: they lose the spot and are told the provider could not be reached and that the spot went because of a problem on our side, not because of their card (notice `hold_unplaced`). The line has `paymentId`, `participationId` and `eventId`.

1. Check the provider's status page and the worker logs for `payment_hold_unanswered` warnings: is the outage still going on?
2. Look for a PaymentIntent with metadata `payment_id` = `<paymentId>` in the Stripe Dashboard (UNVERIFIED). There should be none. If there is one, its webhook records it; when go/no-go releases the spot, the app cancels the hold.
3. If many people of one event are affected and go/no-go has not run yet, tell the host: the event may be called off for want of holds that were never tried.

## `refund-retry-given-up`

Message `payment_refund_retry_given_up`. A refund got no answer from the provider for 12 hours (`Refunds.retry`), so nothing sends it any more. It stays `pending`, the attendee's payment shows the refund as pending, and the host's final payout keeps the amount back. The line has `refundId`, `paymentId` and `amountCents`.

1. Look for a refund with metadata `refund_id` = `<refundId>` in the Stripe Dashboard (UNVERIFIED). If there is one, its webhook should record it; if it was not recorded, open a ticket with the refund id.
2. If there is none and the provider is answering again, book the job again so the app sends it under the same key, with a fresh 12 hours: `update scheduled_jobs set status = 'scheduled', run_at = now(), payload = jsonb_build_object('refundId', '<refundId>') where schedule_name = 'pay_refund_retry-<refundId>'`. The poller picks it up on its next pass.
3. Never refund it from the Stripe Dashboard alone: the app would not record it, and the job above would pay the person a second time.

## `transfer-refused`

Message `payout_transfer_refused`. The provider refused a payout transfer to a host (`payouts.ts`). The row is set to `failed`. A refused final part is tried again a day later under a new key; a refused early part is not retried and the final part carries the whole amount. The line has `transferId`, `eventId`, `part` and the provider's `code`.

1. Read `code`: often the host's connected account cannot receive transfers yet, or the platform balance is short.
2. Check the host's `payment_accounts` row and their account in the Stripe Dashboard (UNVERIFIED).
3. If it is a final part, watch for the retry the next day; if the host must act, contact them.

## `reversal-refused`

Message `payout_reversal_refused`. A host cancelled after an early payout and the provider refused to take the early transfer back. The amount goes back to netting: the host's next final payout is reduced by it. The line has `transferId` and `code`.

1. Read `code` (often the host's balance is too low to reverse).
2. Check whether the host has another event whose final payout can absorb the amount.
3. If not, the platform carries the debt: record it and decide on recovery with the host.

## `final-payout-blocked`

Message `payout_final_blocked`. The final payout waited `FINAL_WAITS` (24) times for an early transfer that is still in flight and gave up. When the sweeper later settles the early transfer, it books the final payout again (`payout_final_booked_by_sweep`, a warning). The line has `eventId`, `transferId` and the early row's `status`.

1. Check the early transfer: `select status from transfers where id = '<transferId>'`.
2. Check the sweeper is running and not failing (`transfer-sweep-failed` below).
3. If the early row stays `sending` or `reversing`, look it up in the Stripe Dashboard (UNVERIFIED) by its transfer group `event_<eventId>`.

## `transfer-found-late`

Message `payout_transfer_found_late`. A transfer whose outcome was unknown was dropped because the provider had no record of it, and the second lookup a day later found it (`Payouts.recheckUnseen` in `payouts.ts`, ADR 0048). It is now recorded, and taken back if the event was cancelled. The line has `transferId`, `eventId` and `providerTransferId`.

1. Check the event's transfers: `select part, status, amount_cents, reversed_cents from transfers where event_id = '<eventId>'`. A final payout sent in the meantime may have paid the same money again.
2. Check the host's balance for the event in the ledger (sum `amount_cents` for account `host_payable:<eventId>` in `ledger_entries`; credits are negative): a positive sum means the host was paid more than they are owed, a debt their next final payout nets.
3. Note how late the provider's list was: if this happens more than rarely, the one-day recheck is too short.

## `transfer-sweep-failed`

Message `payout_transfer_sweep_failed`. The transfer sweeper (`transfer-sweeper.ts`, [ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md)) could not settle a transfer whose outcome was unknown. It tries again on its next run. The line has `err` and `transferId`.

1. Read `err`: a provider outage clears itself; the same transfer failing on every run does not.
2. Check the transfer's row and its history in the Stripe Dashboard (UNVERIFIED).
3. If one transfer fails on every run, open a ticket with the error; do not change its status by hand.

## `refund-refused`

Message `Refund refused by the provider`. The provider refused to create a refund (`refunds.ts`). The refund is marked `failed`. The line has `refundId` and `code`.

1. Read `code` and find the payment: `select payment_id, amount_cents from refunds where id = '<refundId>'`.
2. Check the payment in the Stripe Dashboard (UNVERIFIED): already refunded, disputed, or too old.
3. The person is still owed the money: arrange it another way, then record it with a second person by running `pnpm --filter @outpost/api admin:settle-refund <refundId> --paid-by <outpost|host> --reason "<how>"` (`--paid-by` says who gave the attendee the money; leave names and bank details out of the reason). Until it is recorded, the host's final payout keeps that amount back and the attendee's payment still shows the refund as pending ([payments.md](../architecture/payments.md)).

## `refund-failed`

Message `Refund failed`. The provider accepted a refund and later reported it failed or cancelled (rare for cards: an expired or closed account). The line has `refundId`. A refund the provider refused (`refund-refused`) also logs this line, so both alarms fire together; work it there.

1. Find the refund and its payment as above.
2. Check the reason on the refund in the Stripe Dashboard (UNVERIFIED).
3. Contact the person to return the money another way, then record it with `admin:settle-refund` as in `refund-refused` above, with a second person. Until then the host's payout keeps the amount back.
