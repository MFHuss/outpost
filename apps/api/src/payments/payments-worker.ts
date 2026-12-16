import { Injectable, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { OutboxService } from '../outbox/outbox.service.js';
import { JobScheduler } from '../platform/jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { VendorBookings } from '../vendors/vendor-bookings.js';
import { PaymentEngine } from './engine.js';
import { JOB_EARLY_MS, type PaymentJobKind, type PaymentJobPayload } from './payment-jobs.js';
import { Payouts } from './payouts.js';
import { Refunds } from './refunds.js';
import { Waitlist } from './waitlist.js';

/** A handler for payment jobs added by later parts of M3 (refunds, waitlist, payouts, reconciliation). */
export type PaymentJobHandler = (job: {
  id: string;
  kind: PaymentJobKind;
  eventId: string | null;
  payload: PaymentJobPayload;
  runAt: Date;
}) => Promise<void>;

interface LockedPaidEvent {
  id: string;
  status: string;
  min_spots: number;
  go_no_go_at: Date | null;
  all_in_price_cents: number;
}

/**
 * The worker side of payments: every `payments.*` message lands here. Each
 * handler re-reads state under a lock and does nothing if its transition
 * already happened, so SQS redelivery and the relay publishing twice are safe
 * without relying on processed_messages.
 */
@Injectable()
export class PaymentsWorker {
  private readonly jobHandlers = new Map<PaymentJobKind, PaymentJobHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PaymentEngine,
    private readonly outbox: OutboxService,
    private readonly logger: PinoLogger,
    private readonly refunds: Refunds,
    private readonly waitlist: Waitlist,
    private readonly payouts: Payouts,
    private readonly vendorBookings: VendorBookings,
    @Optional() private readonly eventJobs?: JobScheduler,
  ) {
    logger.setContext(PaymentsWorker.name);
    this.jobHandlers.set('pay_hold_window', (j) => this.holdWindow(j.eventId!));
    this.jobHandlers.set('pay_go_no_go', async (j) => {
      await this.goNoGo(j.eventId!);
    });
    this.jobHandlers.set('pay_hold_fix', (j) => this.holdFixExpired(j.payload.participationId!));
    this.jobHandlers.set('pay_action_timeout', (j) =>
      this.engine.actionTimedOut(j.payload.paymentId!),
    );
    this.jobHandlers.set('pay_offer_expiry', (j) =>
      this.waitlist.offerExpired(j.payload.participationId!),
    );
    this.jobHandlers.set('pay_refill_settle', (j) => this.refunds.settleRefills(j.eventId!));
    this.jobHandlers.set('pay_payout_early', (j) => this.payouts.early(j.eventId!));
    this.jobHandlers.set('pay_payout_final', (j) =>
      this.payouts.final(j.eventId!, { earlyWaits: j.payload.earlyWaits }),
    );
  }

  onJob(kind: PaymentJobKind, handler: PaymentJobHandler) {
    this.jobHandlers.set(kind, handler);
  }

  async jobDue(jobId: string) {
    const job = await this.prisma.scheduledJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    // Cancelled, or booked again for later since this message was sent (a
    // redelivered message would otherwise run it early, with the new payload).
    if (
      job.status === 'cancelled' ||
      (job.status === 'scheduled' && job.runAt.getTime() > Date.now() + JOB_EARLY_MS)
    ) {
      this.logger.info({ jobId, kind: job.kind, status: job.status }, 'Payment job not due');
      return;
    }
    const handler = this.jobHandlers.get(job.kind as PaymentJobKind);
    if (!handler) {
      this.logger.warn({ jobId, kind: job.kind }, 'No handler for payment job');
      return;
    }
    await handler({
      id: job.id,
      kind: job.kind as PaymentJobKind,
      eventId: job.eventId,
      payload: job.payload as PaymentJobPayload,
      runAt: job.runAt,
    });
  }

  placeHold(paymentId: string) {
    return this.engine.execute(paymentId, { offSession: true });
  }

  capture(paymentId: string) {
    return this.engine.capture(paymentId);
  }

  recoverTransfer(transferId: string) {
    return this.payouts.recover(transferId);
  }

  refund(refundId: string) {
    return this.refunds.execute(refundId);
  }

  cancel(paymentId: string) {
    return this.engine.cancel(paymentId);
  }

  private async lockEvent(tx: Tx, eventId: string) {
    const [event] = await tx.$queryRaw<LockedPaidEvent[]>`
      SELECT id, status, min_spots, go_no_go_at, all_in_price_cents
      FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
    return event;
  }

  /**
   * Three days before go/no-go (payments.md): one hold per committed person, each
   * its own message so one slow or failing card doesn't hold up the rest.
   */
  async holdWindow(eventId: string) {
    await this.prisma.$transaction(async (tx) => {
      const event = await this.lockEvent(tx, eventId);
      if (!event || event.status !== 'open' || event.all_in_price_cents <= 0) return;
      const waiting = await tx.participation.findMany({
        where: { eventId, status: 'going', paymentState: 'committed' },
      });
      for (const part of waiting) {
        const payment = await this.engine.newPayment(tx, part, 'manual');
        await tx.participation.update({
          where: { id: part.id },
          data: { paymentState: 'hold_pending' },
        });
        await this.outbox.add(
          tx,
          'payments.place_hold',
          { type: 'payment', id: payment.id },
          { paymentId: payment.id },
        );
      }
    });
  }

  /**
   * Go/no-go (payments.md; data-model.md): the minimum is checked against
   * successful holds, not commits. Met: confirm and capture every hold; anyone
   * without one loses their spot. Not met: nobody is charged.
   *
   * A hold counts only if it is the person's current payment and is still held.
   * An earlier attempt that is still waiting for its cancel (they left and came
   * back, or changed card) is never captured.
   */
  async goNoGo(eventId: string): Promise<'confirmed' | 'not_happening' | 'skipped'> {
    return this.prisma.$transaction(async (tx) => {
      const event = await this.lockEvent(tx, eventId);
      if (!event || event.status !== 'open' || event.all_in_price_cents <= 0) return 'skipped';
      const people = await tx.participation.findMany({
        where: { eventId, status: 'going', paymentState: { not: null } },
        include: { payments: { orderBy: { attempt: 'desc' }, take: 1 } },
      });
      const hold = (p: (typeof people)[number]) =>
        p.paymentState === 'held' && p.payments[0]?.status === 'held' ? p.payments[0] : null;
      const secured = people.filter((p) => hold(p) || p.paymentState === 'captured');
      const now = new Date();

      if (secured.length >= event.min_spots) {
        await tx.event.update({
          where: { id: eventId },
          data: { status: 'confirmed', confirmedAt: now },
        });
        await this.payouts.afterConfirmed(tx, eventId);
        for (const p of people) {
          const pay = hold(p);
          if (pay) {
            await this.outbox.add(
              tx,
              'payments.capture',
              { type: 'payment', id: pay.id },
              { paymentId: pay.id },
            );
          } else if (p.paymentState !== 'captured') {
            // No working card by go/no-go: the spot goes (screen 4.7, expired).
            await this.engine.release(tx, p.id, { freeSpot: true });
            await this.engine.notice(tx, p.id, 'hold_fix_expired');
            await this.engine.spotOpened(tx, eventId);
          }
        }
        await this.vendorBookings.onGoNoGo(tx, eventId, 'go');
        return 'confirmed';
      }

      await tx.event.update({ where: { id: eventId }, data: { status: 'not_happening' } });
      for (const p of people) {
        await this.engine.release(tx, p.id, { freeSpot: false });
        await this.engine.notice(tx, p.id, 'not_happening');
      }
      await this.eventJobs?.cancelEventJobs(tx, eventId);
      await this.vendorBookings.onGoNoGo(tx, eventId, 'no_go');
      return 'not_happening';
    });
  }

  /** The 24 hours to fix a card are up (screen 4.7). */
  async holdFixExpired(participationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const part = await tx.participation.findUnique({ where: { id: participationId } });
      if (!part) return;
      await this.lockEvent(tx, part.eventId);
      const fresh = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
      if (fresh.paymentState !== 'hold_failed' || fresh.status !== 'going') return;
      if (fresh.holdFixBy && fresh.holdFixBy.getTime() > Date.now() + JOB_EARLY_MS) return;
      await this.engine.release(tx, fresh.id, { freeSpot: true });
      await this.engine.notice(tx, fresh.id, 'hold_fix_expired');
      await this.engine.spotOpened(tx, fresh.eventId);
    });
  }
}
