import type { UserSettings } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * The person's settings row, created with its defaults on first use. Safe when several
 * requests ask at once (the first load of /you/settings reads it from two places): the insert
 * does nothing if the row exists, and the read that follows always finds it. Prisma's `upsert`
 * does not guarantee that: it can select, find nothing, then insert, and two requests that
 * do so together collide on the primary key.
 */
export async function ensureUserSettings(
  prisma: Pick<PrismaService, 'userSettings'>,
  userId: string,
): Promise<UserSettings> {
  await prisma.userSettings.createMany({ data: [{ userId }], skipDuplicates: true });
  return prisma.userSettings.findUniqueOrThrow({ where: { userId } });
}
