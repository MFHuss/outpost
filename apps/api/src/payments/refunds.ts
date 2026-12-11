import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Payment, Refund } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { PaymentEngine } from './engine.js';
import { Ledger, refundPosting } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type PaymentProvider,
  type RefundResult,
} from './provider/types.js';
import { attendeeRefund, type AttendeeRefund } from './refund-policy.js';

type RefundReason = 'attendee_cancelled' | 'host_cancelled';

/** Outpost's part of a payment: the all-in price minus the host's price. */
function serviceFeeOf(payment: Payment, event: { allInPriceCents: number; priceCents: number }) {
  return Math.min(payment.amountCents, Math.max(0, event.allInPriceCents - event.priceCents));
}

/**
 * Refunds (screens 4.9 and 5.11; payments.md, refund policy). A refund row is
 * written in the caller's transaction and sent by the worker with the row's
 * own idempotency key; the ledger posting and the person's payment state
 * follow the provider's answer, whichever of the worker or the webhook sees it
 * first.
 */
@Injectable()
export class Refunds {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly ledger: Ledger,
    private readonly jobs: PaymentJobs,
    private readonly engine: PaymentEngine,
    private readonly logger: PinoLogger,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {
    logger.setContext(Refunds.name);
    engine.onCharged((tx, eventId) => this.refilled(tx, eventId));
  }

