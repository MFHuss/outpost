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

## `dispute`

Message `payment_dispute` (added 2026-12-22). A cardholder disputed a charge with their bank. The provider takes the amount and a fee from the platform's balance, and the bank decides after a deadline to respond ([how disputes work](https://docs.stripe.com/disputes/how-disputes-work), [on Connect platforms](https://docs.stripe.com/connect/disputes), read 2026-12-22). **The app only tells you.** It moves no money, posts nothing to the ledger, and still pays the host as if nothing had happened. The nightly reconciliation counts the money as "ignored", not as a difference, so this alarm is the only sign.

It fires on `charge.dispute.created`, `charge.dispute.funds_withdrawn` and `charge.dispute.closed`, and on `charge.dispute.updated` while `status` ends in `needs_response`: an appeal can bring a new `respondBy` that way. Expect it at least twice per dispute, and again if the dispute changes before you respond. The line has `type`, `disputeId`, `status`, `reason`, `amountCents`, `respondBy`, `paymentId`, `eventId` and `providerPaymentIntentId`. Other dispute events log the same message at info level. The line has no names or evidence, on purpose; keep them out of tickets too.

1. **Opened:** open the dispute in the Stripe Dashboard (Disputes; UNVERIFIED) by `disputeId` and respond before `respondBy`: send evidence or accept it. A `status` that starts with `warning_` is an inquiry: no chargeback yet, but it can become one if nobody answers.
2. **Do not refund a payment that has an open dispute**, in the app or in the Dashboard, without a second person: the cardholder could get the money twice. If a refund already went out (`select status, amount_cents from refunds where payment_id = '<paymentId>'`), use it as evidence.
3. **Check whether the host is paid yet:** `select part, status, amount_cents from transfers where event_id = '<eventId>'`. A trusted host gets an early part a few business days after the event is confirmed; the final part goes out 7 days after the event (`PAYOUT_DISPUTE_BUFFER_DAYS`) and pays whatever is still owed. To hold back both while a person decides, with a second person: `update scheduled_jobs set status = 'cancelled' where schedule_name in ('pay_payout_early-<eventId>', 'pay_payout_final-<eventId>') and status = 'scheduled' returning schedule_name, run_at`. Write down the rows it returns: those are the ones you held. This holds the whole event's payout, so tell the host. To let them go, name only the rows you held: `update scheduled_jobs set status = 'scheduled' where schedule_name in (<the ones you held>) and status = 'cancelled'`. Leave `run_at` alone: a job whose time has passed is picked up by the worker's sweep, and one still ahead must not pay early.
4. **Closed:** `status` says how. `won`: the money comes back; release a payout you held. `lost`: Outpost carries the loss. Taking it back from the host is not built and not decided ([open-questions.md](../open-questions.md), Disputes); write the amount in the ticket so it can be posted later, and release or settle the payout you held. `warning_closed`: the inquiry ended without a dispute.
5. `paymentId` is null when the charge is not one the app knows. The money still left the platform's balance: find the charge by `providerPaymentIntentId`.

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
Steps 2 and 4 are either/or: the app sends the refund again (step 2), or a person pays by hand (step 4), never both.

