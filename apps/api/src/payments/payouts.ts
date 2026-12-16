import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import {
  Prisma,
  type PaymentAccount,
  type Transfer,
  type TransferPart,
  type TransferStatus,
  type User,
} from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { ACCOUNTS, Ledger, nettingPosting, recoveryPosting, transferPosting } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type ConnectedAccount,
  type PaymentProvider,
  type TransferResult,
} from './provider/types.js';
import { addBusinessDays } from './timeline.js';

const DAY_MS = 86_400_000;

/** The event statuses in which the host is still owed the event's money. */
const PAYABLE = ['confirmed', 'completed'];

/**
 * The key for the next try of a transfer the provider refused:
 * `transfer:<event>:final`, then `...:final:2`, `...:final:3`. A refusal is
 * stored against its key and replayed (UNVERIFIED for Stripe), and no transfer
 * was made under it, so the next try must use a new one.
 */
export function nextTransferKey(eventId: string, part: TransferPart, key: string): string {
  const base = `transfer:${eventId}:${part}`;
  const attempt = key === base ? 1 : Number(key.slice(base.length + 1));
  return `${base}:${attempt + 1}`;
}

export interface PayoutAccountView {
  status: 'none' | 'onboarding' | 'restricted' | 'active';
  detailsSubmitted: boolean;
  payoutsEnabled: boolean;
  /** What the provider still needs (empty when payouts work). */
  requirementsDue: string[];
  /** Gets an early payout on confirmed events (ADR 0014). */
  trusted: boolean;
  completedPaidEvents: number;
  early: { shareBps: number; capCents: number; minEvents: number };
}

const transferGroup = (eventId: string) => `event_${eventId}`;

/** See `Payouts.refundsOwed`. An expression, so it can be read in one statement with a balance. */
function refundsOwedSql(eventId: Prisma.Sql) {
  return Prisma.sql`(
      SELECT COALESCE(SUM(LEAST(x.open, GREATEST(x.host_part - x.done, 0))), 0)::bigint
      FROM (
        SELECT p.amount_cents - p.service_fee_cents AS host_part,
          COALESCE(SUM(r.amount_cents - r.fee_cents)
            FILTER (WHERE r.status IN ('pending', 'awaiting_refill', 'failed')), 0) AS open,
          COALESCE(SUM(r.amount_cents - r.fee_cents)
            FILTER (WHERE r.status = 'succeeded'), 0) AS done
        FROM payments p JOIN refunds r ON r.payment_id = p.id
        WHERE p.event_id = ${eventId}
        GROUP BY p.id) x)`;
}

/** Rows still on their way out: `send` may finish them. */
const IN_FLIGHT: TransferStatus[] = ['pending', 'sending'];

/**
 * How long a call to the provider can take, with the SDK's retries, before its
 * row may be treated as stuck: a `sending` transfer the provider has no record
 * of after this long never reached it (ADR 0048).
 */
export const TRANSFER_STALE_MS = 15 * 60_000;

/**
 * A `sending` row dropped because the provider had no record of it is asked
 * about once more this long after (`failed_unseen_at`, ADR 0048): a list that
 * lagged past the grace period has caught up by then.
 */
export const UNSEEN_RECHECK_MS = DAY_MS;

/**
 * A final payout that finds the early transfer still in flight waits for the
 * sweeper to settle it (within about `TRANSFER_STALE_MS` plus one hourly
 * sweep), trying again every `FINAL_WAIT_MS`, at most `FINAL_WAITS` times.
 * Past that, the early row is stuck for a reason the sweeper cannot fix (the
 * provider keeps failing): `payout_final_blocked`. When the sweeper settles the
 * row later, it books the final job again (`bookStrandedFinal`).
 */
const FINAL_WAIT_MS = 3_600_000;
export const FINAL_WAITS = 24;

/** How often `syncAccount` reads the account again when another sync wrote in between. */
const SYNC_TRIES = 5;

/** What the host's payout history shows: the outcome-unknown states read as the one before. */
export function publicStatus(s: TransferStatus): 'pending' | 'paid' | 'failed' | 'reversed' {
  if (s === 'sending') return 'pending';
  if (s === 'reversing') return 'paid';
  return s;
}

export function accountStatus(a: ConnectedAccount): PaymentAccount['status'] {
  if (a.payoutsEnabled) return 'active';
  return a.detailsSubmitted ? 'restricted' : 'onboarding';
}

/** ADR 0014's early part: a share of what the host is owed, capped. */
export function earlyAmount(owedCents: number, shareBps: number, capCents: number): number {
  if (owedCents <= 0) return 0;
  return Math.min(Math.floor((owedCents * shareBps) / 10_000), capCents);
}

/**
 * Host payouts through Stripe Connect (payments.md, "Money movement"; ADR 0014;
 * ADR 0033). Charges stay on the platform; Transfers move the host's share to
 * their connected account:
 * - an early part for trusted hosts once a confirmed event's funds are
 *   available, a share of what they are owed, capped;
 * - the rest after the event plus the dispute buffer, less any debt from
 *   another event (netting).
 * If the host cancels after an early payout, the transfer is reversed.
 *
 * Transfers are two-phase like payments: the row (with its amount and
 * idempotency key) is written first, then the provider is called, then the
 * result is recorded, so a retry after a crash replays the same transfer.
 *
 * Three rules keep that safe (review of 2026-12-11):
 * - Money goes out only for an event that still stands. A transfer written
 *   but not yet sent when the host cancels is looked up at the provider: one
 *   that went out is recorded and taken back, one that did not is dropped.
 * - A transfer the provider answered for is always recorded, whatever happened
 *   to the event in between, and taken back if the event was cancelled.
 * - A refused final part is tried again the next day under a new key; the
 *   host's money is not left behind a `failed` row.
 */
