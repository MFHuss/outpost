import { Controller, Get, Injectable, Module } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { startOfLocalDay } from '@outpost/validation';
import { CurrentUser, OptionalAuth, ViewerUser } from '../auth/decorators.js';
import { CommunityRefDto, EventSummaryDto } from '../events/dto.js';
import { EventsModule } from '../events/events.module.js';
import { EventsService } from '../events/events.service.js';
import { summaryInclude, type SummaryEvent } from '../events/event-view.js';
import type { Prisma, User } from '../generated/prisma/client.js';
import { MediaUrls } from '../media/media.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { SensitiveInterestsService } from '../privacy/sensitive-interests.js';
import { SocialGraph } from '../social/graph.js';
import { activeAccount, PersonDto, toPerson } from '../social/person.js';

const HOME_DAYS_AHEAD = 30;
const ANNOUNCEMENT_DAYS = 14;
const YOURS_MAX = 30;
/** The plans offered to a new person: this many, starting within the week Home shows. */
const PICKS_MAX = 3;
const PICKS_DAYS = 7;
const CALGARY = 'America/Edmonton';

class HomeAnnouncementDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: CommunityRefDto }) community!: CommunityRefDto;
  @ApiProperty() body!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class HomeOpenToPlansDto {
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiProperty() text!: string;
  @ApiProperty({ format: 'date-time' }) until!: string;
}

export class HomePickDto {
  @ApiProperty({ type: EventSummaryDto }) event!: EventSummaryDto;
  @ApiProperty({
    enum: ['for_you', 'popular'],
    description:
      'The Explore list it came from. Never which interest matched: that can be a private one.',
  })
  reason!: 'for_you' | 'popular';
}

/** Screen 2.1: your people, chronological, and it ends. */
class HomeDto {
  @ApiProperty({
    type: [EventSummaryDto],
    description:
      'Your own plans, soonest first, up to 30: any in progress, and those starting within 30 days that you host, are going to, asked to join or are on the waitlist for.',
  })
  yours!: EventSummaryDto[];
  @ApiProperty({
    type: [EventSummaryDto],
    description:
      'Events friends are going to or your communities posted, soonest first. Each card carries friendsGoing and community.',
  })
  events!: EventSummaryDto[];
  @ApiProperty({ type: [HomeAnnouncementDto] }) announcements!: HomeAnnouncementDto[];
  @ApiProperty({ type: [HomeOpenToPlansDto] }) openToPlans!: HomeOpenToPlansDto[];
  @ApiProperty({ description: 'True when the person has no friends or communities yet.' })
  newHere!: boolean;
  @ApiPropertyOptional({
    type: [HomePickDto],
    description:
      'Up to three open plans from Explore, starting within seven Calgary days, with a spot free. Only for a person with nothing here: newHere is true and `yours` is empty. Empty for everyone else. Show them as coming from Explore. Added in December 2026: older apps ignore it.',
  })
  picks?: HomePickDto[];
}

/** The rows that make an event one of the person's own plans, as Plans lists them (B088). */
const OWN_SPOT = ['going', 'requested', 'waitlisted'] as const;

const LIVE_PUBLIC: Prisma.EventWhereInput = {
  status: { in: ['open', 'confirmed'] },
  visibility: { in: ['open', 'approval'] },
};

