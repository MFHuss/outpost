# queues

SQS queues split by workload ([ADR 0006](../../../docs/adr/0006-async-and-scheduling.md)):

| Queue | Type | Used for |
|---|---|---|
| `identity` | standard | Account clean-up, such as deleting the Cognito user after a failed 18+ check ([ADR 0011](../../../docs/adr/0011-age-gate-in-the-api.md)) |
| `notifications` | standard | Email, push and text notifications |
| `vendors` | standard | Vendor sync and reconciliation |
| `payments` | FIFO | Payment transitions, grouped by event so one event's steps run in order |

Each queue has:

- a dead-letter queue (after 5 receives by default) that only its source queue may use;
- SQS-managed encryption and a policy that denies non-TLS access;
- long polling (20 s);
- a CloudWatch alarm when its DLQ holds any message, sent to `alarm_actions`.

FIFO queues use high-throughput mode and expect the outbox relay to set `MessageDeduplicationId` (the outbox row ID) and `MessageGroupId` (the event ID).

Workers must be idempotent, keyed by `(aggregate_id, transition)`, because standard queues deliver at least once.
