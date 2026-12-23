import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { auditMeta } from './audit-meta.js';

/** One audit row as it leaves the database (ADR 0057). Readers de-duplicate on `auditId`. */
export interface AuditLine {
  event: 'audit';
  auditId: string;
  at: string;
  action: string;
  actorId: string | null;
  subjectType: string;
  subjectId: string;
  meta: Record<string, unknown>;
  metaDropped?: true;
}

export interface AuditSink {
  /** False when lines written now would be thrown away (the log level hides them). */
  enabled(): boolean;
  write(line: AuditLine): void | Promise<void>;
}

export const AUDIT_SINK = Symbol('AUDIT_SINK');

const INFO_OR_LOWER = new Set(['info', 'debug', 'trace']);

/** The default sink: one pino info line per row, which CloudWatch Logs keeps (UNVERIFIED retention, OQ-5). */
@Injectable()
export class PinoAuditSink implements AuditSink {
  constructor(
    private readonly logger: PinoLogger,
    @Inject(ENV) private readonly env: Env,
  ) {
    logger.setContext('AuditShipper');
  }

  enabled(): boolean {
    return INFO_OR_LOWER.has(this.env.LOG_LEVEL);
  }

  write(line: AuditLine): void {
    this.logger.info(line, 'audit');
  }
}

interface AuditRow {
  id: string;
  actor_id: string | null;
  action: string;
  subject_type: string;
  subject_id: string;
  metadata: unknown;
  at: Date;
}

export const AUDIT_BATCH_SIZE = 100;
const IDLE_DELAY_MS = 5_000;
/** Warn when the oldest queued row is older than this, at most this often. */
export const AUDIT_STALE_MS = 10 * 60_000;

export function toAuditLine(row: AuditRow): AuditLine {
  const { meta, metaDropped } = auditMeta(row.action, row.metadata);
  return {
    event: 'audit',
    auditId: row.id,
    at: row.at.toISOString(),
    action: row.action,
    actorId: row.actor_id,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    meta,
    ...(metaDropped ? { metaDropped: true as const } : {}),
  };
}

/**
 * Copies audit rows to the log stream so a copy exists outside the database it
 * audits (ADR 0057, SOC-APP-07). A trigger queues every new audit row in
 * `audit_log_unshipped`; this loop takes the oldest batch with FOR UPDATE SKIP
 * LOCKED (so two workers never take the same rows), writes each to the sink and
 * removes the batch from the queue, all in one transaction. A sink that throws
 * rolls the batch back, and it is tried again. Delivery is at least once.
 */
@Injectable()
export class AuditShipper {
  private running = false;
  private stopped?: Promise<void>;
  private lastStaleWarning = 0;
  /** When the current run of full batches began. */
  private backlogSince?: number;
  private wake?: () => void;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUDIT_SINK) private readonly sink: AuditSink,
    private readonly logger: PinoLogger,
    @Inject(ENV) private readonly env: Env,
  ) {
    logger.setContext(AuditShipper.name);
  }

  /** Returns false, and does nothing, when the sink would throw the lines away. */
  start(): boolean {
    if (!this.sink.enabled()) {
      // Shipping now would delete queue rows whose lines were never written.
      if (this.env.APP_ENV !== 'local') {
        this.logger.error(
          'Audit shipper not started: LOG_LEVEL hides info lines. Audit rows wait in audit_log_unshipped.',
        );
      }
      return false;
    }
    this.running = true;
    this.stopped = this.loop();
    return true;
  }

  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.stopped;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      let shipped = 0;
      try {
        shipped = await this.tick();
      } catch (error) {
        this.logger.error({ err: error }, 'Audit shipper batch failed');
      }
      if (shipped < AUDIT_BATCH_SIZE && this.running) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, IDLE_DELAY_MS);
          this.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    }
  }

  /**
   * One round: a batch, then the check for rows left waiting. Full batches mean a
   * backlog is going out, such as the one the migration queues with old times, so
   * the check waits until it is done, or until it has taken AUDIT_STALE_MS.
   */
  async tick(now = Date.now()): Promise<number> {
    const shipped = await this.shipBatch();
    if (shipped < AUDIT_BATCH_SIZE) this.backlogSince = undefined;
    else this.backlogSince ??= now;
    if (this.backlogSince === undefined || now - this.backlogSince > AUDIT_STALE_MS) {
      await this.warnIfStale(now);
    }
    return shipped;
  }

  /** Returns how many rows were written to the sink and removed from the queue. */
  async shipBatch(): Promise<number> {
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<AuditRow[]>`
          SELECT a.id, a.actor_id, a.action, a.subject_type, a.subject_id, a.metadata, a.at
          FROM audit_log_unshipped q JOIN audit_log a ON a.id = q.audit_id
          ORDER BY q.queued_at, q.audit_id
          LIMIT ${AUDIT_BATCH_SIZE}
          FOR UPDATE OF q SKIP LOCKED`;
        if (!rows.length) return 0;
        for (const row of rows) await this.sink.write(toAuditLine(row));
        await tx.auditLogUnshipped.deleteMany({
          where: { auditId: { in: rows.map((r) => r.id) } },
        });
        return rows.length;
      },
      { timeout: 30_000 },
    );
  }

  /**
   * Warns, at most once per AUDIT_STALE_MS, when rows have waited longer than that.
   * Rows another worker is shipping right now are locked, and not counted.
   */
  async warnIfStale(now = Date.now()): Promise<boolean> {
    if (now - this.lastStaleWarning < AUDIT_STALE_MS) return false;
    const [oldest] = await this.prisma.$queryRaw<{ queued_at: Date }[]>`
      SELECT queued_at FROM audit_log_unshipped
      ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!oldest || now - oldest.queued_at.getTime() <= AUDIT_STALE_MS) return false;
    this.lastStaleWarning = now;
    this.logger.warn(
      { oldestQueuedAt: oldest.queued_at.toISOString() },
      'Audit rows are waiting to be shipped to the log stream',
    );
    return true;
  }
}