2. First look in the ticket for this refund for an entry saying a hand payment has started (step 4). If there is one, stop here: do not book the job or redrive its message, and finish step 4 instead. If there is none, and the provider has no record of the refund and is answering again, book the job again so the app sends it under the same key, with a fresh 12 hours: `update scheduled_jobs set status = 'scheduled', run_at = now(), payload = jsonb_build_object('refundId', '<refundId>') where schedule_name = 'pay_refund_retry-<refundId>'`. The poller picks it up on its next pass.
3. Never refund it from the Stripe Dashboard alone: the app would not record it, and the job above would pay the person a second time.
4. To pay the person another way (an e-transfer from support, say), check first, pay second, record third (changed 2026-12-16, review of #123). Do not redrive its dead-lettered message while you do this. The commands on this page are written for a checkout; the deployed image has no pnpm, so there run `node dist/cli/settle-refund.js` with the same arguments as a one-off task from the worker's task definition (a pending refund needs the worker's configuration).
   1. Check, before anyone pays: `pnpm --filter @outpost/api admin:settle-refund <refundId> --check-only`. It refuses while the refund is still queued, still being tried, or less than 12 hours and 15 minutes from its first send (so no call can still be on its way); then it asks the provider for a refund with that `refund_id`. It settles nothing, and says one of three things:
      - the provider refunded it: the app records it as refunded and tells the person. Do not pay. (If someone already paid them by hand, get that back.)
      - the provider has it and has not finished: the app keeps its id and records the answer when it comes. Do not pay; check again later.
      - the provider's copy failed, or the provider has no record of it: the refund is now `failed` (or stays `pending`), and the output says to pay by hand now.
   2. Pay the person only when the check said so. BEFORE paying, write in the ticket for this refund that a hand payment for it is starting (who, how, when). From then on nobody books its job again (step 2) or redrives its dead-lettered message, even if the recording below has not happened yet.
   3. Record it with a second person: `pnpm --filter @outpost/api admin:settle-refund <refundId> --paid-by <outpost|host> --reason "<how>"`. It runs the same checks again; if the provider shows the refund now after all, it records that instead and settles nothing (the person was paid twice: get the hand payment back). Once settled the refund is `succeeded`, nothing in the app sends it again, and the host's payout no longer keeps it back.

   A record the provider shows only after it was settled (a list that lagged, UNVERIFIED) logs `payment_refund_succeeded_after_failure` (below): the person was then paid twice.

## `request-invalid`

Message `payment_request_invalid`. The provider refused to place a hold as an invalid request, not as a card decline (`PaymentEngine.execute`): a test key used with live data, a customer or card missing at the provider, a key reused with other parameters. Added 2026-12-16 (review of #106): before, this told the guest to fix their card. Now nobody is told anything; the payment stays unanswered and is tried again like one during an outage (`pay_hold_retry`, or `pay_place_retry` on the page), and if it never goes through the person loses the spot with the notice that says it was a problem on our side. The line has `paymentId` and the provider's `code`.

1. Read the error's message and `code`. A key or mode mix-up is a deploy problem: fix the configuration; the tries still running then go through.
2. A card or customer missing at the provider for one person: look them up in the Stripe Dashboard (UNVERIFIED) and open a ticket.

## `check-overdue`

Message `payment_check_overdue`, from the hourly `pay_transfer_sweep`. A payment cancelled because the provider had no record of it is asked about again a day later (`pay_place_recheck`), and the person was told "we're still checking". This line means the check is still open a day after that lookup was due: the provider has not answered it, or its run died (the job is `done` with nothing booked after it). It is logged every hour while the check is open. The line has `paymentId`, `participationId`, `eventId`, `canceledAt` and the job's state.

1. Look for a PaymentIntent with metadata `payment_id` = `<paymentId>` in the Stripe Dashboard (UNVERIFIED).
2. If the provider answers again, book the check once more: `update scheduled_jobs set status = 'scheduled', run_at = now() where schedule_name = 'pay_place_recheck-<paymentId>'`. Its run records what it finds and sends the person their one answer.
3. If the job keeps failing, read the worker logs for `pay_place_recheck` errors and the payments dead-letter queue.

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

Message `Refund failed`. The provider accepted a refund and later reported it failed or cancelled (rare for cards: an expired or closed account). The line has `refundId`. A refund the provider refused (`refund-refused`) also logs this line, so both alarms fire together; work it there. The attendee has been sent "Your refund didn't go through", which says we will contact them, with no date.

1. Find the refund and its payment as above.
2. Check the reason on the refund in the Stripe Dashboard (UNVERIFIED).
3. Contact the person to return the money another way, then record it with `admin:settle-refund` as in `refund-refused` above, with a second person. Until then the host's payout keeps the amount back.

## `refund-returned`

Message `payment_refund_returned`. A refund the provider first reported as succeeded was later reported as failed: the bank turned it down and the money is back on the platform's balance (`cameBack` in `refunds.ts`). The ledger posting is reversed and the person's payment state is `refund_pending` again. They were sent "Refunded" earlier and have now been sent "Your refund didn't go through", which says we will contact them, with no date. Nothing is retried. The line has `refundId`, `paymentId` and `amountCents`.

1. Find the refund and its payment: `select payment_id, amount_cents, provider_refund_id from refunds where id = '<refundId>'`.
2. Check the failure reason on the refund in the Stripe Dashboard (UNVERIFIED).
3. Contact the person and return the money another way, then record it with the `settle-refund` command (`settle-refund.ts`) so the ledger and the host's payout match. Never refund it again from the Stripe Dashboard alone.

## `refund-succeeded-after-failure`

Message `payment_refund_succeeded_after_failure`. A refund recorded as `failed` was later reported as succeeded, and the app then read the refund back from the provider, which also said `succeeded` (`Refunds.lateSuccess`). A "succeeded" message the provider no longer agrees with logs only a warning, `Late refund success not confirmed`. `failed` is final in the app, so nothing changes there. The attendee, who was told the refund did not go through, is sent "Refunded". The line has `refundId`, `paymentId`, `amountCents` and `settledByHand`.

1. First, open the refund in the provider's dashboard (Stripe: Payments, then the payment, then its refunds; UNVERIFIED) and check that it shows as succeeded and that no later failure or return follows it. If it failed or was returned after all, this is not a late success: work it as `refund-returned` above and stop here.
2. If `settledByHand` is true, the person was paid twice: once by hand and once by the provider. Decide with a second person whether to ask for the money back.
3. If it is false and the dashboard confirms the refund, a follow-up for the earlier failure may still be open: close it, so the person is not paid a second time.
4. Either way, the ledger does not show the provider's refund: record it with a second person, and expect the next reconciliation to report it until then.

It is logged once per refund: a repeat of the same message, or two at once, finds the correction already sent (decided under the event's lock).

## `refund-late-unchecked`

Message `payment_refund_late_unchecked`. A refund recorded as `failed` was reported as succeeded, and the provider did not answer when the app tried to read it back, on any of `LATE_REFUND_LOOKS` (5) tries an hour apart (`pay_refund_check`). Nothing was changed and the attendee was not told. The line has `refundId`, `paymentId`, `amountCents` and the last error.

1. Open the refund in the provider's dashboard (UNVERIFIED) and see whether it succeeded.
2. If it did, work it as `refund-succeeded-after-failure` above, and tell the attendee by hand that the refund reached them.
3. If it failed or was returned, nothing more is needed here: the earlier `refund-returned` or `refund-failed` follow-up stands.

## `payout-withheld`

Message `payout_withheld_for_refunds`. A host's final payout left out money still owed to attendees as refunds (a refund that failed or came back, not yet settled). That money stays on the event's ledger account. The line has `eventId` and `withheldCents`. It is logged at error level (and alarms) on the first run and whenever the amount withheld changes; a final payout booked again the next day (the host's account cannot take payouts) with the same amount logs the same message as a warning, so the alarm does not fire every day.

1. Find the refunds on the event: `select r.id, r.status, r.amount_cents from refunds r join payments p on p.id = r.payment_id where p.event_id = '<eventId>' and r.status <> 'succeeded'`.
2. Work each failed one as in `refund-returned` above; a pending one may still go through.
3. After `settle-refund`, check the host's next payout matches the ledger (`refundsOwed` in `payouts.ts` decides what is withheld).

## `cancel-given-up`

Message `payment_cancel_given_up`. Cancelling a payment at the provider was refused, or the payment was still processing, on every one of `CANCEL_MAX_LOOKS` (30) looks by `pay_cancel_retry` (`engine.ts`), so the app stopped asking. A new request to cancel the same payment (the spot goes again, say) starts counting from one. The line has `paymentId` and `attempt`.

1. Find the payment: `select status, provider_payment_intent_id, participation_id from payments where id = '<paymentId>'`.
2. Look at the PaymentIntent in the Stripe Dashboard (UNVERIFIED). A hold that is still open can be cancelled there; an uncaptured hold also lapses on its own after about 7 days (UNVERIFIED).
3. If it was charged, check its webhook was recorded (`payments.status = 'captured'`) and that a refund follows when nobody holds the spot (`captured-without-spot`).

## `card-detach-given-up`

Message `payment_card_detach_given_up`. Someone deleted their account and a saved card could not be detached at the provider in ten tries over about three days (`CardsService.detachDeleted`). The account is deleted and the app never uses the card, but it is still attached to the Stripe customer. The line has `cardId`, `attempt` and the last error's `code`.

1. Find the card: `select payload->>'providerPaymentMethodId' from scheduled_jobs where schedule_name = 'pay_detach_card-<cardId>'`.
2. If the provider is answering again, let the app do it: `update scheduled_jobs set status = 'scheduled', run_at = now(), payload = payload || '{"attempt": 0}' where schedule_name = 'pay_detach_card-<cardId>'`. It starts ten new tries.
3. If it is refused again, detach the payment method in the Stripe Dashboard (UNVERIFIED), then clear the job's copy of its id: `update scheduled_jobs set payload = '{}' where schedule_name = 'pay_detach_card-<cardId>'`.
