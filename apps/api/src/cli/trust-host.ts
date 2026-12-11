// Operator CLI: mark a host as trusted for early payouts by hand (ADR 0033),
// for founding hosts who have no completed paid events yet.
//   node dist/cli/trust-host.js <email or @username> [--revoke]
// The host still needs an active payout account. Every change is audited.
import '../load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { databaseUrlFromEnv } from '../config/env.js';

const [who, flag] = process.argv.slice(2);
if (!who) {
  console.error('Usage: trust-host <email or @username> [--revoke]');
  process.exit(2);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrlFromEnv() }),
});
const user = who.startsWith('@')
  ? (
      await prisma.profile.findUnique({
        where: { username: who.slice(1) },
        include: { user: true },
      })
    )?.user
  : await prisma.user.findUnique({ where: { email: who } });
if (!user || user.status !== 'active') {
  console.error(`No active account for ${who}`);
  process.exit(1);
}
const account = await prisma.paymentAccount.findUnique({ where: { userId: user.id } });
if (!account) {
  console.error(`${who} has no payout account yet: they set one up first (screen 9.6).`);
  process.exit(1);
}

const revoke = flag === '--revoke';
await prisma.$transaction(async (tx) => {
  await tx.paymentAccount.update({
    where: { id: account.id },
    data: { trustedOverride: !revoke },
  });
  await tx.auditLogEntry.create({
    data: {
      action: revoke ? 'payouts.trust_revoked' : 'payouts.trust_granted',
      subjectType: 'user',
      subjectId: user.id,
      metadata: { via: 'cli' },
    },
  });
});
console.warn(
  `${revoke ? 'Revoked' : 'Granted'} early-payout trust ${revoke ? 'from' : 'to'} ${who}`,
);
await prisma.$disconnect();
