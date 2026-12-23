import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Payment, Refund } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { fromWaitlist, PaymentEngine } from './engine.js';
import { assertLeaveExpected, type LeaveExpectation } from './leave-expectation.js';
import { Ledger, refundPosting, refundReturnedPosting } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type PaymentProvider,
  type RefundResult,
} from './provider/types.js';
import { attendeeRefund, LATE_CANCEL_MS, type AttendeeRefund } from './refund-policy.js';

/** `no_spot`: a charge that landed with no spot behind it (see `captureWithoutSpot`). */
type RefundReason = 'attendee_cancelled' | 'host_cancelled' | 'no_spot';

/**
 * Outpost's part of a payment, as recorded when it was written: the all-in
 * price minus the host's price, or nothing on a rejoin that carries an earlier
 * payment's fee.
 */
function serviceFeeOf(payment: Pick<Payment, 'amountCents' | 'serviceFeeCents'>) {
  return Math.min(payment.amountCents, payment.serviceFeeCents);
}

/**
 * Whether someone can leave a confirmed event for free although their payment
 * has not landed: it took nothing and none of it is on its way. Either it
 * failed and the spot waits for another card, or it waits for a 3-D Secure step
 * only they can finish. `pending` (no answer yet) and `held` (its capture is
 * queued) are in flight, and leaving waits for them.
 *
 * A step finished at the very moment they leave is still safe: the charge finds
 * no spot behind it and is refunded in full (`captureWithoutSpot`).
 */
function nothingOnItsWay(payment: Pick<Payment, 'status'> | null, paymentState: string | null) {
  return (
    (paymentState === 'hold_failed' &&
      (!payment || ['failed', 'canceled'].includes(payment.status))) ||
    (paymentState === 'hold_pending' && payment?.status === 'requires_action')
  );
}

/** Refunds that have given, or will give, money back. */
const GIVING_BACK = ['pending', 'succeeded', 'awaiting_refill'] as const;

/**
 * Tries at reading back a refund reported as succeeded after it failed
 * (`Refunds.lateSuccess`), an hour apart, before a person is asked to look.
 */
export const LATE_REFUND_LOOKS = 5;

/**
 * The service fee each earlier payment of a participation has kept: what it
 * charged as fee, less any fee refunded or on its way back. Someone who left a
 * confirmed event after go/no-go keeps paying the fee (the refund policy never
 * returns it when the attendee cancels); a fee refunded in full (a charge that
 * landed with no spot behind it) is not kept.
 */
export async function keptServiceFees(
  tx: Tx | PrismaService,
  participationId: string,
  exceptPaymentId?: string,
): Promise<{ payment: Payment; keptCents: number }[]> {
  const payments = await tx.payment.findMany({
    where: {
      participationId,
      status: 'captured',
      serviceFeeCents: { gt: 0 },
      ...(exceptPaymentId && { id: { not: exceptPaymentId } }),
    },
    include: { refunds: true },
    orderBy: { attempt: 'asc' },
  });
  return payments
    .map(({ refunds, ...payment }) => ({
      payment,
      keptCents:
        serviceFeeOf(payment) -
        refunds
          .filter((r) => (GIVING_BACK as readonly string[]).includes(r.status))
          .reduce((s, r) => s + r.feeCents, 0),
    }))
    .filter((k) => k.keptCents > 0);
}

/**
 * The kept fees that come back when the host cancels (payments.md, "Leaving
 * and rejoining"; review of #49). The fee comes back with the spot the person
 * holds now, so only if their current payment was captured or is held. A
 * charge still on its way gets it back when it lands (`captureWithoutSpot`).
 * A declined charge, or a 3-D Secure step never finished, paid for no spot:
 * the fee stays kept, as when they left.
 */
export async function keptFeesBackOnHostCancel(tx: Tx | PrismaService, participationId: string) {
  const current = await tx.payment.findFirst({
    where: { participationId },
    orderBy: { attempt: 'desc' },
  });
  if (!current || !['captured', 'held'].includes(current.status)) return [];
  return keptServiceFees(tx, participationId, current.id);
}

