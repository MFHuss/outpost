import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentEngine } from './engine.js';
import { PaymentJobs } from './payment-jobs.js';
import { PaymentsWorker } from './payments-worker.js';
import { Payouts } from './payouts.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './provider/types.js';

const HOUR_MS = 3600_000;
const JOB_NAME = 'hourly';
/** Rows of each kind per run, so one run stays short whatever piled up. */
export const SWEEP_LIMIT = 50;

export interface SweepResult {
  inFlight: number;
  recovered: number;
  /** `sending` rows dropped as not found a day ago, asked about once more. */
  rechecked: number;
  errors: number;
}

/**
 * Settles transfers the queue lost track of (ADR 0048): a `pending` or
 * `sending` row older than a call can take, a `reversing` row whose answer was
 * never recorded, a paid transfer on a cancelled event with no reversal
 * decided (its message went to the dead-letter queue), and, once, a day
 * later, a `sending` row dropped because the provider's list did not show it. Each goes back through
 * the same code the queue uses, which asks the provider before calling it
 * again, so a sweep racing a redelivered message is harmless.
 *
 * Runs in the worker as an hourly `pay_transfer_sweep` scheduled job that
 * books its own next run, like the nightly reconciliation.
 */
@Injectable()
export class TransferSweeper implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: PaymentJobs,
    private readonly payouts: Payouts,
    private readonly engine: PaymentEngine,
    private readonly logger: PinoLogger,
    worker: PaymentsWorker,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {
    logger.setContext(TransferSweeper.name);
    worker.onJob('pay_transfer_sweep', async (job) => {
      await this.sweep();
      // Not a transfer: a payment check nobody has answered for a day. Here
      // because this is the payments' hourly job.
      try {
        await this.engine.overdueChecks();
      } catch (error) {
        this.logger.error({ err: error }, 'payout_transfer_sweep_failed');
      }
      await this.book(new Date(Math.max(Date.now(), job.runAt.getTime()) + HOUR_MS));
    });
  }

  async onApplicationBootstrap() {
    if (!this.provider) return;
    const job = await this.prisma.scheduledJob.findUnique({
      where: { scheduleName: `pay_transfer_sweep-${JOB_NAME}` },
    });
    if (job?.status !== 'scheduled') await this.book(new Date(Date.now() + HOUR_MS));
  }

  private book(runAt: Date) {
    return this.prisma.$transaction((tx) =>
      this.jobs.schedule(tx, 'pay_transfer_sweep', JOB_NAME, runAt),
    );
  }

  async sweep(now = new Date()): Promise<SweepResult> {
    const result: SweepResult = { inFlight: 0, recovered: 0, rechecked: 0, errors: 0 };
    if (!this.provider) return result;
    const { inFlight, toRecover, unseen } = await this.payouts.stuck(SWEEP_LIMIT, now);
    const each = async (ids: string[], work: (id: string) => Promise<void>) => {
      let done = 0;
      for (const id of ids) {
        try {
          await work(id);
          done += 1;
        } catch (error) {
          result.errors += 1;
          this.logger.error({ err: error, transferId: id }, 'payout_transfer_sweep_failed');
        }
      }
      return done;
    };
    result.inFlight = await each(inFlight, (id) => this.payouts.settleStuck(id));
    result.recovered = await each(toRecover, (id) => this.payouts.recover(id));
    result.rechecked = await each(unseen, (id) => this.payouts.recheckUnseen(id));
    if (inFlight.length || toRecover.length || unseen.length) {
      this.logger.warn({ ...result }, 'payout_transfer_sweep');
    }
    return result;
  }
}
