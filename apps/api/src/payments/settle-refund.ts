import { parseArgs } from 'node:util';
import type { PrismaClient } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { Tx } from '../prisma/prisma.service.js';
import { type Ledger, refundSettledPosting, type SettledBy } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
import type { PaymentProvider } from './provider/types.js';
import {
  recordRefundedState,
  REFUND_RETRY_END_MS,
  REFUND_RETRY_MS,
  settledKey,
} from './refunds.js';

export interface SettleRefundInput {
  refundId: string;
  /** Who gave the attendee their money. */
  paidBy: SettledBy;
  reason: string;
}

export const SETTLE_REFUND_USAGE =
  'Usage: settle-refund <refund id> --paid-by <outpost|host> --reason "<how it was settled>"';

/** The CLI's arguments, or null when they are not complete. */
export function parseSettleRefundArgs(argv: string[]): SettleRefundInput | null {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { 'paid-by': { type: 'string' }, reason: { type: 'string' } },
    });
    const [refundId, ...rest] = positionals;
    const paidBy = values['paid-by'];
    const reason = values.reason?.trim();
    if (!refundId || rest.length || !/^[0-9a-f-]{36}$/i.test(refundId)) return null;
    if ((paidBy !== 'outpost' && paidBy !== 'host') || !reason) return null;
    return { refundId, paidBy, reason };
  } catch {
    return null;
  }
}

/** Why a refund was not settled, in words for the operator. */
export class SettleRefundError extends Error {}

/**
 * Why a `pending` refund may not be settled by hand yet, or null when the app
 * has given up on it (`Refunds.retry`, `payment_refund_retry_given_up`): no
 * provider id recorded, nothing still queued, no try booked or running, and
 * the tries ended at least `REFUND_RETRY_MS` ago, so no call can still be on
 * its way. Read twice: before the provider is asked, and again under the
 * refund's lock.
 */
export async function pendingNotGivenUp(
  tx: Pick<Tx, 'scheduledJob' | 'outboxMessage'>,
  refund: { id: string; providerRefundId: string | null; updatedAt: Date },
  now = new Date(),
): Promise<string | null> {
  if (refund.providerRefundId) {
    return `The provider has this refund (${refund.providerRefundId}); its answer is recorded when it comes`;
  }
  const queued = await tx.outboxMessage.count({
    where: { messageType: 'payments.refund', aggregateId: refund.id, publishedAt: null },
  });
  if (queued) return 'This refund is still queued to be sent';
  const job = await tx.scheduledJob.findUnique({
    where: { scheduleName: `pay_refund_retry-${refund.id}` },
  });
  if (job?.status === 'scheduled') return 'This refund is still being tried';
  if (job?.status === 'done' && now.getTime() - job.updatedAt.getTime() < REFUND_RETRY_MS) {
    return 'A try of this refund may still be running';
  }
  const since = (job?.payload as { retrySince?: string } | null)?.retrySince;
  const from = since ? new Date(since) : refund.updatedAt;
  if (now.getTime() - from.getTime() < REFUND_RETRY_END_MS + REFUND_RETRY_MS) {
    return 'This refund is still within its tries';
  }
  return null;
}

/**
 * Marks a refund as settled outside the app (payments.md, "A refund can fail
 * after it succeeded"): the attendee has their money, by hand, so it is no
 * longer held back from the host's payout. Only records what already happened;
 * no money moves here. The refund's status, the ledger posting and the audit
 * row commit together, under the locks payouts and refunds take (the host, then
 * the event, then the refund).
 *
 * The refund is either `failed`, or `pending` and given up on after an outage
 * (`pendingNotGivenUp`). A pending one may have reached the provider with its
 * answer lost, so the provider is asked first, outside the transaction
 * (`findRefund`): if it has the refund, nothing is settled. Once settled the
 * row is `succeeded`, so nothing in the app sends it again; a record the
 * provider shows later anyway (a list that lagged, UNVERIFIED) is logged as
 * `payment_refund_succeeded_after_failure` for a person (`Refunds.lateSuccess`).
 *
 * What the host is then due goes out with the next payout run: this event's own
 * final payout if it made no transfer yet (it is booked again when it already
 * ran), otherwise the host's next final payout (`Payouts.carried`).
 */
