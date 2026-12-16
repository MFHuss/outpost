# Runbook: putting messages back from a dead-letter queue

*Added 2026-12-16. When: the DLQ alarm fired (`infra/modules/queues`), or a deploy left messages for a newer worker that arrived too late ([data-model.md, Rolling deploys and the queues](../../architecture/data-model.md#rolling-deploys-and-the-queues)).*

A message reaches the DLQ after `max_receive_count` (5) receives without being deleted. Every handler is safe to run again: each message id is claimed once in `processed_messages`, and notices are keyed per person (`notification_deliveries`). So once the cause is fixed, putting messages back does no harm.

## 1. Find out why

- The DLQs are `outpost-<env>-<queue>-dlq`, and `outpost-<env>-payments-dlq.fifo` for payments.
- Look in the worker logs for the message ids: `Left a message for a newer worker` (warning: a type, value or job kind this build doesn't know), `Message handler failed` (error: the handler threw), `Message ... is being handled by another worker`.
- Read a few without removing them: `aws sqs receive-message --queue-url <dlq-url> --max-number-of-messages 10 --visibility-timeout 0 --attribute-names All`. The body is the envelope (type, ids, no personal data beyond ids).

## 2. Fix the cause first

- **Left for a newer worker:** check that every worker task runs the new image (`aws ecs describe-services`). After a rollback, wait for the build that knows the message to be deployed again.
- **Handler failed:** fix and deploy the bug first, or the messages come straight back.

## 3. Put them back

- `aws sqs start-message-move-task --source-arn <dlq-arn>` moves every message back to the queue it came from. Follow it with `aws sqs list-message-move-tasks --source-arn <dlq-arn>`. Moving from a FIFO DLQ is UNVERIFIED: check the SQS docs, and if it is not supported, send the bodies again by hand with the ids the publisher uses (`apps/api/src/worker/publisher.ts`): `MessageGroupId` is `<aggregateType>:<aggregateId>` from the envelope (for example `payment:<id>`, `refund:<id>`, `scheduled_job:<id>`), and `MessageDeduplicationId` is the envelope's `id`. A message sent under another group can run out of order with later messages about the same payment. SQS's deduplication window (5 minutes) is long over by the time a message reaches the DLQ, and the worker skips an envelope id it has already finished, so sending one twice by mistake does no harm.
- Watch the worker logs and the DLQ depth until it stays at zero.

## 4. Record it

In the incident or change record: the queue, the number of messages, the cause, the fix and when the move finished.
