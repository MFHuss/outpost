import { Body, Controller, Delete, HttpCode, Injectable, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import { CurrentIdentity, CurrentUser } from '../auth/decorators.js';
import { EXPORT_PURGE_RETRY_MS } from '../data-rights/export-state.js';
import type { VerifiedIdentity } from '../auth/token-verifier.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { lockEvents } from '../events/event-locks.js';
import { lockTakedowns } from '../recaps/recap-locks.js';
import { chatLinksOf } from '../events/event-view.js';
import type { User } from '../generated/prisma/client.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PaidCommit } from '../payments/commit.js';
import { PaidEvents } from '../payments/paid-events.js';
import { CardsService } from '../payments/cards.js';
import { personRemovalTx } from '../payments/settle-tx.js';
import { VendorBookings } from '../vendors/vendor-bookings.js';
import { JobScheduler } from '../platform/jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { emailHash } from './email-hash.js';
import { recordRemovedIdentity } from './removed-identity.js';

/**
 * Every column that can hold a user id, and what account deletion does with it
 * (security review T07, WRK-4; ADR 0019; owner question OQ-5). An e2e test
 * reads the live schema and fails on any user-id column missing from here, and
 * checks that every `cleared` column holds no row for a deleted person.
 */
export const ACCOUNT_DELETION_COVERAGE = {
  cleared: [
    'user_roles.user_id',
    'profiles.user_id',
    'user_settings.user_id',
    'user_interests.user_id',
    'event_series.host_user_id',
    'event_cohosts.user_id',
    'events.chat_link_set_by_user_id',
    'participations.invited_by_user_id',
    'notifications.user_id',
    'notification_deliveries.user_id',
    'media.owner_id',
    'person_saves.saver_id',
    'person_saves.saved_id',
    'friendships.user_low_id',
    'friendships.user_high_id',
    'crews.owner_id',
    'crew_members.user_id',
    'blocks.blocker_id',
    'blocks.blocked_id',
    'block_tombstones.blocker_id',
    'invite_mutes.user_id',
    'invite_mutes.muted_user_id',
    'community_members.user_id',
    'community_announcements.author_id',
    'event_invites.from_user_id',
    'event_invites.to_user_id',
    'consents.user_id',
    'user_sensitive_interests.user_id',
    'push_tokens.user_id',
    'payment_methods.user_id',
    'policy_acceptances.user_id',
    'data_exports.user_id',
    // Also: host_note on every booking for an event they hosted (ADR 0049).
    'vendor_muted_hosts.user_id',
    // Recap photos (ADR 0050): their own go with their media; a photo they took
    // down stays down, with nothing left that says who asked.
    'recaps.uploader_id',
    'recaps.removed_by_user_id',
    'recap_takedowns.user_id',
  ],
  retained: {
    'events.host_user_id':
      'Past hosted events stay for their guests, shown as "Former member", without the host\'s note or the arrival note.',
    'participations.user_id':
      'Past attendance stays for hosts and counts, anonymised; notes are cleared.',
    'communities.created_by':
      'Communities are shared. One they run with other active hosts stays, and the longest-standing active host becomes owner if no other owner is left (OQ-40); one they ran alone is archived.',
    'venues.created_by': 'Venues are shared places, not personal data.',
    'user_roles.granted_by': 'Who granted a role to someone else is a staff record.',
    'audit_log.actor_id': 'Append-only audit log (ADR 0019).',
    'reports.reporter_id': 'Moderation history; open reports still need review.',
    'reports.target_id': 'Moderation history.',
    'reports.assigned_to': 'Moderation history.',
    'moderation_actions.actor_id': 'Moderation history.',
    'moderation_actions.target_id': 'Moderation history.',
    'tag_requests.requested_by': 'Taxonomy history; holds no personal data beyond the id.',
    'tag_requests.reviewed_by': 'Taxonomy history.',
    'payment_customers.user_id':
      'Links past payments to the Stripe customer; kept with the financial records (data-model.md, retention).',
    'payment_accounts.user_id': 'A host payout account; its transfers are financial records.',
    'vendors.checked_by_user_id': "Who checked a venue's contact is a staff record.",
  } as Record<string, string>,
  /**
   * Tables with no user-id column, matched by the account's email instead, so the
   * schema check above can't see them. Each is cleared in the same transaction,
   * before the email is replaced.
   */
  clearedByEmail: ['age_waitlist.email'],
};

class PushTokenBody {
  @ApiProperty({ example: 'ExponentPushToken[xxxx]' }) token!: string;
  @ApiProperty({ enum: ['ios', 'android'] }) platform!: 'ios' | 'android';
}

class DeleteAccountBody {
  @ApiProperty({ enum: [true], description: 'The person confirmed on screen 9.8.' }) confirm!: true;
}

/**
 * Screen 9.8. Follows data-model.md, "Deletion and retention", and ADR 0019
 * (the per-table list is in ACCOUNT_DELETION_COVERAGE, which a test checks
 * against the live schema):
 * - purged: profile, interests (public and private), consents, saves, friendships,
 *   crews, blocks, mutes, push tokens, settings, roles, community memberships and
 *   announcements, cohost rows, invites both ways, recurring series, photos (rows
 *   here, files and CDN copies through `platform.media_purge`), and the under-18
 *   waitlist entry under their email;
 * - communities: one they ran alone is archived; one other active hosts still run
 *   stays, with a new owner if needed (leaveCommunities, ADR 0019, OQ-40);
 * - anonymised: past participations stay, shown as "Former member", without
 *   their request notes or private feedback notes;
 * - kept: the users row (status deleted, email and sub replaced), past hosted
 *   events, reports and moderation records, tag requests and the audit log.
 * Hosted events that haven't ended (in progress included) are cancelled, and
 * everyone going is told. Blocks against the person become email-hash
 * tombstones so re-registering doesn't clear them (WRK-15).
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly jobs: JobScheduler,
    private readonly mediaPurge: MediaPurgeQueue,
    private readonly securityEvents: SecurityEvents,
    private readonly paidEvents: PaidEvents,
    private readonly paidCommit: PaidCommit,
    private readonly cards: CardsService,
    private readonly vendorBookings: VendorBookings,
  ) {}

  async delete(user: User, identity: VerifiedIdentity): Promise<void> {
    const now = new Date();
    const limits = await personRemovalTx(this.prisma, user.id);
    await this.prisma.$transaction(async (tx) => {
      // Their take-down requests' lock first, as a request takes it before any row
      // (ADR 0050): one in flight finishes, and its row is deleted below; one that
      // waited here finds the account deleted.
      await lockTakedowns(tx, user.id);
      // Their series first, in id order: removal, series edits and the materializer
      // all take the series row before its events, so taking the events first here
      // could deadlock with them. The rows are deleted further down.
      await tx.$queryRaw`SELECT id FROM event_series WHERE host_user_id = ${user.id}::uuid ORDER BY id FOR UPDATE`;
      // Every draft, and every live event that hasn't ended yet, in progress included (T07).
      const candidates = await tx.event.findMany({
        where: {
          hostUserId: user.id,
          OR: [{ status: 'draft' }, { status: { in: ['open', 'confirmed'] }, endsAt: { gt: now } }],
        },
        select: { id: true },
      });
      // Every event this transaction will lock, theirs and the ones they are going
      // to, is locked here in one go, by id, before anything else (and before the
      // user row, as suspension does). Then their events are read again: the
      // worker may have completed one since, and a completed event is not
      // cancelled (its early payout must not be reversed with nobody refunded).
      const spots = await tx.participation.findMany({
        where: {
          userId: user.id,
          status: { in: ['going', 'requested', 'waitlisted'] },
          event: { startsAt: { gt: now } },
        },
        select: { eventId: true },
      });
      // And every event they host, past ones included, plus any with a chat link they
      // set as a co-host: those links (ADR 0047) and the host's notes (ADR 0062) are
      // cleared below.
      const linked = await tx.event.findMany({
        where: { OR: [{ hostUserId: user.id }, chatLinksOf(user.id)] },
        select: { id: true },
      });
      const locked = await lockEvents(tx, [
        ...candidates.map((c) => c.id),
        ...spots.map((s) => s.eventId),
        ...linked.map((l) => l.id),
      ]);
      const hosted = await tx.event.findMany({
        where: {
          id: { in: [...locked.keys()] },
          hostUserId: user.id,
          OR: [{ status: 'draft' }, { status: { in: ['open', 'confirmed'] }, endsAt: { gt: now } }],
        },
        orderBy: { id: 'asc' },
      });
      for (const e of hosted) {
        if (e.status === 'draft') {
          await tx.event.delete({ where: { id: e.id } });
          continue;
        }
        // Holds released, charges dealt with, as when the host cancels.
        await this.paidEvents.onCancelled(tx, e);
        await this.vendorBookings.onEventEnded(tx, e.id, 'account_deleted');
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
      await this.vendorBookings.onAccountDeleted(tx, user.id);
      // So do their after-event chat links (ADR 0047): on events they host, and the
      // ones they set as a co-host. Only rows locked above; a link set since is not
      // shown to anyone but the hosts, because its setter's account is not active.
      await tx.event.updateMany({
        where: { ...chatLinksOf(user.id), id: { in: [...locked.keys()] } },
        data: { chatLink: null, chatLinkSetByUserId: null },
      });
      // And what they wrote in the first person, signed with their name: the host's
      // note, and the arrival note, which may describe their home. How the day goes
      // stays with the title and description on past events (ADR 0062).
      await tx.event.updateMany({
        where: {
          id: { in: [...locked.keys()] },
          hostUserId: user.id,
          OR: [{ hostNote: { not: null } }, { arrivalNote: { not: null } }],
        },
        data: { hostNote: null, arrivalNote: null },
      });

      // Recurring series stop for good: no more occurrences, and the template (their
      // words) goes. Past occurrences stay as plain events.
      const series = await tx.eventSeries.findMany({
        where: { hostUserId: user.id },
        select: { id: true },
      });
      if (series.length) {
        const ids = series.map((s) => s.id);
        await tx.event.updateMany({ where: { seriesId: { in: ids } }, data: { seriesId: null } });
        await tx.eventSeries.deleteMany({ where: { id: { in: ids } } });
      }
      await tx.eventCohost.deleteMany({ where: { userId: user.id } });
      await tx.eventInvite.deleteMany({
        where: { OR: [{ fromUserId: user.id }, { toUserId: user.id }] },
      });

      // Free their spots on upcoming events.
      const going = await tx.participation.findMany({
        where: {
          userId: user.id,
          status: { in: ['going', 'requested', 'waitlisted'] },
          event: { startsAt: { gt: now } },
        },
      });
      for (const p of going) {
        if ((p.status === 'going' && p.paymentState) || p.status === 'waitlisted') {
          // A paid spot: the payments side decides what happens to the money.
          await this.paidCommit.leaveOnAccountDeletion(tx, p.id);
          continue;
        }
        if (p.status === 'going') {
          await tx.$executeRaw`UPDATE events SET committed_count = committed_count - 1 WHERE id = ${p.eventId}::uuid AND committed_count > 0`;
        }
        await tx.participation.update({
          where: { id: p.id },
          data: { status: 'cancelled', cancelledAt: now },
        });
      }

      await this.leaveCommunities(tx, user.id);
      await tx.communityMember.deleteMany({ where: { userId: user.id } });
      await tx.communityAnnouncement.deleteMany({ where: { authorId: user.id } });

      // Past participations stay for hosts' history, without anything they wrote.
      await tx.participation.updateMany({
        where: { userId: user.id, requestNote: { not: null } },
        data: { requestNote: null },
      });
      await tx.participation.updateMany({
        where: { invitedByUserId: user.id },
        data: { invitedByUserId: null },
      });
      await tx.attendanceFeedback.updateMany({
        where: { participation: { userId: user.id }, privateNote: { not: null } },
        data: { privateNote: null },
      });

      // Saved cards go here, and at the payment provider from a worker (G005).
      await this.cards.onAccountDeleted(tx, user.id);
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
      // Blocks against them outlive the account as tombstones (WRK-15); their own
      // blocks, and tombstones they hold, go.
      const blockedBy = await tx.block.findMany({
        where: { blockedId: user.id },
        select: { blockerId: true },
      });
      if (blockedBy.length) {
        const hash = emailHash(user.email);
        await tx.blockTombstone.createMany({
          data: blockedBy.map((b) => ({ blockerId: b.blockerId, blockedEmailHash: hash })),
          skipDuplicates: true,
        });
      }
      await tx.blockTombstone.deleteMany({ where: { blockerId: user.id } });
      await tx.block.deleteMany({
        where: { OR: [{ blockerId: user.id }, { blockedId: user.id }] },
      });
      await tx.inviteMute.deleteMany({
        where: { OR: [{ userId: user.id }, { mutedUserId: user.id }] },
      });
      await tx.pushToken.deleteMany({ where: { userId: user.id } });
      await tx.userSettings.deleteMany({ where: { userId: user.id } });
      await tx.notification.deleteMany({ where: { userId: user.id } });
      // Other people's inbox rows that name the person ("Sam saved you") go too:
      // they would keep showing the name after the profile is gone (B109). Rows
      // carry the person's id since 2026-12-16, which survives a username change.
      // Older rows, with no id, are matched by the current username: one written
      // under a previous username stays. A row with an id is matched only by it,
      // so it never goes because someone else later took that username.
      const profile = await tx.profile.findUnique({ where: { userId: user.id } });
      // Written as ->> to match the expression indexes (migration 20261217110000, D022).
      await tx.$executeRaw`DELETE FROM notifications WHERE payload->>'personId' = ${user.id}`;
      if (profile) {
        await tx.$executeRaw`
          DELETE FROM notifications
          WHERE payload->>'personUsername' = ${profile.username}
            AND payload->>'personId' IS NULL`;
      }
      await tx.notificationDelivery.deleteMany({ where: { userId: user.id } });
      await tx.userRole.deleteMany({ where: { userId: user.id } });
      await tx.profile.deleteMany({ where: { userId: user.id } });
      // Recap photos they took down or removed stay down (ADR 0050); who asked or
      // removed them goes. A staff report covering their instant take-downs keeps
      // its photos (`recap_report_photos` names no one), so staff can still review
      // and restore each. Their own recaps go with their media rows just below.
      await tx.recapTakedown.deleteMany({ where: { userId: user.id } });
      await tx.recap.updateMany({
        where: { removedByUserId: user.id },
        data: { removedByUserId: null },
      });
      // Photo rows go now; the files and their CDN copies follow in the worker (T06).
      await this.mediaPurge.purge(tx, { ownerId: user.id });

      // The under-18 waitlist entry under their address (G011): it has no user id,
      // so it is matched by email, before the address is replaced just below. Both
      // columns are citext, so this matches the way the export does.
      await tx.ageWaitlistEntry.deleteMany({ where: { email: user.email } });
      // A token from before now can't recreate the account (B009).
      await recordRemovedIdentity(tx, user.cognitoSub, now);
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
      // Which policy versions they agreed to (ADR 0052); the audit log keeps
      // `policy.accepted` with the account id. After the user row update, which an
      // acceptance being stored holds locked: its row is there to delete by now.
      await tx.policyAcceptance.deleteMany({ where: { userId: user.id } });
      // Copies of their data go, files included (ADR 0051). After the user row update,
      // so this path and a new export request both lock the user row first. A build
      // still running finds its row gone when it finishes and deletes its own files.
      // Only copies that may still have files are purged: live ones, and ones that
      // ended within EXPORT_PURGE_RETRY_MS. Older ones had their files deleted long
      // ago, and once the feature is switched off a purge for them would only end in
      // the dead-letter queue.
      const exports = await tx.dataExport.findMany({
        where: {
          userId: user.id,
          OR: [
            { status: { in: ['queued', 'building', 'ready'] } },
            { endedAt: { gte: new Date(now.getTime() - EXPORT_PURGE_RETRY_MS) } },
          ],
        },
        select: { id: true },
      });
      await tx.dataExport.deleteMany({ where: { userId: user.id } });
      if (exports.length) {
        for (let i = 0; i < exports.length; i += 100) {
          await this.outbox.add(
            tx,
            'platform.data_export_purge',
            { type: 'user', id: user.id },
            { exportIds: exports.slice(i, i + 100).map((e) => e.id) },
          );
        }
      }
      await this.outbox.add(
        tx,
        'identity.user_deleted',
        { type: 'user', id: user.id },
        { userId: user.id, cognitoUsername: identity.username },
      );
      await tx.auditLogEntry.create({
        data: { actorId: user.id, action: 'user.deleted', subjectType: 'user', subjectId: user.id },
      });
    }, limits);
    // After the commit: a rolled-back deletion must not be counted.
    this.securityEvents.emit(SECURITY_EVENTS.accountDeleted, { userId: user.id });
  }

  /**
   * What happens to the communities they run (ADR 0019; G006). Only a community
   * they ran alone is archived. If another active owner remains, nothing changes.
   * If only hosts remain, the longest-standing active host (earliest membership;
   * there is no "host since" date) becomes the owner (OQ-40). A suspended or
   * deleted account doesn't count as a host. Their memberships are deleted by
   * the caller afterwards.
   *
   * Every community they own or host is locked first, by id, after the event rows
   * (lock order: event rows, then community rows). So when two of its hosts close
   * their accounts at once, the second waits and then reads its role again: it
   * may just have been made owner, and then it is the one deciding.
   */
  private async leaveCommunities(tx: Tx, userId: string): Promise<void> {
    const runs = await tx.communityMember.findMany({
      where: { userId, role: { in: ['owner', 'host'] }, status: 'active' },
      select: { communityId: true },
    });
    const ids = [...new Set(runs.map((r) => r.communityId))].sort();
    if (ids.length === 0) return;
    await tx.$queryRaw`SELECT id FROM communities WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    const owned = await tx.communityMember.findMany({
      where: { userId, role: 'owner', status: 'active', communityId: { in: ids } },
      select: { communityId: true },
      orderBy: { communityId: 'asc' },
    });
    for (const { communityId } of owned) {
      const others = { communityId, status: 'active' as const, userId: { not: userId } };
      const otherOwner = await tx.communityMember.findFirst({
        where: { ...others, role: 'owner', user: { status: 'active' } },
        select: { userId: true },
      });
      if (otherOwner) continue;
      const next = await tx.communityMember.findFirst({
        where: { ...others, role: 'host', user: { status: 'active' } },
        orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
        select: { userId: true },
      });
      if (!next) {
        await tx.community.update({ where: { id: communityId }, data: { status: 'archived' } });
        continue;
      }
      await tx.communityMember.update({
        where: { communityId_userId: { communityId, userId: next.userId } },
        data: { role: 'owner' },
      });
      // On the new owner. Not `role.granted`, which means a staff role. No actor:
      // the change follows from a deletion, not from anyone's choice.
      await tx.auditLogEntry.create({
        data: {
          action: 'community.owner_assigned',
          subjectType: 'user',
          subjectId: next.userId,
          metadata: { communityId, via: 'account_deletion' },
        },
      });
    }
  }

  async registerPushToken(user: User, token: string, platform: 'ios' | 'android') {
    await this.prisma.pushToken.upsert({
      where: { token },
      update: { userId: user.id, platform, lastSeenAt: new Date() },
      create: { userId: user.id, token, platform },
    });
    // Keep the newest few per person (WRK-16): each one is a push per notice.
    const stale = await this.prisma.pushToken.findMany({
      where: { userId: user.id },
      orderBy: { lastSeenAt: 'desc' },
      skip: PUSH_TOKENS_MAX,
      select: { id: true },
    });
    if (stale.length) {
      await this.prisma.pushToken.deleteMany({ where: { id: { in: stale.map((t) => t.id) } } });
    }
  }

  async removePushToken(user: User, token: string) {
    await this.prisma.pushToken.deleteMany({ where: { token, userId: user.id } });
  }
}

/** Devices one person can get pushes on; the oldest is dropped past this. */
export const PUSH_TOKENS_MAX = 10;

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
