import { Injectable } from '@nestjs/common';
import { OutboxService } from '../outbox/outbox.service.js';
import type { Tx } from '../prisma/prisma.service.js';

/** Timed work tied to an event (ADR 0006). */
export type JobKind = 'reminder_24h' | 'reminder_2h' | 'event_complete';

const OFFSETS_MS: Record<JobKind, (startsAt: Date, endsAt: Date) => Date> = {
  reminder_24h: (s) => new Date(s.getTime() - 24 * 3600_000),
  reminder_2h: (s) => new Date(s.getTime() - 2 * 3600_000),
  event_complete: (_s, e) => e,
};

/**
 * Keeps scheduled_jobs in step with an event's times. Called in the same
 * transaction as the change; the outbox then syncs EventBridge Scheduler.
 */
@Injectable()
export class JobScheduler {
  constructor(private readonly outbox: OutboxService) {}

  /** Creates or moves the event's jobs. Jobs whose time has passed are skipped. */
  async scheduleEventJobs(
    tx: Tx,
    event: { id: string; startsAt: Date; endsAt: Date },
    now = new Date(),
  ): Promise<void> {
    for (const kind of Object.keys(OFFSETS_MS) as JobKind[]) {
      const runAt = OFFSETS_MS[kind](event.startsAt, event.endsAt);
      const scheduleName = `${kind}-${event.id}`;
      if (runAt <= now && kind !== 'event_complete') {
        await this.cancel(tx, scheduleName);
        continue;
      }
      const job = await tx.scheduledJob.upsert({
        where: { scheduleName },
        update: { runAt, status: 'scheduled', attempts: 0, lastError: null },
        create: { scheduleName, kind, runAt, eventId: event.id },
      });
      await this.outbox.add(
        tx,
        'platform.schedule_sync',
        { type: 'scheduled_job', id: job.id },
        {
          jobId: job.id,
        },
      );
    }
  }

  async cancelEventJobs(tx: Tx, eventId: string): Promise<void> {
    for (const kind of Object.keys(OFFSETS_MS) as JobKind[]) {
      await this.cancel(tx, `${kind}-${eventId}`);
    }
  }

  private async cancel(tx: Tx, scheduleName: string): Promise<void> {
    const job = await tx.scheduledJob.findUnique({ where: { scheduleName } });
    if (!job || job.status !== 'scheduled') return;
    await tx.scheduledJob.update({ where: { id: job.id }, data: { status: 'cancelled' } });
    await this.outbox.add(
      tx,
      'platform.schedule_sync',
      { type: 'scheduled_job', id: job.id },
      {
        jobId: job.id,
      },
    );
  }
}
