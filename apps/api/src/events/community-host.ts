import type { PrismaService, Tx } from '../prisma/prisma.service.js';

/**
 * Whether someone may post events under a community: an active owner or host of
 * an active community. Checked when an event is created or moved into a
 * community, again when a draft is published, and by the series materializer
 * for every later date, since roles and communities change in between.
 */
export async function hostsCommunity(
  client: Tx | PrismaService,
  communityId: string,
  userId: string,
): Promise<boolean> {
  const m = await client.communityMember.findUnique({
    where: { communityId_userId: { communityId, userId } },
    include: { community: { select: { status: true } } },
  });
  return !!m && m.status === 'active' && m.role !== 'member' && m.community.status === 'active';
}
