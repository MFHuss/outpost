# ADR 0030: Paid participation: a spot and a payment state, fee on top, go/no-go locked at the hold window

- **Status:** Accepted (built in M3 on 2026-12-11; Fahad accepted it the same day)
- **Date:** 2026-12-11
- **Refines:** [ADR 0005](0005-payments-model.md), [data-model.md](../architecture/data-model.md#state-machines)

## Context

[data-model.md](../architecture/data-model.md#state-machines) draws one participation state machine for paid events (`committed → hold_pending → held → captured`, and so on), stored in `participations.status`. By M3, more than a dozen places read `status = 'going'` to mean "this person has a spot": who's going, reminders, Plans, Home, invites, after-event people, account deletion, event completion. A security session is editing several of those files at the same time.

The two things the paid state machine tracks are also independent. A person whose hold failed keeps their spot for 24 hours (screen 4.7); a person who cancels after go/no-go loses their spot but may still be waiting for a refund.

Three smaller choices had no owner yet: how the service fee relates to the price, what the go/no-go default is, and whether a paid event can be published before the host can be paid.

## Decision

**Two columns, not one.**
- `participations.status` keeps meaning "where the person stands on the list": `going` (has a spot, free or paid), `waitlisted`, `requested`, `cancelled`, `attended`, and so on. Every existing reader keeps working.
- `participations.payment_state` (null for free events) holds the money: `committed` (card saved, no hold yet), `hold_pending`, `held`, `hold_failed`, `captured`, `released`, `refund_pending`, `refunded`, `partially_refunded`, `capture_failed`.
- The paid values already in the `participation_status` enum (`committed`, `held`, ...) stay unused. Removing enum values needs a table rewrite, and nothing reads them.
- The rules in data-model.md carry over unchanged: go/no-go counts `payment_state = 'held'` (plus `captured` for people charged on joining a confirmed event), never `committed_count`; transitions driven by time or by Stripe run only in idempotent worker handlers.

**Price.** The host sets a price per person (`price_cents`). Outpost's service fee (`fee_bps`, from `PAYMENTS_SERVICE_FEE_BPS`, frozen on the event when it is created) is added on top. `all_in_price_cents` is the only price anyone sees (no drip pricing), and the commit freezes it on the participation (`amount_cents`). The host sees "You'll receive $X" (screen 5.4). The default of 10% is a **placeholder** until pricing is decided.

**Go/no-go.**
- Default: 48 hours before the start ([open questions](../open-questions.md); recorded here as an assumption). The host may pick any time from 2 hours before the start to 14 days before.
- Holds are placed at `go_no_go_at - 3 days`, or at commit when that time has passed (short notice, payments.md).
- Neither the price nor the go/no-go time can change once the event is published. That is stricter than payments.md (which locks go/no-go only from the hold window) and simpler to explain; a host who needs a different price cancels and re-creates the event before anyone joins.

**Publishing a paid event** needs `PAYMENTS_PROVIDER` other than `none` and a payout account with payouts enabled (screen 9.6). Otherwise the API refuses with `payments_off` or `payout_account_required`, and the form says so instead of offering a price it can't take.

**Commit mode.** Only `threshold` is built for paid events in M3. `immediate` (charge on join, no go/no-go) stays in the schema for later.

## Consequences

- Free-event code and the M2 and M4 tests are untouched by M3.
- Queries for "who has a spot and has paid" read two columns. A partial index can be added if go/no-go counting gets slow; at MVP sizes it won't.
- data-model.md's state machine diagram now describes `payment_state`, with `status` staying `going`.
- Hosts can't fix a typo in the price after publishing; they can before anyone joins by cancelling the draft or the event.

## Alternatives considered

- **One status column, as designed:** every reader of `going` changes to a set of statuses, in files another session is editing, and a failed hold would have to count as "in" in some places and not others.
- **Fee taken out of the host's price:** simpler copy ("$20, you get $18"), but the data model already names the price, fee and all-in columns the other way.
- **Lock go/no-go only from the hold window:** what payments.md says. Kept as a possible relaxation; nothing in the schema depends on the stricter rule.