  /** Screen 4.9: what cancelling now would give back. */
  async preview(participationId: string): Promise<AttendeeRefund & { paidCents: number }> {
    const part = await this.prisma.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { event: true, payments: { where: { status: 'captured' } } },
    });
    const payment = part.payments[0];
    if (part.event.status === 'open' || !payment) {
      // Before go/no-go: nothing was charged, and nothing will be.
      return {
        paidCents: 0,
        refundCents: 0,
        ifRefilledCents: 0,
        waitsForRefill: false,
        waitEndsAt: null,
      };
    }
    return {
      paidCents: payment.amountCents,
      ...attendeeRefund({
        policy: part.event.refundPolicy,
        paidCents: payment.amountCents,
        serviceFeeCents: serviceFeeOf(payment, part.event),
        startsAt: part.event.startsAt,
      }),
    };
  }

  private async newRefund(
    tx: Tx,
    payment: Payment,
    amountCents: number,
    feeCents: number,
    reason: RefundReason,
    status: 'pending' | 'awaiting_refill',
  ): Promise<Refund> {
    const refund = await tx.refund.create({
      data: {
        paymentId: payment.id,
        idempotencyKey: `refund:${payment.id}:${reason}`,
        amountCents,
        feeCents,
        reason,
        status,
      },
    });
    if (status === 'pending') await this.send(tx, refund);
    return refund;
  }

  private send(tx: Tx, refund: Refund) {
    return this.outbox.add(
      tx,
      'payments.refund',
      { type: 'refund', id: refund.id },
      { refundId: refund.id },
    );
  }

  /**
   * Screen 4.9 after go/no-go, in the leave transaction (the event row is
   * locked): the spot goes back to the waitlist and the refund follows the
   * policy, waiting for a refill when one would give more.
   */
  async attendeeCancelled(tx: Tx, participationId: string) {
    const part = await tx.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { event: true, payments: true },
    });
    const payment = part.payments.find((p) => p.status === 'captured');
    if (!payment) {
      // Confirmed, but the capture hasn't been recorded yet: a moment later it will be.
      throw new ConflictException({ code: 'payment_in_progress' });
    }
    const outcome = attendeeRefund({
      policy: part.event.refundPolicy,
      paidCents: payment.amountCents,
      serviceFeeCents: serviceFeeOf(payment, part.event),
      startsAt: part.event.startsAt,
    });

    await tx.participation.update({
      where: { id: part.id },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        paymentState:
          outcome.waitsForRefill || outcome.refundCents > 0 ? 'refund_pending' : 'captured',
      },
    });
    await tx.$executeRaw`UPDATE events SET committed_count = committed_count - 1 WHERE id = ${part.eventId}::uuid AND committed_count > 0`;

    if (outcome.waitsForRefill) {
      await this.newRefund(
        tx,
        payment,
        outcome.refundCents,
        0,
        'attendee_cancelled',
        'awaiting_refill',
      );
      await this.jobs.schedule(tx, 'pay_refill_settle', part.eventId, outcome.waitEndsAt!, {
        eventId: part.eventId,
      });
    } else if (outcome.refundCents > 0) {
      await this.newRefund(tx, payment, outcome.refundCents, 0, 'attendee_cancelled', 'pending');
    }
    await this.engine.spotOpened(tx, part.eventId);
    return outcome;
  }

  /**
   * Someone new paid for a spot on a confirmed event (a waitlist offer taken,
   * or a late join): the oldest cancellation waiting for a refill gets the
   * host's whole price back.
   */
  async refilled(tx: Tx, eventId: string) {
    const [waiting] = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE p.event_id = ${eventId}::uuid AND r.status = 'awaiting_refill'
      ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
    if (!waiting) return;
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: waiting.id },
      include: { payment: { include: { event: true } } },
    });
    const hostPart =
      refund.payment.amountCents - serviceFeeOf(refund.payment, refund.payment.event);
    const updated = await tx.refund.update({
      where: { id: refund.id },
      data: { status: 'pending', amountCents: hostPart, reason: 'attendee_cancelled' },
    });
    await this.send(tx, updated);
  }

  /** The refill wait ended (48 hours before the start): send what the policy gives. */
  async settleRefills(eventId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const waiting = await tx.refund.findMany({
        where: { status: 'awaiting_refill', payment: { eventId } },
        include: { payment: true },
      });
      for (const r of waiting) {
        if (r.amountCents > 0) {
          const updated = await tx.refund.update({
            where: { id: r.id },
            data: { status: 'pending' },
          });
          await this.send(tx, updated);
        } else {
          await tx.refund.update({ where: { id: r.id }, data: { status: 'cancelled' } });
          await tx.participation.update({
            where: { id: r.payment.participationId },
            data: { paymentState: 'captured' },
          });
        }
      }
    });
  }

  /**
   * Screen 5.11 after go/no-go: everyone still going gets everything back,
   * the service fee included. Anyone who cancelled and is waiting for a refill
   * gets the host's price back, as if the spot were refilled.
   */
  async hostCancelled(tx: Tx, eventId: string) {
    const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
    await this.jobs.cancel(tx, 'pay_refill_settle', eventId);
    const waiting = await tx.refund.findMany({
      where: { status: 'awaiting_refill', payment: { eventId } },
      include: { payment: true },
    });
    for (const r of waiting) {
      const updated = await tx.refund.update({
        where: { id: r.id },
        data: {
          status: 'pending',
          amountCents: r.payment.amountCents - serviceFeeOf(r.payment, event),
        },
      });
      await this.send(tx, updated);
    }

    const people = await tx.participation.findMany({
      where: { eventId, status: 'going', paymentState: 'captured' },
      include: { payments: { where: { status: 'captured' }, include: { refunds: true } } },
    });
    for (const part of people) {
      for (const payment of part.payments) {
        const already = payment.refunds
          .filter((r) => ['pending', 'succeeded'].includes(r.status))
          .reduce((s, r) => s + r.amountCents, 0);
        const left = payment.amountCents - already;
        if (left <= 0) continue;
        await this.newRefund(
          tx,
          payment,
          left,
          Math.min(left, serviceFeeOf(payment, event)),
          'host_cancelled',
          'pending',
        );
      }
      await tx.participation.update({
        where: { id: part.id },
        data: { paymentState: 'refund_pending' },
      });
    }
    return people.length;
  }

  /** Worker: sends a pending refund to the provider. */
  async execute(refundId: string) {
    if (!this.provider) return;
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      include: { payment: true },
    });
    if (!refund || refund.status !== 'pending' || refund.providerRefundId) return;
    if (!refund.payment.providerPaymentIntentId) return;
    let result: RefundResult;
    try {
      result = await this.provider.refundPayment(
        refund.payment.providerPaymentIntentId,
        refund.amountCents,
        { refund_id: refund.id, payment_id: refund.paymentId },
        refund.idempotencyKey,
      );
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      this.logger.error({ refundId, code: error.code }, 'Refund refused by the provider');
      result = { id: '', status: 'failed', amountCents: refund.amountCents };
    }
    await this.apply(refund.id, result);
  }

  /** Records the provider's answer (from our call or a webhook); repeats change nothing. */
  async apply(refundId: string, result: RefundResult) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM refunds WHERE id = ${refundId}::uuid FOR UPDATE`;
      const refund = await tx.refund.findUniqueOrThrow({
        where: { id: refundId },
        include: { payment: true },
      });
      const providerRefundId = refund.providerRefundId ?? (result.id || null);
      if (refund.status !== 'pending') {
        if (providerRefundId !== refund.providerRefundId) {
          await tx.refund.update({ where: { id: refund.id }, data: { providerRefundId } });
        }
        return;
      }
      const status =
        result.status === 'succeeded'
          ? 'succeeded'
          : result.status === 'failed' || result.status === 'canceled'
            ? 'failed'
            : 'pending';
      await tx.refund.update({ where: { id: refund.id }, data: { status, providerRefundId } });
      if (status === 'failed') {
        // Rare for cards (an expired or closed account): a person follows up (runbook).
        this.logger.error({ refundId }, 'Refund failed');
        return;
      }
      if (status !== 'succeeded') return;

      await this.ledger.post(tx, {
        kind: 'refund',
        eventId: refund.payment.eventId,
        externalId: providerRefundId ?? undefined,
        idempotencyKey: `refund:${refund.id}`,
        occurredAt: new Date(),
        entries: refundPosting(refund.payment.eventId, refund.amountCents, refund.feeCents),
      });
      const done = await tx.refund.aggregate({
        where: { paymentId: refund.paymentId, status: 'succeeded' },
        _sum: { amountCents: true },
      });
      const open = await tx.refund.count({
        where: { paymentId: refund.paymentId, status: { in: ['pending', 'awaiting_refill'] } },
      });
      const total = done._sum.amountCents ?? 0;
      await tx.participation.update({
        where: { id: refund.payment.participationId },
        data: {
          paymentState:
            total >= refund.payment.amountCents
              ? 'refunded'
              : open > 0
                ? 'refund_pending'
                : 'partially_refunded',
        },
      });
      await this.engine.notice(tx, refund.payment.participationId, 'refunded');
    });
  }
}
