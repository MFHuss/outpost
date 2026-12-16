# Architecture overview

*Last updated 2026-12-16. Status: **target architecture, mostly written; nothing deployed**. The table gives the target; where the code on `main` differs (as of 2026-12-16), the row says so. Each major choice has an ADR in [../adr/](../adr/). How a request actually flows through the built code is in [write-ups/architecture.md](../write-ups/architecture.md).*

**Selection rule:** use the **industry-standard** tool for each layer, AWS-native where reasonable, and keep the core portable (Postgres, containers, OpenAPI, OpenTelemetry).

## Full stack

| Layer | Choice | ADR |
|---|---|---|
| Monorepo | **Turborepo + pnpm workspaces**, TypeScript everywhere | [0002](../adr/0002-client-stack.md) |
| Web | **Next.js** (App Router, React Server Components), hosted on **Vercel** | [0002](../adr/0002-client-stack.md) |
| Mobile (iOS + Android) | **Expo / React Native** with Expo Router; **EAS Build / Submit / Update** | [0002](../adr/0002-client-stack.md) |
| Styling | **Tailwind CSS** (web) + React Native `StyleSheet` (mobile; NativeWind not adopted yet, see [mobile.md](mobile.md#styling-recommendation)), both fed by one `design-tokens` package | [0002](../adr/0002-client-stack.md) |
| Client data | **TanStack Query** (server state) and **Zod** schemas shared from `packages/validation`; Zustand and React Hook Form are not used so far | [0002](../adr/0002-client-stack.md) |
| API contract | **OpenAPI 3.1** generated from NestJS → a typed client generated for web and mobile | [0003](../adr/0003-backend-stack.md) |
| Backend | **NestJS** (Node 22 LTS) in containers on **ECS Fargate** behind an **ALB** | [0003](../adr/0003-backend-stack.md) |
| Database | **Amazon RDS for PostgreSQL** + **PostGIS**; **Prisma** ORM and migrations | [0003](../adr/0003-backend-stack.md) |
| Auth | **Amazon Cognito** user pools: email code, Google and Sign in with Apple (no phone sign-in at launch); JWTs checked by the API | [0004](../adr/0004-auth-cognito.md), [0013](../adr/0013-sign-in-methods-at-launch.md) |
| Payments | **Stripe**: PaymentIntents, SetupIntents, **Connect** (Express) behind a provider interface with an in-memory fake ([payments.md](payments.md)); **Identity** is for verification (M5, not built) | [0005](../adr/0005-payments-model.md), [0034](../adr/0034-payment-provider-interface.md) |
| Async and scheduling | **Transactional outbox** in Postgres → **SQS** → workers; **EventBridge Scheduler** for timed jobs | [0006](../adr/0006-async-and-scheduling.md) |
| Files and media | **S3** with presigned uploads; photos checked and moderated in the worker (Rekognition) | [0018](../adr/0018-photo-uploads-and-moderation.md), [0029](../adr/0029-photo-checks-in-the-worker.md) |
| Email / SMS / push | **Amazon SES** (email), one SMS provider for transactional texts only (chosen in M3), **Expo push** (via FCM / APNs) | [0013](../adr/0013-sign-in-methods-at-launch.md) |
| Maps and places | **MapLibre** on the web with a self-hosted Calgary PMTiles extract; **Google Places** search (client written, needs an API key); no map in the mobile app yet | [0024](../adr/0024-self-hosted-map-tiles.md) |
| Search | Postgres full-text search + PostGIS radius queries; **OpenSearch** only if needed later | — |
| Secrets and config | **AWS Secrets Manager** (secrets), **SSM Parameter Store** (config) | [0001](../adr/0001-aws-and-terraform.md) |
| Infrastructure as code | **Terraform** (S3 remote state with native lock file), reusable modules | [0001](../adr/0001-aws-and-terraform.md) |
| CI/CD | **GitHub Actions** with **OIDC → AWS** (no stored keys); EAS for mobile builds; Vercel for web | [0001](../adr/0001-aws-and-terraform.md) |
| Observability | **OpenTelemetry** → **CloudWatch** (logs, metrics, traces via the AWS Distro for OpenTelemetry) + **Sentry** (errors, web and mobile) | — |
| Product analytics and flags | **PostHog** (events, funnels, feature flags) | — |
| Edge and security | **Route 53**, **ACM**, **AWS WAF** on the ALB, **GuardDuty**, **CloudTrail** | [0001](../adr/0001-aws-and-terraform.md) |
| Testing | **Vitest** (unit), **Supertest** (API end to end against Postgres), **k6** (load); **Playwright** (web E2E, run in CI as `web-e2e`); **Maestro** (mobile E2E) is not set up yet | — |

## System diagram

```mermaid
flowchart LR
  subgraph Clients
    W[Next.js web<br/>Vercel]
    M[Expo app<br/>iOS / Android]
  end
  subgraph AWS["AWS (ca-west-1 Calgary, UNVERIFIED service availability)"]
    CG[Cognito]
    WAF[WAF + ALB]
    API[NestJS API<br/>ECS Fargate]
    DB[(RDS Postgres<br/>+ PostGIS)]
    OB[[Outbox table]]
    SQS[[SQS queues<br/>+ DLQs]]
    WK[Workers + outbox relay<br/>Fargate]
    SCH[EventBridge Scheduler]
    S3[(S3 + CloudFront)]
    SM[Secrets Manager]
    SES[SES]
  end
  subgraph External
    ST[Stripe]
    VEN[Vendor platforms<br/>Square, Bookeo, ...]
    TW[SMS provider]
    PUSH[Expo Push → APNs / FCM]
  end
  W & M -->|JWT| WAF --> API
  W & M --> CG
  API --> DB
  API --> OB --> SQS --> WK
  SCH --> SQS
  WK --> DB
  WK --> ST & VEN & SES & TW & PUSH
  ST -->|webhooks| WAF
  VEN -->|webhooks| WAF
  API --> S3
  API & WK --> SM
```

## Environments

| Env | AWS account | Purpose |
|---|---|---|
| `dev` | outpost-dev | Shared development; Stripe **test mode** |
| `staging` | outpost-staging | Pre-production mirror; Stripe test mode |
| `prod` | outpost-prod | Live; Stripe live mode |

All three sit under **AWS Organizations**, with **IAM Identity Center** for human access. Each has a separate Terraform root in `infra/envs/<env>` built from the same modules.

**Region:** **ca-west-1 (Calgary)** is preferred for latency and data-residency messaging, with **ca-central-1 (Montreal)** as the fallback. **Check that every service used (Cognito, EventBridge Scheduler, SES, etc.) is available in ca-west-1 before committing.** UNVERIFIED.

## Monthly cost at MVP (rough, UNVERIFIED)

| Item | ≈ USD/month |
|---|---|
| ECS Fargate (1 small API task and 1 small worker task, 0.25–0.5 vCPU each; [ADR 0012](../adr/0012-workers-on-fargate.md)) | 20–40 |
| ALB | 16–25 |
| RDS Postgres db.t4g.micro + 20 GB | 15–25 |
| SQS, Lambda, EventBridge, S3, CloudFront, Cognito at low volume | 0–10 |
| Secrets Manager, CloudWatch | 5–15 |
| Public IPv4 addresses (load balancer and tasks), WAF | 15–25 |
| **Avoid a NAT gateway** (~$32+ alone): use public subnets with security groups, or VPC endpoints | — |
| **Total** | **~$75–140** |

The total is **per environment**. AWS Activate's self-serve tier is about US$1,000 (checked 2026-09-29), so credits will not cover three always-on environments for a year; the environment strategy is an [open question](../open-questions.md). Vercel needs the **Pro** plan, since Hobby does not allow commercial use. Sentry, PostHog and Expo free tiers cover MVP-scale traffic.

## Cross-cutting rules

- **Authorization lives in the API** (a NestJS guard and policy layer), never in database rules. Postgres row-level security can be added later as a second line of defence.
- **Every external call is retry-safe:** idempotency keys for Stripe calls; an inbox table that deduplicates webhooks.
- **No heavy or async work on the request path** (Taggr lesson). The API writes to the outbox; workers do the rest.
- **PII:** phone numbers and ID-verification references are encrypted with a KMS key at the application layer; the audit log records who read what.
- **i18n from day one:** no hard-coded UI strings.
