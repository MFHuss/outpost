/**
 * Thrown by a handler for work this build doesn't know but a newer one may: a
 * scheduled job of a kind added later, say. During a rolling deploy the old and
 * new workers read the same queues for a few minutes, so the message is left on
 * the queue (SqsConsumer.handle) for a worker on the newer build instead of
 * being marked done or deleted. If no worker knows it, it reaches the
 * dead-letter queue after max_receive_count receives, and the DLQ alarm fires.
 */
export class NewerWorkerNeeded extends Error {
  constructor(what: string) {
    super(`Left for a newer worker: ${what}`);
    this.name = 'NewerWorkerNeeded';
  }
}

/**
 * How long a message left for a newer worker stays hidden before it is offered
 * again. With the queues' max_receive_count (5) it stays about ten minutes before
 * it reaches the dead-letter queue: long enough for a rolling deploy to start the
 * new workers (docs/architecture/data-model.md, "Rolling deploys and the queues").
 * Putting messages back from the DLQ: docs/compliance/runbooks/dlq-redrive.md.
 */
export const NEWER_WORKER_DELAY_SECONDS = 120;
