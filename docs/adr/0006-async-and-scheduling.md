# ADR 0006: Async work: transactional outbox → SQS, EventBridge Scheduler for timed jobs

- **Status:** Accepted. Where the workers and the outbox relay run is refined by [ADR 0012](0012-workers-on-fargate.md).
- **Date:** 2026-09-29

## Context

Taggr's daily restarts came from background jobs running on the HTTP server's event loop. Outpost has many timed and async actions:
- place holds, go/no-go and payouts;
- reminders and "save people you met" prompts;
- vendor sync and reconciliation;
- notifications.

These must survive restarts, retry safely and never double-charge.

## Decision

- **Transactional outbox:** the API writes a domain change and its outbox message in the **same Postgres transaction**. A relay publishes the outbox rows to **SQS**.
- **SQS** queues are split by workload (payments, notifications, vendors), each with a **dead-letter queue** and alarms. Payment queues use **FIFO**, grouped by event, so one event's transitions run in order.
- **EventBridge Scheduler** creates one-off schedules per event (hold window, go/no-go, reminder, payout) that drop messages into SQS. Schedules are updated or deleted when the host changes times.
- **Workers are idempotent,** keyed by `(aggregate_id, transition)`. Stripe calls use idempotency keys, and webhooks are deduplicated via a `webhook_inbox` table.

## Consequences

- No lost work on deploys or restarts; retries are safe; each event's order is guaranteed.
- The outbox keeps Postgres as the source of truth, so SQS is only a relay and could be swapped for RabbitMQ or NATS (Taggr's no-lock-in principle).

## Alternatives considered

- **A queue in Postgres only (pg-boss / Graphile Worker):** simpler and fully portable. A good fallback, but it adds less AWS experience.
- **Step Functions for the event lifecycle:** attractive for visualizing the flow; could replace scheduler + SQS for the payment saga later. Revisit after the MVP.
- **Redis/BullMQ:** another stateful service to run, with no clear benefit here.
