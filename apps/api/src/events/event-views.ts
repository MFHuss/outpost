import { Injectable } from '@nestjs/common';
import type { User } from '../generated/prisma/client.js';
import { MediaUrls } from '../media/media.js';
import { PaymentEngine } from '../payments/engine.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SocialGraph } from '../social/graph.js';
import { activeAccount, personSelect, toPerson, type PersonDto } from '../social/person.js';
import type { EventSummaryDto, GoingDto } from './dto.js';
import {
  afterEventPayment,
  canSeeLocation,
  countsAsThere,
  countsAsThereWhere,
  holdsOffer,
  OFFER_HELD_WHERE,
  toSummary,
  viewerFor,
  type SummaryEvent,
} from './event-view.js';

/** The going list names at most this many people. */
export const GOING_NAMED_MAX = 30;

/**
 * How many people a going list cut short at GOING_NAMED_MAX leaves out, or 0 when it is not cut
 * short. Everyone not named counts, quiet or not, and it is never split, so a long list says no
 * more about who goes quietly than count minus named did (G019).
 */
export function goingMore(count: number, visible: number): number {
  return visible > GOING_NAMED_MAX ? count - GOING_NAMED_MAX : 0;
}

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
    private readonly engine: PaymentEngine,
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
    const now = new Date();
    // Only paid events have a waitlist, so only they can have offers.
    const paidIds = events.filter((e) => e.allInPriceCents > 0).map((e) => e.id);
    const [own, coords, offerCounts] = await Promise.all([
      user && ids.length
        ? this.prisma.participation.findMany({
            where: { userId: user.id, eventId: { in: ids } },
            select: {
              id: true,
              eventId: true,
              status: true,
              paymentState: true,
              offerExpiresAt: true,
            },
          })
        : [],
      this.coordinates([...new Set(events.map((e) => e.venueId).filter((v): v is string => !!v))]),
      paidIds.length
        ? this.prisma.participation.groupBy({
            by: ['eventId'],
            // The rule Waitlist.openOffers counts (OFFER_HELD_WHERE).
            where: { eventId: { in: paidIds }, ...OFFER_HELD_WHERE },
            _count: { _all: true },
          })
        : [],
    ]);
    // Only a state that would read as "not charged" is worth asking about.
    const checking = await this.engine.checkingPayments(
      this.prisma,
      own.filter((r) => afterEventPayment(r.paymentState) === 'unpaid').map((r) => r.id),
    );
    const spots = new Map(
      own.map((r) => [r.eventId, { ...r, paymentChecking: checking.has(r.id) }]),
    );
    const offers = new Map(offerCounts.map((r) => [r.eventId, r._count._all]));
    const byId = new Map(events.map((e) => [e.id, e]));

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
            user: activeAccount,
          },
          include: { user: { select: personSelect } },
          orderBy: { committedAt: 'asc' },
        });
        for (const r of rows) {
          if (blocked.has(r.userId)) continue;
          // After a paid event, only friends who paid count as having gone (OQ-21).
          if (!countsAsThere(byId.get(r.eventId)!, r, now)) continue;
          const list = friendsByEvent.get(r.eventId) ?? [];
          list.push(toPerson(r.user.profile, this.urls));
          friendsByEvent.set(r.eventId, list);
        }
      }
    }

    return events.map((e) => {
      const mine = spots.get(e.id);
      return toSummary(e, viewerFor(e, user?.id, mine, now), {
        urls: this.urls,
        friendsGoing: friendsByEvent.get(e.id) ?? [],
        location: (e.venueId && coords.get(e.venueId)) || null,
        offers: {
          open: offers.get(e.id) ?? 0,
          viewerHasOne: holdsOffer(mine),
        },
      });
    });
  }

  async summary(event: SummaryEvent, user?: User): Promise<EventSummaryDto> {
    return (await this.summaries([event], user))[0]!;
  }

  /**
   * Screen 4.12: everyone counted, only the people this viewer may see named.
   * Once a paid event has ended, only people whose payment was captured count
   * (countsAsThere, OQ-21).
   */
  async going(
    event: { id: string } & Parameters<typeof countsAsThereWhere>[0],
    user?: User,
  ): Promise<GoingDto> {
    // Suspended and deleted accounts are neither named nor counted (API-13).
    const rows = await this.prisma.participation.findMany({
      where: { eventId: event.id, ...countsAsThereWhere(event), user: activeAccount },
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
    const named = visible.slice(0, GOING_NAMED_MAX);
    return {
      count: rows.length,
      named: named.map((r) => toPerson(r.user.profile, this.urls)),
      more: goingMore(rows.length, visible.length),
    };
  }

  canSeeLocation = canSeeLocation;
}
