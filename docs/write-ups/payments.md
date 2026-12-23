# Payments as built: from a hold to a host payout

*Written 2026-12-16 from the code on `main` up to PR #57. **None of this has run against live Stripe, or against a Stripe test-mode account.** The payment flows run against an in-memory fake provider, in unit and end-to-end tests, and the Stripe implementation has only been checked against stripe-mock, which validates request shapes and returns fixtures. Stripe behaviour described below that was not checked against Stripe's docs is marked UNVERIFIED. Nothing is deployed.*

The design and its rules are in [architecture/payments.md](../architecture/payments.md). This page follows the money through the code, explains why the ledger is double entry, and lists the failure-injection tests: what each one does to the system and what it showed.

## The promise and its constraint

Outpost sells spots in small events that happen only if enough people commit: "6 of 8 in, happens if 2 more by Thu 6 pm". The promise is that either the event happens and everyone pays, or it doesn't and nobody pays.

The obvious build, a card hold when someone joins, does not work for events posted weeks ahead: a card authorisation lapses after about 5 to 7 days, depending on the network and who started the payment (checked against Stripe's docs on 2026-09-29; see payments.md). So joining saves a card, and the hold is placed later, close to the decision.

## How money moves

All amounts are integer cents in CAD. The code is in [`apps/api/src/payments`](../../apps/api/src/payments); every call to the payment provider goes through one interface, [`provider/types.ts`](../../apps/api/src/payments/provider/types.ts), with a Stripe implementation ([`stripe.ts`](../../apps/api/src/payments/provider/stripe.ts)) and the fake ([`fake.ts`](../../apps/api/src/payments/provider/fake.ts)) ([ADR 0034](../adr/0034-payment-provider-interface.md)).

1. **Commit.** "Count me in" on a paid event needs a saved card (a SetupIntent confirmed in the browser or the app). The person gets a spot with `payment_state = committed`, and nothing is charged ([`commit.ts`](../../apps/api/src/payments/commit.ts); the paid state lives next to the spot, [ADR 0030](../adr/0030-paid-participation-model.md)).
2. **Hold.** Every paid event has a go/no-go time, 48 hours before the start by default. Three days before it (`HOLD_LEAD_MS` in [`timeline.ts`](../../apps/api/src/payments/timeline.ts)), a scheduled job places an off-session hold (a PaymentIntent with manual capture) for each committed person. Inside those three days the hold is placed at commit time, while the person is on the page, which also covers 3-D Secure. A failed off-session hold keeps the spot for 24 hours so the person can fix their card (`HOLD_FIX_MS`).
3. **Go/no-go.** At the go/no-go time the job counts successful holds, not commits. If the minimum is met, the event is confirmed and each hold is captured; if not, every hold is released and nobody is charged ([`engine.ts`](../../apps/api/src/payments/engine.ts)). A capture that fails after confirmation (an expired hold) does not undo the confirmation: that person's spot is released and offered to the waitlist (`PaymentEngine.captureFailed`).
4. **Refunds.** Leaving, refills from the waitlist and the host cancelling follow the refund policy in [`refund-policy.ts`](../../apps/api/src/payments/refund-policy.ts) and are sent by [`refunds.ts`](../../apps/api/src/payments/refunds.ts). A host cancel refunds everyone still in in full, Outpost's fee included; someone who had already left gets the rest of the host's price back.
5. **Payouts.** Charges stay on the platform's Stripe account, and Connect transfers move the host's share to their Express account ([`payouts.ts`](../../apps/api/src/payments/payouts.ts), [ADR 0014](../adr/0014-host-payout-timing.md), [ADR 0033](../adr/0033-early-payout-implementation.md)). A trusted host gets an early transfer once the captured funds should be available: by default 50% of what they are owed, capped at CAD 500, booked three business days after the event confirms (the real Stripe delay is UNVERIFIED). Every host gets the final transfer seven days after the event ends. These are the defaults of `PAYOUT_EARLY_SHARE_BPS`, `PAYOUT_EARLY_CAP_CENTS`, `PAYOUT_FUNDS_DELAY_BUSINESS_DAYS` and `PAYOUT_DISPUTE_BUFFER_DAYS` in [`config/env.ts`](../../apps/api/src/config/env.ts).
6. **Recovery.** If a host cancels after an early payout, attendees are refunded in full and the early transfer is reversed. What a reversal cannot take back stays as a debt on the host and is netted against their next final payout. A reversal is capped at the debt still open, decided under the same per-host lock as netting, so a debt is never recovered twice ([ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md), Proposed).
7. **Reconciliation.** Every night a job compares a day of the provider's balance history with the ledger and stores the result in `reconciliation_runs` ([`reconciliation.ts`](../../apps/api/src/payments/reconciliation.ts), [ADR 0032](../adr/0032-nightly-payments-reconciliation.md), Proposed). A difference is logged at error level as `payments_reconciliation_mismatch`.

Apart from the hold or charge placed while the person is on the page (short notice, or joining a confirmed event), none of this work happens on the request path. The API writes to a transactional outbox in the same database transaction as the state change; the worker relays outbox rows to SQS and handles them ([`apps/api/src/worker`](../../apps/api/src/worker)). Stripe's webhooks are checked against the signature over the raw body, stored once in `webhook_inbox` (unique on provider and event id), answered with 200, and handled by the worker ([`webhooks.ts`](../../apps/api/src/payments/webhooks.ts), [`payment-webhooks.ts`](../../apps/api/src/payments/payment-webhooks.ts)).

## Why the ledger is double entry

The payments tables say where each payment, refund and transfer is in its life. They do not answer the questions that matter for money: how much does Outpost owe this host right now, how much of the platform balance is ours, and does our record agree with Stripe's. The ledger answers them ([ADR 0031](../adr/0031-payments-ledger.md), [`ledger.ts`](../../apps/api/src/payments/ledger.ts)).

Each money movement is one `ledger_transactions` row with `ledger_entries` that sum to zero. Debits are positive and credits negative. A CAD 20 price with a CAD 2 fee, captured, posts (from [`ledger.spec.ts`](../../apps/api/src/payments/ledger.spec.ts)):

| Account | Cents | Meaning |
|---|---|---|
| `platform_clearing` | +2200 | money now on the platform's Stripe balance |
| `host_payable:<event>` | -2000 | owed to the host for this event |
| `revenue:service_fee` | -200 | Outpost's fee |

A transfer to the host debits `host_payable` and credits `platform_clearing`; a refund splits between the host's share and the fee by the fee recorded on that payment; a reversal does the opposite of a transfer.

Four things made double entry worth it over a single "balance" column:

- **The host's balance can go negative.** After an early payout and a cancel, `host_payable` for that event is a debit until the reversal lands or a later payout nets it. Netting is one more balanced posting between two events' accounts (`nettingPosting`), not a special case.
- **Refunds have to say whose money goes back.** The rejoin rule (a person who leaves and comes back pays the fee once, [payments.md](../architecture/payments.md#leaving-and-rejoining)) means a refund may come entirely out of the host's share. With separate accounts, a wrong split shows up as a fee account or a host account that does not add up, and the end-to-end tests assert on each account.
- **Reconciliation needs totals per kind.** The nightly job compares payments, fees, refunds and transfers with the provider's balance lines; the ledger gives those totals directly.
- **The database enforces it, not the code.** A deferred trigger refuses a transaction whose entries do not balance, at commit. Triggers make both tables append-only, and the app's database role has no `UPDATE`, `DELETE` or `TRUNCATE` on them ([`ensure-app-role.sql`](../../scripts/deploy/ensure-app-role.sql)). Each movement carries an idempotency key that is unique, so a retried job cannot post twice (migration [`20261211150000_payments`](../../apps/api/prisma/migrations/20261211150000_payments/migration.sql); tested in [`payments-foundation.e2e-spec.ts`](../../apps/api/test/payments-foundation.e2e-spec.ts): "refuses a transaction whose entries do not balance, at commit", "refuses to change or delete posted rows", "posts once per idempotency key").

## Making every call safe to repeat

Workers die and messages are delivered more than once, so every step assumes it may run again:

- **Every provider call has an idempotency key** built from our own row id: `hold:<payment>`, `capture:<payment>`, `charge:<payment>`, a transfer's key per event and part. Repeating a call with the same key returns the first answer instead of making a second hold or transfer (Stripe's documented behaviour for idempotent requests, UNVERIFIED; the fake implements it).
- **Every result is recorded under the event's row lock**, the same lock that joining, leaving, go/no-go and the host's cancel take. A result for a payment that is no longer the person's current one, or for a spot that is gone, is cancelled or refunded, never applied.
- **An unknown answer is not a refusal.** A call whose answer was lost, or an idempotency conflict, leaves the row in a state that means "ask the provider": a payment stays pending for its retry, and a transfer is `sending` or `reversing` until the provider has been asked ([ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md)). The exact status and code Stripe returns for an idempotency conflict are UNVERIFIED. A `sending` row the provider has no record of after 15 minutes is dropped, and looked up once more a day later in case the provider's list lagged (`Payouts.recheckUnseen`, added by PR #57).
- **Silence is an answer too.** Stripe sends no event when a person closes a 3-D Secure step without finishing it (UNVERIFIED), so the spot would wait forever. A `pay_action_timeout` job asks the provider after 15 minutes (`ACTION_TIMEOUT_MS` in `engine.ts`) and, if the step is still open, cancels the intent and gives the spot to the next person waiting (a new card for a failed hold goes back to "fix your card" until its deadline instead) (PR #57; that Stripe allows a cancel in that state is UNVERIFIED). Tested by "abandoned on a confirmed event: the intent is cancelled and the spot goes to the waitlist" in `payments-holds.e2e-spec.ts`.

## Failure-injection tests

The fake provider can be told to misbehave on its next call to an operation ([`fake.ts`](../../apps/api/src/payments/provider/fake.ts)):

- `failNext(op, error)`: the call fails before taking effect;
- `crashAfterNext(op)`: the call takes effect at the "provider", then throws, as if the worker was killed before it recorded the answer;
- `beforeNext(op, fn)`: runs other work while the call is on its way, for races;
- `expireHold(id)`: the authorisation lapses, as a card network would do.

The tests run the real API and worker against Postgres with PostGIS in CI, with this fake in place of Stripe.

| Failure | What the test does | What it showed | Test |
|---|---|---|---|
| **Duplicate webhook** | Delivers the same signed `payment_intent.succeeded` event twice, as two HTTP requests | The second answer is `duplicate: true`, and the ledger has one capture | "a duplicate webhook delivery changes nothing", [`payments-holds.e2e-spec.ts`](../../apps/api/test/payments-holds.e2e-spec.ts) |
| **Worker killed after the hold call** | `crashAfterNext('createPayment')` during the hold window job | The outbox tries the message a second time; the same key returns the same hold, so the person has one payment and one hold; late webhooks change nothing | "a worker killed after the hold call: the retry replays the key, one hold", same file |
| **Worker killed mid-capture** | `crashAfterNext('capturePayment')` at go/no-go | The capture message is tried twice with the key `capture:<payment>`; the payment ends `captured`, the ledger has one capture, and the host is owed the price once | "a worker killed mid-capture: the retry captures once and posts once", same file |
| **Expired hold** | `expireHold` on one of two holds, with its webhook not yet received, then go/no-go | The event stays confirmed; the other person is captured; the expired one's spot is cancelled with `capture_failed`, the payment is `failed`, and the committed count drops to one | "an expired hold: capture fails, the spot is released, the event stays confirmed", same file |
| **Lost transfer answer** | `crashAfterNext('createTransfer')` on an early payout: the transfer is made, the worker dies before recording it, then the host cancels | The row is `sending`, not `failed`; the cancel asks the provider, finds the transfer and reverses it in full; the job's own retry sends nothing more | "an early payout that left just before a crash is taken back when the host cancels", [`payments-payouts.e2e-spec.ts`](../../apps/api/test/payments-payouts.e2e-spec.ts) |
| **Lost answer, and the cancel looked too early** | `beforeNext` cancels the event while the transfer call is on its way, then `crashAfterNext` | The cancel found nothing at the provider, but the row was not dropped; the retry records the transfer and takes it back | "an early payout that lands after the cancel looked for it is recorded and taken back", same file |
| **Lost messages, settled by the sweeper** | Four transfers left unsettled: sent then crashed, never reached the provider (`failNext` with a socket error), reversed then crashed, and a cancel whose recover message was dropped | A sweep right away leaves them alone (a call may still be on its way, `TRANSFER_STALE_MS` is 15 minutes); once aged, one sweep settles all four, with one transfer each at the provider and each reversal made once | "the sweeper settles transfers whose messages were lost, asking the provider first", same file |

Other tests in the same files cover the races found in review: a reversal delayed past the host's next payout is not netted as well, two final payouts at once net a debt once, and duplicate capture or hold messages that meet an idempotency conflict leave one capture or hold.

Reconciliation's comparison is unit-tested in [`reconciliation.spec.ts`](../../apps/api/src/payments/reconciliation.spec.ts) (matching, missing on either side, amounts that differ, items that straddle midnight), and the payouts suite ends with a run over every transfer and reversal it made ("reconciles transfers and reversals"), which comes back `ok`.

## What stripe-mock proves, and what it does not

[`stripe-contract.e2e-spec.ts`](../../apps/api/test/stripe-contract.e2e-spec.ts) runs the Stripe implementation against stripe-mock in CI (pinned in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)): customers and SetupIntents, holds, captures, cancels and refunds, Connect accounts, onboarding links, transfers and reversals, balance transactions, and webhook signatures through the SDK. stripe-mock is stateless: it checks each request against Stripe's OpenAPI description and returns a fixture. So it shows the requests are shaped correctly. It does not show that a hold expires, that a key replays its answer, or what Stripe sends when two requests share a key.

## Not covered yet

- **Live Stripe.** No Stripe account exists yet, so nothing has run in Stripe test mode or live mode, and the milestone's "done when" (the paid flows end to end in staging) is open.
- **Disputes.** `charge.dispute.*` webhooks raise an alarm for a person and do nothing else. The `dispute_losses` account and `disputePosting` exist; recovering a dispute from the host is an open question.
- **Unchecked provider behaviour:** which of `charge.refund.updated` and `refund.updated` an account sends (both are handled), the error Stripe returns for an idempotency conflict, and stripe-node's error field names are UNVERIFIED.
- **Apple Pay and Google Pay** are not built.
- **Alerting.** The error lines (reconciliation mismatch, refused transfers, reversals and refunds) each have a CloudWatch alarm that sends to the environment's alerts topic (`infra/modules/environment/alarms.tf`, PR #60). What to check for each is in the [payments alarms runbook](../operations/payments-alarms.md). The alarms have not fired against a real deployment: nothing is deployed yet.
