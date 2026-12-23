# Build plan

*Last updated 2026-12-16. Status: **M0 to M4 and the M5 safety set written and running locally and in CI; the mobile app is type-checked, linted, unit-tested and bundled but has never run on a phone or simulator; payments run only against a fake provider and stripe-mock; nothing deployed yet** (see [Progress](#progress)).*

## Before or alongside M0 (accounts that take time)

- [ ] Stripe account with Connect enabled (platform review can take a while)
- [ ] AWS Organization: `outpost-dev`, `outpost-staging`, `outpost-prod`; apply for AWS Activate credits (the self-serve tier is about US$1,000)
- [ ] Apple Developer ($99/yr) and Google Play ($25); a company account needs a D-U-N-S number
- [ ] Domain, plus a quick trademark search before the name is used publicly
- [ ] **Public GitHub repo** ([ADR 0015](adr/0015-public-repository.md)): `.gitignore` keeps `private/` out (checked with `git check-ignore` on 2026-09-30); `LICENSE` (all rights reserved) and `SECURITY.md` written. The repository exists on GitHub (created 2026-12-06) and is public. CI runs a gitleaks secret scan on every change. Repository security settings: to be reviewed by the owner
- [ ] Vercel **Pro** plan (Hobby does not allow commercial use)
- [ ] Verify in the AWS console: SES, WAF and Rekognition in **ca-west-1** (Cognito and EventBridge Scheduler verified 2026-09-29)
- [ ] Verify: Stripe Connect requirements in Canada and how long captured funds take to become available (needed before M3; hold windows verified 2026-09-29)

## Progress

*As of 2026-12-16 (after PRs #130 to #134; the merged pull requests of 2026-12-16 are listed under M5 below). Open and not described as built here: #85, #99, #115 and #122.* Everything below runs locally and in CI with no cloud accounts. Nothing is deployed.

**CI verified on GitHub Actions, 2026-12-06** (PR `ci-green`): every job in `ci.yml` and `terraform.yml` is green. That is the first time CI has run. The M4 migration `social_media_safety` applies cleanly to Postgres 17 + PostGIS, it holds the CHECK constraints (`person_saves_not_self`, `blocks_not_self`, `friendships_ordered`) and the partial index `community_members_active_user_idx`, `prisma migrate diff` reports no drift, and all 11 tests in `social.e2e-spec.ts` pass. The M4 Terraform changes pass `fmt`, `validate` (bootstrap, dev, staging, prod), `terraform test` and tflint. The arm64 image build runs on `main` only and has passed there (checked on `2108e32`, PR #55, 2026-12-16). Still not run: `plan (envs/dev)` (needs the AWS account).

**M0 Foundations**
- [x] Turborepo + pnpm monorepo; TypeScript 6 (7.0 is too new for typescript-eslint), ESLint 9 (10 is too new for the Next.js plugins), Prettier
- [x] CI in `.github/workflows/ci.yml`: format, build, lint, typecheck, unit tests, API end-to-end tests on a Postgres service, copy check, OpenAPI drift check, Storybook build, Vale, gitleaks, and an arm64 image build (no push yet)
- [x] Terraform in `infra/`: bootstrap (state bucket, GitHub OIDC roles), modules and dev / staging / prod roots. Passes `fmt`, `validate`, tflint and offline `terraform test` runs with a mocked provider. **Not applied:** it needs the AWS account. See [infra/README.md](../infra/README.md) for the first-time setup order.
- [x] `design-tokens` (Style Dictionary): CSS variables, a Tailwind v4 theme and a JS object for NativeWind later. A test checks WCAG AA contrast for every text/background pair in use; it caught the green badge at 4.49:1, since fixed.
- [x] Storybook with the event card, buttons, spots progress bar and person chip, using Calgary sample content
- [ ] Storybook published (needs hosting; CI keeps each build as an artifact for now)
- [ ] `terraform apply` builds dev from scratch (needs the AWS account)

**M1 Walking skeleton (web)**
- [x] NestJS API: Cognito JWT verification, users created as `pending_onboarding` on first request, 18+ check with account removal ([ADR 0011](adr/0011-age-gate-in-the-api.md)), profile set-up, age waitlist, health check, OpenAPI document
- [x] Prisma schema and first migration: `users`, `user_roles`, `profiles`, `age_waitlist`, `outbox_messages`, `audit_log` (append-only by trigger); `citext` and PostGIS enabled
- [x] Worker: outbox relay (`FOR UPDATE SKIP LOCKED`, retry with an attempt limit) and SQS consumers; deletes the Cognito user after a failed age check
- [x] Web: screens 1.1, 1.4 (with the under-18 branch) and 1.5, plus a Home stub that greets the person by name. Session handling per [ADR 0016](adr/0016-web-session-handling.md).
- [x] OpenTelemetry wiring (off unless an OTLP endpoint is set); structured JSON logs with tokens redacted
- [x] Container image (`apps/api/Dockerfile`), tested locally for the API and for `prisma migrate deploy`
- [x] Infra hardening, 2026-12-06 (PR `infra-hardening`): slim runtime image with the Prisma CLI only in a separate `migrate` target (CI, linux/arm64: 194 MB to 132 MB as Docker reports it, 653 MB to 415 MB of files; the migrate image is 376 MB); an `outpost_app` database role created by the migrate task, with RDS IAM authentication and a `db_auth` switch that stays `master` until the API mints IAM tokens (ADR 0022, accepted 2026-12-11); a `map-tiles` module (S3 + CloudFront for a Calgary PMTiles extract), publish script and runbook, wired to `NEXT_PUBLIC_MAP_STYLE_URL` (ADR 0024, accepted 2026-12-11). Nothing applied; offline `terraform test` covers the new wiring.
- [x] API and worker sign in with RDS IAM tokens when `DB_AUTH=iam` (`@aws-sdk/rds-signer`; PRs #43 and #46, merged 2026-12-11): `apps/api/src/prisma/database-connection.ts`, a fresh token per new connection, unit-tested with the signer mocked; the password-function path was also run against a local Postgres. `SELECT 1` at start-up in IAM mode and a 5 second connection timeout in both modes. **UNVERIFIED against real RDS**
- [ ] Set `db_auth = "iam"` on dev (the example tfvars still say `master`) and check the sign-in as `outpost_app` once the account exists
- [ ] Sentry (needs an account)
- [ ] Screens 1.2 and 1.3 on Cognito managed login (needs the user pool)
- [x] Mobile shell: M1 lists web and mobile, but [ADR 0010](adr/0010-web-first-through-m3.md) put mobile in M3b. The Expo app now exists (see M3b below); it has not been run on a phone or simulator.
- [ ] Deployed to dev and signed up end to end on AWS

**M2 Events core (web)**
- [x] Data: cities, the draft tag taxonomy (107 tags), venues with PostGIS, events, series, participations, notifications, scheduled jobs; seed data for Calgary
- [x] Community page "Create event" opens the form with that community selected (2026-12-06)
- [x] Hosting: create (5.1 to 5.6 on one page), edit (5.10), publish, cancel, manage with join requests (5.8, 5.9), invite links, weekly and every-2-weeks series with pause (5.12)
- [x] Joining: "Count me in", ask to join with a note, leave; capacity checked under a row lock (an end-to-end test fires 6 joins at a 2-spot event)
- [x] Event page (4.1, 11.2) signed in or out, with the place hidden until someone's in when the host asks; who's going (4.12); share (4.11); link-preview image; add to calendar
- [x] Explore (3.1 to 3.4): search, date filters, near me, interest clusters, "Find your people"
- [x] Plans (8.1), notifications inbox (8.2), onboarding steps 1.6 and 1.7, edit profile (9.1), email settings (9.3)
- [x] Emails with calendar files (You're in, requests, changes, cancellations, reminders) through SES, or written to files locally
- [x] Reminders and completion through scheduled jobs ([ADR 0017](adr/0017-scheduled-jobs.md)); 17 end-to-end tests
- [x] Photos (ADR 0018): avatars (1.5, 9.1), event and community covers; direct upload to S3 (SeaweedFS locally), moderated by Rekognition in the worker before anyone sees them
- [x] Series edits (5.12): change the time, length, title, description, venue, spots and tags of all upcoming dates (the form offers all of them since 2026-12-06; the form logic is covered by unit tests, and the web app has had a Playwright suite since PR #61)
- [x] Account deletion (9.8): purges personal data, anonymises history, cancels upcoming hosted events (ADR 0019)
- [x] Help and safety (9.9) and draft community guidelines; terms, privacy and refund policy still need a lawyer
- [~] Map view (3.5): built with MapLibre, shown only when a map style URL is configured; otherwise Explore groups events by area
- [x] Private places (2026-12-06, [ADR 0023](adr/0023-private-places.md)): a host can use their own address instead of a venue. The street address is encrypted (ADR 0008); everyone sees only "Near <neighbourhood>" and a point rounded to about 1 km; hosts and people who are going see the address. Cancelling an event and deleting an account purge it. Web create and edit form and event page done; the mobile app doesn't offer it yet. End-to-end tests run in CI
- [ ] Google Places search (needs an API key; the interface and client are written) and SES sending (needs a verified sender)

**M3 Payments** (started 2026-12-11, Stripe test mode with no account yet; shipped as a series of PRs)
- [x] Data model and migration (`20261211150000_payments`), without tax columns until the accountant decides ([ADR 0030](adr/0030-paid-participation-model.md)); the payment provider interface with a Stripe implementation, an in-memory fake with failure injection, and a stripe-mock contract test in CI ([ADR 0034](adr/0034-payment-provider-interface.md)); the double-entry ledger, balanced and append-only in the database ([ADR 0031](adr/0031-payments-ledger.md)); the webhook endpoint (signature checked over the raw body, stored once in `webhook_inbox`, handled by the worker)
- [x] Saved cards (SetupIntents), holds, go/no-go, capture and release, with ledger postings: holds open three days before go/no-go (or at commit on short notice, with 3-D Secure), a failed hold keeps the spot for 24 hours to fix the card, go/no-go counts holds; e2e tests cover a duplicate webhook, a worker killed after the hold call and mid-capture, and a hold that expired before capture (`test/payments-holds.e2e-spec.ts`)
- [x] Refunds per the refund policy (a refill from the waitlist gives the price back; the host cancelling refunds everyone still in, the fee included, and gives earlier leavers the rest of the host's price), waitlist offers that hold the spot for 2 hours, nightly reconciliation against the provider's balance history ([ADR 0032](adr/0032-nightly-payments-reconciliation.md); `test/payments-refunds.e2e-spec.ts`)
- [x] Connect onboarding and payouts, including the capped early payout ([ADR 0014](adr/0014-host-payout-timing.md), [ADR 0033](adr/0033-early-payout-implementation.md)): Express onboarding with `account.updated`, early and final transfers from the ledger, reversal when the host cancels, netting a debt against the next payout, `admin:trust-host` for founding hosts (`test/payments-payouts.e2e-spec.ts`)
- [x] Web screens 4.2, 4.6 to 4.9, 5.4, 5.11, 9.4, 9.6, 11.3 ([ADR 0036](adr/0036-card-entry-on-the-web.md)): the event page's paid panel (commit sheet, 3-D Secure, fix your card, waitlist offer, cancel with the refund shown first, happening or not), the price section when creating, the money impact when a host cancels, saved cards and payouts in settings, and payment items in the inbox. Signed-out people see the all-in price and sign in, then land on the commit sheet (11.3). Not yet: Apple Pay and Google Pay, the optional "Get the app" step, and a click-through in a browser against Stripe test mode
- [x] Web follow-ups (PR #48, merged 2026-12-11 local time): event cards show the all-in price instead of "Free", `paid_out` counts as over on the event page (`apps/web/src/lib/event-status.ts`), `paymentMethodId` documented on `JoinEventDto`
- [x] Rejoin pays the service fee once (PR #49, merged 2026-12-11 local time; the owner's rule of 2026-12-11, [payments.md](architecture/payments.md#leaving-and-rejoining)): `payments.service_fee_cents`, the kept fee refunded on a host cancel, `joinPriceCents` on `GET /v1/events/{id}/payment/me`; `test/payments-rejoin.e2e-spec.ts`
- [x] Payout recovery (PR #51, merged 2026-12-11 local time, [ADR 0048](adr/0048-transfer-outcome-unknown-and-sweeper.md), Proposed): `sending` and `reversing` transfer states for an answer that was lost, reversals capped at the open debt under the per-host lock, and an hourly sweeper (`apps/api/src/payments/transfer-sweeper.ts`); `test/payments-payouts.e2e-spec.ts`
- [x] Paid screens follow-ups on web and mobile (PR #54, merged 2026-12-11 local time): one shared wording in `@outpost/i18n` (`pay.*`), a confirmed event says the card is charged now, the waitlist button reads the event again first, a removed card is never picked
- [x] Payment state follow-ups (PR #57, merged 2026-12-16): a 3-D Secure step never finished is timed out after 15 minutes and the spot released (`PaymentEngine.actionTimedOut`, `ACTION_TIMEOUT_MS`); a fix window after go/no-go; a hold that arrives for a failed payment; the cancel preview; and a second lookup a day later for a transfer dropped as not found (`Payouts.recheckUnseen`); tests in `test/payments-holds.e2e-spec.ts` and `test/payments-payouts.e2e-spec.ts`
- [x] Click-through fixes (PR #58, merged 2026-12-16): a cancelled event page shows only the refund lines, "You won't be charged unless it happens" only while the event is open, a race on the first `GET /v1/me/privacy` fixed, closed events no longer offer spots, and copy fixes. A click-through against Stripe test mode is still open
- [x] Alarms on the payments error lines (reconciliation mismatch and failure, refused payouts, reversals and refunds): PR #60
- [ ] **Done when** the paid-event flows 1, 2, 4 and 5 pass end to end in staging: needs the Stripe account and staging. Until then they pass end to end in CI on the fake provider

**M3b Mobile**
- [x] Expo app (`apps/mobile`, [mobile.md](architecture/mobile.md)): onboarding, Home, Explore, event page with joining, Plans, inbox, profile and settings; push tokens registered with the API, sent through Expo's push service
- [x] **Paid events on mobile (2026-12-11):** price, go/no-go state, saved cards, joining with a hold, fixing a failed card, leaving with the refund the policy gives, the waitlist offer, payment states on the event page, saved cards (9.4) and payout status (9.6; setup opens the web). Card entry uses `@stripe/stripe-react-native` 0.64.0, the version Expo SDK 57 pins. Type-checked, linted, unit-tested and bundled; **not run on a device and never run against Stripe** ([mobile.md](architecture/mobile.md#paid-events-m3b))
- [x] **Paid events, host side, on mobile (2026-12-11):** the create form has the web's price section (price, all-in preview, refund policy, go/no-go time, payouts-needed note, hidden when payments are off), and a read-mostly manage screen at `/e/[slug]/manage` (who is going, the go/no-go line, this event's payouts, cancel with the refund impact shown first, and "Do this on the website" rows). Type-checked, linted, unit-tested and bundled; **not run on a device or simulator and never run against Stripe** ([mobile.md](architecture/mobile.md#host-side-of-paid-events-m3b))
- [ ] Still open on mobile: payment state per person on the manage screen and on Plans rows (the API's attendee and plan rows carry none), a co-host's view of a paid event's cancel impact (the API answers the host only), editing, requests, invite link and repeats (web only)
- [ ] Store builds and deep links on real domains

**M4 Social** (API, web and mobile)
- [x] Saves and friendships, blocks, muted inviters, crews, "open to plans" (2.2, 7.1 to 7.4, 9.7, 10.2)
- [x] **Mobile (2026-12-06, [ADR 0021](adr/0021-mobile-m4-screens-in-the-app.md)):** Home feed, people, crews, open to plans, profiles, communities (browse, follow, ask to join, members and requests, announcements, create), invites, after-event feedback and saving people, going quietly, privacy and blocked in Settings, and every inbox and push notification opening its screen. Community settings and cover photos, picking private interests and reports stay on the web. Type-checked, linted, unit-tested and bundled; **not yet run on a simulator or phone**
- [x] Communities: create, follow (privately too), request to join, members, hosts, announcements, related communities (6.1 to 6.5, 3.6, 11.4)
- [x] Home feed computed on read (2.1, [ADR 0020](adr/0020-home-feed-computed-on-read.md)); popular this week and "for you" in Explore
- [x] Invites to events with a daily cap (4.10); going quietly per event and per category; after-event feedback and saving people you met (4.13, 7.2)
- [x] Private identity interests with consent, encrypted per field (1.8, [ADR 0008](adr/0008-identity-tags-and-sensitive-data.md)); privacy settings (9.2)
- [x] The M4 database migration and end-to-end tests run in CI (since 2026-12-06, see the note at the top of this section)
- [x] Messaging integrations, phase 1 (PR #52, merged 2026-12-11 local time, [ADR 0047](adr/0047-links-first-messaging-integrations.md), [spec](product/messaging-platform-integrations.md#phase-1-build-spec)): an after-event group chat link on events, shown only to people who attended once it ends; a link type registry (WhatsApp, Discord, Telegram, Signal) checking event and community chat links; Telegram share and "Share this week". Manual checks on real phones are still open (see the spec).

**M5 Beta hardening (safety set)**
- [x] Reports (10.1) with priority for hate and safety, admin console (11.6) with moderation actions, audited user lookup, tag requests; roles granted from the command line ([ADR 0019](adr/0019-reports-moderation-and-account-deletion.md))
- [x] Load test scripts (k6) with a manual `load-test` workflow ([load-tests/](../load-tests/README.md))
- [x] Security review, 2026-12 ([review-2026-12.md](security/review-2026-12.md)); its tickets are tracked there
- [x] SOC 2 readiness: controls, policies and evidence collection ([compliance/](compliance/README.md), ADRs 0040 to 0044)
- [x] Mobile security review, 2026-12 (PR #40, [mobile-review-2026-12.md](security/mobile-review-2026-12.md)): no Critical or High findings; MOB-1 (query cache cleared on every session end) and MOB-4 (chat link scheme check) fixed; nothing run on a device
- [x] API logging and readiness (PR #42, merged 2026-12-11 local time; SOC-APP-08, 09, 12, 15): security events with a stable `event` field and explicit request log levels, personal data kept out of logs ([logging-events.md](compliance/logging-events.md)), `GET /health/ready` for the load balancer, and a route inventory test (`apps/api/src/route-inventory.spec.ts`)
- [x] Mobile session end and lock screen (PRs #44 and #45, merged 2026-12-11 local time; SOC-APP-21 and 24): a suspended screen with sign-out, push unregistered on every session end, generic push text for events with a sensitive tag, and screen-capture blocking (Android) and an app-switcher blur (iOS) on the private interests card
- [x] Merged pull requests of 2026-12-16 (all code runs locally and in CI only: nothing is deployed, payments ran only against the fake provider and stripe-mock, the mobile app has not run on a device, no Terraform was applied). One line each, taken from the merged PR's title; add a new PR as one more line in its group. Detail is in each PR and in the linked docs.
  - **Security and compliance**
    - #59 SOC-APP-10, 11, 14 (verify-full part only), 25 and a shallow liveness check ([ADR 0055](adr/0055-shallow-liveness-check-for-the-load-balancer.md), Accepted)
    - #62 and #77 staff session limits and the review follow-ups ([ADR 0054](adr/0054-staff-session-limits-and-recent-sign-in.md), Proposed)
    - #70 draft legal pages and links (SOC-APP-19; no legal text was written)
    - #67 and #74 mobile release-build guard rails and sign-in parity with the web (SOC-APP-22 and 23)
    - #87 and #113 personal data export: API, worker, storage, email, Terraform, and the "Your data" screens on web and mobile ([ADR 0051](adr/0051-data-export.md), Proposed); the export stays off until `DATA_EXPORT_RETENTION_HOURS` and `EXPORTS_BUCKET` are set
    - #101 visitor address behind the web server, a signed header for API limits and logs ([ADR 0058](adr/0058-visitor-address-behind-the-web-server.md), Proposed)
    - #103 bidirectional control characters stripped from free text
  - **Events, social and trust**
    - #66, #68, #69, #81, #89, #110, #120, #126 trust, social, events and access fixes from the bug hunts (#66 added `removed_identities` and `events.removed_at`, [ADR 0056](adr/0056-removing-a-reported-event.md), Proposed)
    - #90, #91, #94, #104, #107, #109, #112 API and web fixes from the second bug hunt and the "web first hour" review, and API fields for clients
    - #119, #128 session hunt fixes and the sign-out follow-up
  - **Venue requests and recaps**
    - #76, #96, #100, #111 venue booking requests by email with a manual connector: API and worker, web, and the review follow-ups ([ADR 0049](adr/0049-venue-booking-requests.md), Proposed)
    - #95, #114, #117, #129 event recaps: API, worker, web and staff console, and fixes ([ADR 0050](adr/0050-event-recap-photos.md), Proposed)
  - **Payments** (fake provider only)
    - #65 money lines on the event page after a host cancel, a banner for an event that is not happening
    - #73, #78, #82, #86, #88, #93, #106, #108, #118, #123 recovery, settlement, refunds, waitlist, refills and cancel fixes from the bug hunts and reviews
  - **Mobile and web**
    - #79, #92, #125 mobile fixes and accessibility
    - #75, #80 web form errors, sessions, redirects and accessibility
    - #61 and #97 Playwright browser suite in CI, with paid guest and host, go/no-go, privacy and series tests ([ADR 0053](adr/0053-web-browser-tests-playwright.md), Proposed)
  - **Worker, infra and tests**
    - #72, #121, #127 worker fixes, queue and deploy fixes
    - #71, #83, #98, #116 infra and config fixes, none applied
    - #60 CloudWatch alarms for payment failures
    - #84, #102 test stability fixes
  - **Sixth bug hunt and later** (one line each; add new ones here)
    - #130 web: honest errors, so a server error or unreachable API on an event or community page shows "We couldn't load this page" (HTTP 500) instead of "not found"; people who are mid sign-up are sent to finish it before `/create` and `/c/new`; "N more going" on long going lists (a new `GoingDto.more` field, web and mobile); the email switches show a "couldn't load" line when settings fail to load; Open to plans keeps typed text after an error; the Stripe publishable key name documented in `apps/web/.env.example`
    - #131 mobile: a failed refetch no longer replaces the community and payment-methods pages, a 20 s deadline on every API request, "Show more" and venue search failures shown instead of an empty list, onboarding Skip disabled while saving
    - #132 API: deleting an account hands a community to its longest-standing active host instead of archiving it (archived only when no host is left), a paid event's reminder waits for its go/no-go, the waitlist row under the account's email is deleted with the account, inbox wording, and two infra README corrections (`COGNITO_DOMAIN`, the OTLP sidecar port)
    - #133 payments (fake provider only): `admin:settle-refund <id> --check-only` looks up a given-up refund at the provider and records a found answer without settling anything, so the runbook now says check, pay only when it says so, then record; cancels of holds that landed are marked so the answer no longer says "you weren't charged" afterwards
    - #134 moderation: two staff removals of events that share a photo run one after the other (a per-photo advisory lock), which fixes a deadlock seen in CI
  - **Docs**
    - #64, #105, #124 payments write-up and docs matched to the code
- [ ] Verification (9.5) and the venue dashboard (11.5). Venue booking requests and recaps (4.14) have their API, worker and web screens on main (ADRs 0049 and 0050, Proposed); the mobile recap screens (#115) are not merged.

**Deploying**
- [x] `.github/workflows/deploy.yml`: after CI passes on `main`, builds and pushes images and runs migrations as a one-off task. It does nothing until the repository variables are set ([infra/README.md](../infra/README.md#deploying)).

## Milestones

Web first through M3 ([ADR 0010](adr/0010-web-first-through-m3.md)). Screen numbers refer to the [inventory](product/screen-inventory.md).

| Milestone | Platforms | Scope | Done when | Screens |
|---|---|---|---|---|
| **M0 Foundations** | — | Turborepo monorepo; CI (lint, typecheck, test, Vale, em-dash check, secret scan); Terraform bootstrap (state bucket, GitHub OIDC, networking, RDS, ECR); `design-tokens` (Style Dictionary); Storybook with the event card, buttons, progress bar, person chip | `terraform apply` builds dev from scratch; CI green; Storybook published | — |
| **M1 Walking skeleton** | Web + mobile | Cognito sign-up/in (email code, Google, Apple; [ADR 0013](adr/0013-sign-in-methods-at-launch.md)); NestJS API on Fargate; Prisma + first migration (`users`, `profiles`); web and mobile shells deployed to dev; OpenTelemetry + Sentry wired | A new user signs up on web and mobile and sees their name, served end to end on AWS | 1.1–1.5 |
| **M2 Events core** | Web | Events, venues, series, participations (free), approval flow, share links with OG images, Explore basics, Plans, notifications inbox, reminders via the scheduler | A host creates a free recurring event, shares the link, and people join from the web | 1.6, 1.7, 3.x, 4.1, 4.4, 4.5, 4.11, 4.12, 5.x (free), 8.x, 9.1, 9.3, 9.8, 11.1, 11.2, 11.7 |
| **M3 Payments** | Web | SetupIntents, holds, go/no-go, capture/release, waitlist, refunds, Connect payouts including the early payout ([ADR 0014](adr/0014-host-payout-timing.md)), ledger + nightly reconciliation (Stripe test mode) | The paid-event flows 1, 2, 4 and 5 pass end to end in staging | 4.2, 4.6–4.9, 5.4, 5.11, 9.4, 9.6, 11.3 |
| **M3b Mobile catch-up** | Mobile | The M2 and M3 screens in the Expo app; push notifications; deep links | Flows 1 to 5 pass on iOS and Android test builds | 1.9 plus all M2 and M3 screens |
| **M4 Social** | Web + mobile | Saves, friendships, communities, announcements, Home, invites, identity tags (focused on), privacy settings, blocks, after-event flow | Flows 6, 7 and 8 pass; privacy rules covered by tests | 1.8, 2.1, 4.10, 4.13, 6.x, 7.1–7.3, 9.2, 9.7, 10.2, 11.4 |
| **M5 Beta hardening** | Web + mobile | Reports and admin console, verification, image moderation, venue dashboard, load test (k6), security review, App Store / Play builds | Founding hosts can use it for real events | 4.14, 9.5, 9.9, 10.1, 11.5, 11.6 |

**Scope (settled 2026-12-11):** crews (7.4), "open to plans" (2.2) and related communities (3.6) stay in the first build; all three are built. Custom map tiles follow [ADR 0024](adr/0024-self-hosted-map-tiles.md). Rive animations are still proposed to move out. [vision.md](product/vision.md#mvp-scope-first-build) remains the authority on MVP scope.

## Decide before M0 starts

These shape the first Terraform and the token build, so they cannot wait:

| Decision | Why it blocks |
|---|---|
| Region: confirm SES, WAF and Rekognition in ca-west-1 | Every Terraform root names a region |
| Environment strategy: one always-on environment, or three | Sets what M0 builds and what it costs |
| NativeWind v5 (release candidate) or Tailwind v3 on mobile | Sets what `design-tokens` generates |
| Web session handling (before M1). **Decided:** [ADR 0016](adr/0016-web-session-handling.md), accepted 2026-12-11 | Sets how sign-in is built on the web |

## Founding-host release (proposed)

Real hosts will take real money after M3 on the web, but reporting, blocking and the admin console are in M4 and M5. That gap is not acceptable for events between strangers. Proposal: pull a minimum safety set into M3:
- report a user or event (10.1), stored and emailed to the operator;
- block a user (10.2);
- suspend an account or cancel an event from an operator script, with an audit log entry;
- terms, privacy policy and refund policy live (11.7).

The first founding hosts then use the web app after M3. The original plan had them start in Q1 2027 on all platforms after M5, which the [plan review](plan-review-2026-09-29.md#51-size) found unrealistic.

## Write-ups

Each milestone ends with a published write-up, so the reasoning and the results are recorded while they are fresh.

| When | Write-up |
|---|---|
| After M0 | Terraform modules, the pipeline with short-lived credentials, and a cost table from real bills |
| After M1 | Architecture write-up: one request traced across every hop, with the live dev URL. **Drafted 2026-12-06:** [write-ups/architecture.md](write-ups/architecture.md); the live URL, a real trace and costs stay placeholders until AWS exists |
| M5 | Load test (k6): scripts for Explore, the event page, Home and the join capacity race in [load-tests/](../load-tests/README.md), with a manual `load-test` workflow. Results are recorded there, with the machine that produced them |
| Connector spike | Case study: constraints, failure modes, reconciliation results |
| Manual phase | Two or three short customer stories: what the host did before, what broke, what changed |
| After M3 | Payment write-up with failure-injection tests (duplicate webhook, worker killed mid-capture, expired hold) and the reconciliation report. **Drafted 2026-12-16:** [write-ups/payments.md](write-ups/payments.md), against the fake provider and stripe-mock only; a reconciliation report from real Stripe data waits for the account |

## In parallel

**Manual validation (start now).** Run a handful of real events with Stripe Payment Links across 4+ interest clusters ([calgary-launch.md](product/calgary-launch.md)). It shows whether people use the commit mechanic before M3 is built, recruits the first founding hosts, and tests the early-payout limits in ADR 0014 by asking hosts when they pay their venues.

**Vendor connector spike (proposed, alongside M2).** The connector interface, the manual connector and one sandbox connector, written up as a case study ([vendor-integrations.md](architecture/vendor-integrations.md)). Integrations carry the most technical risk, and they are otherwise not built until M5.
