import type { PrismaService } from '../prisma/prisma.service.js';
import { currentMessageId } from './message-context.js';

/**
 * Whether this is the first time the message being handled reaches this person
 * this way (`kind` names the step: the inbox row, the push or the email). A
 * message handled again after failing part way through would otherwise notify
 * everyone before the failure a second time (security review WRK-3). The key is
 * recorded before sending, so after a crash between the two a notice is skipped
 * rather than repeated. Outside a message (a scheduled job, a test calling a
 * sender directly) there is no key and every call sends.
 */
export async function firstDelivery(
  prisma: PrismaService,
  userId: string,
  kind: string,
): Promise<boolean> {
  const messageId = currentMessageId();
  if (!messageId) return true;
  const { count } = await prisma.notificationDelivery.createMany({
    data: [{ messageId, userId, kind }],
    skipDuplicates: true,
  });
  return count === 1;
}

/**
 * Sends one step of a notice at most once per message (see firstDelivery). If
 * sending fails (an email service error, say), that step's key is released so
 * the retry sends it: a receipt must not be lost. Steps that already went out
 * keep their keys, so the retry doesn't repeat the inbox row or the push.
 */
export async function deliverOnce(
  prisma: PrismaService,
  userId: string,
  kind: string,
  send: () => Promise<void>,
): Promise<void> {
  if (!(await firstDelivery(prisma, userId, kind))) return;
  try {
    await send();
  } catch (error) {
    const messageId = currentMessageId();
    if (messageId) {
      await prisma.notificationDelivery.deleteMany({ where: { messageId, userId, kind } });
    }
    throw error;
  }
}
