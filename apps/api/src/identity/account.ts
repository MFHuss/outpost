import { Body, Controller, Delete, HttpCode, Injectable, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentIdentity, CurrentUser } from '../auth/decorators.js';
import type { VerifiedIdentity } from '../auth/token-verifier.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { JobScheduler } from '../platform/jobs.js';
import { PrismaService } from '../prisma/prisma.service.js';

class PushTokenBody {
  @ApiProperty({ example: 'ExponentPushToken[xxxx]' }) token!: string;
  @ApiProperty({ enum: ['ios', 'android'] }) platform!: 'ios' | 'android';
}

class DeleteAccountBody {
  @ApiProperty({ enum: [true], description: 'The person confirmed on screen 9.8.' }) confirm!: true;
}

/**
 * Screen 9.8. Follows data-model.md, "Deletion and retention":
 * - purged: profile, interests (public and private), consents, saves, friendships,
 *   crews, blocks, mutes, push tokens, settings, community memberships, photos;
 * - anonymised: past participations stay, shown as "Former member";
 * - kept: the users row (status deleted, email and sub replaced) and the audit log.
 * Upcoming events the person hosts are cancelled, and everyone going is told.
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly jobs: JobScheduler,
  ) {}

  async delete(user: User, identity: VerifiedIdentity): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const hosted = await tx.event.findMany({
        where: {
          hostUserId: user.id,
          status: { in: ['open', 'confirmed', 'draft'] },
          startsAt: { gt: now },
        },
      });
      for (const e of hosted) {
        if (e.status === 'draft') {
          await tx.event.delete({ where: { id: e.id } });
          continue;
        }
        await tx.event.update({
          where: { id: e.id },
          data: {
            status: 'cancelled_by_host',
            cancelledAt: now,
            cancelReason: 'The host closed their account.',
          },
        });
        await this.jobs.cancelEventJobs(tx, e.id);
        await this.outbox.add(
          tx,
          'notifications.event_cancelled',
          { type: 'event', id: e.id },
          { eventId: e.id },
        );
      }

      // Private addresses go for every event they hosted, past ones included (ADR 0019).
      await tx.eventPrivatePlace.deleteMany({ where: { event: { hostUserId: user.id } } });

      // Free their spots on upcoming events.
      const going = await tx.participation.findMany({
        where: {
          userId: user.id,
          status: { in: ['going', 'requested'] },
          event: { startsAt: { gt: now } },
        },
      });
      for (const p of going) {
        if (p.status === 'going') {
          await tx.$executeRaw`UPDATE events SET committed_count = committed_count - 1 WHERE id = ${p.eventId}::uuid AND committed_count > 0`;
        }
        await tx.participation.update({
          where: { id: p.id },
          data: { status: 'cancelled', cancelledAt: now },
        });
      }

      // Communities they alone own are archived; other memberships end.
      const owned = await tx.communityMember.findMany({
        where: { userId: user.id, role: 'owner', status: 'active' },
      });
      for (const m of owned) {
        const owners = await tx.communityMember.count({
          where: { communityId: m.communityId, role: 'owner', status: 'active' },
        });
        if (owners <= 1)
          await tx.community.update({ where: { id: m.communityId }, data: { status: 'archived' } });
      }
      await tx.communityMember.deleteMany({ where: { userId: user.id } });

      await tx.userSensitiveInterest.deleteMany({ where: { userId: user.id } });
      await tx.consent.deleteMany({ where: { userId: user.id } });
      await tx.userInterest.deleteMany({ where: { userId: user.id } });
      await tx.personSave.deleteMany({
        where: { OR: [{ saverId: user.id }, { savedId: user.id }] },
      });
      await tx.friendship.deleteMany({
        where: { OR: [{ userLowId: user.id }, { userHighId: user.id }] },
      });
      await tx.crew.deleteMany({ where: { ownerId: user.id } });
      await tx.crewMember.deleteMany({ where: { userId: user.id } });
      await tx.block.deleteMany({
        where: { OR: [{ blockerId: user.id }, { blockedId: user.id }] },
      });
      await tx.inviteMute.deleteMany({
        where: { OR: [{ userId: user.id }, { mutedUserId: user.id }] },
      });
      await tx.pushToken.deleteMany({ where: { userId: user.id } });
      await tx.userSettings.deleteMany({ where: { userId: user.id } });
      await tx.notification.deleteMany({ where: { userId: user.id } });
      await tx.profile.deleteMany({ where: { userId: user.id } });
      // Photo rows go; the objects are swept by the media cleanup (they're unreferenced).
      await tx.media.deleteMany({ where: { ownerId: user.id } });

      await tx.user.update({
        where: { id: user.id },
        data: {
          status: 'deleted',
          deletedAt: now,
          email: `deleted+${user.id}@deleted.invalid`,
          cognitoSub: `deleted:${user.id}`,
          dateOfBirth: null,
          homeCityId: null,
        },
      });
      await this.outbox.add(
        tx,
        'identity.user_deleted',
        { type: 'user', id: user.id },
        {
          cognitoUsername: identity.username,
        },
      );
      await tx.auditLogEntry.create({
        data: { actorId: user.id, action: 'user.deleted', subjectType: 'user', subjectId: user.id },
      });
    });
  }

  async registerPushToken(user: User, token: string, platform: 'ios' | 'android') {
    await this.prisma.pushToken.upsert({
      where: { token },
      update: { userId: user.id, platform, lastSeenAt: new Date() },
      create: { userId: user.id, token, platform },
    });
  }

  async removePushToken(user: User, token: string) {
    await this.prisma.pushToken.deleteMany({ where: { token, userId: user.id } });
  }
}

@ApiTags('me')
@ApiBearerAuth()
@Controller('v1/me')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Post('delete-account')
  @HttpCode(204)
  async delete(
    @CurrentUser() user: User,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body(new ZodBody(z.object({ confirm: z.literal(true) }))) _body: DeleteAccountBody,
  ): Promise<void> {
    await this.account.delete(user, identity);
  }

  /** The mobile app registers its Expo push token here (screen 1.9). */
  @Post('push-tokens')
  @HttpCode(204)
  async registerPush(
    @CurrentUser() user: User,
    @Body(
      new ZodBody(
        z.object({
          token: z.string().regex(/^Expo(nent)?PushToken\[[^\]]{8,200}\]$/, 'errors.push.token'),
          platform: z.enum(['ios', 'android']),
        }),
      ),
    )
    body: PushTokenBody,
  ): Promise<void> {
    await this.account.registerPushToken(user, body.token, body.platform);
  }

  @Delete('push-tokens/:token')
  @HttpCode(204)
  async removePush(@CurrentUser() user: User, @Param('token') token: string): Promise<void> {
    await this.account.removePushToken(user, token);
  }
}