@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraph,
    private readonly events: EventsService,
    private readonly urls: MediaUrls,
    private readonly sensitive: SensitiveInterestsService,
  ) {}

  async home(user: User): Promise<HomeDto> {
    const now = new Date();
    const horizon = new Date(now.getTime() + HOME_DAYS_AHEAD * 86_400_000);
    const [friends, blocked, memberships] = await Promise.all([
      this.graph.friendIds(user.id),
      this.graph.blockedIds(user.id),
      this.prisma.communityMember.findMany({ where: { userId: user.id, status: 'active' } }),
    ]);
    const communityIds = memberships.map((m) => m.communityId);
    const friendList = [...friends].filter((id) => !blocked.has(id));

    const [ownPlans, feed, announcements, open] = await Promise.all([
      this.ownPlans(user, now, horizon),
      this.prisma.event.findMany({
        where: {
          ...LIVE_PUBLIC,
          startsAt: { gte: now, lte: horizon },
          hostUserId: { notIn: [user.id, ...blocked] },
          participations: { none: { userId: user.id, status: { in: [...OWN_SPOT] } } },
          OR: [
            ...(communityIds.length ? [{ communityId: { in: communityIds } }] : []),
            ...(friendList.length
              ? [
                  {
                    participations: {
                      some: {
                        userId: { in: friendList },
                        user: activeAccount,
                        status: 'going' as const,
                        attendanceVisibility: {
                          in: ['friends', 'public'] as ('friends' | 'public')[],
                        },
                      },
                    },
                  },
                ]
              : []),
          ],
        },
        include: summaryInclude,
        orderBy: { startsAt: 'asc' },
        take: 40,
      }),
      communityIds.length
        ? this.prisma.communityAnnouncement.findMany({
            where: {
              communityId: { in: communityIds },
              deletedAt: null,
              // Not by someone in a block with the viewer (T03), as on the community page.
              authorId: { notIn: [...blocked] },
              createdAt: { gte: new Date(now.getTime() - ANNOUNCEMENT_DAYS * 86_400_000) },
              community: { status: 'active' },
            },
            include: { community: { select: { slug: true, name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 10,
          })
        : [],
      friendList.length
        ? this.prisma.profile.findMany({
            where: {
              userId: { in: friendList },
              user: activeAccount,
              openToPlansUntil: { gt: now },
              openToPlansText: { not: null },
            },
            include: { avatarMedia: true },
            orderBy: { openToPlansUntil: 'asc' },
          })
        : [],
    ]);

    const newHere = !friendList.length && !communityIds.length;
    return {
      yours: await this.events.summaries(ownPlans, user),
      // No OR branches means nobody to follow yet; the query above then matches nothing useful.
      events:
        communityIds.length || friendList.length ? await this.events.summaries(feed, user) : [],
      announcements: announcements.map((a) => ({
        id: a.id,
        community: { slug: a.community.slug, name: a.community.name },
        body: a.body,
        createdAt: a.createdAt.toISOString(),
      })),
      openToPlans: open.map((p) => ({
        person: toPerson(p, this.urls),
        text: p.openToPlansText!,
        until: p.openToPlansUntil!.toISOString(),
      })),
      newHere,
      // Exactly when the page has nothing of theirs: someone whose only plan is
      // further off than `yours` reaches still gets some.
      picks: newHere && !ownPlans.length ? await this.picks(user, now) : [],
    };
  }

  /**
   * The person's own live plans in progress or starting by `horizon`, soonest first. Their spots and
   * co-hosted events are read first, by index: as relation filters inside the OR
   * they became subqueries that read the whole events table (D023, as in plans()).
   */
  private async ownPlans(user: User, now: Date, horizon: Date): Promise<SummaryEvent[]> {
    const live = {
      status: { in: ['open', 'confirmed'] },
      endsAt: { gte: now },
      startsAt: { lte: horizon },
    } satisfies Prisma.EventWhereInput;
    const [spots, cohosting] = await Promise.all([
      this.prisma.participation.findMany({
        where: { userId: user.id, status: { in: [...OWN_SPOT] }, event: live },
        select: { eventId: true },
      }),
      this.prisma.eventCohost.findMany({
        where: { userId: user.id, event: live },
        select: { eventId: true },
      }),
    ]);
    const ids = [...spots, ...cohosting].map((r) => r.eventId);
    return this.prisma.event.findMany({
      where: { ...live, OR: [{ hostUserId: user.id }, { id: { in: ids } }] },
      include: summaryInclude,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: YOURS_MAX,
    });
  }

  /**
   * Plans from Explore for a person whose Home would be empty (ADR 0062): their
   * "For you" list, then "Popular in Calgary this week". The same two lists Explore
   * shows, so the same rules (blocks, live and upcoming only), narrowed further
   * before each list is cut: anyone can join, starts within the seven days Home
   * shows, has a spot free, and is not one the person left or was turned down from.
   * These queries run only for the people home() calls it for.
   */
  private async picks(user: User, now: Date): Promise<HomePickDto[]> {
    const narrow: Prisma.EventWhereInput = {
      visibility: 'open',
      startsAt: { gt: now, lt: startOfLocalDay(now, CALGARY, PICKS_DAYS) },
      committedCount: { lt: this.prisma.event.fields.maxSpots },
      participations: { none: { userId: user.id } },
    };
    const picks: HomePickDto[] = [];
    const add = (events: EventSummaryDto[], reason: HomePickDto['reason']) => {
      for (const event of events) {
        if (picks.length === PICKS_MAX) return;
        // A paid event's last spot can be promised to someone on its waitlist.
        if (event.spots.open < 1 || picks.some((p) => p.event.id === event.id)) continue;
        picks.push({ event, reason });
      }
    };
    add(await this.forYou(user, narrow), 'for_you');
    if (picks.length < PICKS_MAX) add(await this.popular(user, narrow), 'popular');
    return picks;
  }

  /** "Popular in Calgary this week": commits in the last 7 days, not clicks (social-model.md). */
  async popular(user?: User, narrow: Prisma.EventWhereInput = {}): Promise<EventSummaryDto[]> {
    const since = new Date(Date.now() - 7 * 86_400_000);
    // Blocked hosts are left out before the top 8 is cut, so they can't take a slot.
    const blocked = user ? await this.graph.blockedIds(user.id) : new Set<string>();
    const rows = await this.prisma.participation.groupBy({
      by: ['eventId'],
      where: {
        status: { in: ['going', 'attended'] },
        committedAt: { gte: since },
        event: {
          ...LIVE_PUBLIC,
          startsAt: { gte: new Date() },
          hostUserId: { notIn: [...blocked] },
          AND: [narrow],
        },
      },
      _count: { _all: true },
    });
    const count = new Map(rows.map((r) => [r.eventId, r._count._all]));
    const starts = await this.prisma.event.findMany({
      where: { id: { in: rows.map((r) => r.eventId) } },
      select: { id: true, startsAt: true },
    });
    // Most commits first; ties by start time, then id, so the order is stable.
    starts.sort(
      (a, b) =>
        count.get(b.id)! - count.get(a.id)! ||
        a.startsAt.getTime() - b.startsAt.getTime() ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const top = starts.slice(0, 8).map((e) => e.id);
    const events = await this.prisma.event.findMany({
      where: { id: { in: top } },
      include: summaryInclude,
    });
    events.sort((a, b) => top.indexOf(a.id) - top.indexOf(b.id));
    return this.events.summaries(events, user);
  }

  /**
   * "For you": upcoming events tagged with the person's public interests and,
   * if they chose to share them privately, their identity interests. The private
   * ones are decrypted in memory for this query only and the read is audited.
   */
  async forYou(user: User, narrow: Prisma.EventWhereInput = {}): Promise<EventSummaryDto[]> {
    const publicIds = (await this.prisma.userInterest.findMany({ where: { userId: user.id } })).map(
      (i) => i.tagId,
    );
    let privateIds: string[] = [];
    try {
      privateIds = await this.sensitive.read(user.id, user.id, 'explore_ranking');
    } catch {
      privateIds = []; // Encryption not configured: public interests only.
    }
    const tagIds = [...new Set([...publicIds, ...privateIds])];
    if (!tagIds.length) return [];
    const blocked = await this.graph.blockedIds(user.id);
    const events = await this.prisma.event.findMany({
      where: {
        ...LIVE_PUBLIC,
        startsAt: { gte: new Date(), lte: new Date(Date.now() + HOME_DAYS_AHEAD * 86_400_000) },
        hostUserId: { notIn: [user.id, ...blocked] },
        tags: { some: { OR: [{ tagId: { in: tagIds } }, { tag: { parentId: { in: tagIds } } }] } },
        AND: [narrow],
      },
      include: summaryInclude,
      orderBy: { startsAt: 'asc' },
      take: 12,
    });
    return this.events.summaries(events, user);
  }
}

@ApiTags('home')
@Controller('v1')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get('home')
  @ApiBearerAuth()
  @ApiOkResponse({ type: HomeDto })
  get(@CurrentUser() user: User): Promise<HomeDto> {
    return this.home.home(user);
  }

  @Get('explore/popular')
  @OptionalAuth()
  @ApiOkResponse({ type: [EventSummaryDto] })
  popular(@ViewerUser() user?: User): Promise<EventSummaryDto[]> {
    return this.home.popular(user);
  }

  @Get('explore/for-you')
  @ApiBearerAuth()
  @ApiOkResponse({ type: [EventSummaryDto] })
  forYou(@CurrentUser() user: User): Promise<EventSummaryDto[]> {
    return this.home.forYou(user);
  }
}

@Module({
  imports: [EventsModule, PrivacyModule],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
