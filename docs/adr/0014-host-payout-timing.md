# ADR 0014: Host payout timing: capped early payout for trusted hosts

- **Status:** Accepted (design). Limits are starting values to tune in the manual phase.
- **Date:** 2026-09-29
- **Refines:** [ADR 0005](0005-payments-model.md)

## Context

The product promise is that hosts are never out of pocket. ADR 0005 pays hosts after the event plus a dispute buffer. Hosts who book ice, courts or cabins pay the venue before the event, so they would still front the money.

Paying everything at confirmation fixes that but exposes Outpost: under separate charges and transfers the platform covers refunds and disputes if a host takes the money and cancels.

## Decision

Payout happens in up to two parts.

| Part | When | Who | Amount |
|---|---|---|---|
| **Early payout** | After the event confirms, once the captured funds are available | Trusted hosts only | A share of the host's amount, up to a cap |
| **Final payout** | After the event plus the dispute buffer | Every host | The remainder |

**A trusted host** meets all of these:
- identity verified;
- payout account active with payouts enabled;
- a minimum number of completed paid events with no host cancellation after confirmation.

**Starting values (to tune):** 50% of the host's amount, capped at CAD 500 per event, after 2 completed paid events.

**Rules:**
- The share, the cap and the event count are configuration, not code.
- If the host cancels after an early payout, attendees are refunded in full by Outpost, and the early amount is recovered from the host's connected account or future payouts.
- The host sees both amounts and dates before publishing ("You'll receive $X when it confirms and $Y after the event").
- Events paid directly to an integrated venue do not use early payout. The venue transfer follows the venue's own terms.

## Consequences

- Trusted hosts front money for days, not weeks. New hosts are paid after the event until they qualify.
- The claim in the copy must match: new hosts are told they are paid after the event.
- The ledger gains an `early_transfer` kind and a recovery case. `transfers` needs a `part` column (`early`, `final`).
- Outpost's exposure per event is bounded by the cap.
- UNVERIFIED: how many days captured funds take to become available for transfer on a Canadian Stripe platform. That sets the earliest possible early payout.

## Alternatives considered

- **After the event only:** simplest and safest, but the host still fronts venue costs.
- **Full payout at confirmation:** strongest promise, unbounded exposure.
- **Decide after the manual phase:** the mechanism is decided now so the ledger is designed for it; only the limits wait for evidence.
