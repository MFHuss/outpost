import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ACCOUNTS } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
import { PaymentsWorker } from './payments-worker.js';
import { PAYMENT_PROVIDER, type BalanceLine, type PaymentProvider } from './provider/types.js';

const DAY_MS = 86_400_000;
/** Items within this much of the window's edges may sit on the other side of it. */
const SLACK_MS = 3600_000;
/** 10:00 UTC: 3 or 4 a.m. in Calgary, after the day's last events have settled. */
const RUN_HOUR_UTC = 10;
const JOB_NAME = 'nightly';

export interface Difference {
  kind: 'missing_in_ledger' | 'missing_at_provider' | 'amount_differs';
  what: 'payment' | 'fee' | 'refund' | 'transfer';
  externalId: string;
  providerCents?: number;
  ledgerCents?: number;
}

export interface ReconciliationSummary {
  windowStart: string;
  windowEnd: string;
  provider: {
    lines: number;
    paymentsCents: number;
    feesCents: number;
    refundsCents: number;
    transfersCents: number;
  };
  ledger: { transactions: number };
  differences: Difference[];
  /** Balance lines of kinds the ledger doesn't track yet (adjustments, reversals). */
  ignored: number;
}

type LedgerTx = Prisma.LedgerTransactionGetPayload<{ include: { entries: true } }>;

/** The next run time after `from`: 10:00 UTC on the next day it hasn't passed. */
export function nextRunAt(from: Date): Date {
  const d = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), RUN_HOUR_UTC),
  );
  return d > from ? d : new Date(d.getTime() + DAY_MS);
}

/** The UTC day before the one `runAt` falls in. */
export function windowFor(runAt: Date): { start: Date; end: Date } {
  const end = new Date(Date.UTC(runAt.getUTCFullYear(), runAt.getUTCMonth(), runAt.getUTCDate()));
  return { start: new Date(end.getTime() - DAY_MS), end };
}

/**
 * Compares a window of provider balance lines with the ledger (payments.md,
 * "Internal ledger"; ADR 0032). Pure, so the matching rules are unit tested.
 *
 * - A payment line (sourceId = charge) matches the `capture` posting with that
 *   external id; its fee matches the `fee` posting.
 * - A refund line (sourceId = refund) matches the `refund` posting; a refund the
 *   bank returned matches the `adjustment` that reversed it.
 * - A transfer line matches the `transfer` or `early_transfer` posting.
 * Amounts compare on `platform_clearing` (and `stripe_fees` for fees). Items
 * near the window's edges are looked up in a wider window on the other side,
 * so a capture at 23:59 recorded at 00:00 is not a difference.
 */
export function compare(
  window: { start: Date; end: Date },
  lines: BalanceLine[],
  ledger: LedgerTx[],
): ReconciliationSummary {
  const inWindow = (d: Date) => d >= window.start && d < window.end;
  const clearing = (t: LedgerTx) =>
    t.entries.filter((e) => e.account === ACCOUNTS.clearing).reduce((s, e) => s + e.amountCents, 0);
  const fees = (t: LedgerTx) =>
    t.entries
      .filter((e) => e.account === ACCOUNTS.stripeFees)
      .reduce((s, e) => s + e.amountCents, 0);
  const byKey = new Map<string, LedgerTx>();
  for (const t of ledger) if (t.externalId) byKey.set(`${t.kind}:${t.externalId}`, t);
  const find = (kinds: string[], id: string) =>
    kinds.map((k) => byKey.get(`${k}:${id}`)).find(Boolean);

  const differences: Difference[] = [];
  const matched = new Set<string>();
  const totals = { paymentsCents: 0, feesCents: 0, refundsCents: 0, transfersCents: 0 };
  let ignored = 0;
  const check = (
    what: Difference['what'],
    kinds: string[],
    id: string,
    providerCents: number,
    amount: (t: LedgerTx) => number,
  ) => {
    const t = find(kinds, id);
    if (!t)
      return differences.push({ kind: 'missing_in_ledger', what, externalId: id, providerCents });
    matched.add(t.id);
    const ledgerCents = amount(t);
    if (ledgerCents !== providerCents) {
      differences.push({
        kind: 'amount_differs',
        what,
        externalId: id,
        providerCents,
        ledgerCents,
      });
    }
  };

  for (const line of lines) {
    const counts = inWindow(line.createdAt);
    const id = line.sourceId ?? line.id;
    switch (line.type) {
      case 'payment':
      case 'charge':
        if (counts) {
          totals.paymentsCents += line.amountCents;
          totals.feesCents += line.feeCents;
          check('payment', ['capture'], id, line.amountCents, clearing);
          if (line.feeCents) check('fee', ['fee'], id, line.feeCents, fees);
        } else {
          for (const k of ['capture', 'fee']) {
            const t = byKey.get(`${k}:${id}`);
            if (t) matched.add(t.id);
          }
        }
        break;
      case 'refund':
      case 'payment_refund':
        if (counts) {
          totals.refundsCents += line.amountCents;
          check('refund', ['refund'], id, line.amountCents, clearing);
        } else {
          const t = byKey.get(`refund:${id}`);
          if (t) matched.add(t.id);
        }
        break;
      case 'refund_failure':
        // A refund the bank returned (sourceId = the refund, UNVERIFIED): the
        // adjustment that reversed its posting.
        if (counts) {
          totals.refundsCents += line.amountCents;
          check('refund', ['adjustment'], id, line.amountCents, clearing);
        } else {
          const t = byKey.get(`adjustment:${id}`);
          if (t) matched.add(t.id);
        }
        break;
      case 'transfer_refund':
      case 'transfer_cancel':
        // A reversal of our transfer (sourceId = the transfer): the recovery posting.
        if (counts) {
          totals.transfersCents += line.amountCents;
          check('transfer', ['transfer_recovery'], id, line.amountCents, clearing);
        } else {
          const t = byKey.get(`transfer_recovery:${id}`);
          if (t) matched.add(t.id);
        }
        break;
      case 'transfer':
        if (counts) {
          totals.transfersCents += line.amountCents;
          check('transfer', ['transfer', 'early_transfer'], id, line.amountCents, clearing);
        } else {
          const t = find(['transfer', 'early_transfer'], id);
          if (t) matched.add(t.id);
        }
        break;
      default:
        if (counts) ignored += 1;
    }
  }

  const tracked = {
    capture: 'payment',
    fee: 'fee',
    refund: 'refund',
    // Only a returned refund has an external id; netting moves no money at the provider.
    adjustment: 'refund',
    transfer: 'transfer',
    early_transfer: 'transfer',
    transfer_recovery: 'transfer',
  } as const;
  for (const t of ledger) {
    if (!inWindow(t.occurredAt) || matched.has(t.id) || !t.externalId) continue;
    const what = tracked[t.kind as keyof typeof tracked];
    if (!what) continue;
    differences.push({
      kind: 'missing_at_provider',
      what,
      externalId: t.externalId,
      ledgerCents: t.kind === 'fee' ? fees(t) : clearing(t),
    });
  }

  return {
    windowStart: window.start.toISOString(),
    windowEnd: window.end.toISOString(),
    provider: { lines: lines.filter((l) => inWindow(l.createdAt)).length, ...totals },
    ledger: { transactions: ledger.filter((t) => inWindow(t.occurredAt)).length },
    differences,
    ignored,
  };
}

