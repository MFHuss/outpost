import { Injectable } from '@nestjs/common';
import type { AttendanceVisibility } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';

export type Client = Tx | PrismaService;

/** Friendships are stored once per pair, low id first (data-model.md, social). */
export function friendPair(a: string, b: string) {
  return a < b ? { userLowId: a, userHighId: b } : { userLowId: b, userHighId: a };
}

export interface Relationship {
  self: boolean;
  friends: boolean;
  /** I saved them ("met at"). */
  saved: boolean;
  /** They saved me (they'd like to be friends). */
  savedMe: boolean;
  /** Either of us blocked the other. Blocked people are hidden from each other. */
  blocked: boolean;
  /** I'm the one who blocked (only I can unblock). */
  iBlocked: boolean;
  metAtEventId: string | null;
}

/**
 * The social graph's read side: who are friends, who blocked whom, and who may
 * see someone's plans. Every surface that shows people goes through here.
 */
@Injectable()
export class SocialGraph {
  constructor(private readonly prisma: PrismaService) {}

  async friendIds(userId: string, client: Client = this.prisma): Promise<Set<string>> {
    const rows = await client.friendship.findMany({
      where: { OR: [{ userLowId: userId }, { userHighId: userId }] },
      select: { userLowId: true, userHighId: true },
    });
    return new Set(rows.map((r) => (r.userLowId === userId ? r.userHighId : r.userLowId)));
  }

  /** Everyone hidden from this user, in either direction. */
  async blockedIds(userId: string, client: Client = this.prisma): Promise<Set<string>> {
    const rows = await client.block.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    });
    return new Set(rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId)));
  }

  async isBlocked(a: string, b: string, client: Client = this.prisma): Promise<boolean> {
    return (
      (await client.block.count({
        where: {
          OR: [
            { blockerId: a, blockedId: b },
            { blockerId: b, blockedId: a },
          ],
        },
      })) > 0
    );
  }

  async areFriends(a: string, b: string, client: Client = this.prisma): Promise<boolean> {
    return (await client.friendship.count({ where: friendPair(a, b) })) > 0;
  }

  async relationship(viewerId: string, otherId: string): Promise<Relationship> {
    if (viewerId === otherId) {
      return {
        self: true,
        friends: false,
        saved: false,
        savedMe: false,
        blocked: false,
        iBlocked: false,
        metAtEventId: null,
      };
    }
    const [mine, theirs, friends, blocks] = await Promise.all([
      this.prisma.personSave.findUnique({
        where: { saverId_savedId: { saverId: viewerId, savedId: otherId } },
      }),
      this.prisma.personSave.findUnique({
        where: { saverId_savedId: { saverId: otherId, savedId: viewerId } },
      }),
      this.areFriends(viewerId, otherId),
      this.prisma.block.findMany({
        where: {
          OR: [
            { blockerId: viewerId, blockedId: otherId },
            { blockerId: otherId, blockedId: viewerId },
          ],
        },
      }),
    ]);
    return {
      self: false,
      friends,
      saved: !!mine,
      savedMe: !!theirs,
      blocked: blocks.length > 0,
      iBlocked: blocks.some((b) => b.blockerId === viewerId),
      metAtEventId: mine?.metAtEventId ?? null,
    };
  }

  /**
   * Whether a viewer may see that someone is going to an event (social-model.md,
   * privacy defaults): public for everyone, friends for friends, quiet for nobody.
   * Hosts see everyone on the manage page, which doesn't use this.
   */
  canSeeAttendance(
    visibility: AttendanceVisibility,
    participantId: string,
    viewerId: string | undefined,
    friends: Set<string>,
    blocked: Set<string>,
  ): boolean {
    if (viewerId === participantId) return true;
    if (blocked.has(participantId)) return false;
    if (visibility === 'public') return true;
    if (visibility === 'friends') return !!viewerId && friends.has(participantId);
    return false;
  }
}
