# Outpost

**Post up. Go out.**

Outpost is an app for creating and finding events, with **direct vendor integrations** where they are possible. Its second job is a light social layer: you can see what people are doing, save the people you meet, and make plans with them later. **There is no in-app chat.** Conversations happen on WhatsApp, iMessage, Instagram and similar apps.

The launch market is **Calgary, Alberta**. It will ship on **web, iOS and Android**.

> **Status (2026-12-16): M0 to M4 and the M5 safety set run locally and in CI; nothing is deployed.** People can sign up, create free or paid events (one-off or repeating), find them in Explore, join, put a hold on a card that is charged only if the event happens, save the people they met, and follow communities, on the web and in the Expo app. Reporting problems to moderators is built on the web only. Payments have run only against an in-memory fake provider and stripe-mock, never live Stripe. Nothing runs on AWS yet because the accounts don't exist, and the mobile app has not been run on a phone. See [docs/build-plan.md](docs/build-plan.md#progress).

## Documentation map

| Area | Doc | What it covers |
|---|---|---|
| Product | [docs/product/vision.md](docs/product/vision.md) | What Outpost is and isn't, who it's for, the social layer, MVP scope |
| Product | [docs/product/calgary-launch.md](docs/product/calgary-launch.md) | Why Calgary, interest clusters, founding hosts, launch phases |
| Product | [docs/product/social-model.md](docs/product/social-model.md) | Early Facebook + Reddit, but offline: Home, Explore, Communities, relationships |
| Product | [docs/product/messaging-platform-integrations.md](docs/product/messaging-platform-integrations.md) | WhatsApp, Discord and other platforms: what is allowed, links-first plan, privacy, phases (phase 1 built) |
| Product | [docs/product/identity-communities.md](docs/product/identity-communities.md) | Cultural, faith, language and identity communities; eligibility rules; privacy and safety |
| Product | [docs/product/brand-and-differentiation.md](docs/product/brand-and-differentiation.md) | The "friendly, not a party app" positioning and how the product shows it |
| Product | [docs/product/screen-inventory.md](docs/product/screen-inventory.md) | Every screen and state, by area and milestone; key end-to-end flows |
| Design | [docs/design/design-system.md](docs/design/design-system.md) | How to avoid the "AI-built" look: libraries, tokens, type, icons, copy rules, QA |
| Architecture | [docs/architecture/overview.md](docs/architecture/overview.md) | Stack, system diagram, environments, cost |
| Architecture | [docs/architecture/data-model.md](docs/architecture/data-model.md) | Tables by module, relationships, state machines, capacity, feed queries, retention |
| Architecture | [docs/architecture/payments.md](docs/architecture/payments.md) | Commit → hold → charge flow, go/no-go time, ledger, Stripe Connect |
| Architecture | [docs/architecture/mobile.md](docs/architecture/mobile.md) | The Expo app: navigation, sign-in, push, paid events, what is not run on a device yet |
| Architecture | [docs/architecture/vendor-integrations.md](docs/architecture/vendor-integrations.md) | Connector interface, integration targets, Partner API |
| Architecture | [docs/write-ups/architecture.md](docs/write-ups/architecture.md) | As built: system diagram and one request traced across every hop, with code links |
| Operations | [docs/operations/first-deploy.md](docs/operations/first-deploy.md) | The first deploy of dev, step by step from an empty AWS account, for Windows PowerShell |
| Operations | [docs/operations/](docs/operations/rollback.md) | [Rolling back](docs/operations/rollback.md), [service levels and recovery targets](docs/operations/service-levels.md), [staff commands on AWS](docs/operations/staff-commands.md), [payments alarms](docs/operations/payments-alarms.md), [data export](docs/operations/data-export.md), [map tiles](docs/operations/map-tiles.md) |
| Security | [docs/security/threat-model.md](docs/security/threat-model.md) | Data flows, trust boundaries, and the main threats per flow with the control that exists and the gap that remains |
| Security | [docs/security/review-2026-12.md](docs/security/review-2026-12.md) | Security reviews of the API and web ([mobile](docs/security/mobile-review-2026-12.md) separately), with tickets |
| Testing | [load-tests/README.md](load-tests/README.md) | k6 scripts for Explore, the event page, Home and the join capacity race |
| Decisions | [docs/adr/](docs/adr/) | Architecture Decision Records (one file per decision) |
| Compliance | [docs/compliance/](docs/compliance/README.md) | SOC 2 readiness: control matrix, policies, vendor and risk registers, runbooks, gap tickets |
| Tracking | [docs/build-plan.md](docs/build-plan.md) | Milestones M0–M5, setup checklist, what "done" means for each |
| Tracking | [docs/open-questions.md](docs/open-questions.md) | Unresolved decisions |
| Tracking | [docs/review-of-v1-spec.md](docs/review-of-v1-spec.md) | Issues found in the original spec, and whether each is resolved |
| Tracking | [docs/plan-review-2026-09-29.md](docs/plan-review-2026-09-29.md) | Full review of the plan before M0: facts checked, conflicts found, decisions made |

