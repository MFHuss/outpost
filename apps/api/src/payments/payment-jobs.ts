import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { Tx } from '../prisma/prisma.service.js';
import { holdWindowOpensAt } from './timeline.js';

/**
 * Timed payment work. Kept apart from JobScheduler's event jobs, which run for
 * every event: these exist only for paid events (and the nightly
 * reconciliation). The job runner hands every `pay_` job to the payments queue
 * (payments.job_due); the handler does the work.
 */
export type PaymentJobKind =
  | 'pay_hold_window'
  | 'pay_go_no_go'
  | 'pay_hold_fix'
  | 'pay_action_timeout'
  | 'pay_place_retry'
  | 'pay_place_recheck'
  | 'pay_cancel_retry'
  | 'pay_refund_check'
  | 'pay_after_event'
  | 'pay_offer_expiry'
  | 'pay_refill_settle'
  | 'pay_payout_early'
  | 'pay_payout_final'
  | 'pay_reconcile'
  | 'pay_transfer_sweep'
  | 'pay_hold_retry'
  | 'pay_refund_retry'
  | 'pay_detach_card';

export interface PaymentJobPayload {
  participationId?: string;
  /**
   * `pay_action_timeout`, `pay_place_retry`, `pay_place_recheck`, `pay_cancel_retry`,
   * `pay_hold_retry`: the payment waiting for its step, its answer, its second
   * lookup or its cancel.
   */
  paymentId?: string;
  /** `pay_detach_card`: the job's name, and the card at the provider. Our own row is gone. */
  cardId?: string;
  providerPaymentMethodId?: string;
  /**
   * `pay_action_timeout`, `pay_cancel_retry`: which look this is, so each has its
   * own key at the provider. `pay_detach_card`: which try this is.
   */
  attempt?: number;
  /**
   * `pay_cancel_retry`: looks since the latest request to cancel. Unlike
   * `attempt`, which keeps every key unused, it starts again at each request.
   */
  looks?: number;
  /**
   * `pay_refund_check`: the refund to read back again (`attempt` counts the tries).
   * `pay_refund_retry`: the refund to send again.
   */
  refundId?: string;
  /** Reconciliation window. */
  windowStart?: string;
  windowEnd?: string;
  /** `pay_payout_final`: times it was booked again because the early transfer was in flight. */
  earlyWaits?: number;
  /**
   * `pay_refund_retry`: when the refund was first sent, which ends the tries
   * (`REFUND_RETRY_END_MS`). Missing, the tries start again from now.
   */
  retrySince?: string;
  /**
   * `pay_payout_final`: the amount `payout_withheld_for_refunds` last logged at
   * error level, so a retry logs it again only when it changed.
   */
  withheldCents?: number;
}

/**
 * A job is run up to this long before its time (the poller's window, and
 * `PaymentsWorker.jobDue`). A deadline closer than this is as good as passed.
 */
export const JOB_EARLY_MS = 60_000;

export function isPaymentJob(kind: string): kind is PaymentJobKind {
  return kind.startsWith('pay_');
}

@Injectable()
export class PaymentJobs {
  constructor(private readonly outbox: OutboxService) {}

  /**
   * Creates or moves a job by name. A time in the past is fine: the poller runs it
   * on its next pass.
   */
  async schedule(
    tx: Tx,
    kind: PaymentJobKind,
    name: string,
    runAt: Date,
    opts: { eventId?: string; payload?: PaymentJobPayload } = {},
  ) {
    const scheduleName = `${kind}-${name}`;
    const payload = (opts.payload ?? {}) as Prisma.InputJsonValue;
    const job = await tx.scheduledJob.upsert({
      where: { scheduleName },
      update: { runAt, status: 'scheduled', attempts: 0, lastError: null, payload },
      create: { scheduleName, kind, runAt, eventId: opts.eventId, payload },
    });
    await this.outbox.add(
      tx,
      'platform.schedule_sync',
      { type: 'scheduled_job', id: job.id },
      { jobId: job.id },
    );
    return job;
  }

  /** A job by name, whatever its state. */
  find(tx: Tx, kind: PaymentJobKind, name: string) {
    return tx.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
  }

  async cancel(tx: Tx, kind: PaymentJobKind, name: string) {
    const job = await tx.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
    if (!job || job.status !== 'scheduled') return;
    await tx.scheduledJob.update({ where: { id: job.id }, data: { status: 'cancelled' } });
    await this.outbox.add(
      tx,
      'platform.schedule_sync',
      { type: 'scheduled_job', id: job.id },
      { jobId: job.id },
    );
  }

  /** On publish: the hold window and the go/no-go itself. */
  async scheduleEvent(tx: Tx, event: { id: string; goNoGoAt: Date }) {
    await this.schedule(tx, 'pay_hold_window', event.id, holdWindowOpensAt(event.goNoGoAt), {
      eventId: event.id,
    });
    await this.schedule(tx, 'pay_go_no_go', event.id, event.goNoGoAt, { eventId: event.id });
  }

  async cancelEvent(tx: Tx, eventId: string) {
    for (const kind of [
      'pay_hold_window',
      'pay_go_no_go',
      'pay_after_event',
      'pay_refill_settle',
      'pay_payout_early',
    ] as const) {
      await this.cancel(tx, kind, eventId);
    }
  }
}
