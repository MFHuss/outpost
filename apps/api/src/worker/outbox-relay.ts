import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { scrubEmails } from '../common/logging.js';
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
/** How long a claimed batch is reserved for the relay that claimed it. */
export const LEASE_SECONDS = 60;

/**
 * Publishes committed outbox rows (ADR 0006, ADR 0012). A batch is claimed in
 * one short statement that sets a lease (`locked_until`), using FOR UPDATE SKIP
 * LOCKED so two relays never claim the same row. Publishing then happens
 * outside any transaction (security review WRK-2): a slow queue can't time a
 * transaction out and roll back rows that were already sent. A relay that dies
 * mid-batch leaves the lease to run out, and another relay picks the rows up.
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
    const rows = await this.prisma.$queryRaw<OutboxRow[]>`
      UPDATE outbox_messages
      SET locked_until = now() + make_interval(secs => ${LEASE_SECONDS})
      WHERE id IN (
        SELECT id FROM outbox_messages
        WHERE published_at IS NULL AND attempts < ${MAX_ATTEMPTS}
          AND (locked_until IS NULL OR locked_until < now())
        ORDER BY created_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED)
      RETURNING id, aggregate_type, aggregate_id, message_type, payload, created_at`;
    // RETURNING has no order; FIFO queues need the rows oldest first.
    rows.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());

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
        await this.prisma.outboxMessage.update({
          where: { id: row.id },
          data: {
            publishedAt: new Date(),
            attempts: { increment: 1 },
            lastError: null,
            lockedUntil: null,
          },
        });
        published += 1;
      } catch (error) {
        this.logger.warn({ err: error, messageId: row.id }, 'Outbox publish failed');
        await this.prisma.outboxMessage.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            // Operators read this; a rejected send names the recipient (ADR 0049).
            lastError: scrubEmails(String(error)).slice(0, 1000),
            lockedUntil: null,
          },
        });
      }
    }
    return published;
  }
}
