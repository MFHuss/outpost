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
import { isPaymentJob, type PaymentJobKind } from '../payments/payment-jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { isVendorJob, type VendorJobKind } from '../vendors/vendor-jobs.js';
import { NewerWorkerNeeded } from './newer-worker.js';

// ---------------------------------------------------------------------------
// Running a due job
// ---------------------------------------------------------------------------

/**
 * Every job kind this build runs. A Record, so a kind added to one of the types
 * and not here fails to compile. During a rolling deploy an older worker may be
 * handed a job of a kind added later (F005): it must leave the job for a newer
 * worker, not mark it done.
 */
const KNOWN_JOB_KINDS: Record<JobKind | PaymentJobKind | VendorJobKind, true> = {
  reminder_24h: true,
  reminder_2h: true,
  event_complete: true,
  pay_hold_window: true,
  pay_go_no_go: true,
  pay_hold_fix: true,
  pay_action_timeout: true,
  pay_place_retry: true,
  pay_place_recheck: true,
  pay_cancel_retry: true,
  pay_refund_check: true,
  pay_after_event: true,
  pay_offer_expiry: true,
  pay_refill_settle: true,
  pay_payout_early: true,
  pay_payout_final: true,
  pay_reconcile: true,
  pay_transfer_sweep: true,
  pay_hold_retry: true,
  pay_refund_retry: true,
  pay_detach_card: true,
  vendor_send_request: true,
  vendor_request_nudge: true,
  vendor_request_expire: true,
  vendor_count: true,
  vendor_rename: true,
};

export const JOB_KINDS = Object.keys(KNOWN_JOB_KINDS);

export function isKnownJobKind(kind: string): boolean {
  return Object.hasOwn(KNOWN_JOB_KINDS, kind);
}

/** Runs one scheduled_jobs row, at most once, whoever triggers it. */
@Injectable()
export class JobRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(JobRunner.name);
  }

  async run(jobId: string, now = new Date()): Promise<'done' | 'skipped'> {
    // Read without a lock, only to know which locks to take.
    const ref = await this.prisma.scheduledJob.findUnique({
      where: { id: jobId },
      select: { kind: true, eventId: true },
    });
    const completes = (ref?.kind as JobKind) === 'event_complete' && !!ref?.eventId;
    const seen: { uncaptured?: { eventId: string; count: number } } = {};
    const job = await this.prisma.$transaction(async (tx) => {
      // Completion takes the event's lock before the job's: cancelling an event
      // locks the event and then cancels its jobs, and every payment result is
      // recorded under the event's lock, so this order can't deadlock with them.
      if (completes) {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${ref?.eventId}::uuid FOR UPDATE`;
      }
      await tx.$queryRaw`SELECT id FROM scheduled_jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
      const j = await tx.scheduledJob.findUnique({ where: { id: jobId } });
      // Cancelled, already run, or moved later since this trigger was set.
      if (!j || j.status !== 'scheduled' || j.runAt.getTime() > now.getTime() + 60_000) return null;
      // Added by a newer build: rolled back, the row stays scheduled for it.
      if (!isKnownJobKind(j.kind)) throw new NewerWorkerNeeded(`job kind ${j.kind}`);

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
        // Never expected: the row changed between the two reads.
        if (!completes || j.eventId !== ref?.eventId) {
          await tx.$queryRaw`SELECT id FROM events WHERE id = ${j.eventId}::uuid FOR UPDATE`;
        }
        const event = await tx.event.findUnique({ where: { id: j.eventId } });
        if (event && ['open', 'confirmed'].includes(event.status)) {
          await tx.event.update({ where: { id: event.id }, data: { status: 'completed' } });
          // Everyone still going is counted as having attended; on a paid event
          // only once their payment is captured (OQ-21). The others stay `going`
          // until their payment ends: a late capture marks them attended
          // (PaymentEngine.apply) and `pay_after_event` settles the rest. No-show
          // tracking is an open question, so nobody is marked absent.
          const paid = event.allInPriceCents > 0;
          await tx.participation.updateMany({
            where: {
              eventId: event.id,
              status: 'going',
              ...(paid && { paymentState: 'captured' }),
            },
            data: { status: 'attended' },
          });
          if (paid) {
            const count = await tx.participation.count({
              where: { eventId: event.id, status: 'going' },
            });
            if (count) seen.uncaptured = { eventId: event.id, count };
          }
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
        // A paid event whose go/no-go is due and not yet decided (G004): the
        // reminder waits for the decision, so nobody gets "Tomorrow: X" and then
        // "Not happening: X". The job stays scheduled for later; no attempt is
        // counted, so a late decision only delays it. Free events have no go/no-go.
        if (await this.awaitsGoNoGo(tx, j.eventId, now)) {
          await tx.scheduledJob.update({
            where: { id: j.id },
            data: { runAt: new Date(now.getTime() + REMINDER_WAIT_MS) },
          });
          return null;
        }
        // A day-before reminder that waited so long (a late go/no-go, which can
        // come up to an hour before the start) that "tomorrow" is no longer true
        // is dropped; the 2-hour one still goes.
        const tooLate =
          j.kind === 'reminder_24h' &&
          (await this.startsWithin(tx, j.eventId, now, DAY_BEFORE_MIN_MS));
        if (!tooLate) {
          await this.outbox.add(
            tx,
            'notifications.reminder',
            { type: 'event', id: j.eventId },
            { eventId: j.eventId, when: j.kind === 'reminder_24h' ? '24h' : '2h' },
          );
        }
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
    // Seen after commit: people whose payment had not been captured when the
    // event ended. `pay_after_event` settles them; this is the trail.
    if (job && seen.uncaptured) this.logger.warn(seen.uncaptured, 'event_completed_uncaptured');
    return job ? 'done' : 'skipped';
  }

  /**
   * True while a paid event is still open with its go/no-go due within the
   * trigger margin, or overdue. Once the event has started the reminder goes its
   * own way (Notifier.reminder sends nothing after the start).
   */
  private async startsWithin(tx: Tx, eventId: string, now: Date, ms: number): Promise<boolean> {
    const e = await tx.event.findUnique({ where: { id: eventId }, select: { startsAt: true } });
    return !!e && e.startsAt.getTime() - now.getTime() < ms;
  }

  private async awaitsGoNoGo(tx: Tx, eventId: string, now: Date): Promise<boolean> {
    const e = await tx.event.findUnique({
      where: { id: eventId },
      select: { status: true, allInPriceCents: true, goNoGoAt: true, startsAt: true },
    });
    return (
      !!e?.goNoGoAt &&
      e.allInPriceCents > 0 &&
      e.status === 'open' &&
      e.goNoGoAt.getTime() <= now.getTime() + 60_000 &&
      e.startsAt.getTime() > now.getTime()
    );
  }
}

/** How long a reminder waits before it looks at an undecided go/no-go again. */
export const REMINDER_WAIT_MS = 60_000;

/** A day-before reminder run closer to the start than this is dropped (G004). */
export const DAY_BEFORE_MIN_MS = 12 * 3600_000;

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
      where: {
        status: 'scheduled',
        runAt: { lte: new Date(now.getTime() - this.graceMs) },
        // A kind added by a newer build waits for a worker on that build (F005).
        kind: { in: JOB_KINDS },
      },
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
