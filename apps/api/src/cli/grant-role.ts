// Operator CLI: grant or revoke a role. The first admin has to be made this way;
// after that, admins can be made the same way (there is no self-service).
//   node dist/cli/grant-role.js <email or @username> <moderator|admin> [--revoke]
// Every change is written to the audit log with no actor (an operator).
import '../load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Role } from '../generated/prisma/client.js';
import { cliLogger, logSecurityEvent, SECURITY_EVENTS } from '../common/logging.js';
import { databaseUrlFromEnv } from '../config/env.js';

const [who, role, flag] = process.argv.slice(2);
if (!who || (role !== 'moderator' && role !== 'admin')) {
  console.error('Usage: grant-role <email or @username> <moderator|admin> [--revoke]');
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

const revoke = flag === '--revoke';
await prisma.$transaction(async (tx) => {
  if (revoke) await tx.userRole.deleteMany({ where: { userId: user.id, role: role as Role } });
  else
    await tx.userRole.upsert({
      where: { userId_role: { userId: user.id, role: role as Role } },
      update: {},
      create: { userId: user.id, role: role as Role },
    });
  await tx.auditLogEntry.create({
    data: {
      action: revoke ? 'role.revoked' : 'role.granted',
      subjectType: 'user',
      subjectId: user.id,
      metadata: { role, via: 'cli' },
    },
  });
});
logSecurityEvent(cliLogger(), revoke ? SECURITY_EVENTS.roleRevoked : SECURITY_EVENTS.roleGranted, {
  userId: user.id,
  role,
  via: 'cli',
});
// The event above is the log record; this line is for the operator's terminal.
console.warn(`${revoke ? 'Revoked' : 'Granted'} ${role} ${revoke ? 'from' : 'to'} user ${user.id}`);
await prisma.$disconnect();
