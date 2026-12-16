import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SQSClient,
  type Message,
} from '@aws-sdk/client-sqs';
import type { PinoLogger } from 'nestjs-pino';
import { parseEnvelope } from '../outbox/messages.js';
import type { Dispatcher } from './dispatcher.js';

/**
 * The queues' visibility timeout (infra/modules/queues, visibility_timeout_seconds).
 * A message still being handled is kept hidden this long again on each heartbeat.
 */
export const QUEUE_VISIBILITY_TIMEOUT_SECONDS = 60;

/**
 * Long-polls one queue. A message is deleted only after its handler succeeds;
 * failures become visible again and, after the redrive limit, move to the DLQ.
 */
export class SqsConsumer {
  private running = false;
  private stopped?: Promise<void>;
  private abort = new AbortController();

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

  /**
   * Stops between messages: the long poll is cut short, and messages received
   * but not started are made visible again at once rather than handled while
   * the task is being shut down (and killed mid-handler).
   */
  async stop(): Promise<void> {
    this.running = false;
    this.abort.abort();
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
          { abortSignal: this.abort.signal },
        );
        // In order: FIFO batches hold one group's messages in sequence.
        for (const [i, message] of Messages.entries()) {
          if (!this.running) {
            await this.release(Messages.slice(i));
            break;
          }
          await this.handle(message);
        }
      } catch (error) {
        if (!this.running) break;
        this.logger.error({ err: error, queueUrl: this.queueUrl }, 'SQS receive failed');
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  }

  /**
   * A body that isn't a valid envelope, with a valid payload for its type, is
   * logged and deleted (security review WRK-11): it would fail the same way on
   * every delivery. The log line has the SQS id and the reason, not the body.
   * A message of a type this build doesn't know is left on the queue instead:
   * in a rolling deploy, a worker on the newer build handles it.
   */
  async handle(message: Message): Promise<void> {
    try {
      const parsed = parseEnvelope(message.Body ?? '');
      if (parsed.ok) {
        await this.dispatcher.dispatch(parsed.envelope, {
          heartbeat: () => this.setVisibility(message, QUEUE_VISIBILITY_TIMEOUT_SECONDS),
        });
      } else if (parsed.retry) {
        this.logger.warn(
          { messageId: message.MessageId, queueUrl: this.queueUrl, reason: parsed.reason },
          'Left a message for a newer worker',
        );
        return;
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

  private async setVisibility(message: Message, seconds: number): Promise<void> {
    await this.client.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: this.queueUrl,
        ReceiptHandle: message.ReceiptHandle,
        VisibilityTimeout: seconds,
      }),
    );
  }

  /** Received but not started: back on the queue now, for another worker. */
  private async release(messages: Message[]): Promise<void> {
    for (const message of messages) {
      try {
        await this.setVisibility(message, 0);
      } catch (error) {
        // It comes back when its visibility timeout runs out anyway.
        this.logger.error(
          { err: error, messageId: message.MessageId },
          'Could not release message',
        );
      }
    }
  }
}
