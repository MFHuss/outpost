import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SQSClient,
  type Message,
} from '@aws-sdk/client-sqs';
import type { PinoLogger } from 'nestjs-pino';
import { parseEnvelope } from '../outbox/messages.js';
import type { Dispatcher } from './dispatcher.js';

/**
 * Long-polls one queue. A message is deleted only after its handler succeeds;
 * failures become visible again and, after the redrive limit, move to the DLQ.
 */
export class SqsConsumer {
  private running = false;
  private stopped?: Promise<void>;

  constructor(
    private readonly client: SQSClient,
    private readonly queueUrl: string,
    private readonly dispatcher: Dispatcher,
    private readonly logger: PinoLogger,
  ) {}

  start(): void {
    this.running = true;
    this.stopped = this.loop();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.stopped;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const { Messages = [] } = await this.client.send(
          new ReceiveMessageCommand({
            QueueUrl: this.queueUrl,
            MaxNumberOfMessages: 10,
            WaitTimeSeconds: 20,
          }),
        );
        // In order: FIFO batches hold one group's messages in sequence.
        for (const message of Messages) await this.handle(message);
      } catch (error) {
        this.logger.error({ err: error, queueUrl: this.queueUrl }, 'SQS receive failed');
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  }

  /**
   * A body that isn't a valid envelope, with a valid payload for its type, is
   * logged and deleted (security review WRK-11): it would fail the same way on
   * every delivery. The log line has the SQS id and the reason, not the body.
   */
  async handle(message: Message): Promise<void> {
    try {
      const parsed = parseEnvelope(message.Body ?? '');
      if (parsed.ok) {
        await this.dispatcher.dispatch(parsed.envelope);
      } else {
        this.logger.error(
          { messageId: message.MessageId, queueUrl: this.queueUrl, reason: parsed.reason },
          'Dropped a malformed message',
        );
      }
      await this.client.send(
        new DeleteMessageCommand({ QueueUrl: this.queueUrl, ReceiptHandle: message.ReceiptHandle }),
      );
    } catch (error) {
      this.logger.error({ err: error, messageId: message.MessageId }, 'Message handler failed');
    }
  }
}