export async function settleRefundOutside(
  prisma: Pick<PrismaClient, '$transaction' | 'refund' | 'scheduledJob' | 'outboxMessage'>,
  ledger: Ledger,
  { refundId, paidBy, reason }: SettleRefundInput,
  provider: Pick<PaymentProvider, 'findRefund'> | null = null,
) {
  if (!reason.trim()) throw new SettleRefundError('A reason is required');
  const before = await prisma.refund.findUnique({
    where: { id: refundId },
    include: { payment: { select: { providerPaymentIntentId: true } } },
  });
  if (before?.status === 'pending') {
    const why = await pendingNotGivenUp(prisma, before);
    if (why) throw new SettleRefundError(`${why}. Nothing was settled.`);
    if (!provider) {
      throw new SettleRefundError(
        'A pending refund is only settled after the payment provider is asked. Nothing was settled.',
      );
    }
    const intent = before.payment.providerPaymentIntentId;
    const found = intent ? await provider.findRefund(intent, refundId) : null;
    if (found) {
      throw new SettleRefundError(
        `The provider has this refund (${found.id}, ${found.status}), so the attendee may have the money already. Nothing was settled.`,
      );
    }
  }
  return prisma.$transaction(async (tx) => {
    const ref = await tx.refund.findUnique({
      where: { id: refundId },
      select: { payment: { select: { eventId: true, event: { select: { hostUserId: true } } } } },
    });
    if (!ref) throw new SettleRefundError('No such refund');
    const { eventId, event: owner } = ref.payment;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payouts:${owner.hostUserId}`}, 0))`;
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM refunds WHERE id = ${refundId}::uuid FOR UPDATE`;
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { payment: true },
    });
    if (await tx.ledgerTransaction.count({ where: { idempotencyKey: settledKey(refundId) } })) {
      throw new SettleRefundError('This refund was settled already');
    }
    if (refund.status === 'pending') {
      // Asked about above; still the same now, under the refund's lock.
      const why =
        before?.status === 'pending' ? await pendingNotGivenUp(tx, refund) : 'It was not checked';
      if (why) throw new SettleRefundError(`${why}. Nothing was settled.`);
    } else if (refund.status !== 'failed') {
      throw new SettleRefundError(
        `Only a failed refund, or a pending one the app gave up on, can be settled; this one is ${refund.status}`,
      );
    }

    await ledger.post(tx, {
      kind: 'adjustment',
      eventId,
      // No external id: the provider has no line for this, so reconciliation skips it.
      idempotencyKey: settledKey(refundId),
      occurredAt: new Date(),
      memo: `Refund settled outside the app, paid by ${paidBy}`,
      entries: refundSettledPosting(eventId, refund.amountCents, refund.feeCents, paidBy),
    });
    await tx.refund.update({ where: { id: refundId }, data: { status: 'succeeded' } });
    await recordRefundedState(tx, refund.payment);
    await tx.auditLogEntry.create({
      data: {
        action: 'payments.refund_settled',
        subjectType: 'refund',
        subjectId: refundId,
        metadata: { via: 'cli', paidBy, reason, eventId, amountCents: refund.amountCents },
      },
    });

    const event = await tx.event.findUniqueOrThrow({
      where: { id: eventId },
      include: { transfers: { where: { part: 'final' } } },
    });
    if (paidBy === 'host' && event.status === 'paid_out' && !event.transfers.length) {
      // Its final payout ran and had nothing to send. Now it does.
      await tx.event.update({ where: { id: eventId }, data: { status: 'completed' } });
      await new PaymentJobs(new OutboxService()).schedule(
        tx,
        'pay_payout_final',
        eventId,
        new Date(),
        { eventId },
      );
    }
    return { eventId, amountCents: refund.amountCents };
  });
}
