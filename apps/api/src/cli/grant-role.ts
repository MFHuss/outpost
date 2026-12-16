// Operator CLI: grant or revoke a role. The first admin has to be made this way;
// after that, admins can be made the same way (there is no self-service).
//   node dist/cli/grant-role.js <email or @username> <moderator|admin> [--revoke]
// Every change is written to the audit log with no actor (an operator).
import '../load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Role } from '../generated/prisma/client.js';
import { cliLogger, logSecurityEvent, SECURITY_EVENTS } from '../common/logging.js';
import { databaseUrlFromEnv } from '../config/env.js';
import { accountQualifies, parseGrantRoleArgs } from './grant-role-args.js';

const args = parseGrantRoleArgs(process.argv.slice(2));
if (!args) {
  console.error('Usage: grant-role <email or @username> <moderator|admin> [--revoke]');
  process.exit(2);
}
const { who, role, revoke } = args;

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
if (!user || !accountQualifies(user.status, revoke)) {
  // No echo of the argument: it is an email address, and this output reaches the logs.
  console.error(
    revoke
      ? 'No account matches that email address or username'
      : 'No active account matches that email address or username',
  );
  process.exit(1);
}

// Only a real change is audited and logged: revoking a role nobody held, or
// granting one already held, writes nothing.
const changed = await prisma.$transaction(async (tx) => {
  const key = { userId_role: { userId: user.id, role: role as Role } };
  const held = (await tx.userRole.findUnique({ where: key })) !== null;
  if (held === !revoke) return false;
  if (revoke) await tx.userRole.delete({ where: key });
  else await tx.userRole.create({ data: { userId: user.id, role: role as Role } });
  await tx.auditLogEntry.create({
    data: {
      action: revoke ? 'role.revoked' : 'role.granted',
      subjectType: 'user',
      subjectId: user.id,
      metadata: { role, via: 'cli' },
    },
  });
  return true;
});
if (changed) {
  logSecurityEvent(
    cliLogger(),
    revoke ? SECURITY_EVENTS.roleRevoked : SECURITY_EVENTS.roleGranted,
    { userId: user.id, role, via: 'cli' },
  );
}
// The event above is the log record; this line is for the operator's terminal.
console.warn(
  changed
    ? `${revoke ? 'Revoked' : 'Granted'} ${role} ${revoke ? 'from' : 'to'} user ${user.id}`
    : `No change: user ${user.id} ${revoke ? 'did not hold' : 'already holds'} ${role}`,
);
await prisma.$disconnect();
