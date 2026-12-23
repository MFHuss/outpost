# Payments design

*Last updated 2026-12-22. Status: **built and tested against the in-memory fake provider and stripe-mock; never run against live Stripe**, whose account does not exist yet. Nothing is deployed. The code is in `apps/api/src/payments`; the end-to-end tests are `apps/api/test/payments-*.e2e-spec.ts`. Stripe facts not marked as checked are **UNVERIFIED**; check them in test mode.*

## The promise

> **It happens and everyone pays, or it doesn't and nobody pays.**

## Why the v1 design changes

v1 placed a card hold (authorization) the moment someone joined. **Card holds expire after roughly 5–7 days,** depending on the card network and on whether the customer or the merchant started the payment. An event posted two weeks out can't keep a hold until it fills. The fix is to split "commit" from "hold".

## Flow

```mermaid
sequenceDiagram
  participant U as Attendee
  participant API
  participant S as Stripe
  participant SCH as Scheduler
  U->>API: Count me in
  API->>S: SetupIntent (save card, no hold)
  API-->>U: You're in. No charge unless it happens.
  Note over SCH: Hold window opens (go/no-go minus 3 days,<br/>or immediately if the event is sooner)
  SCH->>API: place-holds(event)
  API->>S: PaymentIntent, off-session, capture_method=manual
  alt hold fails
    API-->>U: Your card didn't go through. Update it within 24h to keep your spot.
    API->>API: promote waitlist
  end
  Note over SCH: Go/no-go time
  SCH->>API: go-no-go(event)
  alt minimum met
    API->>S: capture all holds
    API-->>U: It's happening! Charged $X
  else not met
    API->>S: cancel all holds
    API-->>U: Not enough people this time. Nobody was charged.
  end
  Note over SCH: After the event + dispute buffer
  SCH->>API: payout(event)
  API->>S: Transfer to host / venue connected account
```

## Key rules

