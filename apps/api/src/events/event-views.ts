import { Injectable } from '@nestjs/common';
import type { User } from '../generated/prisma/client.js';
import { MediaUrls } from '../media/media.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SocialGraph } from '../social/graph.js';
import { personSelect, toPerson, type PersonDto } from '../social/person.js';
import type { EventSummaryDto, GoingDto } from './dto.js';
import { canSeeLocation, toSummary, viewerFor, type SummaryEvent } from './event-view.js';

/**
 * Builds event cards and attendee lists for a viewer: their own status, which
 * friends are going (social-model.md: "2 friends go to this"), and who they may
 * see at all (attendance visibility and blocks).
 */
@Injectable()
export class EventViews {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraph,
    private readonly urls: MediaUrls,
  ) {}

  private async coordinates(venueIds: string[]) {
    if (!venueIds.length) return new Map<string, { lat: number; lng: number }>();
    const rows = await this.prisma.$queryRaw<{ id: string; lat: number; lng: number }[]>`
      SELECT id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
      FROM venues WHERE id = ANY(${venueIds}::uuid[])`;
    return new Map(rows.map((r) => [r.id, { lat: r.lat, lng: r.lng }]));
  }

  async summaries(events: SummaryEvent[], user?: User): Promise<EventSummaryDto[]> {
    const ids = events.map((e) => e.id);
    const [own, coords] = await Promise.all([
      user && ids.length
        ? this.prisma.participation.findMany({
            where: { userId: user.id, eventId: { in: ids } },
            select: { eventId: true, status: true },
          })
        : [],
      this.coordinates([...new Set(events.map((e) => e.venueId).filter((v): v is string => !!v))]),
    ]);
    const statuses = new Map(own.map((r) => [r.eventId, r.status]));

    const friendsByEvent = new Map<string, PersonDto[]>();
    if (user && ids.length) {
      const [friends, blocked] = await Promise.all([
        this.graph.friendIds(user.id),
        this.graph.blockedIds(user.id),
      ]);
      if (friends.size) {
        const rows = await this.prisma.participation.findMany({
          where: {
            eventId: { in: ids },
            userId: { in: [...friends] },
            status: { in: ['going', 'attended'] },
            attendanceVisibility: { in: ['friends', 'public'] },
            // As in going(): suspended and deleted accounts are not named (API-13).
            user: { status: 'active' },
          },
          include: { user: { select: personSelect } },
          orderBy: { committedAt: 'asc' },
        });
        for (const r of rows) {
          if (blocked.has(r.userId)) continue;
          const list = friendsByEvent.get(r.eventId) ?? [];
          list.push(toPerson(r.user.profile, this.urls));
          friendsByEvent.set(r.eventId, list);
        }
      }
    }

    return events.map((e) =>
      toSummary(e, viewerFor(e, user?.id, statuses.get(e.id)), {
        urls: this.urls,
        friendsGoing: friendsByEvent.get(e.id) ?? [],
        location: (e.venueId && coords.get(e.venueId)) || null,
      }),
    );
  }

  async summary(event: SummaryEvent, user?: User): Promise<EventSummaryDto> {
    return (await this.summaries([event], user))[0]!;
  }

  /** Screen 4.12: everyone counted, only the people this viewer may see named. */
  async going(eventId: string, user?: User): Promise<GoingDto> {
    // Suspended and deleted accounts are neither named nor counted (API-13).
    const rows = await this.prisma.participation.findMany({
      where: { eventId, status: { in: ['going', 'attended'] }, user: { status: 'active' } },
      include: { user: { select: personSelect } },
      orderBy: { committedAt: 'asc' },
    });
    const [friends, blocked] = user
      ? await Promise.all([this.graph.friendIds(user.id), this.graph.blockedIds(user.id)])
      : [new Set<string>(), new Set<string>()];
    const visible = rows.filter((r) =>
      this.graph.canSeeAttendance(r.attendanceVisibility, r.userId, user?.id, friends, blocked),
    );
    // Friends first, then everyone else in the order they joined.
    visible.sort((a, b) => Number(friends.has(b.userId)) - Number(friends.has(a.userId)));
    return {
      count: rows.length,
      named: visible.slice(0, 30).map((r) => toPerson(r.user.profile, this.urls)),
    };
  }

  canSeeLocation = canSeeLocation;
}