Business planning and the April 2026 source material are kept in a separate private repository ([ADR 0015](docs/adr/0015-public-repository.md)).

## Key decisions so far

| # | Decision | ADR |
|---|---|---|
| 1 | Cloud is **AWS**, with infrastructure as code in **Terraform** | [0001](docs/adr/0001-aws-and-terraform.md) |
| 2 | Clients are **Next.js** (web) and **Expo / React Native** (iOS and Android) in a **Turborepo** monorepo | [0002](docs/adr/0002-client-stack.md) |
| 3 | The backend is **NestJS** (TypeScript) on **ECS Fargate**, with **RDS PostgreSQL + PostGIS** and **Prisma** | [0003](docs/adr/0003-backend-stack.md) |
| 4 | Auth is **Amazon Cognito** | [0004](docs/adr/0004-auth-cognito.md) |
| 5 | Payments use **Stripe**, charging only at a go/no-go time, with separate charges and transfers | [0005](docs/adr/0005-payments-model.md) |
| 6 | Background work goes through a **transactional outbox**, **SQS** and **EventBridge Scheduler** | [0006](docs/adr/0006-async-and-scheduling.md) |
| 7 | Launch **18+ only** in **Calgary**; under-18s phased in later | [0007](docs/adr/0007-launch-scope.md) |
| 8 | Identity and cultural communities: "focused on" tags now, "only for" after legal review; sensitive data isolated and encrypted | [0008](docs/adr/0008-identity-tags-and-sensitive-data.md) |
| 9 | UI foundation: React Aria / RN primitives, Style Dictionary tokens, Phosphor icons, Vale copy linting (no em dashes, no AI-speak) | [0009](docs/adr/0009-ui-foundation.md) |
| 10 | Build **web first through M3**; mobile catches up in M3b | [0010](docs/adr/0010-web-first-through-m3.md) |
| 11 | The **18+ gate is enforced in the API** during onboarding | [0011](docs/adr/0011-age-gate-in-the-api.md) |
| 12 | **Workers run on Fargate**; no NAT gateway | [0012](docs/adr/0012-workers-on-fargate.md) |
| 13 | Sign-in at launch: **email code, Google, Apple**; no phone sign-in | [0013](docs/adr/0013-sign-in-methods-at-launch.md) |
| 14 | **Capped early payout** for trusted hosts; the rest after the event | [0014](docs/adr/0014-host-payout-timing.md) |
| 15 | The repository is **public, all rights reserved** | [0015](docs/adr/0015-public-repository.md) |
| 16 | Web sessions: tokens held by the Next.js server in httpOnly cookies; Cognito managed login | [0016](docs/adr/0016-web-session-handling.md) |
| 17 | Scheduled jobs: a table as the source of truth, one-off EventBridge schedules, a catch-up poller | [0017](docs/adr/0017-scheduled-jobs.md) |
| 31 | Payments go through a **double-entry ledger**, balanced and append-only in the database | [0031](docs/adr/0031-payments-ledger.md) |
| 34 | The payment provider sits **behind an interface**, with an in-memory fake and stripe-mock in CI | [0034](docs/adr/0034-payment-provider-interface.md) |
| 47 | Messaging platforms are integrated **by links, not bots** | [0047](docs/adr/0047-links-first-messaging-integrations.md) |