- **Every paid event has a go/no-go time.** The default is 48 hours before the start; the host can change it. Commit screens show it: "Happens if 6 are in by Thu 6 pm."
- **Holds are placed at most 3 days before capture.** Verified 2026-09-29 against [Stripe's docs](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method): the shortest window is Visa merchant-initiated at 4 days 18 hours; all others are 7 days. Store Stripe's `capture_before` value; never compute expiry locally.
- **The minimum is checked against successful holds,** not commits. A person whose card failed does not count.
- **Go/no-go cannot be moved once the hold window opens,** in either direction. Moving it later could push capture past a hold's expiry.
- **A capture that fails after the event is confirmed** does not undo the confirmation. That person's spot is released and offered to the waitlist, and the host sees the shortfall. Built this way (`PaymentEngine.captureFailed` in `engine.ts`); still recorded as an assumption, not a decision.
- **Short-notice events** (go/no-go less than 3 days away) place the hold at commit time, while the customer is present. That also handles 3-D Secure. A decline then gives the spot back straight away (the person gets a 402 and can try another card), unlike an off-session failure, which keeps the spot for 24 hours with a "fix your card" notice. The payment row's idempotency key says which it was: `hold_now:<id>` for a hold placed on-session, `charge:<id>` for a charge (always on-session), `hold:<id>` for one placed by the hold window. A failure on an on-session row (from the request's own answer, the webhook recorded before it, a 3-D Secure step that fails later, or a refresh) moves the spot to "fix your card" with no notice and a short deadline: 5 minutes, never past go/no-go, or the deadline already set when the row is a new card for a failed hold. So the spot always comes free, even if the request dies, and the waitlist gets its offer; a request still running sees it and gives the spot back at once with its 402. During those minutes the app shows the "fix your card" state, which is true: the person can try another card (decided 2026-12-12 after the second review of #51; no new column). That window is only offered while it can be used (follow-up to #51, 2026-12-12). On a confirmed event go/no-go has passed, so the 5 minutes count from the failure, never past the start, and a new card there is a new charge; capping the deadline at go/no-go, as before, wrote a time already past, so the app showed "Update it by" that time and `fixCard` answered `fix_window_closed`. When less than 2 minutes would be left (go/no-go or the start is due, or go/no-go has passed and its job has not run), no window is offered: recording the failure gives the spot back in the same transaction and the waitlist gets its offer (an off-session failure then sends the "spot released" notice). So no job can release the spot between the failure being recorded and a running request's answer, and the request answers 402 whoever gave the spot back. Releasing at once on every confirmed event was considered and not taken: a charge first answered as declined that the provider then reports as succeeded would lose the spot it paid for and be refunded (`payments-order.e2e-spec.ts`).
- **A 3-D Secure step that is never finished** (added 2026-12-12, follow-up to #51). Nothing reports it: the provider sends no event for a step the person closed. So when an on-session payment asks for 3-D Secure, a `pay_action_timeout` job is booked 15 minutes ahead (`ACTION_TIMEOUT_MS`), never past the event's start. If the payment still waits then, the provider is asked first and the intent is cancelled there (outside any transaction). Recording the cancel gives the spot back and offers it to the waitlist, with the "spot released" notice, since the person has left the page; a new card for a failed hold goes back to "fix your card" until its deadline instead. If the provider says the payment went through meanwhile (or refuses the cancel because it did), that is recorded and the person keeps the spot; one still processing is left to its own event and looked at again later. A success reported after the spot went back is recorded and refunded in full (reason `no_spot`), like any capture with no spot behind it. Without this, a late joiner or a waitlist offer on a confirmed event stayed `hold_pending` until the event completed and the next person waiting was never offered the spot. Stripe allows cancelling an intent in `requires_action` (UNVERIFIED).
- **An on-session payment with no answer is placed again** (added 2026-12-16). The request itself places these holds and charges, so when the call fails without an answer (a timeout, a 5xx, the API stopped) no queue message retries it. A `pay_place_retry` job is booked in the same transaction as the payment row: every 2 minutes it makes the same call under the same key, and books the next try before it calls. After 15 minutes, or once the event has started, it stops placing and asks the provider what became of the calls it made (`PaymentEngine.giveUp`, by customer and our payment id):
  - found: recorded like any answer, so someone whose charge went through keeps the spot they paid for;
  - not found: the spot is given back as for an abandoned 3-D Secure step, and the provider is asked once more a day later (`pay_place_recheck`), as [ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md) does for transfers. A charge found then, or reported by its webhook, has no spot behind it and is refunded in full, once; a hold is cancelled;
  - no answer: nothing is decided, and it asks again in 2 minutes.

  Cancelling a payment that never got a provider id back asks the same two times. Meanwhile the request answers with the true state (`hold_pending`), not an error. UNVERIFIED: that Stripe's list of a customer's payments shows one made a moment ago, and that an on-session payment may be placed again after the person has left the page.
- **The 3-D Secure timeout books its next look before it asks the provider** (added 2026-12-16), so a cancel refused because the payment is processing, a failed call or a worker that dies does not end it. Each look cancels under its own key (`cancel_timeout:<payment>:<look>`), because the provider replays a stored refusal under a key it has seen. `PaymentEngine.cancel` has the same protection: refused, but cancellable when read back, means an old refusal was replayed, and it asks again under a key for that state. If that is refused too, the cancel is booked again (`pay_cancel_retry`) under a new key each time, so the message does not end in the dead-letter queue. UNVERIFIED: that the provider replays a stored refusal; the fake provider does.
- **A payment that lands after the event is over still counts** (added 2026-12-16; attendance rule from OQ-21, same day). Completion marks a paid spot `attended` only once its payment is captured ([data-model.md](data-model.md#state-machines)); someone whose payment is still open stays `going`, and the payments side reads that as "in when it ended" (`inAtEnd` in `engine.ts`), as it read `attended` before. A queued capture or a late charge for that person is made and kept, not skipped or refunded, and marks them `attended`. If the capture fails then, the person stays `going` (state `capture_failed`), is not counted as having gone, and both the host and the person are told (`capture_failed_host_after`, `not_charged_after`; changed 2026-12-16, payment messages). 
- **A payment being checked** (changed 2026-12-16, second and third reviews of #88). A payment given up on because the provider had no record of it is asked about again a day later (`pay_place_recheck`). While that is open for any attempt of the participation (a job `scheduled`, or `done` within the last day while the payment is still cancelled, because the runner marks it done before the recheck books its next look), every notice still goes out at once, but a guest notice that would say whether money was taken (`CHECKABLE_NOTICES` in `outbox/messages.ts`; a unit test fails if a notice saying nobody was charged is missing from it) says "we're still checking whether your payment went through" instead, and carries the ids of the payments being checked (`checking`). The inbox row has `paymentChecking`, and `MyPaymentDto.paymentChecking` makes the payment panel say the same. The host's guest list and the guest's own event card do too (Fahad, 2026-12-22): `AttendeeDto.paymentChecking` and `ViewerDto.paymentChecking` turn "Not charged" into "Payment still being checked", and after the event the person is in the host's "Payment still open" list, not "Not charged", until it is settled. A charge found then moves them to "Refunded" at once (`refund_pending`), and they stay there if the refund fails, because they are still owed it. When no payment named by an unanswered notice is being checked any more, the guest gets one answer for all of them: `checked_refunded` if one was charged and refunded (with that payment's amount), nothing more if one was charged and kept (the usual `happening`/`charged_after` was the answer), otherwise `checked_not_charged`. It is decided from the outbox under the event's lock (`PaymentEngine.answerCheck`), so a webhook that settles a payment first and the recheck after it lead to the same single answer. The host's notices do not change. "Charged and kept" happens when someone with a fix-card deadline pays on the page, the answer is lost and the payment is given up on, and a late webhook reports success while they still hold the spot. No alarm yet for a check still open after a day (open-questions.md). Nothing about a spot on a finished event is released, offered to the waitlist, fixed or cancelled: the card can be removed, the payment panel reads it as over, and cancelling previews nothing.
- **"Your hold was released" is only said when there was one** (added 2026-12-23). `paymentState` is `released` for a hold that was let go, a declined card and a spot given up before any hold. `MyPaymentDto.holdOutcome` says which it was, read from the newest payment (`hold-outcome.ts`): `placed` when the row has the provider's `capture_before` (UNVERIFIED: that Stripe sends it for every hold), `declined`, `open` or `none`. `declined` covers a declined card and a failed bank check (3-D Secure), so it reads "Your card didn't go through. Nothing was held or charged for that payment." It is used only when there certainly was no hold: a charge, or a payment that failed before the event was confirmed, since captures happen only after that. A hold whose capture failed as the host cancelled, with no `capture_before`, is `none`, and the panel says only "Nothing was charged." The panel also uses it after the host cancels or go/no-go is missed. The "not happening" email and push mention the hold only to someone who had one, and a "spot released" notice for a `declined` payment says the card didn't go through (inbox flag `paymentDeclined`). While a payment is being checked no time is given for the answer, because the check can take days. It changes only what people are told.
- **A payment still open when the event is over is settled** (added 2026-12-16). Go/no-go books a `pay_after_event` job for 15 minutes after the end. For everyone who was in when it ended (`going` with an open payment, or `attended`), a hold is captured, and a payment with no answer or an unfinished 3-D Secure step is looked up at the provider: recorded if it went through, otherwise closed as `capture_failed`, with the same notice to the host. A charge found after that is refunded, because the host was told it is not in their payout.
- **Go/no-go always books its own resume job** (2026-12-16), also when the event starts within minutes, so a worker that dies after the decision does not leave held cards uncaptured.
- **Rejoining on the waitlist keeps the payment state of the spot given up** (2026-12-16), so a refund on its way stays visible and is followed to the end.
- **The hosts hear the result too** (added 2026-12-23). The transaction that decides go/no-go queues one `notifications.go_no_go` message, so a job run again adds none, and the delivery keys stop a retried message from telling anyone twice. The host and each co-host get an inbox row, a push and an email that follow the host's event-change setting, as a venue's answer does: "it's happening" with how many had a working hold when it was decided, or "it's off, nobody was charged" (true whatever is still being checked, because before go/no-go there are only holds). No amounts, because co-hosts don't see them all. A plan the host has cancelled or staff removed in the meantime sends nothing.
- **"It's happening" carries what "You're in" does** (added 2026-12-23): the place, by the page's own rule for venues and private addresses, and a calendar file. A notice that arrives after the event was cancelled, or for someone no longer in or across a block, keeps only the charge.
- **A money notice links to the event's page only if it opens for that person** (2026-12-16). Across a block with the host, or on an invite-only event for someone who was only on the waitlist, it links to their plans.
- **The hold window and go/no-go take people in batches of 50** (added 2026-12-16), each its own transaction, so a 500-person event does not run past a transaction timeout. Go/no-go commits its decision first, and the decision stands; captures, releases and notices follow. The job is booked again before the batches start and cancelled after the last, so a worker that dies part way leaves the rest to the next run, which decides nothing again.
- **Joining after confirmation** is charged immediately.
- **A payment acts only on the spot it belongs to** (added 2026-12-11 after review). Results from the provider are recorded under the event's row lock, the same lock that joining, leaving, go/no-go and the host's cancel take. Only a person's current payment (their latest attempt) changes their participation: a hold left over from before they left and rejoined, or from before a new card, is cancelled and nothing more. A capture is sent only if the event is confirmed, the person is still going with the hold in place, and the hold is their current payment.
- **A host cancel on a confirmed event gives everyone the host's price back.** People still in are refunded in full, the service fee included. Someone who had already left gets back whatever is left of the host's price, without the fee (see [If the host cancels after someone left](#if-the-host-cancels-after-someone-left)). Captures still queued find the event cancelled and charge nobody. A capture or a late joiner's charge that was already at the provider is recorded when it lands and refunded in full straight away (reason `host_cancelled`). The same refund (reason `no_spot`) covers any other charge that lands with no spot behind it.
- **A person's payment state follows their current payment.** Someone who cancels after go/no-go and rejoins pays again on a new payment. The refund of the earlier payment runs to its end on its own, and their new charge counts as the refill of the spot they gave up. A later cancel by them refunds the new payment only; a cancel by the host refunds the new payment, the fee the rejoin carried and whatever is left of the earlier payment's host price (see [Leaving and rejoining](#leaving-and-rejoining)).
- **The service fee is paid once per person and event** (Fahad, 2026-12-11). A rejoin is charged the host's price alone while a fee from an earlier payment for the same event is kept. See [Leaving and rejoining](#leaving-and-rejoining).
- **Every way a paid event ends early takes the same payments path** (added 2026-12-11 after review): the host's cancel, a moderator removing the event, the host's suspension, and the host deleting their account all call `PaidEvents.onCancelled`, so each refunds everyone still in who was charged in full, gives people who left the rest of the host's price (see [If the host cancels after someone left](#if-the-host-cancels-after-someone-left)), and releases every hold, exactly as the host's cancel does. None of them is refused for payments.
- **A ticket holder who deletes their account** gives their spot back through the payments side too (`PaidCommit.leaveOnAccountDeletion`). Before go/no-go their hold is released. After it, if they have been charged, the refund policy for leaving applies as if they had cancelled. If their capture or charge is still on its way, it is released instead and charges nobody, or, if it was already at the provider, is refunded in full when it lands. A place on the waitlist is given up.
- **Deleting an account detaches its saved cards at the provider** (Fahad, 2026-12-22; audit finding G005). The deletion removes our `payment_methods` rows and books one `pay_detach_card` job per card in the same transaction, so a provider outage never holds it up. Cards the person had removed earlier are included, because that removal asks the provider only once. A card already gone counts as done. Each run books the next try before it calls: after 15 minutes, then twice as long each time, at most a day, ten tries in all (a little over three days). After that `payment_card_detach_given_up` asks a person ([payments-alarms.md](../operations/payments-alarms.md#card-detach-given-up)). A card whose `setup_intent.succeeded` arrives after the deletion is detached, not saved. Holds, captures and refunds of that person name the payment, not the card, so they should not need it attached (UNVERIFIED).
- **A charge the provider reports as succeeded is always recorded,** even on a row we had already marked cancelled or failed (the spot was released while the call was in flight, for example a late joiner's charge when the host cancels). It is posted to the ledger as a capture with no spot behind it and refunded in full. Likewise a hold (`requires_capture`) reported for a row we already marked cancelled or failed is cancelled at the provider, since nothing will capture it: a hold placed while the spot was being released, or an intent confirmed again from the client after it failed (whether Stripe allows that is UNVERIFIED; the engine is safe either way, added 2026-12-12 as a follow-up to #51). The failed row stays failed: a new card is a new attempt.
- **An idempotency conflict at the provider is an unknown outcome, never a refusal** (added 2026-12-11 after review). Stripe answers "another request with this key is in progress" when two copies of one queue message call it at once (UNVERIFIED: the exact status, type and code Stripe returns for this). stripe-node 23 retries a 409 itself and then throws it as `StripeAPIError`, whatever its type (read from the SDK's source, 2026-12-12), so a 409, the code `idempotency_key_in_use` and `StripeIdempotencyError` are all read as an unknown outcome (`mapStripeError`). The first call may succeed, so the second is retried later under the same key, which replays the real answer, rather than being recorded as a failed hold, capture, refund or transfer.
- **The minimum is fixed once someone has joined** (added 2026-12-16), because it decides whether they are charged. Before that the host can still change it. The edit is refused with 409 `paid_terms_locked`, like the price, the refund policy and the go/no-go time, which are fixed from publishing.
- **Someone who is suspended loses their paid spots on events that have not started** (added 2026-12-16), in the transaction that suspends them and by the same path as a deleted account: a hold is released, a charge follows the refund policy for leaving, a waitlist place is given up. Lifting the suspension does not bring the spot back. Suspension and account deletion each stay one transaction, so either every spot is settled or nothing changed; its time limit grows with the number of spots (`personRemovalTx`: 10 seconds plus a quarter of a second each, at most 5 minutes). Events with those spots are locked meanwhile.
- **Waitlist:** when a spot opens (a failed hold, a cancellation, or the host raising the maximum), the next active person is offered it for a limited time. When the event is cancelled or does not reach its minimum, the list closes in the same transaction: every place and open offer is cancelled and each person is told (added 2026-12-16).
- **"Immediate" mode** (charge on join, no go/no-go) is only for hosts who opt in, such as a fixed-price ticket.

## Money movement: separate charges and transfers (Stripe Connect)

- Charges are created on the **platform** account. After the event (plus a dispute buffer), **Transfers** move the host's or venue's share to their **Connect** account. It has the Express dashboard and Stripe-hosted onboarding, and is created with [controller properties](https://docs.stripe.com/connect/migrate-to-controller-properties) rather than `type: 'express'`, which Stripe keeps for platforms that already use it (2026-12-22). The platform pays Stripe's fees and carries the losses, as before.
- Why this model:
  - It supports every payout target (host bank, integrated vendor, and later a virtual card) with one flow.
  - It keeps money available for the refund window.
  - It allows one charge to be split across several recipients (for example the venue and a co-host).
- Implications:
  - Outpost is closer to **merchant of record**. That affects Stripe's platform review, dispute liability and GST treatment. **Lawyer and accountant to confirm.**
  - Stripe Issuing (virtual cards) availability in Canada is **UNVERIFIED**. It's out of MVP either way.

## Payout timing

*Decided 2026-09-29, [ADR 0014](../adr/0014-host-payout-timing.md).*

- **Trusted hosts** (identity verified through Stripe Connect onboarding, active payout account, a minimum number of completed paid events) get an **early payout** once the event confirms and the captured funds are available. Starting values: 50% of the host's amount, capped at CAD 500 per event, after 2 completed paid events.
- **Every host** gets the remainder after the event plus the dispute buffer. New hosts get the whole amount then.
- If a host cancels after an early payout, Outpost refunds attendees in full and recovers the early amount from the host. The same happens when a moderator removes the event, the host is suspended or the host deletes their account: all of them go through `PaidEvents.onCancelled` (added 2026-12-11 after review). A refused final payout is retried under a new key, but an idempotency conflict is not a refusal: the transfer stays pending and is sent again under the same key, so a first call that went through is never paid twice.
- No transfer is sent for a cancelled event. One that was written but not yet sent when the host cancelled is looked up at Stripe: if it went out it is taken back, otherwise it is dropped ([ADR 0033](../adr/0033-early-payout-implementation.md)). A transfer or reversal whose answer was lost is in a `sending` or `reversing` state. Such a row is settled only by asking Stripe, by the queue's retry or by an hourly sweeper ([ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md)). A `sending` row dropped because Stripe's list did not show it within 15 minutes is marked (`failed_unseen_at`) and asked about once more a day later, in case the list lagged; if the transfer is there, it is recorded and taken back (added 2026-12-12).
- A reversal takes back no more than the host still owes on the cancelled event, decided under the same per-host lock as netting, so a debt is never recovered both by netting and by a reversal (ADR 0048).
- A final payout that Stripe refuses is tried again each day until it goes through, and each refusal is logged as an error.
- **Money attendees are owed is never paid to the host** (added 2026-12-16). A refund that is still pending, waits for a refill, or was refused or returned is not in the ledger, so the host's balance still contains it. Early and final payouts subtract the host's part of those refunds first, and a reversal counts it as debt. When a final payout withholds money this way it logs `payout_withheld_for_refunds` at error level, and the amount stays on the event's ledger account until a person settles it (see "A refund can fail after it succeeded" below).
- **The payout account is always read from Stripe, not from the event** (added 2026-12-16). `account.updated` is only a signal, since events can arrive late or out of order, and an answer is written only over the row it was read against. A final payout reads a closed account once more before it waits another day.

**Settlement limits what early payout can do.** Checked 2026-09-29 against [Stripe's support article](https://support.stripe.com/questions/default-payout-speeds-in-europe-and-canada): captured funds in Canada become available about **3 business days** after capture (7 business days for an account's first payout). The host's own bank payout adds time after that.

| Go/no-go is | Early payout reaches the host |
|---|---|
| 48 hours before the event (the default) | **After the event.** Early payout gives no benefit. |
| 7 or more days before the event | Before the event, in most cases |

So early payout only helps when the go/no-go time is early enough. Open questions:
- Should event creation ask "When do you have to pay the venue?" and set go/no-go ahead of that date?
- At launch every host has zero completed events, so nobody qualifies. Should founding hosts be marked trusted by hand?

## Pricing display (legal)

Canada's Competition Act (amended 2024) prohibits **drip pricing**. The price shown must include every mandatory fee; only government taxes may be added separately. So:
- The event card, event page and checkout all show **one all-in price**.
- The breakdown (ticket + service fee) may appear as a detail line, but it may never be **added** at checkout.

## Internal ledger

Double entry, append-only ([ADR 0031](../adr/0031-payments-ledger.md)): each `ledger_transactions` row has `ledger_entries` that sum to zero, and the database refuses an unbalanced transaction and any update or delete. The accounts are in `ACCOUNTS` in `apps/api/src/payments/ledger.ts`:

| Account (`ledger.ts`) | |
|---|---|
| `platform_clearing` | money captured and not yet transferred or refunded |
| `host_payable:{event}` | owed to the event's host (negative = owed to them) |
| `revenue:service_fee` | Outpost's fee |
| `stripe_fees` | Stripe's processing cost |
| `dispute_losses` | lost disputes (not posted yet) |
| `outside_provider` | money Outpost paid from outside Stripe's balance, for a refund settled by hand |

Every capture, fee, refund, transfer and transfer recovery writes balanced entries. A nightly **reconciliation job** compares the ledger with Stripe's balance history and logs `payments_reconciliation_mismatch` at error level on any difference ([ADR 0032](../adr/0032-nightly-payments-reconciliation.md)).

## State machines

The participant and event state machines, and the rule for who may change state, are defined once in [data-model.md](data-model.md#state-machines).

## Refund policy (draft)

| When | Attendee cancels | Host cancels |
|---|---|---|
| Before go/no-go | Free: card released | Everyone released |
| After go/no-go, ≥ 48 h before start | Refund minus service fee, **if** the spot is refilled from the waitlist; otherwise the host's policy applies | Full refund including fee |
| < 48 h before start | Host's policy (none / 50%) | Full refund including fee |

**What counts as a refill** (2026-12-16): a charge for a spot taken through a waitlist offer (key prefix `charge:waitlist:`, kept on a new card for that spot) refills the oldest cancellation waiting. A rejoin refills the rejoiner's own earlier cancellation first (see [Leaving and rejoining](#leaving-and-rejoining)). A direct join refills nobody else: it took a spot nobody was waiting for. The host's cancel-impact screen and the cancel read the same calculation (`hostCancelRefunds`), refill refunds and leavers included.

### If the host cancels after someone left

*Decided by Fahad on 2026-12-22 (audit finding G001).* Someone who left a confirmed event late got part of the price back, or nothing. If the host then cancels, they are refunded the rest: the host gave nothing for that money, so none of it stays theirs.

- **How much.** Whatever is left of the host's price after every refund of that payment. The service fee stays kept, as for someone still waiting for a refill and for every other leaver (decided by Fahad on 2026-12-22). "Full refund including fee" in the table is for people still in.
- **Who.** Every captured payment on the event that is not the current payment of someone still in. That covers people whose account was deleted or suspended since (the card is refunded; no notice goes to an account that is not active), someone now on the waitlist, and the earlier payment of someone who left late and came back.
- **Once.** The refund has its own key (`refund:<payment>:host_cancelled_rest`, reason `host_cancelled`), next to any policy refund or kept fee on the same payment. A policy refund that is still `pending` counts as given. So does a `failed` one: the person is still owed it, but staff settle it by hand, and sending it again here would pay it twice. The person's state stays `refund_pending` until it is settled.
- **Nothing more** for someone waiting for a refill (they get the host's whole price on that refund), or for a charge that landed with no spot behind it (already refunded in full).
- **The host.** Nothing stays on `host_payable` for the event, so an early payout is taken back whole.
- **The person** gets the usual "Refunded" notice when the refund goes through.

**The cancel preview** (screen 4.9, `GET /v1/events/{id}/payment/cancel-preview`) gives what leaving now would give back. On a confirmed event where the person's payment is in flight (a capture still queued, or a late joiner's charge the provider has not answered), leaving is refused with 409 `payment_in_progress`. When nothing was paid and nothing is in flight (the "fix your card" minutes after a failed payment, or a 3-D Secure step not finished), leaving is free and the preview says so (added 2026-12-16): the spot goes to the waitlist and the intent is cancelled. If the person finishes the step at that very moment, the charge finds no spot and is refunded in full. For the payments in flight, since 2026-12-12 (follow-up to #51) the preview answers the same 409 instead of claiming the cancellation is free. The response has no field for "not yet", so the apps show their generic error with a retry. The pull request that changes the DTOs should add one (for example a `paymentInProgress` flag) so the apps can say the payment is still going through.

**A refund can fail after it succeeded** (added 2026-12-16): the attendee's bank returns it, for example because the card was closed. The refund becomes `failed`, an `adjustment` reverses its ledger posting, the person's state goes back to `refund_pending`, and `payment_refund_returned` is logged at error level. The same card would refuse again, so a person follows up; nothing is retried. `failed` is final for the provider: later events for that refund change nothing.

Once the attendee has their money some other way, staff record it (added 2026-12-16):

`pnpm --filter @outpost/api admin:settle-refund <refund id> --paid-by <outpost|host> --reason "<how>"`

That is the form for a checkout. The deployed image has no pnpm: there it is `node dist/cli/settle-refund.js` with the same arguments, as a one-off task from the worker's task definition. It signs in to the database the way the worker does, IAM included ([ADR 0022](../adr/0022-app-database-role-with-iam-auth.md); fixed 2026-12-22, not yet run against real RDS).

It moves no money. In one transaction it posts an `adjustment` (key `refund_settled:<refund>`), marks the refund `succeeded`, corrects the person's state and writes an audit row with the reason. The refund then comes off the host's share and Outpost's fee like any other. What it cost is credited to `outside_provider` if Outpost paid, or to the host if they did. The money is no longer held back: it goes out with this event's final payout, which is booked again if it already ran with nothing to send. If that payout did send a transfer, the host's next final payout carries the amount (`Payouts.carried`). A host with no later paid event gets nothing until then; that needs a transfer by hand. The attendee is not sent a notice.

A `pending` refund the app gave up on after an outage is settled the same way only once its tries are over and the provider's list of the payment's refunds has none with its id (changed 2026-12-16, review of #123). If the provider has it, the call landed and only its answer was lost: the script records the provider's answer as a webhook would (`Refunds.apply`, under the event and refund locks, ledger posting and notice once only), tells staff what it found, and settles nothing in that run. A refund the provider calls failed or cancelled becomes `failed` and the attendee is told it did not go through; staff may then settle it by hand with a second run. Only this case loads the full environment and the payment provider; settling a `failed` refund needs the database only.

### Leaving and rejoining

*Decided by Fahad on 2026-12-11; built 2026-12-12.* Someone who leaves a confirmed paid event and comes back pays Outpost's service fee once, not once per join.

- **The fee is kept, so it is not charged again.** An attendee who cancels after go/no-go never gets the fee back (the table above). While any earlier payment by the same person for the same event still holds a fee that was neither refunded nor is on its way back, joining charges the host's price alone. The payment row records the fee inside its amount (`payments.service_fee_cents`, zero on such a rejoin), and every posting and refund reads it from there: the capture credits the host the whole amount and the fee account nothing, and a later refund never takes a fee out of a payment that did not charge one.
- **Every later join works the same way.** The fee stays kept on the first payment, so a third or fourth join is also the host's price alone. The person can leave again: the refund policy then applies to the price they paid on that join (refill wait included), and the fee is still not returned.
- **The host cancels while they are in.** Everyone still going gets everything back, the fee included. For a rejoiner that fee sits on the earlier payment, so it is refunded there (reason `host_cancelled`, the whole kept fee), next to the full refund of the current payment and whatever of the earlier price they had not had back. The host's cancel-impact screen counts it. The fee comes back with the spot the person holds now, so only if their current payment was captured or is held (decided 2026-12-12 after the review of #49). A rejoin charge still in flight when the host cancels is refunded in full when it lands, and the kept fee is refunded with it then, but only if the person still held the spot when the host cancelled: their participation was not cancelled, or was cancelled at or after the event's `cancelledAt` (an account deleted after the cancel). Someone who lost the spot before the cancel (left, suspended, removed by staff, account deleted) is a leaver: the charge is refunded in full and the fee stays kept (decided 2026-12-16, money review of #118; before, a charge landing after the cancel gave the fee back whatever had happened to the spot). A rejoin that never went through (declined, or a 3-D Secure step never finished) paid for no spot, so the fee stays kept, as when they left.
- **No fee kept, so the fee applies again.** A fee refunded in full (the host's cancel, or a charge that landed with no spot behind it) is not kept, and a join after it pays the all-in price. Leaving before go/no-go charges nothing, so a rejoin before go/no-go is always the all-in price. (Today nobody can rejoin an event the host cancelled; the rule covers any full refund a later feature adds, such as a host refunding one attendee.)
- **A rejoin made before the refill wait ended counts as the refill even if its charge lands after the wait ended** (added 2026-12-16, review of #91). Without this, someone who finished a 3-D Secure step after the 48-hour line paid for one spot twice: the wait's end had already settled the earlier payment by the host's policy. When the charge lands, the earlier payment gets the rest of the host's price back on a refund of its own (key `refund:<payment>:refill_after_wait`), once. If the host cancels while that charge is still on its way, the earlier payment gets the same rest back with the cancel itself, whoever holds the spot (changed 2026-12-22), and the charge is refunded in full when it lands, with the kept fee if the person held the spot when the host cancelled. A rejoin made after the wait ended pays again, as below.
- **What the person sees.** `GET /v1/events/{id}/payment/me` returns `joinPriceCents`, what joining would charge now, and the web commit sheet shows that price with "You already paid the Outpost fee for this event." instead of the fee line. `amountCents` is the price frozen for their current spot.
- **The host's side does not change.** The host is owed their price for each payment that was not refunded, and early and final payouts read the ledger, so they need no special handling. Usually that is once per spot. It is not after a late leave with no refund (refund policy `none`, or the refill wait ended) followed by a rejoin: the host keeps the first price and is owed the rejoin's price too, as when anyone else takes the spot that person gave up (corrected 2026-12-12 after the review of #49).

## Webhooks handled (Stripe)

As registered in `apps/api/src/payments/payment-webhooks.ts` (as of 2026-12-16):

- `setup_intent.succeeded`
- `payment_intent.amount_capturable_updated`
- `payment_intent.succeeded`
- `payment_intent.payment_failed`
- `payment_intent.canceled`
- `payment_intent.requires_action`
- `charge.refunded`, `charge.refund.updated`, `refund.updated`, `refund.failed` (UNVERIFIED which of them an account sends)
- `account.updated` (Connect)

- `charge.dispute.*`, only to tell a person (added 2026-12-22): it logs `payment_dispute`, which raises an [alarm](../operations/payments-alarms.md#dispute). No money moves and nothing is posted (see the Disputes item in [open-questions.md](../open-questions.md))

Not handled yet: `identity.verification_session.*`. They are acknowledged and recorded in the inbox, but nothing acts on them.

Each handled event is signature-checked, written to the `webhook_inbox` table (unique on the event id), acknowledged with 200, and then processed by a worker.

**Two endpoints in Stripe, one address** (added 2026-12-22). Stripe sends events of hosts' payout accounts only to an endpoint whose "Events from" is **Connected accounts**, and signs them with that endpoint's own secret ([Connect webhooks](https://docs.stripe.com/connect/webhooks?accounts-namespace=v1), read 2026-12-22). So create two endpoints, both with the address `https://<api>/v1/payments/webhook`:

| Events from | Events | Secret goes in |
|---|---|---|
| Your account | everything in the list above except `account.updated` | `STRIPE_WEBHOOK_SECRET` (required) |
| Connected accounts | `account.updated` only | `STRIPE_CONNECT_WEBHOOK_SECRET` |

The API accepts a request signed with either secret and refuses the rest. Without the second secret paid events still work, but `account.updated` is refused, and a host who finishes payout set-up sees "not set up" until they press "Check again".
