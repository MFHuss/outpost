import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import type { PaymentAccount, TransferPart, User } from '../generated/prisma/client.js';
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
      `${base}/settings/payouts?return=1`,
      `${base}/settings/payouts?refresh=1`,
    );
    return { url };
  }

  /** Back from onboarding: read the account again rather than wait for the webhook. */
  async refresh(user: User) {
    const account = await this.prisma.paymentAccount.findUnique({ where: { userId: user.id } });
    if (account && this.provider) {
      await this.sync(
        account.providerAccountId,
        await this.provider.retrieveConnectedAccount(account.providerAccountId),
      );
    }
    return this.view(user);
  }

  /** From `account.updated` or a refresh. */
  async sync(providerAccountId: string, a: ConnectedAccount) {
    await this.prisma.paymentAccount.updateMany({
      where: { providerAccountId },
      data: {
        status: accountStatus(a),
        detailsSubmitted: a.detailsSubmitted,
        payoutsEnabled: a.payoutsEnabled,
      },
    });
  }

  /** Screen 9.6: payout history. */
  async history(user: User) {
    const rows = await this.prisma.transfer.findMany({
      where: { paymentAccount: { userId: user.id } },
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
      status: t.status,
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

  /** The host cancelled: no payouts, and an early one already made is taken back. */
  async onHostCancelled(tx: Tx, eventId: string) {
    await this.jobs.cancel(tx, 'pay_payout_early', eventId);
    await this.jobs.cancel(tx, 'pay_payout_final', eventId);
    const paid = await tx.transfer.findMany({ where: { eventId, status: 'paid' } });
    for (const t of paid) {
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

  /** Early part (trusted hosts): a share of what's owed, capped, once funds are available. */
  async early(eventId: string) {
    const transferId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const existing = await tx.transfer.findUnique({
        where: { eventId_part: { eventId, part: 'early' } },
      });
      if (existing) return existing.status === 'pending' ? existing.id : null;
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (event.status !== 'confirmed') return null;
      const account = await tx.paymentAccount.findUnique({ where: { userId: event.hostUserId } });
      if (!account || !(await this.isTrusted(tx, account))) return null;
      const amount = earlyAmount(
        await this.owed(tx, eventId),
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
  async final(eventId: string) {
    const transferId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const existing = await tx.transfer.findUnique({
        where: { eventId_part: { eventId, part: 'final' } },
      });
      if (existing) return existing.status === 'pending' ? existing.id : null;
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (!['confirmed', 'completed'].includes(event.status)) return null;
      // The early transfer, if one is still in flight, must land first.
      const early = await tx.transfer.findUnique({
        where: { eventId_part: { eventId, part: 'early' } },
      });
      if (early?.status === 'pending') throw new Error(`Early transfer ${early.id} still pending`);

      let owed = await this.owed(tx, eventId);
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
        });
        return null;
      }
      return (await this.newTransfer(tx, eventId, account.id, 'final', owed, event.currency)).id;
    });
    if (transferId) await this.send(transferId);
  }

  /** Moves the host's debts on other events onto this one, up to what this one owes them. */
  private async net(tx: Tx, hostUserId: string, eventId: string, owedCents: number) {
    if (owedCents <= 0) return 0;
    const debts = await tx.$queryRaw<{ event_id: string; debt: bigint }[]>`
      SELECT e.id AS event_id, SUM(le.amount_cents) AS debt
      FROM events e JOIN ledger_entries le ON le.account = 'host_payable:' || e.id::text
      WHERE e.host_user_id = ${hostUserId}::uuid AND e.id <> ${eventId}::uuid
      GROUP BY e.id HAVING SUM(le.amount_cents) > 0
      ORDER BY e.id`;
    let netted = 0;
    for (const d of debts) {
      const amount = Math.min(Number(d.debt), owedCents - netted);
      if (amount <= 0) break;
      await this.ledger.post(tx, {
        kind: 'adjustment',
        eventId,
        idempotencyKey: `netting:${d.event_id}:${eventId}`,
        memo: `Host debt from event ${d.event_id} netted against this payout`,
        occurredAt: new Date(),
        entries: nettingPosting(d.event_id, eventId, amount),
      });
      netted += amount;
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

  /** Calls the provider for a pending transfer row, then records the answer. */
  async send(transferId: string) {
    const provider = this.requireProvider();
    const t = await this.prisma.transfer.findUniqueOrThrow({
      where: { id: transferId },
      include: { paymentAccount: true },
    });
    if (t.status !== 'pending') return;
    let result: TransferResult;
    try {
      result = await provider.createTransfer(
        {
          destination: t.paymentAccount.providerAccountId,
          amountCents: t.amountCents,
          currency: t.currency,
          transferGroup: `event_${t.eventId}`,
          metadata: { transfer_id: t.id, event_id: t.eventId, part: t.part },
        },
        t.idempotencyKey,
      );
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      this.logger.error({ transferId, code: error.code }, 'Transfer refused by the provider');
      await this.prisma.transfer.updateMany({
        where: { id: t.id, status: 'pending' },
        data: { status: 'failed' },
      });
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM transfers WHERE id = ${t.id}::uuid FOR UPDATE`;
      const fresh = await tx.transfer.findUniqueOrThrow({ where: { id: t.id } });
      if (fresh.status !== 'pending') return;
      await tx.transfer.update({
        where: { id: t.id },
        data: { status: 'paid', providerTransferId: result.id },
      });
      await this.ledger.post(tx, {
        kind: t.part === 'early' ? 'early_transfer' : 'transfer',
        eventId: t.eventId,
        externalId: result.id,
        idempotencyKey: `transfer:${t.id}`,
        occurredAt: new Date(),
        entries: transferPosting(t.eventId, t.amountCents),
      });
      if (t.part === 'final') {
        await tx.event.updateMany({
          where: { id: t.eventId, status: { in: ['confirmed', 'completed'] } },
          data: { status: 'paid_out' },
        });
      }
    });
  }

  /**
   * Takes an early payout back after the host cancelled (ADR 0014). If the
   * connected account can't cover it, the debt stays on the event's ledger
   * account and comes off the host's next payout.
   */
  async recover(transferId: string) {
    const provider = this.requireProvider();
    const t = await this.prisma.transfer.findUnique({ where: { id: transferId } });
    if (!t || t.status !== 'paid' || !t.providerTransferId) return;
    const remaining = t.amountCents - t.reversedCents;
    if (remaining <= 0) return;
    let result: TransferResult;
    try {
      result = await provider.reverseTransfer(t.providerTransferId, remaining, `reversal:${t.id}`);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      this.logger.error(
        { transferId, code: error.code },
        'Transfer reversal refused; netting later',
      );
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM transfers WHERE id = ${t.id}::uuid FOR UPDATE`;
      const fresh = await tx.transfer.findUniqueOrThrow({ where: { id: t.id } });
      if (fresh.status !== 'paid') return;
      const recovered = result.reversedCents - fresh.reversedCents;
      await tx.transfer.update({
        where: { id: t.id },
        data: { status: 'reversed', reversedCents: result.reversedCents },
      });
      if (recovered > 0) {
        await this.ledger.post(tx, {
          kind: 'transfer_recovery',
          eventId: t.eventId,
          externalId: t.providerTransferId ?? undefined,
          idempotencyKey: `recovery:${t.id}`,
          occurredAt: new Date(),
          entries: recoveryPosting(t.eventId, recovered),
        });
      }
    });
  }
}
