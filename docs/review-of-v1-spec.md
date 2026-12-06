# Review of the v1 spec (April 2026)

*Written 2026-09-29, covering `private/reference/original/outpost-technical-spec-v1.md` and the related assets.*

| # | Issue in v1 | Status |
|---|---|---|
| 1 | Holds placed on join, but card holds expire within about 5–7 days | **Resolved:** commit → hold → go/no-go ([ADR 0005](adr/0005-payments-model.md)) |
| 2 | Money routed to the creator when the hold is placed (`transfer_data.destination`); conflicts with venue and virtual-card payouts; `creator_stripe_account_id` missing from the schema | **Resolved:** separate charges and transfers |
| 3 | Clerk + Supabase database rules compare `auth.uid()` to `users.id` (never matches); the Clerk JWT-template method is outdated | **Resolved:** authorization in the API, Cognito ([ADR 0004](adr/0004-auth-cognito.md)) |
| 4 | The `is_minor` generated column uses `AGE()`, which isn't immutable (Postgres rejects it) and would go stale | **Resolved:** compute it at runtime; launch 18+ ([ADR 0007](adr/0007-launch-scope.md)) |
| 5 | The `events` table references `vendors` before it's created (migration order) | Carry into the new schema design |
| 6 | Joins, confirm and capture have no concurrency control, retry safety or retries (Promise.all capture) | **Resolved:** outbox, idempotent workers, FIFO per event ([ADR 0006](adr/0006-async-and-scheduling.md)) |
| 7 | "Platform fee" added at checkout is drip pricing, prohibited in Canada | **Resolved:** all-in pricing ([payments.md](architecture/payments.md)) |
| 8 | Landing page has invented testimonials, "2,400+ waitlist" and "Zero no-shows" | Open: fix before the landing page goes live ([brand doc](product/brand-and-differentiation.md)) |
| 9 | WhatsApp group auto-creation and Facebook Events sync assume APIs that are restricted | **Deferred:** hand-off buttons only |
| 10 | Stripe Issuing assumed available in Canada | **Deferred;** UNVERIFIED |
| 11 | $4.99 verification is likely a digital good under Apple's rules; adds friction | **Resolved:** dropped |
| 12 | Teen rules inconsistent between the brand doc and the spec | **Resolved:** 18+ at launch |
| 13 | Min/confirm mismatch in the demo (min 6 vs "confirms at 8"); inconsistent category lists; colour-token differences; NativeWind and Tamagui both listed | Open: fix in the next design pass; NativeWind chosen ([ADR 0002](adr/0002-client-stack.md)) |
| 14 | Missing tables: blocks, invites, co-hosts, payouts/ledger, privacy settings | Carry into the new schema design |
| 15 | Competitors missing: Partiful, Luma, Posh, Eventbrite, Spond, OpenSports, etc. | **Resolved:** competitor analysis written (kept privately) |
