import { parseArgs } from 'node:util';
import type { PrismaClient } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { type Ledger, refundSettledPosting, type SettledBy } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
import { recordRefundedState, settledKey } from './refunds.js';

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
 * Marks a failed refund as settled outside the app (payments.md, "A refund can
 * fail after it succeeded"): the attendee has their money, by hand, so it is no
 * longer held back from the host's payout. Only records what already happened;
 * no money moves here. The refund's status, the ledger posting and the audit
 * row commit together, under the locks payouts and refunds take (the host, then
 * the event, then the refund).
 *
 * What the host is then due goes out with the next payout run: this event's own
 * final payout if it made no transfer yet (it is booked again when it already
 * ran), otherwise the host's next final payout (`Payouts.carried`).
 */
export async function settleRefundOutside(
  prisma: Pick<PrismaClient, '$transaction'>,
  ledger: Ledger,
  { refundId, paidBy, reason }: SettleRefundInput,
) {
  if (!reason.trim()) throw new SettleRefundError('A reason is required');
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
    if (refund.status !== 'failed') {
      throw new SettleRefundError(
        `Only a failed refund can be settled; this one is ${refund.status}`,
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
