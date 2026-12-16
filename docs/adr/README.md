# Architecture Decision Records

One file per decision: `NNNN-kebab-title.md`, with the sections Context / Decision / Consequences / Alternatives considered. Accepted ADRs are never edited in substance. To change one, write a new ADR that supersedes it and link the two.

| #                                                           | Title                                                                                            | Status                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| [0001](0001-aws-and-terraform.md)                           | AWS as the cloud, Terraform for infrastructure as code                                           | Accepted                                     |
| [0002](0002-client-stack.md)                                | Client stack: Next.js + Expo in a Turborepo monorepo                                             | Accepted                                     |
| [0003](0003-backend-stack.md)                               | Backend: NestJS on Fargate, RDS Postgres + PostGIS, Prisma                                       | Accepted                                     |
| [0004](0004-auth-cognito.md)                                | Amazon Cognito for authentication                                                                | Accepted                                     |
| [0005](0005-payments-model.md)                              | Payments: commit → hold → charge at go/no-go                                                     | Accepted (design)                            |
| [0006](0006-async-and-scheduling.md)                        | Outbox → SQS, EventBridge Scheduler                                                              | Accepted                                     |
| [0007](0007-launch-scope.md)                                | Launch in Calgary, 18+ only, under-18s phased in later                                           | Accepted                                     |
| [0008](0008-identity-tags-and-sensitive-data.md)            | Identity tags, eligibility rules and sensitive data handling                                     | Accepted (eligibility gated on legal review) |
| [0009](0009-ui-foundation.md)                               | UI foundation: unstyled primitives, shared tokens, enforced copy rules                           | Accepted                                     |
| [0010](0010-web-first-through-m3.md)                        | Build web first through M3; mobile follows                                                       | Accepted                                     |
| [0011](0011-age-gate-in-the-api.md)                         | The 18+ gate is enforced in the API during onboarding                                            | Accepted (supersedes part of 0007 and 0004)  |
| [0012](0012-workers-on-fargate.md)                          | Workers run on Fargate; Lambda only for work with no database access                             | Accepted (refines 0003 and 0006)             |
| [0013](0013-sign-in-methods-at-launch.md)                   | Sign-in methods at launch: email code, Google, Apple                                             | Accepted (supersedes part of 0004)           |
| [0014](0014-host-payout-timing.md)                          | Host payout timing: capped early payout for trusted hosts                                        | Accepted (design; refines 0005)              |
| [0015](0015-public-repository.md)                           | The repository is public, all rights reserved                                                    | Accepted                                     |
| [0016](0016-web-session-handling.md)                        | Web sessions: server-held tokens in httpOnly cookies, Cognito managed login                      | Accepted                                     |
| [0017](0017-scheduled-jobs.md)                              | Scheduled jobs: a table as the source of truth, one-off EventBridge schedules, a catch-up poller | Accepted (refines 0006 and 0012)             |
| [0018](0018-photo-uploads-and-moderation.md)                | Photo uploads: presigned PUT to a quarantine prefix, moderated before anyone sees them           | Accepted                                     |
| [0019](0019-reports-moderation-and-account-deletion.md)     | Reports, moderation roles and account deletion                                                   | Accepted                                     |
| [0020](0020-home-feed-computed-on-read.md)                  | The Home feed is computed when it is read                                                        | Accepted                                     |
| [0021](0021-mobile-m4-screens-in-the-app.md)                | Build the M4 social screens in the Expo app                                                      | Accepted                                     |
| [0022](0022-app-database-role-with-iam-auth.md)             | The app gets its own database role, signed in with IAM tokens                                    | Accepted                                     |
| [0023](0023-private-places.md)                              | Private places: a host's own address, encrypted, with only a rough area public                   | Accepted                                     |
| [0024](0024-self-hosted-map-tiles.md)                       | Map tiles: a Calgary PMTiles extract on S3 behind CloudFront                                     | Accepted                                     |
| [0025](0025-ci-roles-detection-and-database-roles.md)       | Scoped CI roles, account detection, perimeter and database roles                                 | Accepted                                     |
| [0027](0027-web-session-and-browser-hardening.md)           | Web hardening: nonce CSP, prefixed cookies, verified and revocable sessions                      | Accepted (extends 0016)                      |
| [0028](0028-corkboard-visual-direction.md)                  | Corkboard visual direction, with Trailhead's map                                                 | Accepted                                     |
| [0029](0029-photo-checks-in-the-worker.md)                  | Photo checks in the worker: real type, no metadata, the checked bytes are the published bytes    | Accepted (supersedes part of 0018)           |
| [0030](0030-paid-participation-model.md)                    | Paid participation: a spot and a payment state, fee on top, go/no-go locked at publish           | Accepted (refines 0005)                      |
| [0031](0031-payments-ledger.md)                             | The payments ledger: accounts, postings and database guarantees                                  | Accepted                                     |
| [0032](0032-nightly-payments-reconciliation.md)             | Nightly payments reconciliation against the provider's balance history                           | Proposed                                     |
| [0033](0033-early-payout-implementation.md)                 | Implementing host payouts: two transfers, trust by record or by hand, recovery and netting       | Proposed                                     |
| [0034](0034-payment-provider-interface.md)                  | Payment provider behind an interface, an in-memory fake, and stripe-mock in CI                   | Accepted                                     |
| [0035](0035-calgary-time-and-stale-time-zone-data.md)       | Calgary stays on UTC-6, even on devices with old time zone data                                  | Accepted                                     |
| [0036](0036-card-entry-on-the-web.md)                       | Card entry on the web: Stripe.js from Stripe's host, the card field only, a fake stand-in        | Proposed                                     |
| [0040](0040-soc2-readiness-programme.md)                    | SOC 2 readiness from the start, with controls and evidence kept in the repository                | Accepted                                     |
| [0041](0041-security-scanning-in-ci.md)                     | Security scanning in CI: Semgrep, Trivy, SBOMs and Dependabot                                    | Accepted                                     |
| [0042](0042-log-retention-immutability-and-backups.md)      | Log retention and immutability, backup floors, and a scripted restore drill                      | Accepted                                     |
| [0043](0043-alarms-and-on-call-routing.md)                  | Service alarms, routed to email and an on-call pager                                             | Accepted                                     |
| [0044](0044-evidence-collection-and-repository-controls.md) | Evidence collection workflow and repository rules as code                                        | Accepted                                     |
| [0045](0045-local-object-storage-seaweedfs.md)              | Local object storage: SeaweedFS instead of MinIO                                                 | Accepted (refines 0018)                      |
| [0046](0046-base-images-pinned-by-digest.md)                | Base images pinned by digest, upgraded and trimmed at build                                      | Accepted                                     |
| [0047](0047-links-first-messaging-integrations.md)          | Messaging platforms are integrated by links, not by bots                                         | Accepted (refines 0013)                      |
| [0048](0048-transfer-outcome-unknown-and-sweeper.md)        | Transfers whose outcome is unknown, reversals capped at the open debt, and a sweeper             | Proposed (refines 0033)                      |
| [0056](0056-removing-a-reported-event.md)                   | What "Remove" does to a reported event and its series                                            | Proposed (refines 0019)                      |
