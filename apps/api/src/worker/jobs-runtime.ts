import {
  CreateScheduleCommand,
  DeleteScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
  UpdateScheduleCommand,
} from '@aws-sdk/client-scheduler';
import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { Envelope } from '../outbox/messages.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { JobKind } from '../platform/jobs.js';
import { isPaymentJob } from '../payments/payment-jobs.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isVendorJob } from '../vendors/vendor-jobs.js';

// ---------------------------------------------------------------------------
// Running a due job
// ---------------------------------------------------------------------------

/** Runs one scheduled_jobs row, at most once, whoever triggers it. */
@Injectable()
export class JobRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  async run(jobId: string, now = new Date()): Promise<'done' | 'skipped'> {
    const job = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM scheduled_jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
      const j = await tx.scheduledJob.findUnique({ where: { id: jobId } });
      // Cancelled, already run, or moved later since this trigger was set.
      if (!j || j.status !== 'scheduled' || j.runAt.getTime() > now.getTime() + 60_000) return null;

      // Payment jobs (M3) are handled on the payments queue, outside this lock.
      if (isPaymentJob(j.kind)) {
        await this.outbox.add(
          tx,
          'payments.job_due',
          { type: 'scheduled_job', id: j.id },
          { jobId: j.id },
        );
      }

      // Venue-request jobs (ADR 0049) likewise go to the vendors queue.
      if (isVendorJob(j.kind)) {
        await this.outbox.add(
          tx,
          'vendors.job_due',
          { type: 'scheduled_job', id: j.id },
          { jobId: j.id },
        );
      }

      if ((j.kind as JobKind) === 'event_complete' && j.eventId) {
        const event = await tx.event.findUnique({ where: { id: j.eventId } });
        if (event && ['open', 'confirmed'].includes(event.status)) {
          await tx.event.update({ where: { id: event.id }, data: { status: 'completed' } });
          // Free events: everyone still going is counted as having attended.
          // No-show tracking is an open question, so nobody is marked absent.
          await tx.participation.updateMany({
            where: { eventId: event.id, status: 'going' },
            data: { status: 'attended' },
          });
          if (event.seriesId) {
            await this.outbox.add(
              tx,
              'platform.series_materialize',
              { type: 'series', id: event.seriesId },
              {
                seriesId: event.seriesId,
              },
            );
          }
        }
      }
      // The notices are messages of their own, committed with the job: the
      // notifications queue retries a failed send for whoever wasn't reached,
      // and the delivery keys skip whoever was (B031, B080).
      if (j.eventId && (j.kind === 'reminder_24h' || j.kind === 'reminder_2h')) {
        await this.outbox.add(
          tx,
          'notifications.reminder',
          { type: 'event', id: j.eventId },
          { eventId: j.eventId, when: j.kind === 'reminder_24h' ? '24h' : '2h' },
        );
      }
      if (j.eventId && j.kind === 'event_complete') {
        await this.outbox.add(
          tx,
          'notifications.after_event',
          { type: 'event', id: j.eventId },
          { eventId: j.eventId },
        );
      }
      await tx.scheduledJob.update({
        where: { id: j.id },
        data: { status: 'done', attempts: { increment: 1 } },
      });
      return j;
    });
    return job ? 'done' : 'skipped';
  }
}

// ---------------------------------------------------------------------------
// Keeping EventBridge Scheduler in step
// ---------------------------------------------------------------------------

export interface ScheduleSync {
  sync(jobId: string): Promise<void>;
}

export const SCHEDULE_SYNC = Symbol('SCHEDULE_SYNC');

/** Local development: the poller runs due jobs, so there is nothing to sync. */
export class NoopScheduleSync implements ScheduleSync {
  async sync(): Promise<void> {}
}

/**
 * One-off `at()` schedules that drop a platform.job_due message on the platform
 * queue, deleted by EventBridge after they fire. Shapes follow the Scheduler API
 * docs; UNVERIFIED against a live account.
 */
export class EventBridgeScheduleSync implements ScheduleSync {
  private readonly client: SchedulerClient;

  constructor(
    region: string,
    private readonly cfg: { groupName: string; roleArn: string; queueArn: string },
    private readonly prisma: PrismaService,
  ) {
    this.client = new SchedulerClient({ region });
  }

  async sync(jobId: string): Promise<void> {
    const job = await this.prisma.scheduledJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    const Name = job.scheduleName;
    const GroupName = this.cfg.groupName;

    // Past or nearly due: the poller's catch-up pass runs it.
    if (job.status !== 'scheduled' || job.runAt.getTime() < Date.now() + 60_000) {
      try {
        await this.client.send(new DeleteScheduleCommand({ Name, GroupName }));
      } catch (error) {
        if (!(error instanceof ResourceNotFoundException)) throw error;
      }
      return;
    }

    const envelope: Envelope<'platform.job_due'> = {
      id: randomUUID(),
      type: 'platform.job_due',
      aggregateType: 'scheduled_job',
      aggregateId: job.id,
      payload: { jobId: job.id },
      createdAt: new Date().toISOString(),
    };
    const input = {
      Name,
      GroupName,
      ScheduleExpression: `at(${job.runAt.toISOString().slice(0, 19)})`,
      ScheduleExpressionTimezone: 'UTC',
      FlexibleTimeWindow: { Mode: 'OFF' as const },
      ActionAfterCompletion: 'DELETE' as const,
      Target: {
        Arn: this.cfg.queueArn,
        RoleArn: this.cfg.roleArn,
        Input: JSON.stringify(envelope),
      },
    };
    try {
      await this.client.send(new UpdateScheduleCommand(input));
    } catch (error) {
      if (!(error instanceof ResourceNotFoundException)) throw error;
      await this.client.send(new CreateScheduleCommand(input));
    }
  }
}

// ---------------------------------------------------------------------------
// Polling for due jobs
// ---------------------------------------------------------------------------

/**
 * Locally this is how jobs run. In AWS, EventBridge triggers them and this runs
 * only a catch-up pass for jobs more than `graceMs` overdue (a failed sync, or a
 * job due within a minute of being scheduled).
 */
@Injectable()
export class JobPoller {
  private running = false;
  private stopped?: Promise<void>;
  graceMs = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: JobRunner,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(JobPoller.name);
  }

  start(graceMs: number, intervalMs = 5_000): void {
    this.graceMs = graceMs;
    this.running = true;
    this.stopped = (async () => {
      while (this.running) {
        try {
          await this.pollOnce();
        } catch (error) {
          this.logger.error({ err: error }, 'Job poll failed');
        }
        await new Promise((r) => setTimeout(r, intervalMs));
      }
    })();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.stopped;
  }

  async pollOnce(now = new Date()): Promise<number> {
    const due = await this.prisma.scheduledJob.findMany({
      where: { status: 'scheduled', runAt: { lte: new Date(now.getTime() - this.graceMs) } },
      orderBy: { runAt: 'asc' },
      take: 50,
      select: { id: true },
    });
    let ran = 0;
    for (const { id } of due) {
      try {
        if ((await this.runner.run(id, now)) === 'done') ran += 1;
      } catch (error) {
        this.logger.error({ err: error, jobId: id }, 'Job failed');
        await this.prisma.scheduledJob.update({
          where: { id },
          data: {
            attempts: { increment: 1 },
            lastError: String(error).slice(0, 1000),
          },
        });
        const job = await this.prisma.scheduledJob.findUnique({ where: { id } });
        if (job && job.attempts >= 5) {
          await this.prisma.scheduledJob.update({ where: { id }, data: { status: 'failed' } });
        }
      }
    }
    return ran;
  }
}
