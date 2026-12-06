# Architecture as built: one request, every hop

*Written 2026-12-06 from the code in this repository. Status: **runs locally and in CI; nothing is deployed**, because the AWS accounts do not exist yet. Where a hop only exists in AWS, this page says what the code does and marks what has not been observed. Items that need a real environment are marked **PLACEHOLDER**.*

[docs/architecture/overview.md](../architecture/overview.md) is the target design. This page is the as-built view: what the code does today, which file does it, and which decision it follows.

## The system

```mermaid
flowchart LR
  subgraph Clients
    W["Next.js web<br/>server components + actions"]
    M["Expo app"]
  end
  CG["Cognito<br/>(local-auth stand-in on a dev machine)"]
  subgraph AWS["AWS, not yet applied"]
    ALB["ALB + WAF"]
    API["NestJS API<br/>ECS Fargate"]
    WK["Worker<br/>ECS Fargate<br/>outbox relay + SQS consumers + job poller"]
    DB[("RDS Postgres + PostGIS")]
    OB[["outbox_messages<br/>(table in the same DB)"]]
    Q[["SQS queues + DLQs"]]
    SCH["EventBridge Scheduler"]
    S3[("S3 media bucket")]
    RK["Rekognition"]
    SES["SES"]
  end
  OTEL["OpenTelemetry<br/>ADOT collector, CloudWatch / X-Ray"]

  W -- "id token in httpOnly cookie" --> ALB
  M -- "Bearer id token" --> ALB
  W & M -. "sign-in" .-> CG
  ALB --> API
  API -- "verify JWT (JWKS)" --> CG
  API -- "one transaction:<br/>row lock, state, outbox row" --> DB
  DB --- OB
  WK -- "claim rows<br/>FOR UPDATE SKIP LOCKED" --> OB
  WK -- "SendMessage" --> Q
  Q -- "long poll" --> WK
  WK --> DB
  WK --> SES
  SCH -- "job_due" --> Q
  WK -- "create / delete schedules" --> SCH
  API -- "presigned upload" --> S3
  WK -- "moderate before anyone sees it" --> RK
  RK --- S3
  API -. spans .-> OTEL
  WK -. spans .-> OTEL
```

Read it as three loops:

1. **Request loop.** A client calls the API with a Cognito ID token. The API checks the token, does its work in one database transaction and answers. It never sends email, calls a vendor or resizes an image itself.
2. **Async loop.** Anything slow or fallible is written to `outbox_messages` in the same transaction as the change that caused it. The worker publishes those rows to SQS, consumes them and runs the handler ([ADR 0006](../adr/0006-async-and-scheduling.md), [ADR 0012](../adr/0012-workers-on-fargate.md)).
3. **Clock loop.** Time-based work (reminders, go/no-go, series materialising) is a row in `scheduled_jobs`, mirrored to an EventBridge one-off schedule that drops a message on the platform queue ([ADR 0017](../adr/0017-scheduled-jobs.md)).

## One request, traced: "Count me in"

A signed-in person presses the join button on an open event with one spot left, at the same moment as someone else. This is the request that exercises the most hops and has the sharpest correctness rule (never more people than spots), so it is the one traced.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant N as Next.js server action
  participant A as API (NestJS)
  participant C as Cognito
  participant D as Postgres
  participant R as Outbox relay (worker)
  participant Q as SQS
  participant H as Worker handler
  participant E as SES

  B->>N: submit join form
  N->>A: POST /v1/events/:id/participation (Bearer id token)
  A->>A: ThrottlerGuard (per IP), AuthGuard, ZodBody
  A->>C: verify JWT against JWKS (cached)
  A->>D: find or create user, check status = active
  A->>D: BEGIN; SELECT ... FOR UPDATE on the event row
  Note over A,D: A second join to the same event waits here
  A->>D: committed_count < max_spots ? increment : 409 event_full
  A->>D: upsert participation = going; insert outbox row
  A->>D: COMMIT
  A-->>N: 200 { status: "going" }
  N-->>B: page revalidates
  R->>D: SELECT unpublished rows FOR UPDATE SKIP LOCKED
  R->>Q: SendMessage (envelope with row id)
  R->>D: set published_at
  Q->>H: ReceiveMessage (long poll)
  H->>D: processed_messages has this id? skip : run handler
  H->>E: send "you're in" email with calendar file
  H->>Q: DeleteMessage (only after success)
