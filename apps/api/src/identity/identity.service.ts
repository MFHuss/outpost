import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ageOn,
  MINIMUM_AGE,
  todayIn,
  type NotificationSettingsInput,
  type PolicyAcceptanceInput,
  type ProfileSetupInput,
  type ProfileUpdateInput,
} from '@outpost/validation';
import { Prisma, type User } from '../generated/prisma/client.js';
import { MediaService } from '../media/media.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { VerifiedIdentity } from '../auth/token-verifier.js';
import { emailHash } from './email-hash.js';
import { PoliciesService } from './policies.service.js';
import { recordRemovedIdentity, signedInBefore, subHash } from './removed-identity.js';
import { ensureUserSettings } from './user-settings.js';

/** Calgary only at launch. Becomes the user's city time zone when cities arrive (M2). */
const LAUNCH_TIME_ZONE = 'America/Edmonton';

/** Bump when the waitlist consent wording changes. */
export const AGE_WAITLIST_POLICY_VERSION = '2026-09-30';

export type DateOfBirthOutcome = { status: 'active' } | { status: 'not_yet' };

function isUniqueViolation(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  // The target shape differs between drivers; match on the text.
  return JSON.stringify(error.meta ?? {}).includes(field);
}

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly policies: PoliciesService,
    private readonly media: MediaService,
    private readonly mediaPurge: MediaPurgeQueue,
  ) {}

  /** Whether the person has set up a profile, the last step of onboarding (F002). */
  async hasProfile(userId: string): Promise<boolean> {
    const n = await this.prisma.profile.count({ where: { userId } });
    return n > 0;
  }

  /** First authenticated request creates the row as pending_onboarding (ADR 0011). */
  async findOrCreate(identity: VerifiedIdentity): Promise<User> {
    const existing = await this.prisma.user.findUnique({ where: { cognitoSub: identity.sub } });
    if (existing) return existing;
    // A token from before the account was deleted or refused at the age check
    // must not bring it back, nor hold on to the email (B009, ADR 0019).
    const removed = await this.prisma.removedIdentity.findUnique({
      where: { subHash: subHash(identity.sub) },
    });
    if (removed && signedInBefore(identity.authTime, removed.removedAt)) {
      throw new UnauthorizedException({ code: 'account_deleted' });
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { cognitoSub: identity.sub, email: identity.email },
        });
        // Someone who was blocked, deleted their account and came back with the
        // same email is still blocked (WRK-15).
        const tombstones = await tx.blockTombstone.findMany({
          where: { blockedEmailHash: emailHash(identity.email) },
          select: { blockerId: true },
        });
        if (tombstones.length) {
          await tx.block.createMany({
            data: tombstones.map((t) => ({ blockerId: t.blockerId, blockedId: user.id })),
            skipDuplicates: true,
          });
        }
        return user;
      });
    } catch (error) {
      // Two first requests at once: the other one created the row.
      if (isUniqueViolation(error, 'cognito_sub') || isUniqueViolation(error, 'cognitoSub')) {
        const raced = await this.prisma.user.findUnique({ where: { cognitoSub: identity.sub } });
        if (raced) return raced;
      }
      // Same email, different sign-in method (e.g. Google after email code).
      // Cognito keeps them as separate users until accounts are linked.
      if (isUniqueViolation(error, 'email')) {
        throw new ConflictException({ code: 'email_in_use_other_method' });
      }
      throw error;
    }
  }

  async submitDateOfBirth(
    user: User,
    identity: VerifiedIdentity,
    dateOfBirth: string,
    now = new Date(),
    acceptedPolicies?: readonly PolicyAcceptanceInput[],
  ): Promise<DateOfBirthOutcome> {
    if (user.status !== 'pending_onboarding') {
      throw new ConflictException({ code: 'already_onboarded' });
    }
    // Policies before age (ADR 0052): once one is published, a missing or stale
    // list is refused with nothing stored, not even the date. While nothing is
    // published this returns [] whatever the client sent.
    const policies = this.policies.check(acceptedPolicies, { requireAll: true });

    if (ageOn(dateOfBirth, todayIn(LAUNCH_TIME_ZONE, now)) >= MINIMUM_AGE) {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { dateOfBirth: new Date(`${dateOfBirth}T00:00:00Z`), status: 'active' },
        });
        await this.policies.record(tx, user.id, policies);
      });
      return { status: 'active' };
    }

    // Under 18: remove the account. The date of birth is not kept anywhere.
    await this.prisma.$transaction(async (tx) => {
      await tx.user.delete({ where: { id: user.id } });
      await recordRemovedIdentity(tx, user.cognitoSub, now);
      await this.outbox.add(
        tx,
        'identity.user_rejected_underage',
        { type: 'user', id: user.id },
        { userId: user.id, cognitoUsername: identity.username },
      );
      await tx.auditLogEntry.create({
        data: { action: 'user.rejected_underage', subjectType: 'user', subjectId: user.id },
      });
    });
    return { status: 'not_yet' };
  }

  /** Always succeeds from the caller's view, so it can't be used to test emails. */
  async joinAgeWaitlist(email: string): Promise<void> {
    await this.prisma.ageWaitlistEntry.upsert({
      where: { email },
      update: {},
      create: { email, policyVersion: AGE_WAITLIST_POLICY_VERSION },
    });
  }

  async getMe(user: User) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: {
        profile: { include: { avatarMedia: true } },
        interests: { select: { tagId: true } },
        roles: { select: { role: true } },
      },
    });
  }

  async updateProfile(user: User, input: ProfileUpdateInput) {
    const existing = await this.prisma.profile.findUnique({ where: { userId: user.id } });
    if (!existing) throw new NotFoundException({ code: 'profile_not_set_up' });
    const blankToNull = (v: string | undefined) => (v === undefined ? undefined : v || null);
    return this.prisma.$transaction(async (tx) => {
      // The photo being left, read under the profile's row lock so two saves
      // don't both think they replaced the same one. The profile is locked
      // before the photo, the order account deletion takes them (profile row,
      // then the person's photos), so the two can't wait on each other.
      await tx.$queryRaw`SELECT user_id FROM profiles WHERE user_id = ${user.id}::uuid FOR UPDATE`;
      const before = await tx.profile.findUnique({
        where: { userId: user.id },
        select: { avatarMediaId: true },
      });
      if (!before) throw new NotFoundException({ code: 'profile_not_set_up' });
      if (input.avatarMediaId) {
        await this.media.assertAttachable(tx, user.id, input.avatarMediaId, 'avatar');
      }
      const updated = await tx.profile.update({
        where: { userId: user.id },
        data: {
          displayName: input.displayName,
          bio: blankToNull(input.bio),
          pronouns: blankToNull(input.pronouns),
          neighbourhood: blankToNull(input.neighbourhood),
          avatarMediaId: input.avatarMediaId,
          newToCitySince:
            input.newToCity === undefined
              ? undefined
              : input.newToCity
                ? (existing.newToCitySince ?? new Date())
                : null,
        },
        include: { avatarMedia: true },
      });
      // Removed or replaced: the old photo leaves the bucket and the CDN (the
      // backup policy says a photo removed for privacy is gone).
      if (input.avatarMediaId !== undefined && before.avatarMediaId !== input.avatarMediaId) {
        await this.mediaPurge.purgeIfUnused(tx, before.avatarMediaId);
      }
      return updated;
    });
  }

  /** Public interests only. Sensitive tags need consent and their own table (ADR 0008, M4). */
  async setInterests(user: User, tagIds: string[]): Promise<string[]> {
    const unique = [...new Set(tagIds)];
    const tags = await this.prisma.tag.findMany({
      where: { id: { in: unique }, status: 'active' },
      select: { id: true, isSensitive: true, category: true },
    });
    if (tags.length !== unique.length) throw new BadRequestException({ code: 'tag_not_found' });
    if (tags.some((t) => t.isSensitive || !['activity', 'life_stage'].includes(t.category))) {
      throw new BadRequestException({ code: 'interest_not_public' });
    }
    await this.prisma.$transaction([
      this.prisma.userInterest.deleteMany({ where: { userId: user.id } }),
      this.prisma.userInterest.createMany({
        data: unique.map((tagId) => ({ userId: user.id, tagId })),
      }),
    ]);
    return unique;
  }

  async settings(user: User) {
    const s = await ensureUserSettings(this.prisma, user.id);
    return {
      notificationPrefs: s.notificationPrefs as Record<string, boolean>,
      weeklyDigestOptIn: s.weeklyDigestOptIn,
    };
  }

  async updateSettings(user: User, input: NotificationSettingsInput) {
    const current = await this.settings(user);
    await this.prisma.userSettings.update({
      where: { userId: user.id },
      data: {
        notificationPrefs: { ...current.notificationPrefs, ...input.notificationPrefs },
        weeklyDigestOptIn: input.weeklyDigestOptIn,
      },
    });
    return this.settings(user);
  }

  async setupProfile(user: User, input: ProfileSetupInput) {
    // A username is permanent once set (API-14, OQ-9): renaming would let
    // someone shed reports or take over a name others know. Sending the same
    // one again (a repeated onboarding step) still updates the display name.
    const existing = await this.prisma.profile.findUnique({ where: { userId: user.id } });
    if (existing && existing.username !== input.username) {
      throw new ConflictException({ code: 'username_fixed' });
    }
    try {
      return await this.prisma.profile.upsert({
        where: { userId: user.id },
        update: { displayName: input.displayName, username: input.username },
        create: { userId: user.id, displayName: input.displayName, username: input.username },
        include: { avatarMedia: true },
      });
    } catch (error) {
      if (isUniqueViolation(error, 'username')) {
        throw new ConflictException({ code: 'username_taken' });
      }
      throw error;
    }
  }
}