/**
 * The nightly job (ADR 0032). Runs in the worker as a `pay_reconcile`
 * scheduled job that books its own next run; the worker books the first one
 * when it starts. A difference is logged at error level with a fixed message
 * (`payments_reconciliation_mismatch`) for the log alarm, and the run is kept
 * in `reconciliation_runs`.
 */
@Injectable()
export class Reconciliation implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: PaymentJobs,
    private readonly logger: PinoLogger,
    worker: PaymentsWorker,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {
    logger.setContext(Reconciliation.name);
    worker.onJob('pay_reconcile', async (job) => {
      const window =
        job.payload.windowStart && job.payload.windowEnd
          ? { start: new Date(job.payload.windowStart), end: new Date(job.payload.windowEnd) }
          : windowFor(job.runAt);
      await this.run(window);
      if (!job.payload.windowStart)
        await this.book(nextRunAt(new Date(job.runAt.getTime() + 60_000)));
    });
  }

  async onApplicationBootstrap() {
    if (!this.provider) return;
    const job = await this.prisma.scheduledJob.findUnique({
      where: { scheduleName: `pay_reconcile-${JOB_NAME}` },
    });
    if (job?.status !== 'scheduled') await this.book(nextRunAt(new Date()));
  }

  private book(runAt: Date) {
    return this.prisma.$transaction((tx) =>
      this.jobs.schedule(tx, 'pay_reconcile', JOB_NAME, runAt),
    );
  }

  async run(window: { start: Date; end: Date }) {
    if (!this.provider) return null;
    const wide = {
      start: new Date(window.start.getTime() - SLACK_MS),
      end: new Date(window.end.getTime() + SLACK_MS),
    };
    let summary: ReconciliationSummary;
    let status: 'ok' | 'mismatch' | 'failed';
    try {
      const [lines, ledger] = await Promise.all([
        this.provider.listBalance(wide.start, wide.end),
        this.prisma.ledgerTransaction.findMany({
          where: { occurredAt: { gte: wide.start, lt: wide.end } },
          include: { entries: true },
        }),
      ]);
      summary = compare(window, lines, ledger);
      status = summary.differences.length ? 'mismatch' : 'ok';
    } catch (error) {
      this.logger.error({ err: error, window }, 'payments_reconciliation_failed');
      summary = {
        windowStart: window.start.toISOString(),
        windowEnd: window.end.toISOString(),
        provider: { lines: 0, paymentsCents: 0, feesCents: 0, refundsCents: 0, transfersCents: 0 },
        ledger: { transactions: 0 },
        differences: [],
        ignored: 0,
      };
      status = 'failed';
    }
    const data = {
      status,
      summary: summary as unknown as Prisma.InputJsonValue,
    };
    const run = await this.prisma.reconciliationRun.upsert({
      where: { windowStart_windowEnd: { windowStart: window.start, windowEnd: window.end } },
      update: data,
      create: { windowStart: window.start, windowEnd: window.end, ...data },
    });
    if (status === 'mismatch') {
      this.logger.error(
        {
          runId: run.id,
          differences: summary.differences.slice(0, 20),
          count: summary.differences.length,
        },
        'payments_reconciliation_mismatch',
      );
    }
    return run;
  }
}