The full list, with each decision's status, is in [docs/adr/README.md](docs/adr/README.md).

## Running it locally

You need Node 22 or later, Docker, and pnpm (`corepack enable pnpm`). No cloud accounts are needed: the API signs its own test tokens and the worker handles queue messages in process.

```bash
pnpm install
pnpm db:up                                   # Postgres + PostGIS on port 5434, SeaweedFS (photos) on 9000
cp apps/api/.env.example apps/api/.env       # then set LOCAL_AUTH_SECRET and LOCAL_FIELD_KEY (see the comments)
cp apps/web/.env.example apps/web/.env.local
pnpm build
pnpm --filter @outpost/api db:deploy         # apply migrations
pnpm --filter @outpost/api db:seed --dev     # Calgary, tags, and sample venues
pnpm dev                                     # API on :3001, web on :3000
pnpm --filter @outpost/api dev:worker        # in another terminal: emails, reminders, repeats
```

Open http://localhost:3000, choose **Get started**, and sign in with any email. Other useful commands:

| Command | What it does |
|---|---|
| `pnpm test` | Unit tests in every package |
| `pnpm --filter @outpost/api test:e2e` | API end-to-end tests against the local database |
| `pnpm --filter @outpost/api dev:worker` | The worker: outbox relay and queue consumers |
| `pnpm --filter @outpost/web storybook` | Components in every state, on :6006 |
| `pnpm --filter @outpost/api openapi` | Regenerates `packages/api-client/openapi.json` after an API change |
| `pnpm check:copy` | Fails on em dashes or generated-sounding words in UI copy |
| `pnpm --filter @outpost/api admin:role you@example.com moderator` | Gives an account the moderator (or admin) role for `/admin`; add `--revoke` to remove it |
| `pnpm --filter @outpost/mobile dev` | The Expo app ([docs/architecture/mobile.md](docs/architecture/mobile.md)) |

Paid events are off by default (`PAYMENTS_PROVIDER=none`). Set `PAYMENTS_PROVIDER=fake` in `apps/api/.env` to try them with the in-memory fake provider, which is allowed only with `APP_ENV=local`.

Photos are checked by Rekognition in AWS, in the region named by `MEDIA_MODERATION_REGION`. Locally `MEDIA_MODERATION=none` approves every upload, and the API refuses that setting outside `APP_ENV=local`. The same goes for `FIELD_ENCRYPTION=local`, which encrypts private identity interests with a key from `.env` instead of KMS.

API docs (Swagger UI) are at http://localhost:3001/docs while the API runs. Without an email service the worker writes each email to `apps/api/.mail/` as an `.eml` file you can open in any mail app.

## Repo layout

```
outpost/
├── apps/
│   ├── api/              NestJS API and worker (one image, two entry points), Prisma schema and migrations
│   ├── mobile/           Expo app (iOS and Android)
│   └── web/              Next.js (App Router) web app; Storybook
├── packages/
│   ├── api-client/       Typed client generated from the API's OpenAPI document
│   ├── validation/       Zod schemas shared by client and server
│   ├── design-tokens/    Style Dictionary tokens: CSS variables, Tailwind theme, JS object
│   ├── i18n/             UI copy (locales/en.json) and a typed t() helper
│   └── config/           Shared tsconfig and ESLint config
├── infra/                Terraform: bootstrap, reusable modules, dev / staging / prod roots
├── load-tests/          k6 scripts
├── scripts/              Copy checks, screenshots, deploy and compliance helpers
└── docs/                 This documentation
```

