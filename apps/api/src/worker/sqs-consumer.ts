import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SQSClient,
  type Message,
} from '@aws-sdk/client-sqs';
import type { PinoLogger } from 'nestjs-pino';
import { parseEnvelope } from '../outbox/messages.js';
import { HEARTBEAT_SECONDS, type Dispatcher } from './dispatcher.js';
import { NEWER_WORKER_DELAY_SECONDS, NewerWorkerNeeded } from './newer-worker.js';

/**
 * The queues' visibility timeout (infra/modules/queues, visibility_timeout_seconds).
 * A message still being handled is kept hidden this long again on each heartbeat.
 */
export const QUEUE_VISIBILITY_TIMEOUT_SECONDS = 60;

/**
 * How long messages received in a batch, and not started yet, are kept hidden
 * behind the ones ahead of them before they go back on the queue for another
 * worker (runBatch). The message being handled is kept hidden for as long as
 * its handler runs, as its claim is.
 */
export const BATCH_HOLD_SECONDS = 5 * 60;

/**
 * The longest one visibility call may take before it is given up (and left for
 * the next heartbeat), so a call that hangs can't hold up the others, the loop or
 * stop(). Well under HEARTBEAT_SECONDS.
 */
export const VISIBILITY_CALL_TIMEOUT_MS = 5_000;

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
        await this.runBatch(Messages);
      } catch (error) {
        if (!this.running) break;
        this.logger.error({ err: error, queueUrl: this.queueUrl }, 'SQS receive failed');
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  }

  /**
   * Handles one received batch in order (FIFO batches hold one group's messages
   * in sequence). Every message's visibility runs from the receive, not from
   * when its turn comes, so the batch is kept hidden from the receive on: one
   * waiting behind slow messages is not offered to another worker while it is
   * still to be handled here (C007).
   *
   * Messages still waiting are held for at most BATCH_HOLD_SECONDS: after that,
   * or when the consumer stops, they go back on the queue and are not handled
   * here, so a hung handler keeps only its own message.
   *
   * The message being handled is renewed on its own, so a slow call for a
   * waiting one never holds up its renewal. Changes for the waiting messages run
   * one beat at a time (a beat is skipped while the last is still under way), and
   * the final release waits for that beat: a renewal already under way can't hide
   * a message again after it was released. Every call has a timeout
   * (VISIBILITY_CALL_TIMEOUT_MS), so neither the loop nor stop() waits on a hung one.
   */
  async runBatch(messages: Message[]): Promise<void> {
    const receivedAt = Date.now();
    const waiting = new Set(messages);
    let current: Message | undefined;
    let changes: Promise<void> | undefined;
    const beat = () => {
      if (current) void this.keepHidden([current]);
      if (changes) return;
      changes = (async () => {
        if (Date.now() - receivedAt >= BATCH_HOLD_SECONDS * 1000) {
          const rest = [...waiting];
          waiting.clear();
          await this.release(rest);
        }
        await this.keepHidden([...waiting]);
      })().finally(() => (changes = undefined));
    };
    const keep = setInterval(beat, HEARTBEAT_SECONDS * 1000);
    try {
      for (const message of messages) {
        if (!this.running || !waiting.has(message)) break;
        waiting.delete(message);
        current = message;
        await this.handle(message);
        current = undefined;
      }
    } finally {
      clearInterval(keep);
      // A renewal under way finishes before anything left is released.
      await changes;
      const rest = [...waiting];
      waiting.clear();
      await this.release(rest);
    }
  }

  /**
   * A body that isn't a valid envelope, with a valid payload for its type, is
   * logged and deleted (security review WRK-11): it would fail the same way on
   * every delivery. The log line has the SQS id and the reason, not the body.
   * A message of a type, or with a value, this build doesn't know is left on the
   * queue instead, hidden for NEWER_WORKER_DELAY_SECONDS: in a rolling deploy, a
   * worker on the newer build handles it. So is one whose handler throws
   * NewerWorkerNeeded (a job kind added later). Each is a warning, not an error;
   * if no worker ever knows it, the DLQ alarm fires after max_receive_count.
   */
  async handle(message: Message): Promise<void> {
    try {
      const parsed = parseEnvelope(message.Body ?? '');
      if (parsed.ok) {
        // Its visibility is kept by the batch (loop), from the receive on.
        await this.dispatcher.dispatch(parsed.envelope);
      } else if (parsed.retry) {
        await this.leaveForNewerWorker(message, parsed.reason);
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
      if (error instanceof NewerWorkerNeeded) {
        await this.leaveForNewerWorker(message, error.message);
        return;
      }
      this.logger.error({ err: error, messageId: message.MessageId }, 'Message handler failed');
    }
  }

  private async leaveForNewerWorker(message: Message, reason: string): Promise<void> {
    this.logger.warn(
      { messageId: message.MessageId, queueUrl: this.queueUrl, reason },
      'Left a message for a newer worker',
    );
    try {
      await this.setVisibility(message, NEWER_WORKER_DELAY_SECONDS);
    } catch {
      // It comes back when its visibility timeout runs out anyway.
    }
  }

  /** One visibility call, given up after VISIBILITY_CALL_TIMEOUT_MS. */
  private async setVisibility(message: Message, seconds: number): Promise<void> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error('Visibility call timed out'));
      }, VISIBILITY_CALL_TIMEOUT_MS);
    });
    try {
      await Promise.race([
        this.client.send(
          new ChangeMessageVisibilityCommand({
            QueueUrl: this.queueUrl,
            ReceiptHandle: message.ReceiptHandle,
            VisibilityTimeout: seconds,
          }),
          { abortSignal: abort.signal },
        ),
        timedOut,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Hides each message received and not yet done for another full timeout. A
   * failure is logged and left for the next beat; the claim in processed_messages
   * still stops a second worker from handling it at the same time.
   */
  private async keepHidden(messages: Message[]): Promise<void> {
    await Promise.all(
      messages.map(async (message) => {
        try {
          await this.setVisibility(message, QUEUE_VISIBILITY_TIMEOUT_SECONDS);
        } catch (error) {
          this.logger.error(
            { err: error, messageId: message.MessageId },
            'Could not keep message hidden',
          );
        }
      }),
    );
  }

  /** Received but not started: back on the queue now, for another worker. */
  private async release(messages: Message[]): Promise<void> {
    await Promise.all(
      messages.map(async (message) => {
        try {
          await this.setVisibility(message, 0);
        } catch (error) {
          // It comes back when its visibility timeout runs out anyway.
          this.logger.error(
            { err: error, messageId: message.MessageId },
            'Could not release message',
          );
        }
      }),
    );
  }
}
