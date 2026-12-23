import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { likeLiteral } from '../common/like.js';
import type { CommunityInput, CommunityUpdate } from '@outpost/validation';
import { chatLinkType, startOfLocalDay } from '@outpost/validation';
import { eventSlug } from '../common/slug.js';
import { EventsService } from '../events/events.service.js';
import { summaryInclude } from '../events/event-view.js';
import type { CommunityMember, Prisma, User } from '../generated/prisma/client.js';
import { MediaService, MediaUrls } from '../media/media.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';

/**
 * The community row's lock, taken before a membership's role or status changes
 * (leave, setRole, remove), as account deletion takes it before it picks a host
 * to become owner (G006). None of these paths holds an event lock first.
 */
async function lockCommunity(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM communities WHERE id = ${id}::uuid FOR UPDATE`;
}
import { SocialGraph } from '../social/graph.js';
import { activeAccount, personSelect, toPerson } from '../social/person.js';
import { TaxonomyService, toTagDto } from '../taxonomy/taxonomy.js';
import type {
  CommunityDetailDto,
  CommunitySummaryDto,
  CommunityViewerDto,
  MembersDto,
} from './communities.dto.js';

/** "Regular" = 3 or more events attended (data-model.md: derived, not stored). */
export const REGULAR_THRESHOLD = 3;

const summaryCommunityInclude = {
  tags: { include: { tag: { include: { parent: { select: { slug: true } } } } } },
  coverMedia: { select: { id: true, mime: true, moderationStatus: true } },
  _count: { select: { members: { where: { status: 'active' } } } },
} satisfies Prisma.CommunityInclude;

type SummaryCommunity = Prisma.CommunityGetPayload<{ include: typeof summaryCommunityInclude }>;

const isHost = (m: CommunityMember | null | undefined) =>
  !!m && m.status === 'active' && (m.role === 'owner' || m.role === 'host');

/**
 * A declined request is kept, so the person can ask again only this many days
 * after the decline; until then a host can still let them in (open-questions.md,
 * D006).
 */
export const ASK_AGAIN_AFTER_DAYS = 30;

/**
 * When someone whose request was declined may ask again: from midnight of the
 * 30th day after the decline, in the community's time zone, so the date the
 * page shows holds for the whole day. A declined row keeps the decline time in
 * joinedAt.
 */
export const askAgainFrom = (m: Pick<CommunityMember, 'joinedAt'>, timeZone: string) =>
  startOfLocalDay(m.joinedAt, timeZone, ASK_AGAIN_AFTER_DAYS);

/** A decline that still holds (the person can't ask again, a host can still let them in). */
const declineHolds = (m: CommunityMember, timeZone: string, now = new Date()) =>
  m.status === 'declined' && askAgainFrom(m, timeZone) > now;

const DEFAULT_ZONE = 'America/Edmonton';

@Injectable()
export class CommunitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraph,
    private readonly outbox: OutboxService,
    private readonly urls: MediaUrls,
    private readonly media: MediaService,
    private readonly mediaPurge: MediaPurgeQueue,
    private readonly taxonomy: TaxonomyService,
    private readonly events: EventsService,
  ) {}

  private async checkTags(tagIds?: string[]) {
    if (!tagIds?.length) return;
    const found = await this.prisma.tag.count({ where: { id: { in: tagIds }, status: 'active' } });
    if (found !== new Set(tagIds).size) throw new BadRequestException({ code: 'tag_not_found' });
  }

  private async membership(communityId: string, userId?: string) {
    if (!userId) return null;
    return this.prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId, userId } },
    });
  }

  /** The time zone of each community's city, for dates shown to its members. */
  private async zones(cityIds: string[]) {
    const cities = await this.prisma.city.findMany({
      where: { id: { in: [...new Set(cityIds)] } },
      select: { id: true, timezone: true },
    });
    return new Map(cities.map((c) => [c.id, c.timezone]));
  }

  private async zone(cityId: string) {
    return (await this.zones([cityId])).get(cityId) ?? DEFAULT_ZONE;
  }

  private viewerOf(m: CommunityMember | null, timeZone = DEFAULT_ZONE): CommunityViewerDto {
    if (m && declineHolds(m, timeZone)) {
      return {
        role: 'none',
        privateFollow: false,
        askAgainFrom: askAgainFrom(m, timeZone).toISOString(),
      };
    }
    if (!m || m.status === 'removed' || m.status === 'declined') {
      return { role: 'none', privateFollow: false };
    }
    if (m.status === 'pending') return { role: 'pending', privateFollow: m.privateFollow };
    return { role: m.role, privateFollow: m.privateFollow };
  }

  async summaries(rows: SummaryCommunity[], user?: User): Promise<CommunitySummaryDto[]> {
    const ids = rows.map((c) => c.id);
    const [mine, friends, blocked] = await Promise.all([
      user
        ? this.prisma.communityMember.findMany({
            where: { userId: user.id, communityId: { in: ids } },
          })
        : [],
      user ? this.graph.friendIds(user.id) : new Set<string>(),
      user ? this.graph.blockedIds(user.id) : new Set<string>(),
    ]);
    const friendMembers = friends.size
      ? await this.prisma.communityMember.findMany({
          where: {
            communityId: { in: ids },
            userId: { in: [...friends] },
            status: 'active',
            privateFollow: false,
            user: activeAccount,
            community: { memberListVisibility: { not: 'hidden' } },
          },
          include: { user: { select: personSelect } },
        })
      : [];
    const byId = new Map(mine.map((m) => [m.communityId, m]));
    const zones = mine.some((m) => m.status === 'declined')
      ? await this.zones(rows.map((c) => c.cityId))
      : new Map<string, string>();
    return rows.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      neighbourhood: c.neighbourhood,
      coverUrl: this.urls.url(c.coverMedia),
      tags: c.tags.map((t) => toTagDto(t.tag)),
      joinPolicy: c.joinPolicy,
      memberCount: c._count.members,
      // Friends show only where anyone may see the members, or to a member
      // (API-10): otherwise a card would reveal who belongs to a members-only
      // community, such as a faith or identity group.
      friendsInIt:
        c.memberListVisibility === 'public' || byId.get(c.id)?.status === 'active'
          ? friendMembers
              .filter((f) => f.communityId === c.id && !blocked.has(f.userId))
              .map((f) => toPerson(f.user.profile, this.urls))
          : [],
      viewer: this.viewerOf(byId.get(c.id) ?? null, zones.get(c.cityId)),
    }));
  }

  // Creating and managing (6.3, 6.4) ------------------------------------------

  async create(user: User, input: CommunityInput): Promise<CommunityDetailDto> {
    await this.checkTags(input.tagIds);
    const city = await this.taxonomy.defaultCity();
    const c = await this.prisma.$transaction(async (tx) => {
      if (input.coverMediaId) {
        await this.media.assertAttachable(tx, user.id, input.coverMediaId, 'community_cover');
      }
      return tx.community.create({
        data: {
          slug: eventSlug(input.name),
          name: input.name,
          description: input.description,
          neighbourhood: input.neighbourhood,
          cityId: city.id,
          joinPolicy: input.joinPolicy,
          memberListVisibility: input.memberListVisibility,
          chatLink: input.chatLink,
          coverMediaId: input.coverMediaId ?? null,
          createdById: user.id,
          tags: { create: input.tagIds.map((tagId) => ({ tagId })) },
          members: { create: { userId: user.id, role: 'owner' } },
        },
      });
    });
    return this.detail(c.slug, user);
  }

  private async hostedCommunity(slug: string, user: User) {
    const c = await this.prisma.community.findUnique({ where: { slug } });
    if (!c || c.status !== 'active') throw new NotFoundException({ code: 'community_not_found' });
    const m = await this.membership(c.id, user.id);
    if (!isHost(m)) throw new ForbiddenException({ code: 'not_community_host' });
    return { community: c, member: m! };
  }

  async update(user: User, slug: string, input: CommunityUpdate): Promise<CommunityDetailDto> {
    const { community } = await this.hostedCommunity(slug, user);
    await this.checkTags(input.tagIds);
    await this.prisma.$transaction(async (tx) => {
      // The cover being left, read under the community's row lock (taken before
      // the photo's, as a suspension does), so two edits don't both think they
      // replaced the same one, and an edit can't land on a community just suspended.
      await tx.$queryRaw`SELECT id FROM communities WHERE id = ${community.id}::uuid FOR UPDATE`;
      const current = await tx.community.findUniqueOrThrow({
        where: { id: community.id },
        select: { status: true, coverMediaId: true },
      });
      if (current.status !== 'active') {
        throw new NotFoundException({ code: 'community_not_found' });
      }
      // An unchanged cover is not checked again: a co-host may not own it (as for events).
      const changed =
        input.coverMediaId !== undefined && input.coverMediaId !== current.coverMediaId;
      if (changed && input.coverMediaId) {
        await this.media.assertAttachable(tx, user.id, input.coverMediaId, 'community_cover');
      }
      await tx.community.update({
        where: { id: community.id },
        data: {
          name: input.name,
          description: input.description,
          neighbourhood: input.neighbourhood,
          joinPolicy: input.joinPolicy,
          memberListVisibility: input.memberListVisibility,
          chatLink: input.chatLink,
          coverMediaId: input.coverMediaId,
          ...(input.tagIds && {
            tags: { deleteMany: {}, create: input.tagIds.map((tagId) => ({ tagId })) },
          }),
        },
      });
      // Removed or replaced: the old cover leaves the bucket and the CDN.
      if (changed) await this.mediaPurge.purgeIfUnused(tx, current.coverMediaId);
    });
    return this.detail(slug, user);
  }

  // Reading (6.1, 6.2, Explore) ------------------------------------------------

  async detail(slug: string, user?: User): Promise<CommunityDetailDto> {
    const c = await this.prisma.community.findUnique({
      where: { slug },
      include: summaryCommunityInclude,
    });
    if (!c || c.status === 'suspended')
      throw new NotFoundException({ code: 'community_not_found' });
    const mine = await this.membership(c.id, user?.id);
    const host = isHost(mine);
    const member = !!mine && mine.status === 'active';
    const listVisible = this.listVisibleTo(c.memberListVisibility, member, host);

    const [summary] = await this.summaries([c], user);
    const [hostRows, upcoming, announcements, pendingRows, regulars] = await Promise.all([
      this.prisma.communityMember.findMany({
        where: {
          communityId: c.id,
          status: 'active',
          user: activeAccount,
          role: { in: ['owner', 'host'] },
        },
        include: { user: { select: personSelect } },
      }),
      this.prisma.event.findMany({
        where: {
          communityId: c.id,
          status: { in: ['open', 'confirmed'] },
          endsAt: { gte: new Date() },
          visibility: { in: ['open', 'approval'] },
        },
        include: summaryInclude,
        orderBy: { startsAt: 'asc' },
        take: 20,
      }),
      this.prisma.communityAnnouncement.findMany({
        where: { communityId: c.id, deletedAt: null },
        include: { author: { select: personSelect } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      host
        ? this.prisma.communityMember.findMany({
            where: { communityId: c.id, status: 'pending', user: activeAccount },
            select: { userId: true },
          })
        : [],
      listVisible ? this.regulars(c.id) : [],
    ]);
    const blocked = user ? await this.graph.blockedIds(user.id) : new Set<string>();

    return {
      ...summary!,
      memberListVisibility: c.memberListVisibility,
      // Members only, and only a link the registry still accepts: one saved before the
      // known-host check stays stored but hidden until the host saves a valid one (ADR 0047).
      // Hosts see what is stored, so an old link can be fixed rather than lost (review of #52).
      chatLink: host ? c.chatLink : member && chatLinkType(c.chatLink) ? c.chatLink : null,
      chatLinkHidden: host && !!c.chatLink && !chatLinkType(c.chatLink),
      hosts: hostRows
        .filter((h) => !blocked.has(h.userId))
        .map((h) => toPerson(h.user.profile, this.urls)),
      regulars: regulars.filter((r) => !blocked.has(r.id)).map((r) => r.person),
      // Events by a host the viewer blocked, or who blocked them, are left out (T03).
      upcoming: await this.events.summaries(
        upcoming.filter((e) => !blocked.has(e.hostUserId)),
        user,
      ),
      // A block hides each from the other everywhere, including posts (T03).
      announcements: announcements
        .filter((a) => !blocked.has(a.authorId))
        .map((a) => ({
          id: a.id,
          body: a.body,
          author: toPerson(a.author.profile, this.urls),
          createdAt: a.createdAt.toISOString(),
        })),
      // The same people as the host's pending list in members(), so the two agree.
      pendingRequests: pendingRows.filter((r) => !blocked.has(r.userId)).length,
      status: c.status,
      coverMediaId: host ? c.coverMediaId : null,
    };
  }

  private listVisibleTo(visibility: string, member: boolean, host: boolean) {
    return visibility === 'public' || (visibility === 'members' && member) || host;
  }

  /**
   * Members who attended 3+ of the community's events, excluding private follows.
   * Only attendances that were not quiet count: going quietly means never named.
   */
  private async regulars(communityId: string) {
    const rows = await this.prisma.$queryRaw<{ user_id: string; n: bigint }[]>`
      SELECT p.user_id, COUNT(*) AS n
      FROM participations p
      JOIN events e ON e.id = p.event_id
      JOIN community_members m ON m.community_id = e.community_id AND m.user_id = p.user_id
      WHERE e.community_id = ${communityId}::uuid AND p.status = 'attended'
        AND p.attendance_visibility <> 'quiet'
        AND m.status = 'active' AND m.private_follow = false
      GROUP BY p.user_id
      HAVING COUNT(*) >= ${REGULAR_THRESHOLD}
      ORDER BY n DESC
      LIMIT 12`;
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.user_id) }, status: 'active' },
      select: { id: true, ...personSelect },
    });
    return users.map((u) => ({ id: u.id, person: toPerson(u.profile, this.urls) }));
  }

  /** Screen 6.2. Private follows are never listed; hidden lists show to hosts only. */
  async members(slug: string, user: User): Promise<MembersDto> {
    const c = await this.prisma.community.findUnique({ where: { slug } });
    if (!c || c.status !== 'active') throw new NotFoundException({ code: 'community_not_found' });
    const mine = await this.membership(c.id, user.id);
    const host = isHost(mine);
    const member = !!mine && mine.status === 'active';
    const count = await this.prisma.communityMember.count({
      where: { communityId: c.id, status: 'active' },
    });
    const [pending, declinedRows] = host
      ? await Promise.all([
          this.prisma.communityMember.findMany({
            where: { communityId: c.id, status: 'pending', user: activeAccount },
            include: { user: { select: personSelect } },
            orderBy: { joinedAt: 'asc' },
          }),
          this.prisma.communityMember.findMany({
            where: {
              communityId: c.id,
              status: 'declined',
              // A little more than the window; declineHolds below is exact.
              joinedAt: { gt: new Date(Date.now() - (ASK_AGAIN_AFTER_DAYS + 2) * 86_400_000) },
              user: activeAccount,
            },
            include: { user: { select: personSelect } },
            orderBy: { joinedAt: 'desc' },
            take: 50,
          }),
        ])
      : [[], []];
    // Only declines that still hold, and nobody in a block either way with this
    // host (pending or declined): they couldn't decide on them (decide), so they
    // aren't offered it. Suspended accounts are left out by the queries above.
    const [timeZone, hidden] =
      pending.length || declinedRows.length
        ? await Promise.all([this.zone(c.cityId), this.graph.blockedIds(user.id)])
        : [DEFAULT_ZONE, new Set<string>()];
    const declined = declinedRows
      .filter((p) => declineHolds(p, timeZone) && !hidden.has(p.userId))
      .map((p) => toPerson(p.user.profile, this.urls));
    const asking = pending
      .filter((p) => !hidden.has(p.userId))
      .map((p) => toPerson(p.user.profile, this.urls));
    if (!this.listVisibleTo(c.memberListVisibility, member, host)) {
      return { visible: false, count, members: [], pending: asking, declined };
    }
    const [rows, friends, blocked] = await Promise.all([
      this.prisma.communityMember.findMany({
        where: {
          communityId: c.id,
          status: 'active',
          OR: [{ privateFollow: false }, { userId: user.id }],
        },
        include: { user: { select: { status: true, ...personSelect } } },
        orderBy: { joinedAt: 'asc' },
        take: 200,
      }),
      this.graph.friendIds(user.id),
      this.graph.blockedIds(user.id),
    ]);
    const order = { owner: 0, host: 1, member: 2 } as const;
    return {
      visible: true,
      count,
      members: rows
        .filter((r) => !blocked.has(r.userId) && r.user.status === 'active')
        .map((r) => ({
          person: toPerson(r.user.profile, this.urls),
          role: r.role,
          friend: friends.has(r.userId),
        }))
        // Hosts first, then friends, then everyone else (social-model.md).
        .sort((a, b) => order[a.role] - order[b.role] || Number(b.friend) - Number(a.friend)),
      pending: asking,
      declined,
    };
  }

  /** Explore's community browse, by tag (including child tags) or name. */
  async list(query: { tag?: string; q?: string }, user?: User): Promise<CommunitySummaryDto[]> {
    const rows = await this.prisma.community.findMany({
      where: {
        status: 'active',
        ...(query.tag && {
          tags: { some: { tag: { OR: [{ slug: query.tag }, { parent: { slug: query.tag } }] } } },
        }),
        ...(query.q && { name: { contains: likeLiteral(query.q), mode: 'insensitive' } }),
      },
      include: summaryCommunityInclude,
      orderBy: { name: 'asc' },
      take: 50,
    });
    return this.summaries(rows, user);
  }

  /** Screen 3.6: "People in X also go to...", from co-membership, never private follows. */
  async related(slug: string, user?: User): Promise<CommunitySummaryDto[]> {
    const c = await this.prisma.community.findUnique({ where: { slug } });
    // A removed community answers 404 here as on every other route (ADR 0056).
    if (!c || c.status !== 'active') throw new NotFoundException({ code: 'community_not_found' });
    const rows = await this.prisma.$queryRaw<{ community_id: string; shared: bigint }[]>`
      SELECT other.community_id, COUNT(*) AS shared
      FROM community_members mine
      JOIN community_members other ON other.user_id = mine.user_id AND other.community_id <> mine.community_id
      JOIN communities oc ON oc.id = other.community_id
      WHERE mine.community_id = ${c.id}::uuid
        AND mine.status = 'active' AND mine.private_follow = false
        AND other.status = 'active' AND other.private_follow = false
        AND oc.status = 'active'
      GROUP BY other.community_id
      HAVING COUNT(*) >= 2
      ORDER BY shared DESC
      LIMIT 6`;
    const found = await this.prisma.community.findMany({
      where: { id: { in: rows.map((r) => r.community_id) } },
      include: summaryCommunityInclude,
    });
    const order = new Map(rows.map((r, i) => [r.community_id, i]));
    found.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    return this.summaries(found, user);
  }

  async mine(user: User): Promise<CommunitySummaryDto[]> {
    const rows = await this.prisma.community.findMany({
      where: {
        status: 'active',
        members: { some: { userId: user.id, status: { in: ['active', 'pending'] } } },
      },
      include: summaryCommunityInclude,
      orderBy: { name: 'asc' },
    });
    return this.summaries(rows, user);
  }

  // Following (6.1) -------------------------------------------------------------

  async follow(user: User, slug: string, privateFollow: boolean): Promise<CommunityViewerDto> {
    const c = await this.prisma.community.findUnique({ where: { slug } });
    if (!c || c.status !== 'active') throw new NotFoundException({ code: 'community_not_found' });
    const existing = await this.membership(c.id, user.id);
    if (existing?.status === 'active' || existing?.status === 'pending') {
      const updated = await this.prisma.communityMember.update({
        where: { communityId_userId: { communityId: c.id, userId: user.id } },
        data: { privateFollow },
      });
      return this.viewerOf(updated);
    }
    if (existing?.status === 'removed')
      throw new ForbiddenException({ code: 'removed_from_community' });
    // A decline holds for a while, so asking again does not put the same request
    // back in front of every host at once (D006). Once the community is open,
    // following asks nobody, so the decline no longer stands in the way.
    if (
      c.joinPolicy !== 'open' &&
      existing?.status === 'declined' &&
      declineHolds(existing, await this.zone(c.cityId))
    ) {
      throw new ConflictException({ code: 'community_request_declined' });
    }
    const status = c.joinPolicy === 'open' ? ('active' as const) : ('pending' as const);
    const m = await this.prisma.$transaction(async (tx) => {
      const data = { status, privateFollow, joinedAt: new Date() };
      const row = existing
        ? await tx.communityMember.update({
            where: { communityId_userId: { communityId: c.id, userId: user.id } },
            data: { ...data, role: 'member' },
          })
        : await tx.communityMember.create({
            data: { communityId: c.id, userId: user.id, ...data },
          });
      if (status === 'pending') {
        await this.outbox.add(
          tx,
          'notifications.community_requested',
          { type: 'community', id: c.id },
          {
            communityId: c.id,
            userId: user.id,
          },
        );
      }
      return row;
    });
    return this.viewerOf(m);
  }

  async leave(user: User, slug: string): Promise<CommunityViewerDto> {
    const c = await this.prisma.community.findUnique({ where: { slug } });
    if (!c) throw new NotFoundException({ code: 'community_not_found' });
    // Under the community row's lock, as account deletion takes it before it picks
    // a host to become owner: a host leaving at that moment waits, or is gone first.
    await this.prisma.$transaction(async (tx) => {
      await lockCommunity(tx, c.id);
      const m = await tx.communityMember.findUnique({
        where: { communityId_userId: { communityId: c.id, userId: user.id } },
      });
      if (m?.role === 'owner') {
        const owners = await tx.communityMember.count({
          where: { communityId: c.id, role: 'owner', status: 'active' },
        });
        if (owners <= 1) throw new ConflictException({ code: 'last_owner' });
      }
      await tx.communityMember.deleteMany({
        where: { communityId: c.id, userId: user.id, status: { in: ['active', 'pending'] } },
      });
    });
    return { role: 'none', privateFollow: false };
  }

  // Hosts (6.4, 6.5) ------------------------------------------------------------

  /**
   * A private follower the hosts' lists leave out (members()): an active member
   * with private follow on. Hosts are listed publicly on the community page
   * whatever they chose, so only a plain member is hidden, and never from themself.
   */
  private hiddenFrom(
    m: { userId: string; status: string; role: string; privateFollow: boolean },
    viewer: User,
  ) {
    return (
      m.status === 'active' && m.privateFollow && m.role === 'member' && m.userId !== viewer.id
    );
  }

  /**
   * The member a host names, answering like no membership at all for a name
   * nobody has, no row, or a private follower (F001): the answer must not tell a
   * host who follows privately. A private follower can't be made a host either,
   * until they turn private follow off themselves.
   */
  private async memberByUsername(communityId: string, username: string, viewer: User) {
    const profile = await this.prisma.profile.findUnique({ where: { username } });
    const m = profile && (await this.membership(communityId, profile.userId));
    if (!m || this.hiddenFrom(m, viewer)) throw new NotFoundException({ code: 'not_a_member' });
    return m;
  }

  async decide(user: User, slug: string, username: string, approve: boolean) {
    const { community } = await this.hostedCommunity(slug, user);
    const m = await this.prisma.communityMember.findFirst({
      where: { communityId: community.id, user: { profile: { username } } },
      include: { user: { select: { status: true } } },
    });
    // A request the host can act on: pending, or declined while the decline holds
    // (after that they can ask again themselves).
    const open =
      m?.status === 'pending' ||
      (m?.status === 'declined' && declineHolds(m, await this.zone(community.cityId)));
    // A request the host's lists leave out (members()) answers like no request at
    // all: no such name, a closed account, nothing asked, a suspended account or a
    // block either way. So the answer can't tell a block from the rest (D002).
    // A private follower is left out too, so it can't be told from a stranger (F001).
    if (
      !m ||
      this.hiddenFrom(m, user) ||
      (open && (m.user.status !== 'active' || (await this.graph.isBlocked(user.id, m.userId))))
    ) {
      throw new NotFoundException({ code: 'not_a_member' });
    }
    // A host can still let in someone they declined (D006); a decline needs a request.
    if (!open || (!approve && m.status === 'declined')) {
      throw new ConflictException({ code: 'request_already_decided' });
    }
    await this.prisma.$transaction(async (tx) => {
      if (approve) {
        await tx.communityMember.update({
          where: { communityId_userId: { communityId: community.id, userId: m.userId } },
          data: { status: 'active', joinedAt: new Date() },
        });
        await this.outbox.add(
          tx,
          'notifications.community_approved',
          { type: 'community', id: community.id },
          {
            communityId: community.id,
            userId: m.userId,
          },
        );
      } else {
        // Kept, with the time of the decline, so the request can't be sent again at once.
        await tx.communityMember.update({
          where: { communityId_userId: { communityId: community.id, userId: m.userId } },
          data: { status: 'declined', joinedAt: new Date() },
        });
      }
    });
    return this.members(slug, user);
  }

  /** Owners can make or unmake hosts; hosts can remove members. */
  async setRole(user: User, slug: string, username: string, role: 'host' | 'member') {
    const { community, member } = await this.hostedCommunity(slug, user);
    if (member.role !== 'owner') throw new ForbiddenException({ code: 'owner_only' });
    const m = await this.memberByUsername(community.id, username, user);
    if (m.role === 'owner' || m.status !== 'active')
      throw new ConflictException({ code: 'cannot_change_role' });
    await this.prisma.$transaction(async (tx) => {
      // Locked as account deletion locks it; a host made owner meanwhile stays one.
      await lockCommunity(tx, community.id);
      const { count } = await tx.communityMember.updateMany({
        where: { communityId: community.id, userId: m.userId, role: { not: 'owner' } },
        data: { role },
      });
      if (!count) throw new ConflictException({ code: 'cannot_change_role' });
    });
    return this.members(slug, user);
  }

  async remove(user: User, slug: string, username: string) {
    const { community, member } = await this.hostedCommunity(slug, user);
    const m = await this.memberByUsername(community.id, username, user);
    if (m.role === 'owner' || (m.role === 'host' && member.role !== 'owner')) {
      throw new ForbiddenException({ code: 'cannot_remove' });
    }
    await this.prisma.$transaction(async (tx) => {
      // Locked as account deletion locks it; a host made owner meanwhile can't be removed.
      await lockCommunity(tx, community.id);
      const { count } = await tx.communityMember.updateMany({
        where: { communityId: community.id, userId: m.userId, role: { not: 'owner' } },
        data: { status: 'removed', role: 'member' },
      });
      if (!count) throw new ForbiddenException({ code: 'cannot_remove' });
    });
    return this.members(slug, user);
  }

  async announce(user: User, slug: string, body: string) {
    const { community } = await this.hostedCommunity(slug, user);
    await this.prisma.communityAnnouncement.create({
      data: { communityId: community.id, authorId: user.id, body },
    });
    return this.detail(slug, user);
  }

  async deleteAnnouncement(user: User, slug: string, id: string) {
    const { community } = await this.hostedCommunity(slug, user);
    const a = await this.prisma.communityAnnouncement.findUnique({ where: { id } });
    if (!a || a.communityId !== community.id)
      throw new NotFoundException({ code: 'announcement_not_found' });
    await this.prisma.communityAnnouncement.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return this.detail(slug, user);
  }

  /** For the event form: communities this person can post events under. */
  async hostedBy(user: User) {
    const rows = await this.prisma.communityMember.findMany({
      where: {
        userId: user.id,
        status: 'active',
        role: { in: ['owner', 'host'] },
        community: { status: 'active' },
      },
      include: { community: { select: { id: true, slug: true, name: true } } },
    });
    return rows.map((r) => r.community);
  }
}