```

| # | Hop | What happens | Code |
|---|---|---|---|
| 1 | Browser to Next.js | The join form calls a server action. The ID token never reaches browser JavaScript; it lives in an httpOnly cookie ([ADR 0016](../adr/0016-web-session-handling.md)). | [actions.ts](../../apps/web/src/app/(app)/e/actions.ts), [session.ts](../../apps/web/src/lib/session.ts) |
| 2 | Next.js to API | The server-side client reads the cookie and sends `Authorization: Bearer`. The client is generated from the API's OpenAPI document, so a changed route breaks the web build, not production. | [api.ts](../../apps/web/src/lib/api.ts) |
| 3 | Edge | In AWS: WAF, then the ALB, then a Fargate task. Locally the API is reached directly. | [infra/modules/alb](../../infra/modules/alb), [waf](../../infra/modules/waf) |
| 4 | Rate limit | Global guard, 120 requests a minute per IP, tighter on some routes. | [app.module.ts](../../apps/api/src/app.module.ts) |
| 5 | Authentication | Global guard verifies the ID token and loads the user. Cognito in AWS ([ADR 0004](../adr/0004-auth-cognito.md)); a signed local token when `AUTH_MODE=local`, which config refuses outside `APP_ENV=local`. A user who has not passed the age gate is turned away here ([ADR 0011](../adr/0011-age-gate-in-the-api.md)). | [auth.guard.ts](../../apps/api/src/auth/auth.guard.ts), [token-verifier.ts](../../apps/api/src/auth/token-verifier.ts) |
| 6 | Validation | The body is parsed with the same Zod schema the web form uses, from one shared package. | [zod-body.pipe.ts](../../apps/api/src/common/zod-body.pipe.ts), [events.ts](../../packages/validation/src/events.ts) |
| 7 | Capacity lock | `SELECT ... FOR UPDATE` on the event row serialises joins to one event. Inside the lock the code checks status, start time, host, blocks and invites, then compares `committed_count` to `max_spots`. | [participation.service.ts `join`](../../apps/api/src/events/participation.service.ts) |
| 8 | Write and outbox | The participation row and an `outbox_messages` row are written in the same transaction. The message exists if and only if the join committed. | [outbox.service.ts](../../apps/api/src/outbox/outbox.service.ts), [messages.ts](../../apps/api/src/outbox/messages.ts) |
| 9 | Relay | The worker claims unpublished rows with `FOR UPDATE SKIP LOCKED`, so several workers never publish the same row at once, and sends each to the right queue. A failed publish is counted and retried up to 10 times, then left for a person. | [outbox-relay.ts](../../apps/api/src/worker/outbox-relay.ts), [publisher.ts](../../apps/api/src/worker/publisher.ts) |
| 10 | Queue | SQS Standard for most work, FIFO for payments (ordering per aggregate). Redrive to a DLQ after repeated failure. | [infra/modules/queues](../../infra/modules/queues) |
| 11 | Consume | One long-polling consumer per queue. A message is deleted only after its handler succeeds. | [sqs-consumer.ts](../../apps/api/src/worker/sqs-consumer.ts) |
| 12 | Idempotency | SQS delivers at least once and the relay can publish a row twice, so the dispatcher records handled message ids and skips repeats. Handlers are also safe to run twice. | [dispatcher.ts](../../apps/api/src/worker/dispatcher.ts) |
| 13 | Side effect | The handler builds the email (with a calendar file) and sends it through SES. Locally the email is written to `.mail/`. | [notifier.ts `participationJoined`](../../apps/api/src/worker/notifier.ts), [email.ts](../../apps/api/src/notifications/email.ts) |

### What the race test checks

[load-tests/join-race.js](../../load-tests/join-race.js) fires 200 sign-ups at a 20-spot event at the same moment and fails the run unless exactly 20 get `going`, the rest get `409 event_full`, and the public event page then reports 20 taken. That test is the executable form of hop 7. On 2026-12-06 it passed on a GitHub-hosted runner: 20 going, 180 `event_full`, join p95 1.29 s (details and caveats in the [results log](../../load-tests/README.md#results-log)). See [load-tests/README.md](../../load-tests/README.md).

### The same path, other entry points

- **Mobile** calls the same endpoint through the same generated client, with the token held on the device ([apps/mobile](../../apps/mobile), [mobile.md](../architecture/mobile.md)).
- **Signed out**, the event page and Explore are served by the same API with `@OptionalAuth()`: a missing or bad token means "anonymous", never an error ([events.controller.ts](../../apps/api/src/events/events.controller.ts)).

## The other hops, briefly

**Photos** ([ADR 0018](../adr/0018-photo-uploads-and-moderation.md)). The API hands out a presigned S3 upload. The client uploads directly, then the API records a `platform.media_moderate` outbox message. The worker asks Rekognition to check the image and only then makes it public. Locally MinIO stands in for S3 and moderation is `none` (config refuses `none` outside `APP_ENV=local`). Code: [media.ts](../../apps/api/src/media/media.ts), [moderation.ts](../../apps/api/src/media/moderation.ts).

**Scheduled work** ([ADR 0017](../adr/0017-scheduled-jobs.md)). A job is a database row first. The worker mirrors it to a one-off EventBridge schedule that drops `platform.job_due` on the platform queue, deleted by EventBridge after it fires. A poller catches anything more than five minutes overdue, so a missed schedule delays work but cannot lose it. Locally the poller runs due jobs itself. Code: [jobs-runtime.ts](../../apps/api/src/worker/jobs-runtime.ts). The Scheduler request shapes are **UNVERIFIED** against a live account.

**Observability.** Both entry points import [instrumentation.ts](../../apps/api/src/instrumentation.ts) first. OpenTelemetry auto-instrumentation turns on only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; in AWS that is the ADOT collector forwarding to CloudWatch and X-Ray. Logs are structured (pino) with the `Authorization` and cookie headers redacted. What is not wired yet: carrying the trace context through the outbox, so the worker's span joins the request's trace (see Known gaps).

**Home feed** ([ADR 0020](../adr/0020-home-feed-computed-on-read.md)). Computed on read, with no feed table. [load-tests/home.js](../../load-tests/home.js) is the check on that choice.

## Decisions that shaped this

| Decision | Why it matters here | ADR |
|---|---|---|
| Postgres plus PostGIS, one database | Capacity, blocks and visibility are all enforced with transactions and row locks. Explore's distance filter is a PostGIS query, not a search cluster. | [0003](../adr/0003-backend-stack.md) |
| Transactional outbox, then SQS | No dual write: a join can never commit without its email message, or send one for a join that rolled back. | [0006](../adr/0006-async-and-scheduling.md) |
| Workers on Fargate, no NAT gateway | Same image as the API with a different command; keeps the fixed monthly cost down. | [0012](../adr/0012-workers-on-fargate.md) |
| Cognito, ID tokens verified in the API | Authorisation stays in application code, not in the database. | [0004](../adr/0004-auth-cognito.md) |
| Age gate in the API | A user who has not passed it cannot reach any route that does anything. | [0011](../adr/0011-age-gate-in-the-api.md) |
| Web sessions in httpOnly cookies | Tokens never reach browser JavaScript. | [0016](../adr/0016-web-session-handling.md) |
| Jobs as rows, mirrored to EventBridge | Timed work survives a missed schedule. | [0017](../adr/0017-scheduled-jobs.md) |
| Moderation before display | Uploaded photos are not visible until Rekognition has checked them. | [0018](../adr/0018-photo-uploads-and-moderation.md) |
| Home computed on read | Privacy changes apply on the next load, with no stale feed rows. | [0020](../adr/0020-home-feed-computed-on-read.md) |
| Terraform, GitHub OIDC | No stored cloud keys. | [0001](../adr/0001-aws-and-terraform.md) |

## Known gaps in what is built

- **Trace context does not cross the outbox.** The envelope carries no trace id, so a request and its worker work appear as separate traces. Fix: add a `traceparent` field to the envelope and start the handler span from it.
- **Local runs skip SQS.** Without queue URLs the relay hands messages straight to the dispatcher ([`InProcessPublisher`](../../apps/api/src/worker/publisher.ts)). The code after the queue is the same; the queue itself, redrive and visibility timeouts are untested until there is an AWS account.
- **The per-IP rate limit sits at the API.** Behind the ALB every request may appear to come from the load balancer unless forwarded-for handling is set up. Not yet checked; see [`main.ts`](../../apps/api/src/main.ts), which does not set `trust proxy`.
- **Payments (M3) are not built**, so the FIFO payments queue and the commit-hold-charge flow in [payments.md](../architecture/payments.md) are design only.

## Placeholders that need AWS

These are deliberately empty. Nothing here may be filled in with an estimate.

| Item | Needs | Value |
|---|---|---|
| Live dev URL | `dev` environment applied from [infra/envs/dev](../../infra/envs/dev) | **PLACEHOLDER** |
| A real trace of the join request, API span to worker span | ADOT collector and an OTLP endpoint in `dev` | **PLACEHOLDER** (screenshot or exported trace to add) |
| Latency and capacity numbers on AWS | The k6 scripts pointed at a deployed API. They need `AUTH_MODE=local`, which `dev` refuses, so this needs a test-token path for `dev` or a seeded Cognito test user. | **PLACEHOLDER** |
| Measured monthly cost | A full month of the `dev` bill | **PLACEHOLDER**. The estimate in [overview.md](../architecture/overview.md#monthly-cost-at-mvp-rough-unverified) is UNVERIFIED. |
| `ca-west-1` availability of every service used | Checking each service's regional list | **UNVERIFIED** |

## Related

- [Architecture overview](../architecture/overview.md) (target design), [data model](../architecture/data-model.md)
- [Load tests](../../load-tests/README.md)
- [Build plan](../build-plan.md#write-ups)
