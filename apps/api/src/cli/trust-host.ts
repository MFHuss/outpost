// Operator CLI: mark a host as trusted for early payouts by hand (ADR 0033),
// for founding hosts who have no completed paid events yet.
//   node dist/cli/trust-host.js <email or @username> [--revoke]
// The host still needs an active payout account. Every change is audited.
import '../load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { databaseUrlFromEnv } from '../config/env.js';
import { accountQualifies, parseTrustHostArgs } from './grant-role-args.js';

// Strict, like grant-role (F011): a mistyped flag or an extra argument is refused,
// never read as a grant.
const args = parseTrustHostArgs(process.argv.slice(2));
if (!args) {
  console.error('Usage: trust-host <email or @username> [--revoke]');
  process.exit(2);
}
const { who, revoke } = args;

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
// Granted only to an active account, but revoked from a suspended one too, so a
// restore does not hand the trust straight back. No echo of the argument: it can
// be an email address, and this output reaches the logs.
if (!user || !accountQualifies(user.status, revoke)) {
  console.error(
    revoke
      ? 'No account matches that email address or username'
      : 'No active account matches that email address or username',
  );
  process.exit(1);
}
const account = await prisma.paymentAccount.findUnique({ where: { userId: user.id } });
if (!account) {
  console.error(`User ${user.id} has no payout account yet: they set one up first (screen 9.6).`);
  process.exit(1);
}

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
  `${revoke ? 'Revoked' : 'Granted'} early-payout trust ${revoke ? 'from' : 'to'} user ${user.id}`,
);
await prisma.$disconnect();
