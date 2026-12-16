import { LimitPerMinute } from '../auth/throttle.js';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { MediaUrls } from '../media/media.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { SocialGraph } from '../social/graph.js';
import { personSelect, PersonDto, toPerson } from '../social/person.js';

/** social-model.md: "a per-user daily cap (e.g. 30)". */
export const INVITES_PER_DAY = 30;

class InviteBody {
  @ApiPropertyOptional({ type: [String] }) usernames?: string[];
  @ApiPropertyOptional({ format: 'uuid', description: 'Invite a whole crew.' }) crewId?: string;
}

class InvitableDto {
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiProperty({
    enum: ['can_invite', 'invited', 'going', 'muted_you'],
    description:
      'muted_you is no longer returned: mutes are silent, so a friend who muted you shows ' +
      'as can_invite and is skipped when you send (security review T10). Kept in the enum ' +
      'so older clients still type-check.',
  })
  state!: 'can_invite' | 'invited' | 'going' | 'muted_you';
}

class InviteResultDto {
  @ApiProperty() sent!: number;
  @ApiProperty({ description: 'Already invited, already going, or not reachable.' })
  skipped!: number;
  @ApiProperty() remainingToday!: number;
}

@Injectable()
export class InvitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraph,
    private readonly outbox: OutboxService,
    private readonly urls: MediaUrls,
  ) {}

  /** Host, or someone going when the host allows guests to invite. */
  private async assertCanInvite(user: User, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: { cohosts: true },
    });
    if (!event || !['open', 'confirmed'].includes(event.status) || event.startsAt <= new Date()) {
      throw new NotFoundException({ code: 'event_not_found' });
    }
    const manager = event.hostUserId === user.id || event.cohosts.some((c) => c.userId === user.id);
    if (manager) return event;
    const p = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId, userId: user.id } },
    });
    if (!p || p.status !== 'going') throw new ForbiddenException({ code: 'not_going' });
    if (!event.guestsCanInvite) throw new ForbiddenException({ code: 'invites_off' });
    return event;
  }

  /**
   * Who of these people this viewer is shown as going, as the event page would
   * name them: everyone going for a host or co-host, otherwise not someone going
   * quietly, and never a pending request. invitable() and invite() share it, so
   * the invite result never tells more than the list does (F004).
   */
  private shownGoing(
    user: User,
    event: { hostUserId: string; cohosts: { userId: string }[] },
    participations: {
      userId: string;
      status: string;
      attendanceVisibility: Parameters<SocialGraph['canSeeAttendance']>[0];
    }[],
    friends: Set<string>,
    blocked: Set<string>,
  ): Set<string> {
    const manager = event.hostUserId === user.id || event.cohosts.some((c) => c.userId === user.id);
    return new Set(
      participations
        .filter(
          (p) =>
            p.status === 'going' &&
            (manager ||
              this.graph.canSeeAttendance(
                p.attendanceVisibility,
                p.userId,
                user.id,
                friends,
                blocked,
              )),
        )
        .map((p) => p.userId),
    );
  }

  private async sentToday(userId: string, client: Tx | PrismaService = this.prisma) {
    return client.eventInvite.count({
      where: { fromUserId: userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    });
  }

  /**
   * Screen 4.10: friends, with whether each can still be invited. "Going" is shown
   * only where the event page would name the friend to this viewer: going quietly
   * stays hidden, and a pending request is not "going". Hosts and co-hosts see
   * everyone going, as on the manage page. Hidden friends show as can_invite, and
   * invite() makes and counts their invite like any other but sends no notice,
   * since they are on the list already (F004).
   */
  async invitable(user: User, eventId: string): Promise<InvitableDto[]> {
    const event = await this.assertCanInvite(user, eventId);
    const friendSet = await this.graph.friendIds(user.id);
    const friendIds = [...friendSet];
    const [friends, invites, participations, blocked] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: friendIds }, status: 'active' },
        select: { id: true, ...personSelect },
      }),
      this.prisma.eventInvite.findMany({ where: { eventId, fromUserId: user.id } }),
      this.prisma.participation.findMany({
        where: { eventId, userId: { in: friendIds }, status: 'going' },
        select: { userId: true, status: true, attendanceVisibility: true },
      }),
      this.graph.blockedIds(user.id),
    ]);
    // A dismissed invite (a block ended it) can be sent again, so it isn't "invited".
    const invited = new Set(invites.filter((i) => i.status !== 'dismissed').map((i) => i.toUserId));
    const going = this.shownGoing(user, event, participations, friendSet, blocked);
    // Mutes are deliberately not looked at here: the person who muted you is
    // shown like any friend, and invite() skips them quietly (T10, API-6).
    return friends
      .map((f) => ({
        person: toPerson(f.profile, this.urls),
        state: going.has(f.id)
          ? ('going' as const)
          : invited.has(f.id)
            ? ('invited' as const)
            : ('can_invite' as const),
      }))
      .sort((a, b) => a.person.displayName.localeCompare(b.person.displayName));
  }

  async invite(
    user: User,
    eventId: string,
    input: { usernames?: string[]; crewId?: string },
  ): Promise<InviteResultDto> {
    const event = await this.assertCanInvite(user, eventId);
    let targets: string[] = [];
    if (input.usernames?.length) {
      const profiles = await this.prisma.profile.findMany({
        where: { username: { in: input.usernames } },
      });
      targets.push(...profiles.map((p) => p.userId));
    }
    if (input.crewId) {
      const crew = await this.prisma.crew.findUnique({
        where: { id: input.crewId },
        include: { members: true },
      });
      if (!crew || crew.ownerId !== user.id)
        throw new NotFoundException({ code: 'crew_not_found' });
      targets.push(...crew.members.map((m) => m.userId));
    }
    targets = [...new Set(targets)].filter((id) => id !== user.id);

    const [friends, blocked, hostBlocked, mutes, already] = await Promise.all([
      this.graph.friendIds(user.id),
      this.graph.blockedIds(user.id),
      this.graph.blockedIds(event.hostUserId),
      this.prisma.inviteMute.findMany({ where: { userId: { in: targets }, mutedUserId: user.id } }),
      this.prisma.participation.findMany({
        where: { eventId, userId: { in: targets }, status: { in: ['going', 'requested'] } },
      }),
    ]);
    const muted = new Set(mutes.map((m) => m.userId));
    const onList = new Set(already.map((p) => p.userId));
    const shownGoing = this.shownGoing(user, event, already, friends, blocked);
    // Friends only, never blocked or muted, never someone shown as going.
    // Someone with a block either way with the host is skipped like a mute: no
    // invite is made (the notifier would never deliver it), and they count in
    // `skipped` with the mutes and people already going, so the number is true
    // without saying which reason applied.
    // A friend on the list whom invitable() shows as can_invite (going quietly,
    // or a pending request) is invited like anyone else, so `sent` doesn't give
    // them away (F004). They are not told: they are on the list already.
    const eligible = targets.filter(
      (id) =>
        friends.has(id) &&
        !blocked.has(id) &&
        !hostBlocked.has(id) &&
        !muted.has(id) &&
        !shownGoing.has(id),
    );

    let sent = 0;
    let remaining = 0;
    await this.prisma.$transaction(async (tx) => {
      // The daily cap is counted inside the transaction, under a lock on the
      // sender, so two requests at once can't both pass it (T11, API-11).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`invites:${user.id}`}, 0))`;
      remaining = INVITES_PER_DAY - (await this.sentToday(user.id, tx));
      // Only new invites count against the cap: people this sender already
      // invited are skipped, not sent again (C020). An invite a block dismissed
      // (only block() dismisses) is sent again once the two are friends again
      // and nothing blocks it (E022): it counts as new.
      const earlier = await tx.eventInvite.findMany({
        where: { eventId, fromUserId: user.id, toUserId: { in: eligible } },
        select: { id: true, toUserId: true, status: true },
      });
      const dismissed = new Map(
        earlier.filter((i) => i.status === 'dismissed').map((i) => [i.toUserId, i.id]),
      );
      const invited = new Set(
        earlier.filter((i) => i.status !== 'dismissed').map((i) => i.toUserId),
      );
      const fresh = eligible.filter((id) => !invited.has(id));
      if (fresh.length > remaining) {
        throw new ConflictException({
          code: 'invite_cap_reached',
          remaining: Math.max(remaining, 0),
        });
      }
      for (const toUserId of fresh) {
        const again = dismissed.get(toUserId);
        // Sent again from now, so it counts towards today's cap like a new one.
        const invite = again
          ? await tx.eventInvite.update({
              where: { id: again },
              data: { status: 'sent', createdAt: new Date() },
            })
          : await tx.eventInvite.create({
              data: { eventId, fromUserId: user.id, toUserId },
            });
        // Counted once, new or sent again; someone already on the list (going
        // quietly, or asking) gets no notice either way (F004).
        sent += 1;
        if (onList.has(toUserId)) continue;
        await this.outbox.add(
          tx,
          'notifications.invited',
          { type: 'event_invite', id: invite.id },
          {
            inviteId: invite.id,
          },
        );
      }
    });
    return { sent, skipped: targets.length - sent, remainingToday: Math.max(remaining - sent, 0) };
  }
}

@ApiTags('events')
@ApiBearerAuth()
@Controller('v1/events/:id')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Get('invitable')
  @ApiOkResponse({ type: [InvitableDto] })
  invitable(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvitableDto[]> {
    return this.invites.invitable(user, id);
  }

  @LimitPerMinute(10)
  @Post('invites')
  @HttpCode(200)
  @ApiOkResponse({ type: InviteResultDto })
  invite(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(
      new ZodBody(
        z
          .object({
            usernames: z.array(z.string().max(40)).max(50).optional(),
            crewId: z.uuid().optional(),
          })
          .refine((v) => v.usernames?.length || v.crewId, 'errors.invite.nobody'),
      ),
    )
    body: InviteBody,
  ): Promise<InviteResultDto> {
    return this.invites.invite(user, id, body);
  }
}