@Injectable()
export class Payouts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly ledger: Ledger,
    private readonly jobs: PaymentJobs,
    private readonly logger: PinoLogger,
    @Inject(ENV) private readonly env: Env,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {
    logger.setContext(Payouts.name);
  }

  private requireProvider() {
    if (!this.provider) throw new ConflictException({ code: 'payments_off' });
    return this.provider;
  }

  // -------------------------------------------------------------------------
  // The payout account (screen 9.6)
  // -------------------------------------------------------------------------

  /** Completed paid events, and whether the host cancelled one after it confirmed. */
  private async record(tx: Tx | PrismaService, userId: string) {
    const [completed, cancelledAfterConfirm] = await Promise.all([
      tx.event.count({
        where: {
          hostUserId: userId,
          allInPriceCents: { gt: 0 },
          status: { in: ['completed', 'paid_out'] },
        },
      }),
      tx.event.count({
        where: {
          hostUserId: userId,
          allInPriceCents: { gt: 0 },
          status: 'cancelled_by_host',
          confirmedAt: { not: null },
        },
      }),
    ]);
    return { completed, cancelledAfterConfirm };
  }

  /** ADR 0014: identity verified (payouts enabled), and a clean record, or marked by hand. */
  async isTrusted(tx: Tx | PrismaService, account: PaymentAccount | null) {
    if (!account || account.status !== 'active' || !account.payoutsEnabled) return false;
    if (account.trustedOverride) return true;
    const r = await this.record(tx, account.userId);
    return r.cancelledAfterConfirm === 0 && r.completed >= this.env.PAYOUT_EARLY_MIN_EVENTS;
  }

  async view(user: User): Promise<PayoutAccountView> {
    const account = await this.prisma.paymentAccount.findUnique({ where: { userId: user.id } });
    const r = await this.record(this.prisma, user.id);
    let requirementsDue: string[] = [];
    if (account && this.provider && !account.payoutsEnabled) {
      requirementsDue = (await this.provider.retrieveConnectedAccount(account.providerAccountId))
        .requirementsDue;
    }
    return {
      status: account?.status ?? 'none',
      detailsSubmitted: account?.detailsSubmitted ?? false,
      payoutsEnabled: account?.payoutsEnabled ?? false,
      requirementsDue,
      trusted: await this.isTrusted(this.prisma, account),
      completedPaidEvents: r.completed,
      early: {
        shareBps: this.env.PAYOUT_EARLY_SHARE_BPS,
        capCents: this.env.PAYOUT_EARLY_CAP_CENTS,
        minEvents: this.env.PAYOUT_EARLY_MIN_EVENTS,
      },
    };
  }

  /** Creates the connected account on first use and returns a one-time onboarding link. */
  async onboarding(user: User): Promise<{ url: string }> {
    const provider = this.requireProvider();
    let account = await this.prisma.paymentAccount.findUnique({ where: { userId: user.id } });
    if (!account) {
      const created = await provider.createConnectedAccount(
        { userId: user.id, email: user.email },
        `account:${user.id}`,
      );
      await this.prisma.paymentAccount.createMany({
        data: [
          {
            userId: user.id,
            provider: provider.name,
            providerAccountId: created.id,
            status: accountStatus(created),
            detailsSubmitted: created.detailsSubmitted,
            payoutsEnabled: created.payoutsEnabled,
          },
        ],
        skipDuplicates: true,
      });
      account = await this.prisma.paymentAccount.findUniqueOrThrow({ where: { userId: user.id } });
    }
    const base = this.env.APP_URL.replace(/\/$/, '');
    const url = await provider.createOnboardingLink(
      account.providerAccountId,
      `${base}/you/settings/payouts?return=1`,
      `${base}/you/settings/payouts?refresh=1`,
    );
    return { url };
  }

  /** Back from onboarding: read the account again rather than wait for the webhook. */
  async refresh(user: User) {
    const account = await this.prisma.paymentAccount.findUnique({ where: { userId: user.id } });
    if (account && this.provider) await this.syncAccount(account.providerAccountId);
    return this.view(user);
  }

  /**
   * Records what the provider says about a payout account now: on
   * `account.updated`, a refresh, or before a final payout waits for it. Two of
   * these can run at once, and the one that read first may write last, so the
   * answer is written only over the row it was read against (`updatedAt`);
   * otherwise the provider is asked again. The last try writes regardless.
   */
  async syncAccount(providerAccountId: string) {
    const provider = this.requireProvider();
    for (let triesLeft = SYNC_TRIES - 1; ; triesLeft--) {
      const row = await this.prisma.paymentAccount.findUnique({ where: { providerAccountId } });
      if (!row) return; // Not ours (another integration on the account).
      const a = await provider.retrieveConnectedAccount(providerAccountId);
      const { count } = await this.prisma.paymentAccount.updateMany({
        where: { id: row.id, ...(triesLeft > 0 && { updatedAt: row.updatedAt }) },
        data: {
          status: accountStatus(a),
          detailsSubmitted: a.detailsSubmitted,
          payoutsEnabled: a.payoutsEnabled,
        },
      });
      if (count || triesLeft <= 0) return;
    }
  }

  /**
   * Screen 9.6: payout history, newest first, at most 100. With `eventId`, only
   * that event's payouts (the manage screen): every one of them, as an event has
   * only a few. Always the viewer's own account, so a co-host or anyone else
   * gets an empty list, never the host's money.
   */
  async history(user: User, eventId?: string) {
    const rows = await this.prisma.transfer.findMany({
      where: { paymentAccount: { userId: user.id }, ...(eventId && { eventId }) },
      include: { event: { select: { id: true, title: true, slug: true, startsAt: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((t) => ({
      id: t.id,
      event: t.event,
      part: t.part,
      amountCents: t.amountCents,
      reversedCents: t.reversedCents,
      currency: t.currency,
      status: publicStatus(t.status),
      createdAt: t.createdAt,
    }));
  }

  // -------------------------------------------------------------------------
  // Scheduling (the go/no-go handler calls this when an event confirms)
  // -------------------------------------------------------------------------

  async afterConfirmed(tx: Tx, eventId: string) {
    const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
    const account = await tx.paymentAccount.findUnique({ where: { userId: event.hostUserId } });
    const now = new Date();
    if (await this.isTrusted(tx, account)) {
      // Captured funds become available for transfer after a few business days
      // (payments.md, "Settlement"; the exact delay is UNVERIFIED).
      const available = addBusinessDays(now, this.env.PAYOUT_FUNDS_DELAY_BUSINESS_DAYS);
      await this.jobs.schedule(tx, 'pay_payout_early', eventId, available, { eventId });
    }
    const final = new Date(event.endsAt.getTime() + this.env.PAYOUT_DISPUTE_BUFFER_DAYS * DAY_MS);
    await this.jobs.schedule(tx, 'pay_payout_final', eventId, final, { eventId });
  }

  /**
   * The host cancelled: no payouts, and an early one already made is taken
   * back. One still `pending` or `sending` goes the same way and `recover`
   * settles it (ADR 0048).
   */
  async onHostCancelled(tx: Tx, eventId: string) {
    await this.jobs.cancel(tx, 'pay_payout_early', eventId);
    await this.jobs.cancel(tx, 'pay_payout_final', eventId);
    const open = await tx.transfer.findMany({
      where: { eventId, status: { in: ['pending', 'sending', 'paid'] } },
    });
    for (const t of open) {
      await this.outbox.add(
        tx,
        'payments.recover_transfer',
        { type: 'transfer', id: t.id },
        { transferId: t.id },
      );
    }
  }

  // -------------------------------------------------------------------------
  // Worker: the two payout parts
  // -------------------------------------------------------------------------

  private async owed(tx: Tx, eventId: string) {
    const sum = await tx.ledgerEntry.aggregate({
      where: { account: ACCOUNTS.hostPayable(eventId) },
      _sum: { amountCents: true },
    });
    return -(sum._sum.amountCents ?? 0);
  }

  /**
   * The host's part of refunds attendees are owed but do not have: on their way
   * (`pending`), waiting for a refill, or refused or returned (`failed`, which a
   * person follows up). None of these is in the ledger, so the event's
   * `host_payable` balance still counts the money as the host's. Never more than
   * is left of a payment. The caller holds the event's lock, like every refund.
   */
  private async refundsOwed(tx: Tx, eventId: string) {
    const [row] = await tx.$queryRaw<{ owed: bigint }[]>`
      SELECT ${refundsOwedSql(Prisma.sql`${eventId}::uuid`)} AS owed`;
    return Number(row?.owed ?? 0);
  }

  /**
   * What the host is still due on events that were closed before a refund on
   * them was settled by hand (`settleRefundOutside`), moved onto this payout. An
   * event has one final transfer, so money its payout held back goes out with
   * the host's next one. Only events with such a settlement are looked at, and
   * none with a transfer or reversal on its way. The balance and the refunds
   * still owed are read in one statement, so a refund recorded in between is in
   * both or in neither. The caller holds the host's lock.
   */
  private async carried(tx: Tx, hostUserId: string, eventId: string) {
    const due = await tx.$queryRaw<{ event_id: string; due: bigint }[]>`
      SELECT d.event_id, d.due FROM (
        SELECT e.id AS event_id,
          - COALESCE((SELECT SUM(le.amount_cents) FROM ledger_entries le
                      WHERE le.account = 'host_payable:' || e.id::text), 0)
          - ${refundsOwedSql(Prisma.sql`e.id`)} AS due
        FROM events e
        WHERE e.host_user_id = ${hostUserId}::uuid AND e.id <> ${eventId}::uuid
          AND e.status IN ('paid_out', 'cancelled_by_host')
          AND EXISTS (SELECT 1 FROM ledger_transactions t
                      WHERE t.event_id = e.id AND t.idempotency_key LIKE 'refund_settled:%')
          AND NOT EXISTS (SELECT 1 FROM transfers t
                          WHERE t.event_id = e.id AND t.status IN ('pending', 'sending', 'reversing'))
        ) d
      WHERE d.due > 0
      ORDER BY d.event_id`;
    let carried = 0;
    for (const d of due) {
      const amount = Number(d.due);
      const posted = await this.ledger.post(tx, {
        kind: 'adjustment',
        eventId,
        idempotencyKey: `carried:${d.event_id}:${eventId}`,
        memo: `Still due to the host from event ${d.event_id}, paid with this payout`,
        occurredAt: new Date(),
        // Netting the other way round: the host's credit moves, not a debt.
        entries: nettingPosting(d.event_id, eventId, -amount),
      });
      // Already posted on an earlier run: that amount is in this event's balance.
      if (posted) carried += amount;
    }
    return carried;
  }

  /** Early part (trusted hosts): a share of what's owed, capped, once funds are available. */
  async early(eventId: string) {
    const transferId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const existing = await tx.transfer.findUnique({
        where: { eventId_part: { eventId, part: 'early' } },
      });
      // A `sending` row is the job's own earlier try: `send` asks the provider about it.
      if (existing) return IN_FLIGHT.includes(existing.status) ? existing.id : null;
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (event.status !== 'confirmed') return null;
      const account = await tx.paymentAccount.findUnique({ where: { userId: event.hostUserId } });
      if (!account || !(await this.isTrusted(tx, account))) return null;
      const amount = earlyAmount(
        (await this.owed(tx, eventId)) - (await this.refundsOwed(tx, eventId)),
        this.env.PAYOUT_EARLY_SHARE_BPS,
        this.env.PAYOUT_EARLY_CAP_CENTS,
      );
      if (amount <= 0) return null;
      return (await this.newTransfer(tx, eventId, account.id, 'early', amount, event.currency)).id;
    });
    if (transferId) await this.send(transferId);
  }

  /**
   * Final part, after the event and the dispute buffer: what's still owed,
   * less any debt the host has from another event, then the event is paid out.
   */
  async final(eventId: string, opts: { earlyWaits?: number; withheldCents?: number } = {}) {
    await this.checkClosedAccount(eventId);
    const transferId = await this.prisma.$transaction(async (tx) => {
      // One final payout at a time per host, so two of their events cannot both
      // net the same debt. Lock order: the host, then the event.
      const { hostUserId } = await tx.event.findUniqueOrThrow({
        where: { id: eventId },
        select: { hostUserId: true },
      });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payouts:${hostUserId}`}, 0))`;
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const existing = await tx.transfer.findUnique({
        where: { eventId_part: { eventId, part: 'final' } },
      });
      // A refused one (`failed`) is worked out again below and sent under a new key.
      if (existing && existing.status !== 'failed') {
        return IN_FLIGHT.includes(existing.status) ? existing.id : null;
      }
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (!PAYABLE.includes(event.status)) return null;
      // The early transfer, if one is still in flight, must land first. Not
      // thrown: the queue's retries would end in the dead-letter queue long
      // before the sweeper settles the early row, and nothing would book this
      // job again (review of #51). Booked again instead, a bounded number of times.
      const early = await tx.transfer.findUnique({
        where: { eventId_part: { eventId, part: 'early' } },
      });
      if (early && IN_FLIGHT.includes(early.status)) {
        const waits = opts.earlyWaits ?? 0;
        const context = { eventId, transferId: early.id, status: early.status, waits };
        if (waits >= FINAL_WAITS) {
          this.logger.error(context, 'payout_final_blocked');
          return null;
        }
        this.logger.warn(context, 'Final payout waiting for the early transfer');
        await this.jobs.schedule(
          tx,
          'pay_payout_final',
          eventId,
          new Date(Date.now() + FINAL_WAIT_MS),
          { eventId, payload: { earlyWaits: waits + 1 } },
        );
        return null;
      }

      let owed = await this.owed(tx, eventId);
      const withheld = await this.refundsOwed(tx, eventId);
      if (withheld > 0) {
        // Attendees' money, not the host's. It stays on the event's ledger
        // account until the refund goes through or a person settles it. Logged
        // at error level (the alarm fires on any single line) the first time and
        // whenever the amount changes; a daily retry (below) with the same
        // amount logs a warning, so it does not raise the alarm every day.
        const context = { eventId, withheldCents: withheld };
        if (opts.withheldCents === withheld)
          this.logger.warn(context, 'payout_withheld_for_refunds');
        else this.logger.error(context, 'payout_withheld_for_refunds');
        owed -= withheld;
      }
      owed += await this.carried(tx, event.hostUserId, eventId);
      owed -= await this.net(tx, event.hostUserId, eventId, owed);
      const account = await tx.paymentAccount.findUnique({ where: { userId: event.hostUserId } });
      if (owed <= 0) {
        await tx.event.update({ where: { id: eventId }, data: { status: 'paid_out' } });
        return null;
      }
      if (!account?.payoutsEnabled) {
        // The host's account can't take payouts now (a new requirement): try again tomorrow.
        this.logger.warn({ eventId }, 'Final payout waiting for the payout account');
        await this.jobs.schedule(tx, 'pay_payout_final', eventId, new Date(Date.now() + DAY_MS), {
          eventId,
          payload: { withheldCents: withheld },
        });
        return null;
      }
      if (existing) {
        const retry = await tx.transfer.update({
          where: { id: existing.id },
          data: {
            status: 'pending',
            amountCents: owed,
            paymentAccountId: account.id,
            idempotencyKey: nextTransferKey(eventId, 'final', existing.idempotencyKey),
          },
        });
        return retry.id;
      }
      return (await this.newTransfer(tx, eventId, account.id, 'final', owed, event.currency)).id;
    });
    if (transferId) await this.send(transferId);
  }

  /**
   * An account our row says can't take payouts is read again before the final
   * payout waits another day for it: the event that opened it may have been lost.
   * A provider that doesn't answer is no reason to stop; the payout then waits.
   */
  private async checkClosedAccount(eventId: string) {
    const account = await this.prisma.paymentAccount.findFirst({
      where: { payoutsEnabled: false, user: { hostedEvents: { some: { id: eventId } } } },
    });
    if (!account || !this.provider) return;
    try {
      await this.syncAccount(account.providerAccountId);
    } catch (error) {
      this.logger.warn({ err: error, eventId }, 'Payout account could not be read');
    }
  }

  /**
   * Moves the host's debts on other events onto this one, up to what this one
   * owes them. The caller holds the host's lock. A debt a reversal has already
   * been asked to take back (`reversing`) is not netted: it would be recovered
   * twice if that reversal went through (ADR 0048).
   */
  private async net(tx: Tx, hostUserId: string, eventId: string, owedCents: number) {
    if (owedCents <= 0) return 0;
    const debts = await tx.$queryRaw<{ event_id: string; debt: bigint }[]>`
      SELECT d.event_id, d.debt FROM (
        SELECT e.id AS event_id,
          SUM(le.amount_cents) - COALESCE((
            SELECT SUM(t.reversal_cents) FROM transfers t
            WHERE t.event_id = e.id AND t.status = 'reversing'), 0) AS debt
        FROM events e JOIN ledger_entries le ON le.account = 'host_payable:' || e.id::text
        WHERE e.host_user_id = ${hostUserId}::uuid AND e.id <> ${eventId}::uuid
        GROUP BY e.id) d
      WHERE d.debt > 0
      ORDER BY d.event_id`;
    let netted = 0;
    for (const d of debts) {
      const amount = Math.min(Number(d.debt), owedCents - netted);
      if (amount <= 0) break;
      const posted = await this.ledger.post(tx, {
        kind: 'adjustment',
        eventId,
        idempotencyKey: `netting:${d.event_id}:${eventId}`,
        memo: `Host debt from event ${d.event_id} netted against this payout`,
        occurredAt: new Date(),
        entries: nettingPosting(d.event_id, eventId, amount),
      });
      // Already posted on an earlier run: that amount is in `owedCents` already.
      if (posted) netted += amount;
    }
    return netted;
  }

  private newTransfer(
    tx: Tx,
    eventId: string,
    accountId: string,
    part: TransferPart,
    amountCents: number,
    currency: string,
  ) {
    return tx.transfer.create({
      data: {
        eventId,
        paymentAccountId: accountId,
        part,
        amountCents,
        currency,
        idempotencyKey: `transfer:${eventId}:${part}`,
      },
    });
  }

  /**
   * Calls the provider for a transfer row, then records the answer (ADR 0048).
   *
   * The row is first moved from `pending` to `sending` under the event's row
   * lock, after checking the event still stands; the cancel takes the same
   * lock. So a `pending` row on a cancelled event never reached the provider,
   * and a `sending` one may have: its outcome is unknown until the provider is
   * asked. A retry of a `sending` row asks before sending again under the same
   * key. Nothing is sent for an event that no longer stands: `recover` settles
   * the row instead.
   */
  async send(transferId: string) {
    const provider = this.requireProvider();
    const claim = await this.prisma.$transaction(async (tx) => {
      const { eventId } = await tx.transfer.findUniqueOrThrow({
        where: { id: transferId },
        select: { eventId: true },
      });
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const row = await tx.transfer.findUniqueOrThrow({
        where: { id: transferId },
        include: { paymentAccount: true, event: { select: { status: true } } },
      });
      if (!IN_FLIGHT.includes(row.status)) return null;
      if (!PAYABLE.includes(row.event.status)) return { row, go: 'stopped' as const };
      if (row.status === 'sending') return { row, go: 'ask' as const };
      await tx.transfer.update({ where: { id: row.id }, data: { status: 'sending' } });
      return { row, go: 'send' as const };
    });
    if (!claim) return;
    const t = claim.row;
    const stopped = async (eventStatus: string) => {
      this.logger.warn({ transferId, eventId: t.eventId, eventStatus }, 'payout_transfer_not_sent');
      await this.recover(t.id);
    };
    if (claim.go === 'stopped') {
      await stopped(t.event.status);
      return;
    }
    if (claim.go === 'ask') {
      // An earlier try may have gone through and its answer was lost. Asking
      // first also covers a retry after the provider forgot the key.
      const found = await provider.findTransfer(transferGroup(t.eventId), t.id);
      if (found) {
        await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM events WHERE id = ${t.eventId}::uuid FOR UPDATE`;
          await this.recordSent(tx, t.id, found, { recoverIfCancelled: true });
        });
        return;
      }
      // Nothing there: the call below is a new one, so the row is claimed
      // again first, under the same lock and check as the first claim. Its
      // claim time (`updated_at`) is what `settleUnsent` waits out before
      // taking "not found" as final; counted from the first claim, a call
      // retried long after it (a redriven message) could land after the row
      // was dropped (review of #51).
      const again = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${t.eventId}::uuid FOR UPDATE`;
        const row = await tx.transfer.findUniqueOrThrow({
          where: { id: t.id },
          include: { event: { select: { status: true } } },
        });
        // Settled meanwhile (by the cancel's `recover` or the sweeper, which sends it itself).
        if (row.status !== 'sending') return { go: 'done' as const };
        // Changed since it was read: calling with the old key or amount would be wrong.
        // The job's retry reads it again.
        if (row.idempotencyKey !== t.idempotencyKey || row.amountCents !== t.amountCents) {
          throw new Error(`Transfer ${t.id} changed while it was being sent`);
        }
        if (!PAYABLE.includes(row.event.status)) {
          return { go: 'stopped' as const, eventStatus: row.event.status };
        }
        await tx.transfer.update({ where: { id: t.id }, data: { updatedAt: new Date() } });
        return { go: 'send' as const };
      });
      if (again.go === 'done') return;
      if (again.go === 'stopped') {
        await stopped(again.eventStatus);
        return;
      }
    }
    let result: TransferResult;
    try {
      result = await provider.createTransfer(
        {
          destination: t.paymentAccount.providerAccountId,
          amountCents: t.amountCents,
          currency: t.currency,
          transferGroup: transferGroup(t.eventId),
          metadata: { transfer_id: t.id, event_id: t.eventId, part: t.part },
        },
        t.idempotencyKey,
      );
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      this.logger.error(
        { transferId, eventId: t.eventId, part: t.part, code: error.code },
        'payout_transfer_refused',
      );
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${t.eventId}::uuid FOR UPDATE`;
        const { count } = await tx.transfer.updateMany({
          where: { id: t.id, status: 'sending' },
          data: { status: 'failed' },
        });
        if (!count || t.part !== 'final') return;
        // The final part is money the host is owed: try again tomorrow. `final`
        // works the amount out again and sends it under a new key. A refused
        // early part is not retried; the final part then carries all of it.
        const event = await tx.event.findUniqueOrThrow({ where: { id: t.eventId } });
        if (!PAYABLE.includes(event.status)) return;
        await this.jobs.schedule(tx, 'pay_payout_final', t.eventId, new Date(Date.now() + DAY_MS), {
          eventId: t.eventId,
        });
      });
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${t.eventId}::uuid FOR UPDATE`;
      await this.recordSent(tx, t.id, result, { recoverIfCancelled: true });
    });
  }

  /**
   * Records a transfer the provider made. The caller holds the event's row
   * lock. The money has moved, so this is recorded even when the row was
   * dropped in the meantime (the host cancelled while the call was in flight
   * and the lookup did not see it yet), and whatever the event's status is.
   */
  private async recordSent(
    tx: Tx,
    transferId: string,
    result: TransferResult,
    opts: { recoverIfCancelled: boolean },
  ) {
    await tx.$queryRaw`SELECT id FROM transfers WHERE id = ${transferId}::uuid FOR UPDATE`;
    const fresh = await tx.transfer.findUniqueOrThrow({ where: { id: transferId } });
    if (['paid', 'reversing', 'reversed'].includes(fresh.status)) return fresh;
    const paid = await tx.transfer.update({
      where: { id: fresh.id },
      data: { status: 'paid', providerTransferId: result.id },
    });
    await this.ledger.post(tx, {
      kind: fresh.part === 'early' ? 'early_transfer' : 'transfer',
      eventId: fresh.eventId,
      externalId: result.id,
      idempotencyKey: `transfer:${fresh.id}`,
      occurredAt: new Date(),
      entries: transferPosting(fresh.eventId, fresh.amountCents),
    });
    const event = await tx.event.findUniqueOrThrow({ where: { id: fresh.eventId } });
    if (PAYABLE.includes(event.status)) {
      if (fresh.part === 'final') {
        await tx.event.update({ where: { id: event.id }, data: { status: 'paid_out' } });
      }
    } else if (opts.recoverIfCancelled && event.status === 'cancelled_by_host') {
      this.logger.warn(
        { transferId, eventId: event.id },
        'payout_transfer_sent_for_cancelled_event',
      );
      await this.outbox.add(
        tx,
        'payments.recover_transfer',
        { type: 'transfer', id: fresh.id },
        { transferId: fresh.id },
      );
    }
    return paid;
  }

  /**
   * A transfer still in flight on an event that no longer stands (ADR 0048).
   * - `pending`: `send` never claimed it, and it can't now (it claims under the
   *   event's lock after checking the event), so nothing moved: dropped.
   * - `sending`: a call may have reached the provider, so ask. Found: recorded
   *   as paid, and `recover` takes it back. Not found: dropped only once the
   *   claim is older than any call can take (`TRANSFER_STALE_MS`); until then a
   *   call may still be on its way, and the row stays for the sweeper.
   */
  private async settleUnsent(transferId: string, eventId: string): Promise<Transfer> {
    const provider = this.requireProvider();
    const before = await this.prisma.transfer.findUniqueOrThrow({ where: { id: transferId } });
    const found =
      before.status === 'sending'
        ? await provider.findTransfer(transferGroup(eventId), transferId)
        : null;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      if (found) return this.recordSent(tx, transferId, found, { recoverIfCancelled: false });
      const asked = new Date(Date.now() - TRANSFER_STALE_MS);
      const never = await tx.transfer.updateMany({
        where: { id: transferId, status: 'pending' },
        data: { status: 'failed' },
      });
      // Asked above, and claimed long enough ago that no call is still on its
      // way. The provider's list may still have lagged: marked, so the sweeper
      // asks once more a day later (`recheckUnseen`).
      const unseen =
        before.status === 'sending'
          ? await tx.transfer.updateMany({
              where: { id: transferId, status: 'sending', updatedAt: { lt: asked } },
              data: { status: 'failed', failedUnseenAt: new Date() },
            })
          : { count: 0 };
      const count = never.count + unseen.count;
      const row = await tx.transfer.findUniqueOrThrow({ where: { id: transferId } });
      if (!count && row.status === 'sending') {
        this.logger.warn({ transferId, eventId }, 'payout_transfer_outcome_unknown');
      }
      return row;
    });
  }

  /**
   * What the host still owes on a cancelled event, as a reversal may take it:
   * the event's `host_payable` balance, plus the host's part of refunds written
   * but not posted (`refundsOwed`: they post when the provider answers, maybe
   * after this runs, or were refused), less what other reversals in flight already cover. Netting has
   * already moved its share out of the balance. The caller holds the host's lock.
   */
  private async openDebt(tx: Tx, eventId: string, exceptTransferId: string) {
    const [row] = await tx.$queryRaw<{ debt: bigint }[]>`
      SELECT
        COALESCE((SELECT SUM(amount_cents) FROM ledger_entries
                  WHERE account = ${ACCOUNTS.hostPayable(eventId)}), 0)
      - COALESCE((SELECT SUM(reversal_cents) FROM transfers
                  WHERE event_id = ${eventId}::uuid AND status = 'reversing'
                    AND id <> ${exceptTransferId}::uuid), 0) AS debt`;
    return Number(row?.debt ?? 0) + (await this.refundsOwed(tx, eventId));
  }

  private async lockHost(tx: Tx, eventId: string) {
    const { hostUserId } = await tx.event.findUniqueOrThrow({
      where: { id: eventId },
      select: { hostUserId: true },
    });
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payouts:${hostUserId}`}, 0))`;
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
  }

  /**
   * Takes an early payout back after the host cancelled (ADR 0014). If the
   * connected account can't cover it, the debt stays on the event's ledger
   * account and comes off the host's next payout.
   *
   * Two steps around the provider call (ADR 0048): the amount is decided and
   * written under the host's lock (`decideReversal`), then the provider is
   * called outside any transaction, then the answer is recorded under the same
   * lock. A redelivered message, or the sweeper, finds a `reversing` row and
   * asks the provider before asking for the reversal again.
   */
  async recover(transferId: string) {
    const provider = this.requireProvider();
    let t = await this.prisma.transfer.findUnique({ where: { id: transferId } });
    if (!t) return;
    if (IN_FLIGHT.includes(t.status)) {
      const event = await this.prisma.event.findUniqueOrThrow({ where: { id: t.eventId } });
      // Still standing: the transfer is `send`'s to finish, not ours to undo.
      if (PAYABLE.includes(event.status)) return;
      t = await this.settleUnsent(t.id, t.eventId);
    }
    if (!t.providerTransferId) return;
    // A reversal asked for before whose answer was lost: ask the provider first.
    const resuming = t.status === 'reversing';
    if (!resuming) {
      if (t.status !== 'paid' || t.reversalCents !== null) return;
      const decided = await this.decideReversal(t.id);
      if (!decided) return;
      t = decided;
    }
    const row = t;
    const amount = row.reversalCents ?? 0;
    if (!row.providerTransferId || amount <= 0) return;
    let result: TransferResult | null = null;
    if (resuming) {
      const now = await provider.findTransfer(transferGroup(row.eventId), row.id);
      if (now && now.reversedCents - row.reversedCents >= amount) result = now;
    }
    try {
      result ??= await provider.reverseTransfer(
        row.providerTransferId,
        amount,
        `reversal:${row.id}`,
      );
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      this.logger.error({ transferId, code: error.code }, 'payout_reversal_refused');
      // The debt goes back to netting: the host's next final payout takes it.
      await this.prisma.$transaction(async (tx) => {
        await this.lockHost(tx, row.eventId);
        await tx.transfer.updateMany({
          where: { id: row.id, status: 'reversing' },
          data: { status: 'paid' },
        });
      });
      return;
    }
    const answer = result;
    await this.prisma.$transaction(async (tx) => {
      await this.lockHost(tx, row.eventId);
      await tx.$queryRaw`SELECT id FROM transfers WHERE id = ${row.id}::uuid FOR UPDATE`;
      const fresh = await tx.transfer.findUniqueOrThrow({ where: { id: row.id } });
      if (fresh.status !== 'reversing') return;
      const recovered = answer.reversedCents - fresh.reversedCents;
      await tx.transfer.update({
        where: { id: fresh.id },
        data: { status: 'reversed', reversedCents: answer.reversedCents },
      });
      if (recovered > 0) {
        await this.ledger.post(tx, {
          kind: 'transfer_recovery',
          eventId: fresh.eventId,
          externalId: fresh.providerTransferId ?? undefined,
          idempotencyKey: `recovery:${fresh.id}`,
          occurredAt: new Date(),
          entries: recoveryPosting(fresh.eventId, recovered),
        });
      }
    });
  }

  /**
   * Under the host's lock, the same one netting takes: how much of a paid
   * transfer to take back. At most what is left of it, and at most the debt
   * still open on the event, so a debt netting has already recovered is not
   * recovered again. The amount is written (`reversing`) before the provider
   * is called, and netting leaves it alone until the answer is recorded.
   * Returns the row to reverse, or null when there is nothing to take back.
   */
  private decideReversal(transferId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { eventId } = await tx.transfer.findUniqueOrThrow({
        where: { id: transferId },
        select: { eventId: true },
      });
      await this.lockHost(tx, eventId);
      await tx.$queryRaw`SELECT id FROM transfers WHERE id = ${transferId}::uuid FOR UPDATE`;
      const fresh = await tx.transfer.findUniqueOrThrow({ where: { id: transferId } });
      if (fresh.status === 'reversing') return fresh;
      if (fresh.status !== 'paid' || fresh.reversalCents !== null) return null;
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (event.status !== 'cancelled_by_host') return null;
      const debt = await this.openDebt(tx, eventId, fresh.id);
      const amount = Math.max(0, Math.min(fresh.amountCents - fresh.reversedCents, debt));
      if (amount === 0) {
        this.logger.info({ transferId, eventId, debt }, 'payout_reversal_not_needed');
        await tx.transfer.update({ where: { id: fresh.id }, data: { reversalCents: 0 } });
        return null;
      }
      return tx.transfer.update({
        where: { id: fresh.id },
        data: { status: 'reversing', reversalCents: amount },
      });
    });
  }

  /**
   * The sweeper's way back in for a `pending` or `sending` row (ADR 0048). A
   * `sending` one is asked about first: found, it is recorded (and taken back
   * if the event was cancelled). Not found after `TRANSFER_STALE_MS`, no call
   * for it is on its way and none reached the provider, so it is `pending`
   * again. Then `send` finishes it, or drops it if the event no longer stands.
   */
  async settleStuck(transferId: string) {
    const provider = this.requireProvider();
    const t = await this.prisma.transfer.findUnique({ where: { id: transferId } });
    if (!t || !IN_FLIGHT.includes(t.status)) return;
    if (t.status === 'sending') {
      const found = await provider.findTransfer(transferGroup(t.eventId), t.id);
      const stale = new Date(Date.now() - TRANSFER_STALE_MS);
      const settled = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${t.eventId}::uuid FOR UPDATE`;
        if (found) {
          await this.recordSent(tx, t.id, found, { recoverIfCancelled: true });
          return true;
        }
        // Not found, and no call can still be on its way. On an event that no
        // longer stands it is dropped here, marked for the second lookup;
        // through `pending`, `send` would drop it unmarked.
        const event = await tx.event.findUniqueOrThrow({
          where: { id: t.eventId },
          select: { status: true },
        });
        const { count } = await tx.transfer.updateMany({
          where: { id: t.id, status: 'sending', updatedAt: { lt: stale } },
          data: PAYABLE.includes(event.status)
            ? { status: 'pending' }
            : { status: 'failed', failedUnseenAt: new Date() },
        });
        if (count && !PAYABLE.includes(event.status)) return true;
        return count === 0;
      });
      if (!settled) await this.send(t.id);
    } else {
      await this.send(t.id);
    }
    if (t.part === 'early') await this.bookStrandedFinal(t.eventId);
  }

  /**
   * The second lookup for a `sending` row that was dropped because the
   * provider had no record of it (ADR 0048): asked once, a day later
   * (`UNSEEN_RECHECK_MS`). Found, the list had lagged and the transfer did
   * land: it is recorded, and taken back if the event was cancelled. Not
   * found, the mark is cleared, so the row is never asked about again.
   */
  async recheckUnseen(transferId: string) {
    const provider = this.requireProvider();
    const t = await this.prisma.transfer.findUnique({ where: { id: transferId } });
    if (!t || t.status !== 'failed' || !t.failedUnseenAt) return;
    const found = await provider.findTransfer(transferGroup(t.eventId), t.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${t.eventId}::uuid FOR UPDATE`;
      if (found) {
        this.logger.error(
          { transferId: t.id, eventId: t.eventId, providerTransferId: found.id },
          'payout_transfer_found_late',
        );
        await this.recordSent(tx, t.id, found, { recoverIfCancelled: true });
        return;
      }
      await tx.transfer.updateMany({
        where: { id: t.id, status: 'failed' },
        data: { failedUnseenAt: null },
      });
    });
  }

  /**
   * After the sweeper settles an early transfer: a completed event with no final
   * transfer and no final job booked has a final payout nobody will run (it
   * gave up waiting for this row, `payout_final_blocked`). Booked now.
   */
  private async bookStrandedFinal(eventId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (event.status !== 'completed') return;
      const rows = await tx.transfer.findMany({ where: { eventId } });
      const early = rows.find((r) => r.part === 'early');
      if (!early || IN_FLIGHT.includes(early.status) || rows.some((r) => r.part === 'final')) {
        return;
      }
      const job = await tx.scheduledJob.findUnique({
        where: { scheduleName: `pay_payout_final-${eventId}` },
      });
      if (job?.status === 'scheduled') return;
      this.logger.warn({ eventId }, 'payout_final_booked_by_sweep');
      await this.jobs.schedule(tx, 'pay_payout_final', eventId, new Date(), { eventId });
    });
  }

  /**
   * Transfers the queue lost track of (ADR 0048): `pending` or `sending` for
   * longer than a call can take, a reversal whose answer was never recorded,
   * or a paid transfer on a cancelled event that no reversal was decided for
   * (its `recover_transfer` message went to the dead-letter queue), and a
   * `sending` row dropped as not found a day ago, for its second lookup.
   * Oldest first, `limit` of each kind.
   */
  async stuck(limit: number, now = new Date()) {
    const stale = new Date(now.getTime() - TRANSFER_STALE_MS);
    const [inFlight, reversing, unrecovered, unseen] = await Promise.all([
      this.prisma.transfer.findMany({
        where: { status: { in: IN_FLIGHT }, updatedAt: { lt: stale } },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        select: { id: true },
      }),
      this.prisma.transfer.findMany({
        where: { status: 'reversing', updatedAt: { lt: stale } },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        select: { id: true },
      }),
      this.prisma.transfer.findMany({
        where: {
          status: 'paid',
          reversalCents: null,
          event: { status: 'cancelled_by_host', updatedAt: { lt: stale } },
        },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        select: { id: true },
      }),
      this.prisma.transfer.findMany({
        where: {
          status: 'failed',
          failedUnseenAt: { lt: new Date(now.getTime() - UNSEEN_RECHECK_MS) },
        },
        orderBy: { failedUnseenAt: 'asc' },
        take: limit,
        select: { id: true },
      }),
    ]);
    return {
      inFlight: inFlight.map((t) => t.id),
      toRecover: [...reversing, ...unrecovered].map((t) => t.id),
      unseen: unseen.map((t) => t.id),
    };
  }
}
