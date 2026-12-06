import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Envelope, OutboxMessageType } from '../outbox/messages.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PUBLISHER, type Publisher } from './publisher.js';

interface OutboxRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  message_type: string;
  payload: unknown;
  created_at: Date;
}

const BATCH_SIZE = 50;
const IDLE_DELAY_MS = 1_000;
/** After this many failures a row stops being retried and needs a person to look at it. */
export const MAX_ATTEMPTS = 10;

/**
 * Publishes committed outbox rows (ADR 0006, ADR 0012). Rows are claimed with
 * FOR UPDATE SKIP LOCKED, so several workers can run without publishing the
 * same row at the same time.
 */
@Injectable()
export class OutboxRelay {
  private running = false;
  private stopped?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUBLISHER) private readonly publisher: Publisher,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(OutboxRelay.name);
  }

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
      let published = 0;
      try {
        published = await this.relayBatch();
      } catch (error) {
        this.logger.error({ err: error }, 'Outbox relay batch failed');
      }
      if (published < BATCH_SIZE) await new Promise((r) => setTimeout(r, IDLE_DELAY_MS));
    }
  }

  /** Returns how many rows were published. */
  async relayBatch(): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<OutboxRow[]>`
        SELECT id, aggregate_type, aggregate_id, message_type, payload, created_at
        FROM outbox_messages
        WHERE published_at IS NULL AND attempts < ${MAX_ATTEMPTS}
        ORDER BY created_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;

      let published = 0;
      for (const row of rows) {
        const envelope: Envelope = {
          id: row.id,
          type: row.message_type as OutboxMessageType,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          payload: row.payload as Envelope['payload'],
          createdAt: row.created_at.toISOString(),
        };
        try {
          await this.publisher.publish(envelope);
          await tx.outboxMessage.update({
            where: { id: row.id },
            data: { publishedAt: new Date(), attempts: { increment: 1 }, lastError: null },
          });
          published += 1;
        } catch (error) {
          this.logger.warn({ err: error, messageId: row.id }, 'Outbox publish failed');
          await tx.outboxMessage.update({
            where: { id: row.id },
            data: { attempts: { increment: 1 }, lastError: String(error).slice(0, 1000) },
          });
        }
      }
      return published;
    });
  }
}
