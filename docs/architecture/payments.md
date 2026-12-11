# Payments design

*Last updated 2026-09-29. Status: **design, not built**. The Stripe facts below are **UNVERIFIED**; check them against current Stripe docs before implementing.*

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
- **A capture that fails after the event is confirmed** does not undo the confirmation. That person's spot is released and offered to the waitlist, and the host sees the shortfall. (Proposed 2026-09-29; confirm before M3.)
- **Short-notice events** (go/no-go less than 3 days away) place the hold at commit time, while the customer is present. That also handles 3-D Secure.
- **Joining after confirmation** is charged immediately.
- **A payment acts only on the spot it belongs to** (added 2026-12-11 after review). Results from the provider are recorded under the event's row lock, the same lock that joining, leaving, go/no-go and the host's cancel take. Only a person's current payment (their latest attempt) changes their participation: a hold left over from before they left and rejoined, or from before a new card, is cancelled and nothing more. A capture is sent only if the event is confirmed, the person is still going with the hold in place, and the hold is their current payment.
- **A host cancel on a confirmed event never leaves someone charged.** People already charged are refunded in full. Captures still queued find the event cancelled and charge nobody. A capture or a late joiner's charge that was already at the provider is recorded when it lands and refunded in full straight away (reason `host_cancelled`). The same refund (reason `no_spot`) covers any other charge that lands with no spot behind it.
- **A person's payment state follows their current payment.** Someone who cancels after go/no-go and rejoins pays again on a new payment. The refund of the earlier payment runs to its end on its own, and their new charge counts as the refill of the spot they gave up. A later cancel, by them or by the host, refunds the new payment only.
- **Every way a paid event ends early takes the same payments path** (added 2026-12-11 after review): the host's cancel, a moderator removing the event, the host's suspension, and the host deleting their account all call `PaidEvents.onCancelled`, so each refunds everyone already charged in full and releases every hold exactly as the host's cancel does. None of them is refused for payments.
- **A ticket holder who deletes their account** gives their spot back through the payments side too (`PaidCommit.leaveOnAccountDeletion`). Before go/no-go their hold is released. After it, if they have been charged, the refund policy for leaving applies as if they had cancelled. If their capture or charge is still on its way, it is released instead and charges nobody, or, if it was already at the provider, is refunded in full when it lands. A place on the waitlist is given up.
- **A charge the provider reports as succeeded is always recorded,** even on a row we had already marked cancelled or failed (the spot was released while the call was in flight, for example a late joiner's charge when the host cancels). It is posted to the ledger as a capture with no spot behind it and refunded in full.
- **An idempotency conflict at the provider is an unknown outcome, never a refusal** (added 2026-12-11 after review). Stripe answers "another request with this key is in progress" when two copies of one queue message call it at once (UNVERIFIED: the exact error Stripe returns for this). The first call may succeed, so the second is retried later under the same key, which replays the real answer, rather than being recorded as a failed hold, capture, refund or transfer.
- **Waitlist:** when a spot opens (a failed hold or a cancellation), the next person is offered it for a limited time.
- **"Immediate" mode** (charge on join, no go/no-go) is only for hosts who opt in, such as a fixed-price ticket.

## Money movement: separate charges and transfers (Stripe Connect)

- Charges are created on the **platform** account. After the event (plus a dispute buffer), **Transfers** move the host's or venue's share to their **Connect Express** account.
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
- No transfer is sent for a cancelled event. One that was written but not yet sent when the host cancelled is looked up at Stripe: if it went out it is taken back, otherwise it is dropped ([ADR 0033](../adr/0033-early-payout-implementation.md)).
- A final payout that Stripe refuses is tried again each day until it goes through, and each refusal is logged as an error.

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

A double-entry `ledger_entries` table, append-only:

| Account examples | |
|---|---|
| `attendee_receivable:{participant}` | |
| `platform_clearing` | money captured and not yet transferred |
| `payable:{connected_account}` | owed to the host or venue |
| `revenue:service_fee` | Outpost's fee |
| `stripe_fees` | Stripe's processing cost |

Every capture, refund, transfer and dispute writes balanced entries. A nightly **reconciliation job** compares the ledger with Stripe balance transactions and alerts on any difference.

## State machines

The participant and event state machines, and the rule for who may change state, are defined once in [data-model.md](data-model.md#state-machines).

## Refund policy (draft)

| When | Attendee cancels | Host cancels |
|---|---|---|
| Before go/no-go | Free: card released | Everyone released |
| After go/no-go, ≥ 48 h before start | Refund minus service fee, **if** the spot is refilled from the waitlist; otherwise the host's policy applies | Full refund including fee |
| < 48 h before start | Host's policy (none / 50%) | Full refund including fee |

## Webhooks handled (Stripe)

- `setup_intent.succeeded`
- `payment_intent.amount_capturable_updated`
- `payment_intent.succeeded`
- `payment_intent.payment_failed`
- `payment_intent.canceled`
- `charge.refunded`
- `charge.dispute.*`
- `account.updated` (Connect)
- `identity.verification_session.*`

Each is signature-checked, written to the `webhook_inbox` table (unique on the event id), acknowledged with 200, and then processed by a worker.
