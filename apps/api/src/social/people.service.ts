import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventsService } from '../events/events.service.js';
import { ParticipationService } from '../events/participation.service.js';
import {
  countsAsThere,
  countsAsThereWhere,
  eventHasEnded,
  summaryInclude,
} from '../events/event-view.js';
import type { AttendanceVisibility, TagCategory, User } from '../generated/prisma/client.js';
import { MediaUrls } from '../media/media.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toTagDto } from '../taxonomy/taxonomy.js';
import { emailHash } from '../identity/email-hash.js';
import { ensureUserSettings } from '../identity/user-settings.js';
import { friendPair, SocialGraph } from './graph.js';
import { personSelect, toPerson } from './person.js';
import type { CrewDto, MyPeopleDto, PersonProfileDto } from './people.dto.js';

export const CREWS_MAX = 20;
export const CREW_SIZE_MAX = 30;

@Injectable()
export class PeopleService {
  private readonly logger = new Logger(PeopleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraph,
    private readonly outbox: OutboxService,
    private readonly urls: MediaUrls,
    private readonly events: EventsService,
    private readonly participation: ParticipationService,
  ) {}

  /**
   * Any account behind a username, whatever its state and whatever it did about
   * the viewer; null for a name nobody holds (unknown, or freed by a deletion).
   * For block, unblock and mute only: their answer is the same in every case, so
   * it never tells the viewer they were blocked or that an account is suspended
   * (D002 review).
   */
  private async account(username: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { username },
      select: { userId: true, user: { select: { status: true, email: true } } },
    });
    return profile && profile.user.status !== 'deleted' ? profile : null;
  }

  /** Finds an active person by username, never someone who blocked the viewer. */
  private async target(viewer: User, username: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { username },
      include: { user: true, avatarMedia: true },
    });
    if (!profile || profile.user.status !== 'active') {
      throw new NotFoundException({ code: 'person_not_found' });
    }
    const blockedByThem = await this.prisma.block.findUnique({
      where: { blockerId_blockedId: { blockerId: profile.userId, blockedId: viewer.id } },
    });
    if (blockedByThem) throw new NotFoundException({ code: 'person_not_found' });
    return profile;
  }

  /** Screen 7.1. Strangers see name, photo, interests and communities; friends also see plans. */
  async profile(viewer: User, username: string): Promise<PersonProfileDto> {
    const p = await this.target(viewer, username);
    const rel = await this.graph.relationship(viewer.id, p.userId);
    const [interests, memberships, metAt, mute] = await Promise.all([
      this.prisma.userInterest.findMany({
        where: { userId: p.userId },
        include: { tag: { include: { parent: { select: { slug: true } } } } },
      }),
      this.prisma.communityMember.findMany({
        where: {
          userId: p.userId,
          status: 'active',
          community: { status: 'active' },
          // Private follows are never shown to anyone else (identity-communities.md).
          ...(rel.self ? {} : { privateFollow: false }),
        },
        include: { community: { select: { slug: true, name: true, memberListVisibility: true } } },
      }),
      // A removed event's title is not shown again (ADR 0056).
      rel.metAtEventId
        ? this.prisma.event.findFirst({
            where: { id: rel.metAtEventId, removedAt: null },
            select: { slug: true, title: true, startsAt: true },
          })
        : null,
      this.prisma.inviteMute.findUnique({
        where: { userId_mutedUserId: { userId: viewer.id, mutedUserId: p.userId } },
      }),
    ]);

    // Upcoming plans the viewer may see: their own, or ones whose visibility allows it.
    let plans: PersonProfileDto['plans'] = [];
    if (!rel.blocked) {
      const visibility: AttendanceVisibility[] = rel.self
        ? ['friends', 'public', 'quiet']
        : rel.friends
          ? ['friends', 'public']
          : ['public'];
      // Events by a host in a block with the viewer are left out, as on Home and
      // Explore (T03, OQ-3). Your own plans are yours to see.
      const blocked = rel.self ? [] : [...(await this.graph.blockedIds(viewer.id))];
      const rows = await this.prisma.event.findMany({
        where: {
          ...(blocked.length && { hostUserId: { notIn: blocked } }),
          status: { in: ['open', 'confirmed'] },
          endsAt: { gte: new Date() },
          visibility: rel.self ? undefined : { in: ['open', 'approval'] },
          participations: {
            some: { userId: p.userId, status: 'going', attendanceVisibility: { in: visibility } },
          },
        },
        include: summaryInclude,
        orderBy: { startsAt: 'asc' },
        take: 10,
      });
      plans = await this.events.summaries(rows, viewer);
    }

    const openToPlans =
      (rel.friends || rel.self) &&
      p.openToPlansText &&
      p.openToPlansUntil &&
      p.openToPlansUntil > new Date()
        ? { text: p.openToPlansText, until: p.openToPlansUntil.toISOString() }
        : null;

    return {
      person: {
        ...toPerson(p, this.urls),
        id: p.userId,
        bio: p.bio,
        pronouns: p.pronouns,
        neighbourhood: p.neighbourhood,
        newToCity: !!p.newToCitySince && Date.now() - p.newToCitySince.getTime() < 365 * 86_400_000,
        verified: p.verificationStatus === 'verified',
      },
      relationship: {
        self: rel.self,
        friends: rel.friends,
        saved: rel.saved,
        savedMe: rel.savedMe,
        blocked: rel.iBlocked,
        invitesMuted: !!mute,
        metAt: metAt
          ? { eventSlug: metAt.slug, eventTitle: metAt.title, date: metAt.startsAt.toISOString() }
          : null,
      },
      interests: interests.map((i) => toTagDto(i.tag)),
      communities: memberships
        .filter((m) => rel.self || m.community.memberListVisibility === 'public')
        .map((m) => ({ slug: m.community.slug, name: m.community.name })),
      plans,
      openToPlans,
    };
  }

  /** Saving someone is the friend request; two saves make friends (social-model.md). */
  async save(viewer: User, username: string, metAtEventId?: string) {
    const p = await this.target(viewer, username);
    if (p.userId === viewer.id) throw new BadRequestException({ code: 'cannot_save_self' });
    if (await this.graph.isBlocked(viewer.id, p.userId)) {
      throw new ForbiddenException({ code: 'blocked' });
    }
    if (metAtEventId) await this.assertMetAt(viewer.id, p.userId, metAtEventId);

    const friends = await this.prisma.$transaction(async (tx) => {
      // One lock per pair, so two people saving each other at the same moment
      // see each other's save and become friends.
      const pair = [viewer.id, p.userId].sort().join(':');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`saves:${pair}`}, 0))`;
      const existing = await tx.personSave.findUnique({
        where: { saverId_savedId: { saverId: viewer.id, savedId: p.userId } },
      });
      if (existing) {
        // Saving again heals a pair whose friendship was missed (before the lock above).
        const back = await tx.personSave.findUnique({
          where: { saverId_savedId: { saverId: p.userId, savedId: viewer.id } },
        });
        if (back) {
          await tx.friendship.createMany({
            data: [friendPair(viewer.id, p.userId)],
            skipDuplicates: true,
          });
        }
        return null;
      }
      await tx.personSave.create({
        data: { saverId: viewer.id, savedId: p.userId, metAtEventId: metAtEventId ?? null },
      });
      const back = await tx.personSave.findUnique({
        where: { saverId_savedId: { saverId: p.userId, savedId: viewer.id } },
      });
      if (back) {
        await tx.friendship.createMany({
          data: [friendPair(viewer.id, p.userId)],
          skipDuplicates: true,
        });
      }
      await this.outbox.add(
        tx,
        'notifications.person_saved',
        { type: 'user', id: p.userId },
        {
          saverId: viewer.id,
          savedId: p.userId,
          friends: !!back,
        },
      );
      return !!back;
    });
    return { saved: true, friends: friends ?? (await this.graph.areFriends(viewer.id, p.userId)) };
  }

  /**
   * "Save people you met" only offers people who were really at the same event,
   * after it ended, and by the same rule as the after-event list (peopleAtEvent):
   * someone who went quietly counts as not there, except to the host. The answer
   * is the same either way, so a save can't be used to ask who is going (T02).
   */
  private async assertMetAt(viewerId: string, otherId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { hostUserId: true, status: true, endsAt: true, allInPriceCents: true },
    });
    const notMet = new BadRequestException({ code: 'not_at_same_event' });
    if (!event || !eventHasEnded(event)) throw notMet;
    const viewerIsHost = event.hostUserId === viewerId;
    const there = async (userId: string, quietCounts: boolean) =>
      event.hostUserId === userId ||
      (await this.prisma.participation.count({
        where: {
          eventId,
          userId,
          // On a paid event, only people whose payment was captured (OQ-21).
          ...countsAsThereWhere(event),
          ...(quietCounts ? {} : { attendanceVisibility: { not: 'quiet' as const } }),
        },
      })) > 0;
    if (!(await there(viewerId, true)) || !(await there(otherId, viewerIsHost))) throw notMet;
  }

  /** Un-saving also ends the friendship and takes each out of the other's crews. */
  async unsave(viewer: User, username: string) {
    const p = await this.target(viewer, username);
    await this.prisma.$transaction(async (tx) => {
      await tx.personSave.deleteMany({ where: { saverId: viewer.id, savedId: p.userId } });
      await this.breakFriendship(tx, viewer.id, p.userId);
    });
    return { saved: false, friends: false };
  }

  private async breakFriendship(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    a: string,
    b: string,
  ) {
    await tx.friendship.deleteMany({ where: friendPair(a, b) });
    await tx.crewMember.deleteMany({
      where: {
        OR: [
          { userId: b, crew: { ownerId: a } },
          { userId: a, crew: { ownerId: b } },
        ],
      },
    });
  }

  /**
   * Screen 10.2. Works whoever blocked first (D002): someone who blocked you
   * must not be able to stop you blocking them. The answer is the same for an
   * active account, one that blocked you, a suspended one and a name nobody
   * holds, and the block is stored for every account that exists, so neither
   * this answer nor the blocked list tells those apart (see myPeople).
   */
  async block(viewer: User, username: string) {
    const p = await this.account(username);
    if (!p) return { blocked: true };
    if (p.userId === viewer.id) throw new BadRequestException({ code: 'cannot_block_self' });
    await this.prisma.$transaction(async (tx) => {
      await tx.block.createMany({
        data: [{ blockerId: viewer.id, blockedId: p.userId }],
        skipDuplicates: true,
      });
      await tx.personSave.deleteMany({
        where: {
          OR: [
            { saverId: viewer.id, savedId: p.userId },
            { saverId: p.userId, savedId: viewer.id },
          ],
        },
      });
      await this.breakFriendship(tx, viewer.id, p.userId);
      await tx.eventInvite.updateMany({
        where: {
          status: 'sent',
          OR: [
            { fromUserId: viewer.id, toUserId: p.userId },
            { fromUserId: p.userId, toUserId: viewer.id },
          ],
        },
        data: { status: 'dismissed' },
      });
    });
    await this.endSpotsAcrossBlock(viewer.id, p.userId);
    return { blocked: true };
  }

  /**
   * A block hides the host's event from the guest (and the guest from the host),
   * so a spot one holds at the other's upcoming event would be one they can no
   * longer open or leave. Free spots and requests end through the normal leave,
   * and so does a place on a paid event's waitlist (offer included): it holds no
   * money, and the spot passes to the next person as when they leave themselves,
   * with no notice to them (E012). Paid spots are left alone for now: what a
   * block means for a hold or a charge is for the payments flow to decide
   * (open-questions.md).
   */
  private async endSpotsAcrossBlock(a: string, b: string) {
    const spots = await this.prisma.participation.findMany({
      where: {
        event: { startsAt: { gt: new Date() }, status: { in: ['open', 'confirmed'] } },
        AND: [
          {
            OR: [
              { status: 'waitlisted' },
              {
                status: { in: ['going', 'requested'] },
                paymentState: null,
                event: { priceCents: 0 },
              },
            ],
          },
          {
            OR: [
              { userId: a, event: { hostUserId: b } },
              { userId: b, event: { hostUserId: a } },
            ],
          },
        ],
      },
      include: { user: true },
    });
    for (const spot of spots) {
      try {
        // Read again under the event's lock: a waitlist place whose offer was taken
        // meanwhile is now a paid spot, which stays (as above).
        await this.participation.leave(
          spot.user,
          spot.eventId,
          {},
          spot.status === 'waitlisted' ? ['waitlisted'] : ['going', 'requested'],
        );
      } catch (err) {
        // Started, left or paid for in the meantime: nothing left to end.
        if (err instanceof ConflictException || err instanceof NotFoundException) continue;
        // Anything else: the other places still end. Logged without names.
        this.logger.error(
          `Ending a place across a block failed for participation ${spot.id}: ${(err as Error)?.name}`,
        );
      }
    }
  }

  /** Same answer whatever the account's state, like block. */
  async unblock(viewer: User, username: string) {
    const p = await this.account(username);
    if (p) await this.lift(viewer, p.userId);
    return { blocked: false };
  }

  /**
   * Unblock from a blocked-list entry that shows no name (myPeople): the entry
   * carries only the user id. An id the viewer did not block changes nothing.
   */
  async unblockById(viewer: User, userId: string) {
    await this.lift(viewer, userId);
    return { blocked: false };
  }

  private async lift(viewer: User, blockedId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: blockedId },
      select: { email: true },
    });
    await this.prisma.$transaction([
      this.prisma.block.deleteMany({ where: { blockerId: viewer.id, blockedId } }),
      // A block carried over from their deleted account (WRK-15) is lifted too,
      // or it would come back if they deleted this one and signed up again (D025).
      ...(user
        ? [
            this.prisma.blockTombstone.deleteMany({
              where: { blockerId: viewer.id, blockedEmailHash: emailHash(user.email) },
            }),
          ]
        : []),
    ]);
  }

  /** Like block: works whoever blocked whom (D002), same answer in every case. */
  async muteInvites(viewer: User, username: string, mute: boolean) {
    const p = await this.account(username);
    if (!p || p.userId === viewer.id) return { muted: mute };
    if (mute) {
      await this.prisma.inviteMute.createMany({
        data: [{ userId: viewer.id, mutedUserId: p.userId }],
        skipDuplicates: true,
      });
    } else {
      await this.prisma.inviteMute.deleteMany({
        where: { userId: viewer.id, mutedUserId: p.userId },
      });
    }
    return { muted: mute };
  }

  /** Screen 7.3: friends, people I met (saved, not mutual), people who saved me, blocked. */
  async myPeople(viewer: User): Promise<MyPeopleDto> {
    const [friendIds, mine, theirs, blocks, mutes] = await Promise.all([
      this.graph.friendIds(viewer.id),
      this.prisma.personSave.findMany({
        where: { saverId: viewer.id },
        include: { saved: { select: { id: true, status: true, ...personSelect } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.personSave.findMany({
        where: { savedId: viewer.id },
        include: { saver: { select: { id: true, status: true, ...personSelect } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.block.findMany({ where: { blockerId: viewer.id } }),
      this.prisma.inviteMute.findMany({ where: { userId: viewer.id } }),
    ]);
    const metEvents = new Map(
      (
        await this.prisma.event.findMany({
          where: {
            id: { in: mine.map((m) => m.metAtEventId).filter((x): x is string => !!x) },
            // A removed event is not named; the saved person still is (ADR 0056).
            removedAt: null,
          },
          select: { id: true, slug: true, title: true },
        })
      ).map((e) => [e.id, e]),
    );
    const blockedIds = blocks.map((b) => b.blockedId);
    const [blockedProfiles, blockedMe] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: blockedIds } },
        select: { id: true, status: true, ...personSelect },
      }),
      this.prisma.block.findMany({
        where: { blockerId: { in: blockedIds }, blockedId: viewer.id },
        select: { blockerId: true },
      }),
    ]);
    // Someone whose profile the viewer can't open (they blocked the viewer, or
    // the account is suspended) is one entry without a name or photo, the same
    // in both cases, so the list never says which (D002 review).
    const theyBlocked = new Set(blockedMe.map((b) => b.blockerId));
    const opens = (u: { id: string; status: string }) =>
      u.status === 'active' && !theyBlocked.has(u.id);
    const friends = await this.prisma.user.findMany({
      where: { id: { in: [...friendIds] }, status: 'active' },
      select: personSelect,
    });
    return {
      friends: friends
        .map((u) => toPerson(u.profile, this.urls))
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
      metAt: mine
        .filter((m) => !friendIds.has(m.savedId) && m.saved.status === 'active')
        .map((m) => {
          const e = m.metAtEventId ? metEvents.get(m.metAtEventId) : undefined;
          return {
            person: toPerson(m.saved.profile, this.urls),
            eventSlug: e?.slug ?? null,
            eventTitle: e?.title ?? null,
          };
        }),
      savedMe: theirs
        .filter((t) => !friendIds.has(t.saverId) && t.saver.status === 'active')
        .map((t) => toPerson(t.saver.profile, this.urls)),
      blocked: blockedProfiles.filter(opens).map((u) => toPerson(u.profile, this.urls)),
      blockedUnavailable: blockedProfiles.filter((u) => !opens(u)).map((u) => u.id),
      mutedInviters: mutes.length,
    };
  }

  // Crews (screen 7.4) ---------------------------------------------------------

  async crews(viewer: User): Promise<CrewDto[]> {
    const rows = await this.prisma.crew.findMany({
      where: { ownerId: viewer.id },
      include: { members: { include: { user: { select: personSelect } } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      members: c.members.map((m) => toPerson(m.user.profile, this.urls)),
    }));
  }

  async createCrew(viewer: User, name: string): Promise<CrewDto> {
    if ((await this.prisma.crew.count({ where: { ownerId: viewer.id } })) >= CREWS_MAX) {
      throw new ConflictException({ code: 'too_many_crews' });
    }
    const crew = await this.prisma.crew.create({ data: { ownerId: viewer.id, name } });
    return { id: crew.id, name: crew.name, members: [] };
  }

  private async ownCrew(viewer: User, crewId: string) {
    const crew = await this.prisma.crew.findUnique({ where: { id: crewId } });
    if (!crew || crew.ownerId !== viewer.id)
      throw new NotFoundException({ code: 'crew_not_found' });
    return crew;
  }

  async renameCrew(viewer: User, crewId: string, name: string) {
    await this.ownCrew(viewer, crewId);
    await this.prisma.crew.update({ where: { id: crewId }, data: { name } });
    return (await this.crews(viewer)).find((c) => c.id === crewId)!;
  }

  async deleteCrew(viewer: User, crewId: string) {
    await this.ownCrew(viewer, crewId);
    await this.prisma.crew.delete({ where: { id: crewId } });
  }

  /** Crew members must be friends of the owner (data-model.md, social). */
  async addCrewMember(viewer: User, crewId: string, username: string) {
    await this.ownCrew(viewer, crewId);
    const p = await this.target(viewer, username);
    if (!(await this.graph.areFriends(viewer.id, p.userId))) {
      throw new ForbiddenException({ code: 'crew_friends_only' });
    }
    if ((await this.prisma.crewMember.count({ where: { crewId } })) >= CREW_SIZE_MAX) {
      throw new ConflictException({ code: 'crew_full' });
    }
    await this.prisma.crewMember.createMany({
      data: [{ crewId, userId: p.userId }],
      skipDuplicates: true,
    });
    return (await this.crews(viewer)).find((c) => c.id === crewId)!;
  }

  async removeCrewMember(viewer: User, crewId: string, username: string) {
    await this.ownCrew(viewer, crewId);
    const profile = await this.prisma.profile.findUnique({ where: { username } });
    if (profile)
      await this.prisma.crewMember.deleteMany({ where: { crewId, userId: profile.userId } });
    return (await this.crews(viewer)).find((c) => c.id === crewId)!;
  }

  // Open to plans (screen 2.2) ---------------------------------------------------

  async setOpenToPlans(viewer: User, text: string | null, until: Date | null) {
    await this.prisma.profile.update({
      where: { userId: viewer.id },
      data: { openToPlansText: text, openToPlansUntil: until },
    });
    return { text, until: until?.toISOString() ?? null };
  }

  // Privacy (screen 9.2) ---------------------------------------------------------

  async privacy(viewer: User) {
    const s = await ensureUserSettings(this.prisma, viewer.id);
    return {
      defaultAttendanceVisibility: s.defaultAttendanceVisibility,
      quietByTagCategory: s.quietByTagCategory as Record<string, boolean>,
    };
  }

  async setPrivacy(
    viewer: User,
    input: {
      defaultAttendanceVisibility?: AttendanceVisibility;
      quietByTagCategory?: Record<string, boolean>;
    },
  ) {
    await this.privacy(viewer);
    await this.prisma.$transaction(async (tx) => {
      if (input.defaultAttendanceVisibility) {
        await tx.userSettings.update({
          where: { userId: viewer.id },
          data: { defaultAttendanceVisibility: input.defaultAttendanceVisibility },
        });
      }
      // Clients send only the switch that changed, so the categories are merged
      // into what is stored, in one statement, rather than replacing it: turning
      // one category on must never turn another off.
      if (input.quietByTagCategory && Object.keys(input.quietByTagCategory).length) {
        await tx.$executeRaw`
          UPDATE user_settings
          SET quiet_by_tag_category = quiet_by_tag_category || ${JSON.stringify(input.quietByTagCategory)}::jsonb,
              updated_at = now()
          WHERE user_id = ${viewer.id}::uuid`;
        // Turning a category on also covers events already joined: every place
        // still to come on an event in that category goes quiet now, as it would
        // have on joining. Turning one off changes nothing already set (OQ-25).
        const turnedOn = Object.entries(input.quietByTagCategory)
          .filter(([, on]) => on)
          .map(([category]) => category as TagCategory);
        if (turnedOn.length) {
          await tx.participation.updateMany({
            where: {
              userId: viewer.id,
              status: { in: ['going', 'requested', 'waitlisted'] },
              attendanceVisibility: { not: 'quiet' },
              event: {
                endsAt: { gt: new Date() },
                tags: { some: { tag: { category: { in: turnedOn } } } },
              },
            },
            data: { attendanceVisibility: 'quiet' },
          });
        }
      }
    });
    return this.privacy(viewer);
  }

  /** "Go quietly" on one event. */
  async setAttendanceVisibility(viewer: User, eventId: string, visibility: AttendanceVisibility) {
    const p = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId, userId: viewer.id } },
    });
    if (!p) throw new NotFoundException({ code: 'not_participating' });
    await this.prisma.participation.update({
      where: { id: p.id },
      data: { attendanceVisibility: visibility },
    });
    return { attendanceVisibility: visibility };
  }

  // After the event (screens 4.13 and 7.2) --------------------------------------

  async peopleAtEvent(viewer: User, eventId: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    const mine = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId, userId: viewer.id } },
      include: { feedback: true },
    });
    const isHost = event.hostUserId === viewer.id;
    // After a paid event, someone whose payment never went through was not there (OQ-21).
    if (!isHost && !countsAsThere(event, mine)) {
      throw new ForbiddenException({ code: 'not_at_event' });
    }
    // Before the event ends there is nobody to "save as met" yet (T02, API-2):
    // the list would only tell a new joiner who else is going. A called-off event
    // never ends this way, so its guests, who never met, are never listed.
    const ended = eventHasEnded(event);
    if (!ended) return { eventId, ended, feedbackGiven: !!mine?.feedback, people: [] };
    const [rows, blocked, saves, friends] = await Promise.all([
      this.prisma.participation.findMany({
        where: {
          eventId,
          ...countsAsThereWhere(event),
          userId: { not: viewer.id },
          // People who went quietly stay hidden from other guests (OQ-2, proposed:
          // never shown). Hosts see everyone, as on the manage page.
          ...(isHost ? {} : { attendanceVisibility: { not: 'quiet' as const } }),
        },
        include: { user: { select: { id: true, status: true, ...personSelect } } },
      }),
      this.graph.blockedIds(viewer.id),
      this.prisma.personSave.findMany({ where: { saverId: viewer.id }, select: { savedId: true } }),
      this.graph.friendIds(viewer.id),
    ]);
    const host =
      !isHost && !blocked.has(event.hostUserId)
        ? await this.prisma.user.findUnique({
            where: { id: event.hostUserId },
            select: { id: true, status: true, ...personSelect },
          })
        : null;
    const saved = new Set(saves.map((s) => s.savedId));
    const people = [...(host ? [host] : []), ...rows.map((r) => r.user)]
      .filter((u) => u.status === 'active' && !blocked.has(u.id) && u.profile)
      .map((u) => ({
        person: toPerson(u.profile, this.urls),
        saved: saved.has(u.id),
        friends: friends.has(u.id),
      }));
    return { eventId, ended, feedbackGiven: !!mine?.feedback, people };
  }

  async feedback(viewer: User, eventId: string, wouldGoAgain: boolean, note?: string) {
    const mine = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId, userId: viewer.id } },
      include: { event: { select: { endsAt: true, status: true, allInPriceCents: true } } },
    });
    if (!mine || !countsAsThere(mine.event, mine)) {
      throw new ForbiddenException({ code: 'not_at_event' });
    }
    if (!eventHasEnded(mine.event)) throw new ConflictException({ code: 'event_not_over' });
    await this.prisma.attendanceFeedback.upsert({
      where: { participationId: mine.id },
      update: { wouldGoAgain, privateNote: note ?? null },
      create: { participationId: mine.id, wouldGoAgain, privateNote: note ?? null },
    });
    return { saved: true };
  }
}
