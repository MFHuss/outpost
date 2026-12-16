// Operator CLI: a refund failed or was returned by the bank, and the attendee has
// since been given their money outside the app. Records that, so the amount is no
// longer held back from the host's payout (payments.md, "A refund can fail after
// it succeeded").
//   node dist/cli/settle-refund.js <refund id> --paid-by <outpost|host> --reason "<how>"
// The refund id is in the `payment_refund_returned` or `Refund failed` log line.
// --paid-by says who gave the attendee the money: a host who did is owed it back
// with their next payout. Nothing is sent from here. Every use is audited; the
// reason is kept, so leave names and bank details out of it.
import '../load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { databaseUrlFromEnv } from '../config/env.js';
import { Ledger } from '../payments/ledger.js';
import {
  parseSettleRefundArgs,
  SETTLE_REFUND_USAGE,
  SettleRefundError,
  settleRefundOutside,
} from '../payments/settle-refund.js';

const input = parseSettleRefundArgs(process.argv.slice(2));
if (!input) {
  console.error(SETTLE_REFUND_USAGE);
  process.exit(2);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrlFromEnv() }),
});
try {
  const { eventId, amountCents } = await settleRefundOutside(prisma, new Ledger(), input);
  console.warn(
    `Settled refund ${input.refundId} (${amountCents} cents, event ${eventId}), paid by ${input.paidBy}. ` +
      "Anything the host is due now goes out with this event's final payout, or their next one if that already went.",
  );
} catch (error) {
  if (!(error instanceof SettleRefundError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
