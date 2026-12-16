# Open questions

*Last updated 2026-12-11. Move each item to an ADR or doc once it's decided, and note the outcome here.*

## Product
- [ ] Launch clusters: are the 8 in [calgary-launch.md](product/calgary-launch.md) right? Which 4 go first in the manual phase?
- [ ] Launch density bar (≥ 50 events/week, ≥ 5 recurring communities per cluster): tune after the manual phase.
- [ ] Under-18 rollout: which stage comes first (e.g. 16–17 at all-ages events with verified hosts, or family accounts)? Needs legal review.
- [ ] Default go/no-go time: 48 h before the event? Can hosts pick anything down to 2 h?
- [ ] Ratings: private "would go again" only, or public stars later?
- [ ] "First-timer buddy": build it for the MVP or later?
- [ ] **Human-rights lawyer review** of "only for" eligibility events. Questions listed in [identity-communities.md](product/identity-communities.md#legal-questions-for-the-human-rights-lawyer-before-any-only-for-launch). This blocks the eligibility feature, not the MVP.
- [ ] Identity tag taxonomy: refine the draft list with a community advisory group of trusted hosts.
- [x] Mobile tabs: Home · Explore · ＋ · Plans · You ([screen-inventory.md](product/screen-inventory.md)). Confirmed by Fahad on 2026-12-11.
- [ ] Communities with their own payout account (money to the club, not a person): after the MVP? ([data-model.md](architecture/data-model.md#open-questions))
- [ ] Track "no-show" for free events at all?
- [ ] **Removing a finished paid event: should it stop the host's payout?** ([ADR 0056](adr/0056-removing-a-reported-event.md), added 2026-12-16.) Today a moderator's removal of an event that has already happened hides it but leaves its charges and the host's payout as they were. Nothing is built for this; it is the owner's call.
- [x] Event description limit: 2,000 characters. Confirmed by Fahad on 2026-12-11.
- [x] Default for "Guests can invite friends": on for open events. Confirmed by Fahad on 2026-12-11.

## Business and legal
Tracked privately, outside this repository ([ADR 0015](adr/0015-public-repository.md)).

## Technical (to verify before building)
- [ ] Service availability in **ca-west-1**: Cognito and EventBridge Scheduler verified 2026-09-29; **SES still to confirm in the console**, plus WAF, Rekognition and anything else used ([plan review](plan-review-2026-09-29.md#2-facts-checked-on-2026-09-29)).
- [ ] Stripe: Connect platform requirements in Canada; Stripe Identity pricing in CAD. (Hold windows verified 2026-09-29: Visa merchant-initiated is 4 days 18 hours, all others 7 days.)
- [ ] Stripe Issuing in Canada (only if virtual cards come back).
- [ ] Bookeo / FareHarbor partner-API access terms. (Square checked 2026-09-29: works in Canada, but each seller needs a paid Appointments Plus or Premium plan.)
- [ ] OpenSports: Calgary presence and feature overlap.
- [ ] NativeWind v5 (release candidate, Tailwind v4) vs Tailwind v3 on mobile. Decide at M0.

## From the plan review (2026-09-29)
Details and recommendations in [plan-review-2026-09-29.md](plan-review-2026-09-29.md).
- [ ] Early payout limits (50%, CAD 500 cap, 2 completed events are starting values): tune in the manual phase ([ADR 0014](adr/0014-host-payout-timing.md)).
- [ ] Vendor connector spike alongside M2: confirm ([build-plan.md](build-plan.md#in-parallel)).
- [ ] Which SMS provider sends transactional texts (decide in M3).
- [ ] Tax columns in the payment tables: waits on the accountant. **2026-12-11:** the M3 migration went ahead without them; they will be added as nullable columns with a `tax` ledger account ([data-model.md](architecture/data-model.md#built-so-far), [ADR 0030](adr/0030-paid-participation-model.md)).
- [ ] **Before M0:** web session handling; environment strategy; region; NativeWind version ([build-plan.md](build-plan.md#decide-before-m0-starts)).

## From the second audit (2026-09-29)
Details in [plan-review-2026-09-29.md](plan-review-2026-09-29.md#9-second-audit).
- [ ] **Go/no-go timing vs early payout.** Funds settle about 3 business days after capture, so with the default 48-hour go/no-go the early payout arrives after the event. Should event creation ask when the venue must be paid? ([payments.md](architecture/payments.md#payout-timing))
- [ ] Founding hosts start with zero completed events, so none qualifies for early payout. Mark them trusted by hand?
- [ ] **Founding-host release:** pull report, block and operator suspend into M3 so real events are not run without them? ([build-plan.md](build-plan.md#founding-host-release-proposed))
- [ ] Scope cuts: crews, "open to plans" and related communities **stay in the first build** (Fahad, 2026-12-11; all three are built). Custom map tiles are settled by [ADR 0024](adr/0024-self-hosted-map-tiles.md). Still open: Rive animations.
- [ ] Rule for a capture that fails after an event is confirmed: confirm the proposal in [payments.md](architecture/payments.md#key-rules).
- [ ] Redact the career-motive sentences in ADRs 0001 and 0005 before the first push?

## From the first build (2026-09-30)
- [ ] **Mobile in M1?** The build plan's M1 row says web and mobile; ADR 0010 says mobile waits for M3b. The code follows ADR 0010. Pick one and fix the other doc.
- [ ] **Environment strategy:** the Terraform has dev, staging and prod roots, but only dev is meant to be applied at first. Confirm (this also settles the "before M0" item below).
- [ ] **Region:** the Terraform defaults to ca-west-1. SES, WAF and Rekognition there are still unconfirmed; WAF is off by default and email one-time codes stay off until SES is set up.
- [ ] **Database credentials (updated 2026-12-06):** the API still connects as the RDS master user until the app signs in with IAM tokens. Decided in [ADR 0022](adr/0022-app-database-role-with-iam-auth.md): its own `outpost_app` role with RDS IAM authentication. Infrastructure and the migrate step that creates the role are built (`db_auth`, default `master`). The API side is written (2026-12-11, [#43](https://github.com/MFHuss/outpost/pull/43), with start-up check and timeout in the follow-up pull request): with `DB_AUTH=iam` the API and worker build their pool from `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_REGION`, with TLS verification, and get a fresh `@aws-sdk/rds-signer` token for every new connection. It has **not run against real RDS** (no AWS account yet): UNVERIFIED. In IAM mode the API and worker run `SELECT 1` at start-up, so a wrong role, region or missing `rds-db:connect` permission stops the process instead of failing on the first request, and both modes give up opening a connection after 5 seconds (`connectionTimeoutMillis`; no pool-wide statement timeout, see `apps/api/src/prisma/database-connection.ts`). Still to do: set `db_auth = "iam"` on dev, check that the API and worker connect as `outpost_app` and keep working past the 15 minute token lifetime (UNVERIFIED figure), then staging and prod. `db:seed`, `admin:role` and `prisma.config.ts` keep using a password or `DATABASE_URL`, as ADR 0022 says. ADR accepted 2026-12-11.
- [x] **Image size (2026-12-06):** done. The runtime image drops the Prisma CLI (it moved to a separate `migrate` target), measured in CI on linux/arm64 (2026-12-06): the API image went from 194 MB to 132 MB as Docker reports it (653 MB to 415 MB of files, `du`). The "about 950 MB" figure came from an earlier local build and was not reproduced in CI. What is left is mostly the AWS SDK clients and OpenTelemetry auto-instrumentation (suspected, not measured). The one-off `migrate` image (runtime plus the Prisma CLI) is 376 MB (673 MB of files); it is not on the request path.
- [ ] **Terraform review points** (updated 2026-12-11): the CI apply role is now scoped and app roles are bounded ([ADR 0025](adr/0025-ci-roles-detection-and-database-roles.md), accepted 2026-12-11); Google and Apple client secrets still end up in Terraform state (accepted there); tasks run on ARM64 (Graviton); app egress is limited to ports 443 and 5432. Details in [infra/README.md](../infra/README.md).

## From building M2 (2026-09-30)
- [x] **Free events and the minimum.** The code treats a free event's minimum as a hope: it shows "12 spots left", never "happens if 2 more join", and there is no go/no-go. The data model allows an optional go/no-go for free events. **Kept this way for the MVP** (Fahad, 2026-12-11).
- [x] **Series edits.** Hosts can edit one date, pause the series, or change the time, length, title, description, venue, spots and tags of all upcoming dates from the manage page (5.12; all of it since 2026-12-06). Only the fields the host changed are sent. Enough for the MVP?
- [ ] **Neighbourhood list.** The picker has 48 Calgary communities plus 5 broad areas, not the city's full register. Import the full list from the City of Calgary's open data?
- [x] **Attendee names.** Default attendance is "friends", so strangers see counts and friends see names (friendships exist since M4, 2026-09-30). **Confirmed as the default** (Fahad, 2026-12-11).
- [ ] **Community guidelines are a draft (2026-09-30).** `/help/guidelines` (screen 11.7) was written by the build to match what moderation does today (report reasons; warn, remove content, suspend). Fahad needs to review the wording before launch, and decide whether there is an appeal route (none is built) and whether serious cases are passed to police.
- [ ] **Support contact (2026-09-30).** The help page (9.9) says no support email is set up yet and sends people to the Report link. Pick an address (it needs SES or a mailbox) before launch.
- [ ] **Link-preview image font.** It uses the default font; loading the brand fonts needs the font files bundled. Low priority.

## From building M4 and M5 (2026-09-30)
- [x] **Not yet run against a database.** Resolved 2026-12-06 on GitHub Actions: the M4 migration applies, Prisma reports no drift, the 11 social e2e tests pass, and the M4 Terraform changes pass `fmt`, `validate`, `terraform test` and tflint. Still unverified: the arm64 image build on a PR (it runs only on pushes to `main`).
- [ ] **Rekognition region and thresholds.** Availability in ca-west-1 is UNVERIFIED; the blocking categories and the 80% confidence are a first guess.
- [ ] **Map tiles (updated 2026-12-06):** Terraform, a publish script and a runbook for self-hosted PMTiles on S3 + CloudFront are built and accepted in [ADR 0024](adr/0024-self-hosted-map-tiles.md), off by default (`enable_map_tiles`). Left to do once AWS exists: apply with it on, run `scripts/maps/publish-calgary-tiles.sh`, and check range requests, font and sprite paths against [the runbook](operations/map-tiles.md) (vendor details UNVERIFIED). Hosted style instead? Only if self-hosting proves a burden.
- [ ] **Account deletion keeps moderation records.** Needs a sentence in the privacy policy, and a retention period.
- [ ] **Community slugs** get a random suffix like events (`bow-river-run-club-k3m9qa`). Readable custom slugs for communities?
- [x] **Starting a community event.** Hosts pick the community in the event form. Since 2026-12-06 the community page's "Create event" button opens the form with that community already selected (`/create?community=<id>`, only if the viewer hosts it).
- [ ] **Private places: how long a finished event keeps the address.** The other private-places questions were settled on 2026-12-11 (see Resolved). The address is deleted on cancel and account deletion, but a finished event still keeps it; decide the purge time together with OQ-5.

## From the security review (2026-12-06)
Details in [security/review-2026-12.md](security/review-2026-12.md#8-owner-decisions-needed).
- [ ] OQ-5: Retention periods for what account deletion keeps. The list of kept tables (`ACCOUNT_DELETION_COVERAGE` in `apps/api/src/identity/account.ts`) was accepted on 2026-12-11; how long each is kept still needs deciding with the privacy policy. Also to confirm (added 2026-12-16): the 15 days a hash of a removed sign-in subject is kept (`removed_identities`), and how long staff lookup audit rows (email hash and matched user ids) are kept; see the [retention schedule](compliance/policies/data-classification-and-retention.md#retention-schedule).
  - Suggested for venue booking requests ([ADR 0049](adr/0049-venue-booking-requests.md), added 2026-12-16, nothing built yet): venue link records 90 days after they expire, venue email records 90 days after sending, the host's and the venue's notes 90 days after the event, decided venue-claim details 12 months. Opt-outs are kept, as a hash only. Links are kept 90 days so "stop emails" still works from an older email.
- [ ] OQ-6: WAF is on by default in staging and prod (accepted 2026-12-11, [ADR 0025](adr/0025-ci-roles-detection-and-database-roles.md)). Still to check: WAF exists in ca-west-1.
- [ ] OQ-7: Fahad to make the GitHub and AWS settings in the [checklist](../infra/README.md#settings-to-make-by-hand) (environment rules, code owner review). The scoped apply role is accepted (2026-12-11, [ADR 0025](adr/0025-ci-roles-detection-and-database-roles.md)). Turn on required code owner review only when someone is around to approve PRs.
- [x] OQ-8: The API keeps accepting Cognito ID tokens as bearer tokens (Fahad, 2026-12-11), for the reason in [ADR 0016](adr/0016-web-session-handling.md): access tokens carry no email, which the first request needs. Mobile sends ID tokens too, and tests pin the API verifier's checks (`apps/api/src/auth/token-verifier.spec.ts`). The web can still send either (`API_TOKEN_USE`, [ADR 0027](adr/0027-web-session-and-browser-hardening.md)) if this is revisited.

## From SOC 2 readiness (2026-12-11)
Details in [compliance/](compliance/README.md) and the tickets in [compliance/gaps.md](compliance/gaps.md).
- [x] OQ-9: The RPO and RTO targets (prod: 5 minutes and 4 hours) are confirmed with [ADR 0042](adr/0042-log-retention-immutability-and-backups.md), accepted 2026-12-11.
- [ ] OQ-10: Name the Security and Privacy Officer and the on-call channel; put the on-call webhook in Secrets Manager ([ADR 0043](adr/0043-alarms-and-on-call-routing.md)).
- [ ] OQ-11: Apply the repository rulesets (`scripts/github/apply-rulesets.sh`) and set the evidence variables, including the age recipient, before the repository goes public ([ADR 0044](adr/0044-evidence-collection-and-repository-controls.md)).
- [ ] OQ-12: Have the breach notification runbook and data retention periods checked by a privacy lawyer; the PIPEDA and Alberta PIPA facts in it are UNVERIFIED.
- [ ] OQ-13: Target date for a SOC 2 Type I, and whether to use a compliance platform then.
- [ ] Legal pages (SOC-APP-19, 2026-12-16): the terms of use, privacy notice and refund policy pages at `/help/terms`, `/help/privacy` and `/help/refunds` show only a draft notice. The text is not written yet (see OQ-12); set `PRIVACY_CONTACT_EMAIL` on the web once the address exists (SOC-ORG-08). Defaults chosen: the pages live under `/help` (public, same layout as the guidelines), and mobile opens the web pages rather than having its own copies.
- [ ] Staff session limits (SOC-APP-18, 2026-12-16, [ADR 0054](adr/0054-staff-session-limits-and-recent-sign-in.md), Proposed): defaults chosen are 15 minutes idle in the console, 10 minutes since sign-in for suspending or removing content, and a 12-hour cap on any staff call. Confirm the windows, and check on the dev user pool that ID tokens carry `auth_time`, that a refresh keeps it, and that managed login honours `prompt=login`.

## From the mobile security review (2026-12-11)

From [mobile-review-2026-12.md](security/mobile-review-2026-12.md#10-owner-decisions-needed).
- [x] OQ-14 (Fahad, 2026-12-11): a suspended person sees a plain screen saying the account is suspended, a link to the community guidelines, a sign-out button and an appeal contact. No specific reason is shown. The appeal contact is the support email, which isn't chosen yet ("Support contact" above), so until it exists the screen shows no address. Built by SOC-APP-21 (MOB-2).
- [x] OQ-15 (Fahad, 2026-12-11): pushes for events with a sensitive-category tag show generic text on the lock screen; every other push shows full text. A setting for generic previews on every push comes later. The app does not pin certificates; recorded in [mobile.md](architecture/mobile.md#network-and-certificate-pinning). Built by SOC-APP-24 (MOB-7, MOB-14).

## From building M3 payments (2026-12-11)
Built while Fahad is travelling, so each open item below was built on the proposal already in the docs and recorded here as an **assumption**, easy to change.
- [x] [ADR 0030](adr/0030-paid-participation-model.md) (paid participation model) is accepted (2026-12-11): payment state in its own column, fee added on top of the host's price, price and go/no-go fixed once published, payout account required to publish.
- [ ] **Service fee:** `PAYMENTS_SERVICE_FEE_BPS` defaults to 10% as a **placeholder**. Fahad said on 2026-12-11 to keep building on it for now. What is the real fee, and is there a minimum or cap?
- [x] **Go/no-go default:** 48 hours before the start; hosts may pick 2 hours to 14 days before. Fahad said on 2026-12-11 to keep this for now.
- [x] [ADR 0031](adr/0031-payments-ledger.md) (ledger accounts and postings) and [ADR 0034](adr/0034-payment-provider-interface.md) (provider interface, fake, stripe-mock) are accepted (2026-12-11).
- [ ] **Capture that fails after go/no-go (assumption, 2026-12-11):** the event stays confirmed; that person loses the spot (status `capture_failed`), the spot goes to the waitlist, and the host is told about the shortfall. The alternative, re-checking the minimum, would cancel an event others already paid for.
- [ ] **Short-notice decline (assumption):** when someone commits inside the hold window and the card is declined on the spot, the spot is given back straight away and they can try another card. An off-session failure (the three-day hold run) keeps the spot for 24 hours, or until go/no-go if sooner.
- [ ] **Refund policy details (assumptions, 2026-12-11), from the draft table in payments.md:**
  - the service fee is never refunded when the attendee cancels; the host cancelling refunds it;
  - `half` is half the host's price, rounded down to the cent;
  - `full_until_48h` gives the whole price until 48 hours before the start and nothing after;
  - when several people cancel early, a refill pays the oldest cancellation first;
  - someone who cancels early and is waiting for a refill gets the host's whole price back if the host then cancels.
  - what counts as a refill (2026-12-16, from the written rule "refilled from the waitlist"): a charge for a spot taken through a waitlist offer, or a new card for that spot, refills the oldest cancellation waiting whose person does not hold a spot again (someone who rejoined and whose charge is still on its way is skipped; their own charge refills theirs, and if it never lands their refund waits again). A rejoin refills the rejoiner's own earlier cancellation first, whoever else waits. A direct join refills nobody else, even when it takes a spot a leaver freed on a full event with nobody waiting. Should that last case count too?
  - [x] someone who cancels and then rejoins pays the service fee once: Fahad decided on 2026-12-11 that the rejoin is charged the host's price alone while the earlier fee is kept, and a host cancel refunds that kept fee too (built 2026-12-12; [payments.md, Leaving and rejoining](architecture/payments.md#leaving-and-rejoining)). The rejoin's charge still counts as the refill of their own earlier spot, so the first payment's price comes back;
  - a charge that reaches the provider while the host is cancelling is refunded in full straight away, fee included.
- [ ] **Waitlist offers (assumptions):** an offer lasts 2 hours, or until an hour before the start if that's sooner, and no offers are sent inside that last hour. An open offer holds the spot, so new joiners go on the list, and the host cannot lower the maximum below the spots taken plus the open offers (default chosen 2026-12-16: the people offered keep the spot they were promised; the host can lower it once the offers are taken or run out; the error names the date, for a series edit). A missed offer takes the person off the list. An offer that ran out can still be taken until something under the event's lock ends it (default chosen 2026-12-16, review of #93): a join by anyone else, or any spot opening, ends run-out offers first and offers their spots to the next in line, whether or not the expiry job has run, so a direct join never takes a spot someone waiting is owed. Waitlists exist for paid events only for now; free events still say "full".
- [x] **Reconciliation alarm:** built 2026-12-16. `infra/modules/environment/alarms.tf` has a metric filter and alarm on `payments_reconciliation_mismatch` ([ADR 0032](adr/0032-nightly-payments-reconciliation.md)) and on the other payment failures a person must act on; what each means is in [operations/payments-alarms.md](operations/payments-alarms.md). Default chosen: any single line alarms, on the same alerts topic as the other alarms (ADR 0043). Not applied anywhere yet.
- [ ] **Payout assumptions ([ADR 0033](adr/0033-early-payout-implementation.md)):** "identity verified" is read as "Stripe enabled payouts"; any paid event the host cancelled after it confirmed blocks earned trust; founding hosts are trusted with `admin:trust-host`. Who should get it at launch?
- [ ] **Disputes:** `charge.dispute.*` webhooks are not handled yet. A dispute after the final payout isn't recovered from the host. Proposal: record it, post `dispute`, and net the loss against the host's next payout the same way as a failed reversal.
- [ ] **Deleting an account with paid commitments:** not handled specially yet. Proposal: refuse deletion while the person has a hold or a spot in a confirmed event that hasn't happened, and say why.
- [ ] **Web card entry ([ADR 0036](adr/0036-card-entry-on-the-web.md)):** Stripe.js loads from js.stripe.com through our own loader; the CSP origins for its frames and API, and the shapes of the three calls we make, are UNVERIFIED until a browser run in test mode. Apple Pay and Google Pay wait for a registered domain.
- [ ] **"Get the app" after a web commit (11.3):** left out for now, since the mobile app isn't out. Add it when M3b ships.
- [ ] **Payments follow-ups left open after the review fixes (2026-12-12):**
  - payout follow-up D: `Payouts.recover` takes neither the per-host lock nor a cap at the debt still open, and a transfer whose answer is lost after `recover` marked the row `failed` is never recorded or reversed. Needs a new transfer status and a migration; its own pull request;
  - (resolved 2026-12-12, follow-ups to #51) a 3-D Secure `hold_pending` spot the person abandons was held until go/no-go, or on a confirmed event until it completed: a `pay_action_timeout` job now cancels the intent after 15 minutes and gives the spot to the waitlist ([payments.md](architecture/payments.md#key-rules));
  - when a webhook records a capture before our own call does, Stripe's processing fee is not posted (the webhook carries no fee), and nightly reconciliation reports it (`payments-order.e2e-spec.ts` shows the case);
  - a hold cancelled at the provider between go/no-go and capture leaves the event short with nobody told;
  - no sweeper for dead-lettered `pending` transfers;
  - (resolved 2026-12-16) deleting or suspending someone with many paid spots or events ran in one transaction with a 5 second timeout: the limit now grows with the number of spots. A host cancelling one large event, and a moderator removing a long series, still have 5 seconds;
  - owner question: does a suspended host still receive the final payout for events already under way or completed? (Today: yes.)
  - (resolved 2026-12-12, follow-ups to #51) a `sending` transfer dropped as `failed` because Stripe's list did not show it within 15 minutes was never asked about again: such rows are now marked (`failed_unseen_at`) and the sweeper asks once more after 24 hours ([ADR 0048](adr/0048-transfer-outcome-unknown-and-sweeper.md#decision));
  - (resolved 2026-12-12, second review of #51) an on-session decline whose request dies before giving the spot back: the spot now goes to "fix your card" with a 5 minute deadline whenever an on-session payment fails, so `pay_hold_fix` frees it;
  - (resolved 2026-12-12, follow-ups to #51) after go/no-go a failed on-session payment set its "fix your card" deadline to the go/no-go time, already past, so the app showed "Update it by" a past time and the fix was refused; on a confirmed event the 5 minutes now count from the failure, and a window under 2 minutes is not offered (the spot goes back at once);
  - (added 2026-12-12, follow-ups to #51) for the DTO pull request: the cancel preview answers 409 `payment_in_progress` on a confirmed event whose payment has not landed (it used to say "free" while leaving was refused); a field in `CancelPreviewDto` would let the apps say so instead of showing a generic error ([payments.md](architecture/payments.md#refund-policy-draft));
  - (added 2026-12-12, review of #51) a final payout that waited 24 times for its early transfer logs `payout_final_blocked`; the sweeper books it again once it settles the early row, so a person is needed only if the sweeper cannot settle it.
- [ ] **Defaults taken while fixing the charge side (2026-12-16),** each described in [payments.md](architecture/payments.md#key-rules):
  - an on-session payment with no answer is tried for 15 minutes, then the spot goes back;
  - leaving a confirmed event is free while the payment has failed or waits for 3-D Secure; it stays refused while a charge or capture is in flight;
  - when a capture fails after the event is over, the person is not told, only the host. They are not counted as having gone (OQ-21, decided 2026-12-16).
- [ ] **Defaults taken while fixing refunds, payouts and the waitlist (2026-12-16),** each described in [payments.md](architecture/payments.md):
  - the host can't change the minimum once anyone has joined a paid event. The alternative is to allow lowering or raising it and ask everyone to agree again;
  - someone who is suspended gives up their paid spots as if they had left, so after go/no-go the refund policy decides what they get back. The alternative is a full refund;
  - a refund the bank refuses or returns is not retried; a person follows up, and the host's payout leaves that money out.
- [ ] **Defaults taken in the payments follow-ups (2026-12-16),** each described in [payments.md](architecture/payments.md):
  - a charge found when we stop waiting for an answer is kept, and so is the spot; found a day later, it is refunded;
  - a payment still open 15 minutes after the event ended is closed as unpaid, and the host is told. A charge found after that is refunded;
  - a failed refund settled by the host is owed back to them in full, Outpost's fee included, with their next payout. A host with no later paid event needs a transfer by hand;
  - the attendee gets no notice when staff settle their refund outside the app.
- [ ] **Payments follow-ups still to build (2026-12-16):**
  - a refund that comes back leaves the guest with a "Refunded" email and no line in their panel;
  - a decline found by a retry tells nobody once the person has left the page;
  - the inbox line for a late charge says the event "is happening" after it ended;
  - an expired waitlist offer says the spot went to the next person even when nobody was waiting;
  - a retried money notice repeats its inbox row, push and email;
  - rejoining a paid event does not apply the "go quietly" choice (needs `stricterVisibility` from #69);
  - no alarm watches `payment_refund_returned` or `payout_withheld_for_refunds`.
- [ ] **Stripe facts still UNVERIFIED** (check in test mode once the account exists): that a stored refusal is replayed under its idempotency key, that a payment may be placed again after the person left the page, that a customer's payment list shows one made a moment ago, that a refund returned by the bank arrives as `refund.failed` with a `refund_failure` balance line, whether cancelling a PaymentIntent that is `processing` is refused, how long idempotency keys are kept, Connect Express requirements in Canada, `capture_before` on the charge, the status of a declined off-session payment, balance transaction types for reconciliation, transfer reversals, and whether Stripe returns its fee on refunds.

## From the messaging platform proposal (2026-12-11)
Details in [product/messaging-platform-integrations.md](product/messaging-platform-integrations.md) and [ADR 0047](adr/0047-links-first-messaging-integrations.md) (Accepted 2026-12-11).
- [x] OQ-16: Accept the links-first direction (no bots, no unofficial WhatsApp tools, no Outpost-run groups)? **Accepted, phase 1 to be built** (Fahad, 2026-12-11).
- [x] OQ-17: When does the host's after-event chat link appear to attendees? **After the event, attendees only** (Fahad, 2026-12-11).
- [x] OQ-18: Should Outpost ever send WhatsApp messages itself (transactional templates)? **Decide later, together with the SMS provider question** in [ADR 0013](adr/0013-sign-in-methods-at-launch.md) (Fahad, 2026-12-11). Needs a Meta business portfolio and verification then.
- [x] OQ-19: Build a Discord connector? **Not planned**: Discord is links only; a later ADR can reopen it (Fahad, 2026-12-11).
- [ ] OQ-20: Counsel to review the anti-spam law points, phone number exposure in groups, and the under-18 rule. The law's text was not reachable on 2026-12-11, so every claim in the doc is UNVERIFIED.
- [x] OQ-21 (from the review of PR #52, 2026-12-11): should the `event_complete` job mark a paid spot `attended` only once the payment is captured? **Yes** (Fahad, 2026-12-16). Built in the paid attendance PR: the job marks only captured people, a late capture marks them then, and the rule is described in [data-model.md](architecture/data-model.md#state-machines) and [payments.md](architecture/payments.md). Defaults taken there, to confirm:
  - people whose payment never went through are not listed as having gone anywhere, the host's manage page included ("Who went" once the event is over);
  - a refund after the event takes the person out of the counts and ends their after-event access, as the chat link already did; their status stays `attended`, so it still counts towards "regular";
  - someone whose charge lands late is marked attended but does not get the "Would you go again?" prompt, which went out at completion;
  - a spot still `going` on a finished event no longer stops the card being removed (the spec proposed "not for 7 days after the event"; the payment is settled with the hold it already has).
- [ ] OQ-22: WhatsApp's app may add a query string to the invite links it shares (for example `?mode=ac_t`, **UNVERIFIED**). Done 2026-12-11 (PR #52, second review): a WhatsApp link is stored without its query string and fragment, so what WhatsApp hands out saves as the bare `https://chat.whatsapp.com/<code>`; the other types still refuse a query, with a message saying to remove everything from the question mark onward. Still to check on a phone: what WhatsApp's "Invite via link" actually copies on iOS and Android, and that the bare link (no `?mode=`) still opens the group's join screen.
- [ ] **UNVERIFIED, to check on real phones or with Meta:** WhatsApp's link card rules and caching; whether WhatsApp's in-app browser keeps a web session; Canadian per-message prices (Meta's rate cards are downloads); WhatsApp Communities limits; whether a 2026 username or hidden-number feature exists; business verification documents and timing; the Facebook Groups API withdrawal; Signal and Apple link preview behaviour.

## From the web bug hunt (2026-12-16)
- [ ] **Web token refresh outside the signed-in areas (B068, proposed default, needs an ADR 0016 follow-up).** As of 2026-12-16 `proxy.ts` also refreshes an expiring or missing ID token on public pages (`/e/:slug`, `/explore`, `/c`, `/c/:slug`) and on `/api/*` when a refresh token cookie is present. It never redirects there: if Cognito refuses the refresh token the session cookies are cleared and the page renders for a visitor; if Cognito is unreachable the refresh token is kept. `/auth/*` is left alone, because those routes set and clear the session themselves. Before this, someone going to an event who opened its link more than an hour after last using the site saw it as a visitor (or a 404 for a link-only event). ADR 0016 says only that the proxy refreshes shortly before expiry; a successor ADR should record the scope.

- [ ] **Card field in dark mode: UNVERIFIED, check with a Stripe test key.** The web card field now sits on its own light surface with dark text in both themes (light design tokens), because Stripe's frame is out of reach of page CSS and a browser may paint a white backing behind it. Still to check: how Stripe's card frame looks in dark mode (transparent or white), that the number, expiry and postal code are readable, and that the field looks acceptable as a light block on the dark page.
- [ ] **Text field focus in Windows High Contrast: not checked on a real machine.** As of 2026-12-16, text inputs, text areas and selects show focus only through a border colour (`data-[focused]:border-info`, `focus:border-info`), which forced colours override, so in High Contrast they may show no visible focus. This was already true before the accessibility fixes in #80, which only fixed buttons, links and chips (a solid outline ring, emulated in Chromium). Likely fix: a focus outline on fields as well, or a `forced-colors:` variant; check on Windows first.

## From the worker bug hunt (2026-12-16)
Defaults taken in the worker fixes; each can be changed without a migration.
- [ ] Every notice about an event now passes the event page's own rule (`mayViewEvent`, then `canSeeLocation` / `canSeeAddress`) for its recipient at delivery, so across a block with the host, change notices, reminders, invites and the rest send nothing. **One exception:** someone who is going or holds a payment (hold, commitment or charge) still hears that the event was cancelled or is not happening, since their money or plans depend on it. That notice carries no place, no calendar file and no link to the event page they cannot open. Confirm this reading of OQ-3.
- [ ] **How long is a copy of someone's data kept? (data export, ADR 0051, as of 2026-12-17)** `DATA_EXPORT_RETENTION_HOURS` has no default: until it is set, data export is off and its routes answer `export_retention_unset`. The spec suggests 48 hours (the alternative is 7 days). Don't set it before the Your data screen (spec 2.10) ships: the ready email links to that page. Also open, with defaults taken: suspended accounts can't ask for a copy (AuthGuard); private interests are left out of the file, with a pointer to Settings; one copy a day, up to three tries if builds fail; who invited you to an event or community, the sender and status of invites, the outcomes of reports you made, the co-hosts on your own events, what our team did about your photos, staff lookups and whether others blocked, muted or reported you are withheld. The file says so in two fixed, general sentences that are the same in every file and never say that something specific was withheld about this person (confirm with counsel alongside OQ-12). **Suggestion only, not set anywhere:** 48 hours, which makes the bucket's lifecycle safety net 3 days (`ceil(hours / 24) + 1`). To switch the feature on, set `data_export_retention_hours` in an environment's tfvars; Terraform then creates the bucket and sets `EXPORTS_BUCKET` and `DATA_EXPORT_RETENTION_HOURS` together. See [operations/data-export.md](operations/data-export.md).
- [ ] How long are processed `webhook_inbox` rows kept? Each holds the payment provider's whole event object, and nothing deletes them yet. Suggestion: 90 days after processing, as data-model.md's retention list already says (retention periods are the owner's call, OQ-5). Rows never processed after 90 days are counted in the housekeeping log (`staleWebhooks`).
- [ ] Outbox rows that keep failing to publish are retried with backoff (2 s doubling to 10 minutes) and give up after 20 tries, about two hours. A command to reset given-up rows is not built.

## From the events bug-fix lane (2026-12-16)
Defaults taken in PR #69; each can be changed without a migration.
- [ ] OQ-23: An event whose venue is hidden (location shown after approval) now matches near-me search on the venue point rounded to two decimals, the same trade ADR 0023 makes for private places, so it stays findable near-me but a moving search circle can only find the roughly 1 km cell. The event page still shows no area for such venues. The other option is to leave hidden-venue events out of near-me search entirely. A rounded cell that holds few public venues still narrows the place down to one of them. Keep the rounded match?
- [ ] OQ-24: A pending request on an event that the host changes from approval to open now turns into a spot when the person taps join again; nothing moves pending requests on its own, and the web and mobile manage screens still show the requests section only for approval events. Should changing away from approval accept pending requests up to capacity, or the manage screens show requests whenever there are any?
- [ ] OQ-25: Someone rejoining an event keeps the stricter of their old attendance visibility and the one their settings give now (quiet, then friends, then public), and a tag added by an edit makes attendees with a matching quiet rule quiet. An edit never makes anyone more visible.
- [ ] OQ-26: Someone whose request was still pending when the host made the event invite-only can no longer open it (a request does not count as being on the list), and the manage screens show requests only on approval events, so the request is stuck. Should the change to invite-only decline pending requests (and tell the people), or keep the page open to them until the host decides?

## From the API fields for clients PR (2026-12-16)

Defaults taken, to confirm:

- [ ] **Co-hosts see no money.** A co-host gets `viewer.primaryHost: false`, no payment state on the manage list, an empty "Didn't pay" list and an empty per-event payout list, and still no cancel impact. Co-hosts may still cancel a paid event (unchanged: `managedEvent` lets them); they cancel without the impact numbers. Should co-hosts lose the cancel button on paid events, or get counts without amounts?
- [ ] **"Didn't pay" means** (changed in the review of #91): after a paid event ends, the event's own host sees everyone who held a spot then (`going` or `attended`) exactly once, in one of four lists (`afterEventPayment`): `attendees` (`captured`), `pending` (`held`, `hold_pending`: still open, can still be charged), `unpaid` (`capture_failed`, `released`, `committed`, `hold_failed`) and `refunded` (`refund_pending`, `partially_refunded`, `refunded`). `committed` and `hold_failed` count as unpaid because no new card or hold can come after the end: the fix deadline is never past the start, and `pay_after_event` closes both as `capture_failed`. A row with no payment state stays in `attendees` with nothing shown. Co-hosts keep the list rule (only `captured` after the end) and get the three other lists empty.
  - Late webhooks: until `pay_after_event` has run, a provider webhook that reports a `failed` payment as captured after all can still move a `hold_failed` row to `captured` (`transitions.ts`, `PaymentEngine.apply`); the row then moves from `unpaid` to `attendees` on the next read. Once that job has closed it as `capture_failed`, a late charge is refunded instead, so the row stays in `unpaid`. Is showing `hold_failed` as "didn't pay" in that window acceptable, or should it count as pending until the job has run?
- [ ] **Half an expectation is refused** (review of #91): a paid join sends `expectWaitlist` and `expectedAmountCents` together or neither (older clients); one alone is 400 `join_expectation_incomplete`, before anything is read.
- [ ] **`spots.offered` was dropped** (review of #91): no screen read it, and it went to everyone. `spots.open` carries what screens need.
- [ ] **An offer holds its spot until it is ended** (after #93): the card, the page and the join count an offer while `offerExpiresAt` is set (`holdsOffer` / `OFFER_HELD_WHERE`), run out or not. A paid join checks what the card showed before ending anything; someone who goes to the waitlist is added first, then offers that ran out end and their spots go down the line (so they may get the offer at once); someone who takes a spot has run-out offers ended and passed on first, and is refused with `join_changed` only if the spot they saw went to someone ahead of them in line.
- [ ] **`spots.open` is per viewer:** the person holding an offer sees the offered spot as open; everyone else sees it as taken.

## From the API security tickets (2026-12-16)
Defaults taken in PR #59 without a decision; each can be changed later.
- [x] Restore drill counts are public (SOC-APP-10). **Decided in the review of #59:** the public report and artifact say only that the tables were readable and the schema matched; the numbers stay in the task's CloudWatch log.
- [ ] Refused-token limit (SOC-APP-25): 30 refused tokens per client address per minute, then 429, counted per API task. The web server calls the API from its own outbound addresses, so all its users share one count. **This can be triggered on purpose:** anyone can send 30 bad tokens a minute from the web server's addresses (through the web app) and make every web user whose own token is refused in that minute get 429 instead of 401. The web app treats that 429 like a 401 (sign in again, PR #59), so nobody sees an error page, but those people are sent to sign in when their token was merely expired. Valid tokens are never affected. Default: accepted at launch scale. Revisit if the web server starts forwarding a trusted client address, or if the WAF's per-address rule should take over.

## From the social bug hunt (2026-12-16)
- [ ] A block between a host and someone holding a spot at the host's upcoming event: free spots, requests and waitlist places now end through the normal leave (PR for B062). **Paid spots are left in place** until the payments flow decides what a block means for a hold or a charge (who pays when the host is the one blocking, and the go/no-go race). Until then the guest keeps a paid spot on an event page they cannot open. The worker tells them only that the event was cancelled or is not happening, without the place or a link, and nothing else about it (worker bug hunt, above).
- [ ] Community "Regulars" (3+ attended) now skips quiet attendances. Attendances with the default `friends` visibility still count towards a list strangers can see when the member list is public. Proposed default: keep counting them, since being a regular is a community badge rather than a plan; confirm.
- [ ] The community member list shows the 200 oldest members with no paging, so a host cannot reach newer members to remove them or make them hosts (B116). Needs a cursor on `GET /v1/communities/:slug/members` and "Show more" on web and mobile.

## From the second API bug hunt (2026-12-16)
Defaults taken in PR #90; each can be changed later.
- [ ] Staff and events they could not otherwise open (C005): a moderator or admin can read an event that has a report, or that was removed, even when it is invite-only or its host blocked them. Read only, and shown as to someone signed out, even when they hold a place of their own: the private address, a venue held back until approval and the chat link stay hidden, and joining still needs the link or an invite. A public venue shows as it does to anyone with the link. Each such read is written to the audit log (who and which event, once per person and event in 10 minutes). An event with no report stays closed to staff like anyone else.
- [ ] A series time change that would start a date too soon (C013): that date keeps its time and takes the rest of the edit; every other date moves. The response lists it in `startTimeKept`, and the web series form names those dates after the save. Mobile has no series edit (it opens the web screen).
- [ ] A series edit while the first date is still a draft (C012) is applied to the draft too, so it is kept when the draft is published.
- [ ] "Always go quietly" on a host's edit (C011, OQ-25): applies only for a category the edit brings to the event. Someone who chose to be seen on an event already in that category keeps their choice. Turning the setting on for a category makes every place still to come (going, requested or waitlisted) on events in that category quiet at once; turning it off changes nothing already set. A host has no place on their own event; a co-host who still holds one from before is made quiet like anyone else.

## From the trust and social reviews (2026-12-16)
- [ ] Someone who invites friends could guess a block between a friend and one host from repeated "skipped" counts on the invite result: the same friend skipped for one host's events but not another's. Accepted default: the count stays, because telling the inviter nothing would make a failed invite look like a bug. Revisit if blocks become a safety concern for people who are being harassed.
- [ ] A decline is not sent when the event was later made invite-only by link. Accepted default: no decline notice in that case. Revisit with the invite flow.

## From venue booking requests (2026-12-16)
Details in [ADR 0049](adr/0049-venue-booking-requests.md) (Proposed). `VENUE_REQUESTS` stays off outside local until counsel reviews emailing venues that never signed up (OQ-20). Defaults taken, to confirm:
- [ ] "Not us" pauses that vendor and tells staff; it opts nothing out, since the address may be right for another vendor. It closes that vendor's requests still waiting, and each host is told their request was closed and to contact the venue directly. The flagged booking ends whatever its state; other bookings the venue already agreed to stand. "Stop emails" is the choice that covers every vendor at the address. (Changed 2026-12-16 after review: "not us" used to opt the address out across vendors.)
- [ ] Venue emails that carry no live link (cancelled, lapsed, and the receipts for a no and a withdrawal) still carry an already expired link in the footer, so "Not the right contact" and "stop emails" work from every email.
- [ ] When staff change a venue's contact address, each open request goes again to the new address as a new revision, so links sent to the old address show "changed".
- [ ] Rename emails are capped at 3 a day per date and per series (as before) and now 5 a day per host and vendor, that is one contact address (2026-12-16 follow-up, a default). A capped rename waits for the window to free and then sends the latest name.
- [ ] `containsLink` is strict on purpose, so a note such as "snacks.Me" (a missing space after a full stop) is refused as a link. If the message a host sees does not make that cause clear, its wording could say so (2026-12-16, not changed yet).
- [ ] `linkFlag` ("stop emails" and "not us") hashes the contact address of every vendor to find the ones sharing it, which gets slower as vendors grow. A stored hash column on `vendors` would fix it; that needs a migration, so it waits (2026-12-16).

## From event recaps (2026-12-16)
Details in [ADR 0050](adr/0050-event-recap-photos.md) (Proposed). The API and worker are built; the member screens are not, so nothing can be posted from the apps yet. Defaults taken, to confirm:
- [ ] **How long photos are kept (with OQ-5).** Nothing deletes recap photos on a timer yet. Proposed: a removed photo's file kept 14 days, or up to 30 while a report on it is open, and every photo deleted 12 months after its event. Until this is decided, removed photos stay in private storage (only the uploader and staff can reach them). The storage lifecycle rule for old file versions under `recaps/` waits on the same answer.
- [ ] Sharing with the community is chosen per photo by the uploader, shown 48 hours after posting, and only for open events at a public venue with no sensitive tag. Narrower than the earlier docs.
- [ ] "Untag myself" takes the photo down for everyone, and the person asking is never named to anyone but moderators (on the report they file).
- [ ] Events with a sensitive tag have photos off until the host turns them on, for guests only. All-ages events have no photos.
- [ ] A refund after the event ends photo access, as with the chat link.
- [ ] Notices about new photos are inbox only, with no push or email, at most once a day per event.
- [ ] Limits: 10 photos per person per event, 200 per event, 14 days after the event to add them. Photos removed by others count against the person's 10; their own deletions and rejected photos don't.
- [ ] No captions.
- [ ] Uploader names follow the person's attendance visibility (quiet hides it from other guests, friends-only from people who aren't friends). The spec said only quiet; this follows the event page's own rule. Hosts always see names, except across a block.
- [ ] Instant take-down for a person's first 10 requests on an event, then hidden for review.
- [ ] Warning or suspending someone over a hidden photo also removes it.
- [ ] People whose payment never went through are not listed as having gone, and get no photo access.
- [ ] People in photos who have no account have no way to ask yet: it needs a support address, which should exist before real events use this.
- [ ] A recap photo uploaded but never added to an event is deleted after a day, like an abandoned upload.

## Resolved
- 2026-12-11: **Fahad accepted the links-first messaging integrations** ([ADR 0047](adr/0047-links-first-messaging-integrations.md), [proposal](product/messaging-platform-integrations.md)): phase 1 gets built; the event chat link shows after the event to attendees only; WhatsApp messaging from Outpost waits for the SMS decision; no Discord connector is planned. OQ-20 (legal review) stays open.
- 2026-12-11: **Fahad answered the mobile security review's questions.** OQ-14: a suspended person sees a plain suspended screen with the community guidelines, sign-out and (once the support email exists) an appeal contact, and no reason. OQ-15: lock screen pushes are generic for events with a sensitive-category tag and full text otherwise, with a generic-preview setting later; the app does not pin certificates. Details in [mobile-review-2026-12.md](security/mobile-review-2026-12.md#10-owner-decisions-needed).
- 2026-12-11: **Fahad settled six defaults as built** and accepted two more ADRs. Free events have no go/no-go; attendee names show to friends, and everyone else sees counts; "Guests can invite friends" is on for open events; event descriptions stop at 2,000 characters; the mobile tabs are Home, Explore, ＋, Plans and You; crews, "open to plans" and related communities stay in the first build. [ADR 0045](adr/0045-local-object-storage-seaweedfs.md) (SeaweedFS for local photo storage) and [ADR 0046](adr/0046-base-images-pinned-by-digest.md) (base images pinned by digest) are Accepted.
- 2026-12-11: **Fahad accepted the ADRs built that day:** [0029](adr/0029-photo-checks-in-the-worker.md) (photo checks in the worker), [0030](adr/0030-paid-participation-model.md), [0031](adr/0031-payments-ledger.md) and [0034](adr/0034-payment-provider-interface.md) (payments), [0035](adr/0035-calgary-time-and-stale-time-zone-data.md) (Calgary time) and 0040 to 0044 (SOC 2 readiness, starting at [0040](adr/0040-soc2-readiness-programme.md)). With them: the API keeps ID tokens as bearers (OQ-8), and the prod recovery targets are 5 minutes RPO and 4 hours RTO (OQ-9 in the SOC 2 list). The payments service fee stays a 10% placeholder until the real fee is set.
- 2026-12-11: **Alberta stays on UTC-6 all year.** Fahad confirmed it on 2026-12-11, and the tzdata release notes have it from 2026c ([NEWS](https://data.iana.org/time-zones/tzdb/NEWS), checked the same day). UNVERIFIED: release notes from Node, Apple, Google and browser vendors saying which of their versions carry it, and whether Vercel lets us pin a Node patch release. Handling, including devices with old data: [ADR 0035](adr/0035-calgary-time-and-stale-time-zone-data.md) (Proposed).
- 2026-12-11: **Fahad accepted the open proposals.** ADRs 0016 to 0025 and 0027 are Accepted, and these questions are settled as built or as proposed:
  - OQ-1: a self-declared date of birth is enough for the 18+ gate at launch, with no retry lockout. Revisit with legal review before any under-18 rollout.
  - OQ-2: quiet attendees are hidden from other guests in the after-event list (the host still sees them).
  - OQ-3: a block covers everything: in either direction it hides the host's events in Explore and on community pages, returns a 404 for their event pages, refuses all joins and stops notifications between the two.
  - OQ-4: only admins suspend moderators; nobody suspends themselves or an admin.
  - OQ-9: usernames are permanent after onboarding, with a reserved list (security ticket T20); built 2026-12-11: `RESERVED_USERNAMES` in `packages/validation/src/onboarding.ts`, and a change gets a 409 `username_fixed`.
  - Private places ([ADR 0023](adr/0023-private-places.md)): the address is revealed once a spot is confirmed; private places are allowed for events open to strangers, with only the rough area public; recurring events and the mobile app don't offer them yet; the roughly 1 km area reveal from a nearby landmark is accepted as a known limit.
- 2026-12-06: **the M4 social screens are built in the app**, not linked out to the web. Fahad approved; easy to undo ([ADR 0021](adr/0021-mobile-m4-screens-in-the-app.md), accepted 2026-12-11).
- 2026-09-29: the two state machines are defined once, in `data-model.md`; go/no-go counts successful holds; a `user_roles` table is added ([data-model.md](architecture/data-model.md#state-machines)).
- 2026-09-29: **the 18+ gate is enforced in the API** during onboarding, not in a Cognito trigger ([ADR 0011](adr/0011-age-gate-in-the-api.md)).
- 2026-09-29: **workers run on Fargate**; Lambda only for work with no database access; no NAT gateway ([ADR 0012](adr/0012-workers-on-fargate.md)).
- 2026-09-29: business docs and the April 2026 source material are kept in a **separate private repository** ([ADR 0015](adr/0015-public-repository.md)).
- 2026-09-29: **web first through M3**, mobile catch-up in M3b ([ADR 0010](adr/0010-web-first-through-m3.md)).
- 2026-09-29: **capped early payout** for trusted hosts, remainder after the event ([ADR 0014](adr/0014-host-payout-timing.md)).
- 2026-09-29: **no phone sign-in at launch**; email code, Google and Apple; one SMS provider for transactional texts ([ADR 0013](adr/0013-sign-in-methods-at-launch.md)).
- 2026-09-29: **public repository, all rights reserved** ([ADR 0015](adr/0015-public-repository.md)).
- 2026-09-29: each milestone ends with a published write-up ([build-plan.md](build-plan.md#write-ups)).
- 2026-09-29: cloud = AWS + Terraform ([0001](adr/0001-aws-and-terraform.md)).
- 2026-09-29: clients = Next.js + Expo ([0002](adr/0002-client-stack.md)).
- 2026-09-29: auth = Cognito (the industry-standard, AWS-native pick) ([0004](adr/0004-auth-cognito.md)).
- 2026-09-29: launch city = Calgary.
- 2026-09-29: **no single-category wedge.** Interest-led community discovery across clusters, with frictionless commitment as the mechanic; sports is one cluster ([calgary-launch.md](product/calgary-launch.md)).
- 2026-09-29: **18+ at launch,** under-18s phased in later ([ADR 0007](adr/0007-launch-scope.md)).
- 2026-09-29: **social model = early Facebook (friends' plans) + Reddit (communities + discovery), pointed offline**; the unit is a plan, not a post; north star = outings per user per month; the friend feed moves into the MVP ([social-model.md](product/social-model.md)).
- 2026-09-29: community announcements = hosts only; photo recaps = any attendee; "open to plans" = visible to all friends ([social-model.md](product/social-model.md)).
- 2026-09-29: attendees and hosts can invite friends to an event when the host allows it ([social-model.md](product/social-model.md#inviting-friends-to-events)).
- 2026-09-29: cultural, faith, language and identity communities are core. "Focused on" tags are in the MVP; "only for" eligibility is designed but waits for legal review; sensitive data is handled per [ADR 0008](adr/0008-identity-tags-and-sensitive-data.md).
- 2026-09-29: discovery rules: user-chosen interests, followable Communities, no recommendation push notifications by default, no infinite feed ([vision.md](product/vision.md#discovery-without-pushing)).
- 2026-09-29: no in-app chat; social layer = people you've met, crews, plans.
