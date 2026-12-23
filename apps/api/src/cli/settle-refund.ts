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
import '../load-env.js';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { databaseUrlFromEnv } from '../config/env.js';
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
import { WorkerModule } from '../worker/worker.module.js';

const input = parseSettleRefundArgs(process.argv.slice(2));
if (!input) {
  console.error(SETTLE_REFUND_USAGE);
  process.exit(2);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrlFromEnv() }),
});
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
    app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn'] });
    const provider = app.get<PaymentProvider | null>(PAYMENT_PROVIDER);
    if (!provider)
      throw new SettleRefundError('No payment provider is configured. Nothing was settled.');
    pending = { provider, refunds: await app.resolve(Refunds) };
  }
  if ('checkOnly' in input) {
    console.warn((await checkRefundOutside(prisma, input.refundId, pending)).message);
  } else {
    const result = await settleRefundOutside(prisma, new Ledger(), input, pending);
    if (result.outcome === 'found') {
      console.warn(result.message);
    } else {
      console.warn(
        `Settled refund ${input.refundId} (${result.amountCents} cents, event ${result.eventId}), paid by ${input.paidBy}. ` +
          "Anything the host is due now goes out with this event's final payout, or their next one if that already went.",
      );
    }
  }
} catch (error) {
  if (!(error instanceof SettleRefundError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await app?.close();
  await prisma.$disconnect();
}
