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
  type Refunds,
  settledKey,
} from './refunds.js';

export interface SettleRefundInput {
  refundId: string;
  /** Who gave the attendee their money. */
  paidBy: SettledBy;
  reason: string;
}

export const SETTLE_REFUND_USAGE =
  'Usage: settle-refund <refund id> --check-only\n' +
  '       settle-refund <refund id> --paid-by <outpost|host> --reason "<how it was settled>"';

/** The CLI's arguments, or null when they are not complete. */
export function parseSettleRefundArgs(
  argv: string[],
): SettleRefundInput | { refundId: string; checkOnly: true } | null {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'paid-by': { type: 'string' },
        reason: { type: 'string' },
        'check-only': { type: 'boolean' },
      },
    });
    const [refundId, ...rest] = positionals;
    const paidBy = values['paid-by'];
    const reason = values.reason?.trim();
    if (!refundId || rest.length || !/^[0-9a-f-]{36}$/i.test(refundId)) return null;
    if (values['check-only']) {
      return paidBy || reason ? null : { refundId, checkOnly: true };
    }
    if ((paidBy !== 'outpost' && paidBy !== 'host') || !reason) return null;
    return { refundId, paidBy, reason };
  } catch {
    return null;
  }
}

/** Why a refund was not settled, in words for the operator. */
export class SettleRefundError extends Error {}

/** Only for a pending refund: the provider to ask, and where its answer goes. */
export interface PendingLookup {
  provider: Pick<PaymentProvider, 'findRefund'>;
  refunds: Pick<Refunds, 'apply'>;
}

/** The provider had the refund; its answer was recorded instead. */
export interface FoundOutcome {
  outcome: 'found';
  eventId: string;
  status: string;
  providerRefundId: string;
  message: string;
}

export type SettleRefundOutcome =
  { outcome: 'settled'; eventId: string; amountCents: number } | FoundOutcome;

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
 * (`findRefund`). If it has the refund, its answer is recorded the way a
 * webhook's is (`Refunds.apply`: the same locks, the ledger and the attendee's
 * notice once only) and nothing is settled in that run: a refund the provider
 * calls failed is then `failed`, and a later run may settle it by hand. Once
 * settled the row is `succeeded`, so nothing in the app sends it again; a
 * record the provider shows later anyway (a list that lagged, UNVERIFIED) is
 * logged as `payment_refund_succeeded_after_failure` for a person
 * (`Refunds.lateSuccess`).
 *
 * What the host is then due goes out with the next payout run: this event's own
 * final payout if it made no transfer yet (it is booked again when it already
 * ran), otherwise the host's next final payout (`Payouts.carried`).
 */
export async function settleRefundOutside(
  prisma: Pick<PrismaClient, '$transaction' | 'refund' | 'scheduledJob' | 'outboxMessage'>,
  ledger: Ledger,
  { refundId, paidBy, reason }: SettleRefundInput,
  pending: PendingLookup | null = null,
): Promise<SettleRefundOutcome> {
  if (!reason.trim()) throw new SettleRefundError('A reason is required');
  const before = await readRefund(prisma, refundId);
  if (before?.status === 'pending') {
    const found = await askProvider(prisma, before, pending);
    if (found) return found;
  }
  const settled = await prisma.$transaction(async (tx) => {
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
  return { outcome: 'settled', ...settled };
}

const readRefund = (prisma: Pick<PrismaClient, 'refund'>, refundId: string) =>
  prisma.refund.findUnique({
    where: { id: refundId },
    include: { payment: { select: { providerPaymentIntentId: true, eventId: true } } },
  });

/**
 * A pending refund: refuses while the app may still send it, then asks the
 * provider. Found, its answer is recorded the way a webhook's is and returned;
 * null when the provider has no record of it.
 */
async function askProvider(
  prisma: Pick<PrismaClient, 'refund' | 'scheduledJob' | 'outboxMessage'>,
  before: NonNullable<Awaited<ReturnType<typeof readRefund>>>,
  pending: PendingLookup | null,
): Promise<FoundOutcome | null> {
  const why = await pendingNotGivenUp(prisma, before);
  if (why) throw new SettleRefundError(`${why}. Nothing was settled.`);
  if (!pending) {
    throw new SettleRefundError(
      'A pending refund is only settled after the payment provider is asked. Nothing was settled.',
    );
  }
  const intent = before.payment.providerPaymentIntentId;
  const found = intent ? await pending.provider.findRefund(intent, before.id) : null;
  if (!found) return null;
  // The call landed and only its answer was lost: the answer takes the
  // webhook's path, with its locks and its once-only ledger and notices.
  // Nothing is settled by hand in the same run.
  await pending.refunds.apply(before.id, found);
  const now = await prisma.refund.findUniqueOrThrow({ where: { id: before.id } });
  return {
    outcome: 'found',
    eventId: before.payment.eventId,
    status: now.status,
    providerRefundId: found.id,
    message: foundMessage(found.id, now.status),
  };
}

/**
 * The check without the record (`--check-only`), run BEFORE anyone pays the
 * attendee by hand: the same refusals and the same provider lookup as
 * `settleRefundOutside`, a found answer recorded the same way, but nothing is
 * ever settled. `clear` means paying by hand is safe now; record it afterwards
 * with a normal run, which checks again.
 */
export async function checkRefundOutside(
  prisma: Pick<PrismaClient, 'refund' | 'scheduledJob' | 'outboxMessage'>,
  refundId: string,
  pending: PendingLookup | null = null,
): Promise<FoundOutcome | { outcome: 'clear'; eventId: string; message: string }> {
  const before = await readRefund(prisma, refundId);
  if (!before) throw new SettleRefundError('No such refund');
  if (before.status === 'pending') {
    const found = await askProvider(prisma, before, pending);
    if (found) return found;
  } else if (before.status !== 'failed') {
    throw new SettleRefundError(
      `Only a failed refund, or a pending one the app gave up on, can be settled; this one is ${before.status}`,
    );
  }
  return {
    outcome: 'clear',
    eventId: before.payment.eventId,
    message:
      before.status === 'pending'
        ? 'The provider has no record of this refund, and the app no longer sends it. Pay the attendee by hand now, then record it: run this again with --paid-by and --reason, without --check-only. Nothing was settled.'
        : 'This refund failed at the provider. Pay the attendee by hand now, then record it: run this again with --paid-by and --reason, without --check-only. Nothing was settled.',
  };
}

/** What staff are told when the provider had the refund after all. */
function foundMessage(providerRefundId: string, status: string): string {
  if (status === 'succeeded') {
    return (
      `The provider refunded this (${providerRefundId}). It is now recorded as refunded, ` +
      'and the attendee is told. Nothing was settled by hand. If you already paid them ' +
      'yourself, get that back.'
    );
  }
  if (status === 'failed') {
    return (
      `The provider says this refund failed (${providerRefundId}). It is now recorded as failed, ` +
      'and the attendee is told it did not go through. Nothing was settled in this run: once ' +
      'the attendee has their money another way, run this command again.'
    );
  }
  return (
    `The provider has this refund (${providerRefundId}) and has not finished it. Its answer is ` +
    'recorded when it comes, and the attendee is told then. Nothing was settled.'
  );
}