/**
 * After a refund of this payment succeeded or was settled: the payment state of
 * the person it belongs to, if it is still their current payment. The caller
 * holds the event's lock.
 */
export async function recordRefundedState(tx: Tx, payment: Payment) {
  const current = await tx.payment.findFirst({
    where: { participationId: payment.participationId },
    orderBy: { attempt: 'desc' },
    select: { id: true },
  });
  if (current?.id !== payment.id) return;
  const done = await tx.refund.aggregate({
    where: { paymentId: payment.id, status: 'succeeded' },
    _sum: { amountCents: true },
  });
  // A `failed` one is still owed until staff settle it, so another refund of the
  // same payment going through does not end it.
  const open = await tx.refund.count({
    where: { paymentId: payment.id, status: { in: ['pending', 'awaiting_refill', 'failed'] } },
  });
  const full = (done._sum.amountCents ?? 0) >= payment.amountCents;
  await tx.participation.update({
    where: { id: payment.participationId },
    data: {
      paymentState: full ? 'refunded' : open > 0 ? 'refund_pending' : 'partially_refunded',
    },
  });
}

/**
 * What a host cancel gives back, read before anything is written. The cancel
 * (`Refunds.hostCancelled`) writes exactly this, and the host's cancel-impact
 * screen (5.11) sums it, so the screen shows what the cancel will do.
 * - `refills`: each cancellation waiting for a refill gets the host's whole
 *   price, as if refilled;
 * - `keptFees`: the fee an earlier payment kept for someone who left and
 *   rejoined, if they hold the spot now (`keptFeesBackOnHostCancel`), unless
 *   it is already on its way back;
 * - `charged`: everyone still going gets what is left of their current
 *   payment;
 * - `leavers`: every other charge on the event gets the rest of the host's
 *   price: someone who left late and got part or nothing back, whatever became
 *   of them or their account since, and the earlier payment of someone who left
 *   and came back (Fahad, 2026-12-22). The host gave nothing for it, so none of
 *   it stays theirs. The service fee stays kept, as for a leaver waiting for a
 *   refill (`keptFees` is the only way it comes back).
 */
