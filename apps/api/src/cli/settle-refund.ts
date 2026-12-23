// Operator CLI: a refund failed or was returned by the bank, and the attendee has
// since been given their money outside the app. Records that, so the amount is no
// longer held back from the host's payout (payments.md, "A refund can fail after
// it succeeded").
//   node dist/cli/settle-refund.js <refund id> --check-only   (first, before paying)
//   node dist/cli/settle-refund.js <refund id> --paid-by <outpost|host> --reason "<how>"
// --check-only runs every check and the provider lookup and settles nothing: pay
// by hand only when it says so, then record it with the second form.
// The refund id is in the `payment_refund_returned`, `Refund failed` or
// `payment_refund_retry_given_up` log line. A pending refund (given up on after an
// outage) is settled only once its tries are over and the provider has no record
// of it; do not redrive its dead-lettered message meanwhile. If the provider has
// it, its answer is recorded instead (as a webhook would) and nothing is settled:
// a refund it calls failed may then be settled by running this again.
// --paid-by says who gave the attendee the money: a host who did is owed it back
// with their next payout. Nothing is sent from here. Every use is audited; the
// reason is kept, so leave names and bank details out of it.
// On AWS, run it on the worker's task: a pending refund needs the worker's whole
// configuration. A failed one needs the database settings only.
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Ledger } from '../payments/ledger.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../payments/provider/types.js';
import { Refunds } from '../payments/refunds.js';
import {
  checkRefundOutside,
  type PendingLookup,
  parseSettleRefundArgs,
  SETTLE_REFUND_USAGE,
  SettleRefundError,
  settleRefundOutside,
} from '../payments/settle-refund.js';
import { CommandRefused, runCommand } from './command.js';

const input = parseSettleRefundArgs(process.argv.slice(2));
if (!input) {
  console.error(SETTLE_REFUND_USAGE);
  process.exit(2);
}

await runCommand(async (prisma) => {
  let app: INestApplicationContext | undefined;
  try {
    // A pending refund the app gave up on is looked up at the provider first, and
    // what it finds is recorded the way the webhook would. Only that needs the
    // full environment and the worker's services; a failed refund needs neither.
    const row = await prisma.refund.findUnique({
      where: { id: input.refundId },
      select: { status: true },
    });
    let pending: PendingLookup | null = null;
    if (row?.status === 'pending') {
      // Imported here because the module reads the full environment as it loads.
      const { WorkerModule } = await import('../worker/worker.module.js');
      app = await NestFactory.createApplicationContext(WorkerModule, {
        logger: ['error', 'warn'],
        // Throw instead of ending the process, so the connections are closed.
        abortOnError: false,
      });
      const provider = app.get<PaymentProvider | null>(PAYMENT_PROVIDER);
      if (!provider)
        throw new CommandRefused('No payment provider is configured. Nothing was settled.');
      pending = { provider, refunds: await app.resolve(Refunds) };
    }
    if ('checkOnly' in input) {
      console.warn((await checkRefundOutside(prisma, input.refundId, pending)).message);
      return;
    }
    const result = await settleRefundOutside(prisma, new Ledger(), input, pending);
    if (result.outcome === 'found') {
      console.warn(result.message);
      return;
    }
    console.warn(
      `Settled refund ${input.refundId} (${result.amountCents} cents, event ${result.eventId}), paid by ${input.paidBy}. ` +
        "Anything the host is due now goes out with this event's final payout, or their next one if that already went.",
    );
  } catch (error) {
    throw error instanceof SettleRefundError ? new CommandRefused(error.message) : error;
  } finally {
    await app?.close();
  }
});
