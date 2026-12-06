import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { queueFor, type Envelope, type QueueName } from '../outbox/messages.js';
import type { Dispatcher } from './dispatcher.js';

export interface Publisher {
  publish(envelope: Envelope): Promise<void>;
}

export const PUBLISHER = Symbol('PUBLISHER');

export class SqsPublisher implements Publisher {
  private readonly client: SQSClient;

  constructor(
    region: string,
    private readonly queueUrls: Partial<Record<QueueName, string>>,
  ) {
    this.client = new SQSClient({ region });
  }

  async publish(envelope: Envelope): Promise<void> {
    const queue = queueFor(envelope.type);
    const url = this.queueUrls[queue];
    if (!url) throw new Error(`No queue URL configured for ${queue}`);
    const fifo = url.endsWith('.fifo');
    await this.client.send(
      new SendMessageCommand({
        QueueUrl: url,
        MessageBody: JSON.stringify(envelope),
        // FIFO queues (payments) keep one aggregate's messages in order (ADR 0006).
        ...(fifo && {
          MessageGroupId: `${envelope.aggregateType}:${envelope.aggregateId}`,
          MessageDeduplicationId: envelope.id,
        }),
      }),
    );
  }
}

/**
 * Local development without AWS: messages go straight to the handlers in the
 * worker process. Same code path after the queue, minus the queue.
 */
export class InProcessPublisher implements Publisher {
  constructor(private readonly dispatcher: Dispatcher) {}

  publish(envelope: Envelope): Promise<void> {
    return this.dispatcher.dispatch(envelope);
  }
}