export async function hostCancelRefunds(tx: Tx | PrismaService, eventId: string) {
  const waiting = await tx.refund.findMany({
    where: { status: 'awaiting_refill', payment: { eventId } },
    include: { payment: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const refills = waiting.map((refund) => ({
    refund,
    amountCents: refund.payment.amountCents - serviceFeeOf(refund.payment),
  }));

  const keptFees: { payment: Payment; keptCents: number }[] = [];
  const going = await tx.participation.findMany({
    where: { eventId, status: 'going' },
    select: { id: true },
  });
  for (const part of going) {
    for (const kept of await keptFeesBackOnHostCancel(tx, part.id)) {
      const key = `refund:${kept.payment.id}:host_cancelled`;
      if (await tx.refund.findUnique({ where: { idempotencyKey: key } })) continue;
      keptFees.push(kept);
    }
  }

  const people = await tx.participation.findMany({
    where: { eventId, status: 'going', paymentState: 'captured' },
    include: { payments: { orderBy: { attempt: 'desc' }, take: 1, include: { refunds: true } } },
  });
  const charged = people.flatMap((part) => {
    const payment = part.payments[0];
    if (payment?.status !== 'captured') return [];
    const already = payment.refunds
      .filter((r) => ['pending', 'succeeded'].includes(r.status))
      .reduce((s, r) => s + r.amountCents, 0);
    return [{ participationId: part.id, payment, leftCents: payment.amountCents - already }];
  });

  const captured = await tx.payment.findMany({
    where: { eventId, status: 'captured' },
    include: {
      refunds: true,
      participation: {
        select: {
          status: true,
          payments: { orderBy: { attempt: 'desc' }, take: 1, select: { id: true } },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const leavers = captured.flatMap(({ refunds, participation, ...payment }) => {
    const current = participation.payments[0]?.id === payment.id;
    // Still in on this payment: `charged`. Waiting for a refill: `refills`.
    if (current && participation.status === 'going') return [];
    if (refunds.some((r) => r.status === 'awaiting_refill')) return [];
    const leftCents = hostPartLeft(payment, refunds);
    return leftCents > 0 ? [{ payment, current, leftCents }] : [];
  });
  return { refills, keptFees, charged, leavers };
}

/**
 * What is left of the host's price of a payment after its refunds. A `failed`
 * refund counts as given: the person is still owed it and staff settle it by
 * hand (`settleRefundOutside`), so giving it again here would pay it twice.
 */
function hostPartLeft(payment: Payment, refunds: Refund[]) {
  const given = refunds
    .filter((r) => r.status !== 'cancelled')
    .reduce((s, r) => s + r.amountCents - r.feeCents, 0);
  return payment.amountCents - serviceFeeOf(payment) - given;
}

/**
 * Whether the person still held their spot when the host cancelled the event:
 * not cancelled at all, or cancelled only at or after the event's cancel (an
 * account deleted afterwards, say). Their status now is not enough: someone who
 * held the spot at the cancel and deleted the account later is `cancelled` too.
 */
export async function heldSpotAtHostCancel(
  tx: Tx | PrismaService,
  participationId: string,
): Promise<boolean> {
  const part = await tx.participation.findUniqueOrThrow({
    where: { id: participationId },
    select: { status: true, cancelledAt: true, event: { select: { cancelledAt: true } } },
  });
  const eventCancelledAt = part.event.cancelledAt;
  if (!eventCancelledAt) return false;
  if (!part.cancelledAt) return part.status === 'going';
  return part.cancelledAt >= eventCancelledAt;
}

/** The ledger key of a failed refund that staff settled outside the app (`settleRefundOutside`). */
export const settledKey = (refundId: string) => `refund_settled:${refundId}`;

/**
 * A refund goes out as one queue message, tried five times in about five
 * minutes and then dead-lettered; a provider outage longer than that would
 * leave it `pending` for good (bug hunt three, D003). `pay_refund_retry` sends
 * it again under the same key every `REFUND_RETRY_MS`, the first time after the
 * queue has given up, for `REFUND_RETRY_END_MS` after it was first sent. That
 * is well inside the time the provider remembers a key (24 hours, UNVERIFIED),
 * so a try can only read back a refund already made, never make a second one.
 */
export const REFUND_RETRY_MS = 15 * 60_000;
export const REFUND_RETRY_END_MS = 12 * 3600_000;

/**
 * Refunds (screens 4.9 and 5.11; payments.md, refund policy). A refund row is
 * written in the caller's transaction and sent by the worker with the row's
 * own idempotency key; the ledger posting and the person's payment state
 * follow the provider's answer, whichever of the worker or the webhook sees it
 * first.
 *
 * A participation's payment state mirrors its current payment (its latest
 * attempt) and nothing else. Someone who cancels and later rejoins pays again
 * on a new payment; the refund of the earlier one runs to its end without
 * touching the new spot. Everything here that reads or changes that state runs
 * under the event's row lock, like the engine.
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
    engine.onCharged((tx, payment) => this.refilled(tx, payment));
    engine.onCaptureWithoutSpot((tx, payment) => this.captureWithoutSpot(tx, payment));
  }

  /**
   * The provider took a payment that no spot stands behind: the host cancelled
   * while the capture or a late joiner's charge was in flight, or an earlier
   * attempt went through after the person had moved on. Everything goes back,
   * the service fee included. Called by the engine with the event and the
   * payment locked.
   */
  async captureWithoutSpot(
    tx: Tx,
    payment: Payment & {
      current: boolean;
      event: { status: string; allInPriceCents: number; priceCents: number };
      participation: { id: string; paymentState: string | null };
    },
  ) {
    const reason: RefundReason =
      payment.event.status === 'cancelled_by_host' ? 'host_cancelled' : 'no_spot';
    const earlier = await tx.refund.findMany({ where: { paymentId: payment.id } });
    if (earlier.some((r) => r.idempotencyKey === `refund:${payment.id}:${reason}`)) return;
    const already = earlier
      .filter((r) => ['pending', 'succeeded'].includes(r.status))
      .reduce((s, r) => s + r.amountCents, 0);
    const left = payment.amountCents - already;
    if (left <= 0) return;
    await this.newRefund(
      tx,
      payment,
      left,
      Math.min(left, serviceFeeOf(payment)),
      reason,
      'pending',
    );
    // Money was taken after all, so "not charged" is no longer true: `released`
    // (the spot went), or `capture_failed` (closed as unpaid after the event, or
    // the capture failed and the spot went). Only for their current payment: on
    // an earlier one, the state belongs to the payment they made since. It stays
    // `refund_pending` if the refund fails, as they are still owed it.
    if (
      payment.current &&
      ['released', 'capture_failed'].includes(payment.participation.paymentState ?? '')
    ) {
      await tx.participation.update({
        where: { id: payment.participation.id },
        data: { paymentState: 'refund_pending' },
      });
    }
    // A rejoin charge that was on its way when the host cancelled: the fee an
    // earlier payment kept comes back now that this one has landed, if the spot
    // was still theirs when the host cancelled (review of #118). Someone who
    // lost it before (left, suspended, removed, account deleted) is a leaver:
    // the fee stays kept. The rest of the earlier payment came back with the
    // cancel itself (`hostCancelRefunds`).
    if (
      reason === 'host_cancelled' &&
      payment.current &&
      (await heldSpotAtHostCancel(tx, payment.participation.id))
    ) {
      await this.refundKeptFees(
        tx,
        await keptServiceFees(tx, payment.participation.id, payment.id),
      );
    }
  }

  private async refundKeptFees(tx: Tx, kept: { payment: Payment; keptCents: number }[]) {
    for (const { payment, keptCents } of kept) {
      const key = `refund:${payment.id}:host_cancelled`;
      if (await tx.refund.findUnique({ where: { idempotencyKey: key } })) continue;
      await this.newRefund(tx, payment, keptCents, keptCents, 'host_cancelled', 'pending');
    }
  }

  /** Screen 4.9: what cancelling now would give back. */
  async preview(participationId: string): Promise<AttendeeRefund & { paidCents: number }> {
    const part = await this.prisma.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { event: true, payments: { orderBy: { attempt: 'desc' }, take: 1 } },
    });
    const latest = part.payments[0];
    if (
      part.event.status === 'confirmed' &&
      (latest?.status !== 'captured' || part.paymentState !== 'captured') &&
      !nothingOnItsWay(latest ?? null, part.paymentState)
    ) {
      // Confirmed, but the hold or charge hasn't landed yet: leaving is refused
      // until it has (`attendeeCancelled`), so the preview says the same rather
      // than "free". The response has no field for "not yet"; the DTO pull
      // request can add one (follow-up to #51).
      throw new ConflictException({ code: 'payment_in_progress' });
    }
    const payment = latest?.status === 'captured' ? latest : undefined;
    if (part.event.status === 'open' || !payment) {
      // Before go/no-go, or a payment that took nothing (`leavesForFree`):
      // nothing was charged, and nothing will be.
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
        serviceFeeCents: serviceFeeOf(payment),
        startsAt: part.event.startsAt,
      }),
    };
  }

  /** In the leave transaction, on a confirmed event: see `nothingOnItsWay`. The preview says the same. */
  async leavesForFree(tx: Tx, participationId: string): Promise<boolean> {
    const part = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
    return nothingOnItsWay(await this.engine.currentPayment(tx, part.id), part.paymentState);
  }

  private async newRefund(
    tx: Tx,
    payment: Payment,
    amountCents: number,
    feeCents: number,
    reason: RefundReason,
    status: 'pending' | 'awaiting_refill',
    key = `refund:${payment.id}:${reason}`,
  ): Promise<Refund> {
    const refund = await tx.refund.create({
      data: {
        paymentId: payment.id,
        idempotencyKey: key,
        amountCents,
        feeCents,
        reason,
        status,
      },
    });
    if (status === 'pending') await this.send(tx, refund);
    return refund;
  }

  /**
   * Queues the refund, and books `pay_refund_retry` in case the provider is
   * down for longer than the queue retries the message (`REFUND_RETRY_MS`).
   */
  private async send(tx: Tx, refund: Refund) {
    await this.outbox.add(
      tx,
      'payments.refund',
      { type: 'refund', id: refund.id },
      { refundId: refund.id },
    );
    await this.bookRetry(tx, refund.id, new Date());
  }

  private bookRetry(tx: Tx, refundId: string, since: Date) {
    return this.jobs.schedule(
      tx,
      'pay_refund_retry',
      refundId,
      new Date(Date.now() + REFUND_RETRY_MS),
      { payload: { refundId, retrySince: since.toISOString() } },
    );
  }

  /**
   * `pay_refund_retry`: a refund the provider has not answered, sent again
   * under the same key while it is `REFUND_RETRY_END_MS` or less since it was
   * first sent. The next try is booked before the call, so a worker that dies
   * mid-call loses nothing; once the refund has an answer (`apply`, from the
   * call or a webhook) the next try finds nothing to do. When the tries run out
   * the refund stays `pending` and a person is told (`payment_refund_retry_given_up`,
   * payments-alarms.md).
   */
  async retry(refundId: string, retrySince?: string) {
    if (!this.provider) return;
    const send = await this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.findUnique({ where: { id: refundId } });
      if (!refund || refund.status !== 'pending' || refund.providerRefundId) return false;
      const since = retrySince ? new Date(retrySince) : new Date();
      if (Date.now() - since.getTime() >= REFUND_RETRY_END_MS) {
        this.logger.error(
          { refundId, paymentId: refund.paymentId, amountCents: refund.amountCents },
          'payment_refund_retry_given_up',
        );
        return false;
      }
      await this.bookRetry(tx, refundId, since);
      return true;
    });
    if (!send) return;
    try {
      await this.execute(refundId);
    } catch (error) {
      this.logger.warn({ err: error, refundId }, 'payment_refund_unanswered');
    }
  }

  /**
   * Screen 4.9 after go/no-go, in the leave transaction (the event row is
   * locked): the spot goes back to the waitlist and the refund follows the
   * policy, waiting for a refill when one would give more. `expected` is what
   * the leave sheet showed: anything else is refused before a row is written
   * (`assertLeaveExpected`).
   */
  async attendeeCancelled(tx: Tx, participationId: string, expected?: LeaveExpectation) {
    const part = await tx.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { event: true },
    });
    // The current payment only: an earlier one (they cancelled, then rejoined on
    // a new charge) has its own refund already.
    const payment = await this.engine.currentPayment(tx, part.id);
    if (!payment || payment.status !== 'captured' || part.paymentState !== 'captured') {
      // Confirmed, but the capture hasn't been recorded yet: a moment later it will be.
      throw new ConflictException({ code: 'payment_in_progress' });
    }
    const outcome = attendeeRefund({
      policy: part.event.refundPolicy,
      paidCents: payment.amountCents,
      serviceFeeCents: serviceFeeOf(payment),
      startsAt: part.event.startsAt,
    });
    assertLeaveExpected(expected, { paidCents: payment.amountCents, ...outcome });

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
   * A charge for a spot on a confirmed event landed (the engine holds the
   * event's lock). It refills at most one cancellation waiting for a refill,
   * which gets the host's whole price back (payments.md, refund policy):
   * - the payer's own earlier spot, if they left and came back: their rejoin
   *   is the refill of the spot they gave up, before anyone else's (decided
   *   2026-12-11);
   * - otherwise, if the payer took the spot through a waitlist offer
   *   (`fromWaitlist`), the oldest cancellation waiting whose person does not
   *   hold a spot again.
   * A direct join took a spot nobody was waiting for, so it refills nobody else.
   */
  async refilled(
    tx: Tx,
    payment: Pick<Payment, 'id' | 'eventId' | 'participationId' | 'idempotencyKey'>,
  ) {
    let [waiting] = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE p.participation_id = ${payment.participationId}::uuid
        AND p.id <> ${payment.id}::uuid AND r.status = 'awaiting_refill'
      ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
    if (!waiting && (await this.refilledAfterWait(tx, payment))) return;
    if (!waiting && fromWaitlist(payment)) {
      // Not someone who holds a spot again: their own rejoin charge, still on
      // its way, is the refill of their spot. If it never lands, they lose the
      // spot and their refund waits for a refill again.
      [waiting] = await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM refunds r JOIN payments p ON p.id = r.payment_id
        JOIN participations pa ON pa.id = p.participation_id
        WHERE p.event_id = ${payment.eventId}::uuid AND r.status = 'awaiting_refill'
          AND pa.status <> 'going'
        ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
    }
    if (!waiting) return;
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: waiting.id },
      include: { payment: { include: { event: true } } },
    });
    const hostPart = refund.payment.amountCents - serviceFeeOf(refund.payment);
    const updated = await tx.refund.update({
      where: { id: refund.id },
      data: { status: 'pending', amountCents: hostPart, reason: 'attendee_cancelled' },
    });
    await this.send(tx, updated);
  }

  /**
   * A rejoin made before the refill wait ended whose charge landed after it (a
   * 3-D Secure step finished late, say; review of #91, point e). The rejoin is
   * the refill of the person's own spot, but the wait already ended and gave the
   * earlier payment only the host's policy. Without this they paid for one spot
   * twice. The difference to the host's whole price goes back on the earlier
   * payment, once (its own key), as a refill would have given. Returns whether
   * it did. A rejoin made after the wait ended pays again, as before (payments.md,
   * "Leaving and rejoining"). If the host cancels before the charge lands, the
   * cancel gives the earlier payment this rest itself (`hostCancelRefunds`).
   */
  private async refilledAfterWait(
    tx: Tx,
    payment: Pick<Payment, 'id' | 'participationId'>,
  ): Promise<boolean> {
    // When they joined again (a new card for that spot keeps the time).
    const rejoin = await tx.participation.findUniqueOrThrow({
      where: { id: payment.participationId },
      include: { event: { select: { startsAt: true } } },
    });
    const waitEnded = new Date(rejoin.event.startsAt.getTime() - LATE_CANCEL_MS);
    if (rejoin.status !== 'going' || !rejoin.committedAt || rejoin.committedAt >= waitEnded) {
      return false;
    }
    // Refunds of an earlier payment that waited for a refill: written before the
    // wait ended for less than the host's price (`attendeeRefund`), then settled
    // by the wait's end (`settleRefills`: sent, or cancelled when nothing was due).
    const settled = await tx.refund.findMany({
      where: {
        reason: 'attendee_cancelled',
        status: { in: ['pending', 'succeeded', 'failed', 'cancelled'] },
        createdAt: { lt: waitEnded },
        payment: { participationId: payment.participationId, id: { not: payment.id } },
      },
      include: { payment: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const r of settled) {
      const hostPart = r.payment.amountCents - serviceFeeOf(r.payment);
      const given = r.status === 'cancelled' ? 0 : r.amountCents;
      if (given >= hostPart) continue;
      const key = `refund:${r.paymentId}:refill_after_wait`;
      if (await tx.refund.findUnique({ where: { idempotencyKey: key } })) continue;
      const topUp = await tx.refund.create({
        data: {
          paymentId: r.paymentId,
          idempotencyKey: key,
          amountCents: hostPart - given,
          feeCents: 0,
          reason: 'attendee_cancelled',
          status: 'pending',
        },
      });
      await this.send(tx, topUp);
      this.logger.info(
        { paymentId: r.paymentId, rejoinPaymentId: payment.id, refundId: topUp.id },
        'refill_after_wait',
      );
      return true;
    }
    return false;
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
          // Nothing comes back: the payment stands. Only for the person's current
          // payment; if they rejoined since, the state belongs to the new one.
          const current = await this.engine.currentPayment(tx, r.payment.participationId);
          if (current?.id === r.paymentId) {
            await tx.participation.updateMany({
              where: { id: r.payment.participationId, paymentState: 'refund_pending' },
              data: { paymentState: 'captured' },
            });
          }
        }
      }
    });
  }

  /**
   * Screen 5.11 after go/no-go: everyone still going gets everything back,
   * the service fee included. Anyone who left gets what they have not had back
   * of the host's price: one waiting for a refill as if the spot were refilled,
   * one the policy gave part or nothing the rest.
   */
  async hostCancelled(tx: Tx, eventId: string) {
    await this.jobs.cancel(tx, 'pay_refill_settle', eventId);
    const { refills, keptFees, charged, leavers } = await hostCancelRefunds(tx, eventId);
    for (const { refund, amountCents } of refills) {
      const updated = await tx.refund.update({
        where: { id: refund.id },
        data: { status: 'pending', amountCents },
      });
      await this.send(tx, updated);
    }

    // Someone still in who left and rejoined paid the fee on an earlier payment
    // (the rejoin carried it, charging the host's price alone). It is part of
    // what they paid for the spot, so it comes back like everyone else's fee,
    // if they hold the spot now (`keptFeesBackOnHostCancel`). A charge still in
    // flight gets it back when it lands (`captureWithoutSpot`).
    await this.refundKeptFees(tx, keptFees);

    // A key of its own: the same payment can get its kept fee back as well, above
    // or when a rejoin charge lands.
    for (const { payment, current, leftCents } of leavers) {
      const key = `refund:${payment.id}:host_cancelled_rest`;
      await this.newRefund(tx, payment, leftCents, 0, 'host_cancelled', 'pending', key);
      if (current) {
        await tx.participation.update({
          where: { id: payment.participationId },
          data: { paymentState: 'refund_pending' },
        });
      }
    }

    // The current payment of everyone still going.
    for (const { participationId, payment, leftCents } of charged) {
      if (leftCents > 0) {
        await this.newRefund(
          tx,
          payment,
          leftCents,
          Math.min(leftCents, serviceFeeOf(payment)),
          'host_cancelled',
          'pending',
        );
      }
      await tx.participation.update({
        where: { id: participationId },
        data: { paymentState: 'refund_pending' },
      });
    }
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
    const late = await this.prisma.$transaction(async (tx) => {
      const ref = await tx.refund.findUniqueOrThrow({
        where: { id: refundId },
        select: { payment: { select: { eventId: true } } },
      });
      // The event first, as everywhere else that changes a participation's payment state.
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${ref.payment.eventId}::uuid FOR UPDATE`;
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
        const settled = async () =>
          (await tx.ledgerTransaction.count({
            where: { idempotencyKey: settledKey(refund.id) },
          })) > 0;
        if (
          refund.status === 'succeeded' &&
          (result.status === 'failed' || result.status === 'canceled') &&
          // Staff settled it since: this is the old failure reported again.
          !(await settled())
        ) {
          await this.cameBack(tx, { ...refund, providerRefundId });
        }
        // A failure is final, so a late success changes nothing here. It may
        // be an old message delivered late, so the provider is asked once this
        // transaction is over (`lateSuccess`).
        if (result.status === 'succeeded') {
          const byHand = refund.status === 'succeeded' && (await settled());
          if (refund.status === 'failed' || byHand) {
            return { refund: { ...refund, providerRefundId }, byHand };
          }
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
        // Rare for cards (an expired or closed account): a person follows up
        // (runbook), and the attendee is told it did not go through.
        this.logger.error({ refundId }, 'Refund failed');
        await this.engine.notice(tx, refund.payment.participationId, 'refund_returned', {
          refundId: refund.id,
        });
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
      await recordRefundedState(tx, refund.payment);
      await this.engine.notice(tx, refund.payment.participationId, 'refunded', {
        refundId: refund.id,
      });
    });
    if (late) await this.lateSuccess(late.refund.id);
  }

  /**
   * A refund recorded as failed that a message now calls succeeded. Messages
   * come late and out of order (an old "succeeded" delivered after the bank
   * returned it), so the provider is asked first, outside any transaction. If
   * it does not answer, `pay_refund_check` asks again later, and after
   * `LATE_REFUND_LOOKS` tries `payment_refund_late_unchecked` hands it to a
   * person. Only a refund the provider calls succeeded now goes on, under the
   * event's lock: `payment_refund_succeeded_after_failure` for a person (if
   * staff settled the failure by hand the attendee was paid twice; if not, a
   * follow-up would pay them again), and the attendee, told this refund did not
   * go through, is told it did. Both once per refund: what was last said about
   * this refund decides, so two late messages, or a "Refunded" for another
   * refund, change nothing.
   */
  async lateSuccess(refundId: string, attempt = 0) {
    const refund = await this.prisma.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { payment: true },
    });
    const context = { refundId, paymentId: refund.paymentId, amountCents: refund.amountCents };
    let now: RefundResult | null = null;
    try {
      if (this.provider && refund.providerRefundId) {
        now = await this.provider.retrieveRefund(refund.providerRefundId);
      }
    } catch (error) {
      if (attempt + 1 >= LATE_REFUND_LOOKS) {
        this.logger.error({ ...context, err: error, attempt }, 'payment_refund_late_unchecked');
        return;
      }
      this.logger.warn({ ...context, err: error, attempt }, 'Late refund success not read yet');
      await this.prisma.$transaction((tx) =>
        this.jobs.schedule(tx, 'pay_refund_check', refundId, new Date(Date.now() + 3600_000), {
          eventId: refund.payment.eventId,
          payload: { refundId, attempt: attempt + 1 },
        }),
      );
      return;
    }
    if (now?.status !== 'succeeded') {
      this.logger.warn({ ...context, status: now?.status }, 'Late refund success not confirmed');
      return;
    }
    const participationId = refund.payment.participationId;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${refund.payment.eventId}::uuid FOR UPDATE`;
      const fresh = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      const byHand =
        fresh.status === 'succeeded' &&
        (await tx.ledgerTransaction.count({ where: { idempotencyKey: settledKey(refundId) } })) > 0;
      if (fresh.status !== 'failed' && !byHand) return;
      const said = await tx.outboxMessage.findMany({
        where: {
          messageType: 'notifications.payment',
          aggregateId: participationId,
          payload: { path: ['refundId'], equals: refundId },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { payload: true },
      });
      const notices = said.map((m) => (m.payload as { notice: string }).notice);
      const last = notices.at(-1);
      // Already corrected ("Refunded" after "didn't go through"): a repeat of this message.
      if (last === 'refunded' && notices.includes('refund_returned')) return;
      this.logger.error(
        { ...context, settledByHand: byHand },
        'payment_refund_succeeded_after_failure',
      );
      if (last === 'refund_returned') {
        await this.engine.notice(tx, participationId, 'refunded', { refundId });
      }
    });
  }

  /**
   * A refund the provider first reported as succeeded, then as failed: the bank
   * turned it down (a closed or lost card), and the money is back on the
   * platform's balance (from stripe-node's types, `failure_balance_transaction`;
   * UNVERIFIED in test mode). The attendee has nothing, so the refund is owed
   * again: the ledger posting is reversed, the person's state says so, and the
   * error log hands it to a person, as for a refund refused at once. The same
   * card would refuse again, so nothing is retried. `failed` is final, so a
   * repeated event, or a late `succeeded`, changes nothing.
   */
  private async cameBack(tx: Tx, refund: Refund & { payment: Payment }) {
    await tx.refund.update({ where: { id: refund.id }, data: { status: 'failed' } });
    await this.ledger.post(tx, {
      kind: 'adjustment',
      eventId: refund.payment.eventId,
      externalId: refund.providerRefundId ?? undefined,
      idempotencyKey: `refund_failed:${refund.id}`,
      occurredAt: new Date(),
      memo: 'A refund the bank returned',
      entries: refundReturnedPosting(refund.payment.eventId, refund.amountCents, refund.feeCents),
    });
    const current = await this.engine.currentPayment(tx, refund.payment.participationId);
    if (current?.id === refund.paymentId) {
      await tx.participation.update({
        where: { id: refund.payment.participationId },
        data: { paymentState: 'refund_pending' },
      });
    }
    this.logger.error(
      { refundId: refund.id, paymentId: refund.paymentId, amountCents: refund.amountCents },
      'payment_refund_returned',
    );
    // They were told "Refunded": that is no longer true.
    await this.engine.notice(tx, refund.payment.participationId, 'refund_returned', {
      refundId: refund.id,
    });
  }
}
