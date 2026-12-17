import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { JoinEventInput } from '@outpost/validation';
import type { ParticipationStatus, User } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PaidCommit } from '../payments/commit.js';
import { leaveExpectationSent, type LeaveExpectation } from '../payments/leave-expectation.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import type { ParticipationResultDto } from './dto.js';
import { isOnList, standingInvite, stricterVisibility } from './event-view.js';

interface LockedEvent {
  id: string;
  host_user_id: string;
  status: string;
  visibility: string;
  invite_link_token: string | null;
  starts_at: Date;
  committed_count: number;
  max_spots: number;
  all_in_price_cents: number;
  price_cents: number;
  go_no_go_at: Date | null;
}

/**
 * Whether someone may take a spot now: the event is live and hasn't started.
 * Joining and a host approving a request both need it; leaving, declining and
 * withdrawing a request don't, since they only give a spot back.
 */
function takesSpotsNow(event: LockedEvent, now = new Date()): boolean {
  return ['open', 'confirmed'].includes(event.status) && event.starts_at > now;
}

/**
 * Free-event participation (M2). Every change runs in one transaction that
 * locks the event row first, so two people can't take the last spot
 * (data-model.md, "Capacity and concurrency").
 */
@Injectable()
export class ParticipationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly paid: PaidCommit,
  ) {}

  private async lockEvent(tx: Tx, eventId: string): Promise<LockedEvent> {
    const [event] = await tx.$queryRaw<LockedEvent[]>`
      SELECT id, host_user_id, status, visibility, invite_link_token, starts_at, committed_count, max_spots,
             all_in_price_cents, price_cents, go_no_go_at
      FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    return event;
  }

  private async isManager(tx: Tx, event: LockedEvent, userId: string) {
    if (event.host_user_id === userId) return true;
    return (await tx.eventCohost.count({ where: { eventId: event.id, userId } })) > 0;
  }

  private async takeSpot(tx: Tx, event: LockedEvent) {
    if (event.committed_count >= event.max_spots) {
      throw new ConflictException({ code: 'event_full' });
    }
    await tx.event.update({
      where: { id: event.id },
      data: { committedCount: { increment: 1 } },
    });
  }

  /**
   * The person's default, made quiet when the event has a tag in a category
   * they go to quietly (for example faith events; data-model.md, user_settings).
   *
   * The settings row is locked (FOR SHARE) until the join commits, so a privacy
   * save that turns a category on waits for this join and then makes its place
   * quiet, or this join waits for the save and reads the new setting. The row is
   * made first if missing, so there is always one to lock. Paid joins and the
   * waitlist get their visibility from here in the same transaction. Lock order:
   * the event row (taken first by the caller), then this row; a privacy save
   * locks this row and then participation rows, never an event row.
   */
  private async visibilityFor(tx: Tx, userId: string, eventId: string) {
    await tx.userSettings.createMany({ data: [{ userId }], skipDuplicates: true });
    await tx.$queryRaw`SELECT user_id FROM user_settings WHERE user_id = ${userId}::uuid FOR SHARE`;
    const settings = await tx.userSettings.findUnique({ where: { userId } });
    const quiet = (settings?.quietByTagCategory ?? {}) as Record<string, boolean>;
    const categories = Object.keys(quiet).filter((k) => quiet[k]);
    if (categories.length) {
      const hit = await tx.eventTag.count({
        where: { eventId, tag: { category: { in: categories as never[] } } },
      });
      if (hit) return 'quiet' as const;
    }
    return settings?.defaultAttendanceVisibility ?? 'friends';
  }

  /** "Count me in" (free) or "Ask to join" (approval events, screen 4.4). */
  async join(user: User, eventId: string, input: JoinEventInput): Promise<ParticipationResultDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const event = await this.lockEvent(tx, eventId);
      if (!takesSpotsNow(event)) {
        throw new ConflictException({ code: 'event_not_joinable' });
      }
      if (await this.isManager(tx, event, user.id)) {
        throw new ConflictException({ code: 'host_cannot_join' });
      }

      const existing = await tx.participation.findUnique({
        where: { eventId_userId: { eventId, userId: user.id } },
      });
      // A request stays a request while the event needs approval. Once the host
      // makes it open, asking again joins like anyone else (B028).
      const pending = existing?.status === 'requested';
      if (existing?.status === 'going') return { status: 'going' as const };
      if (pending && event.visibility === 'approval') return { status: 'requested' as const };
      if (existing?.status === 'declined') {
        throw new ConflictException({ code: 'request_declined' });
      }
      // A friend's invite opens an invite-link event too (social-model.md). The
      // same rule as hasOpenInvite on the page; this form also gives the inviter.
      const invite = await standingInvite(tx, eventId, user.id);
      // Same on-list rule as the page: a request, or a spot given up, is not an invite.
      if (
        event.visibility === 'invite_link' &&
        !isOnList(existing) &&
        !invite &&
        (!input.invite || input.invite !== event.invite_link_token)
      ) {
        throw new ForbiddenException({ code: 'invite_required' });
      }
      // A block either way keeps the other person out of every one of the host's
      // events, whatever its visibility (T03, API-3; OQ-3, stricter reading).
      if (
        (await tx.block.count({
          where: {
            OR: [
              { blockerId: user.id, blockedId: event.host_user_id },
              { blockerId: event.host_user_id, blockedId: user.id },
            ],
          },
        })) > 0
      ) {
        throw new ForbiddenException({ code: 'event_not_joinable' });
      }

      // Coming back keeps a quiet choice and picks up a new quiet rule (B059).
      const attendanceVisibility = stricterVisibility(
        existing?.attendanceVisibility,
        await this.visibilityFor(tx, user.id, eventId),
      );
      const invitedByUserId = invite?.fromUserId ?? null;
      const acceptInvite = async () => {
        if (!invite) return;
        await tx.eventInvite.updateMany({
          where: { eventId, toUserId: user.id, status: 'sent' },
          data: { status: 'accepted' },
        });
      };
      const now = new Date();

      // Paid events (M3): commit with a saved card; no charge unless it happens.
      if (event.all_in_price_cents > 0) {
        const paid = await this.paid.commit(tx, event, user, input, {
          attendanceVisibility,
          invitedByUserId,
          takeSpot: () => this.takeSpot(tx, event),
        });
        // A refused join (`join_changed`, thrown after the commit) keeps only the
        // offers it passed on: the invite stays open for the next try.
        if (paid.status !== 'changed') await acceptInvite();
        return paid;
      }
      await acceptInvite();

      if (event.visibility === 'approval') {
        const p = await tx.participation.upsert({
          where: { eventId_userId: { eventId, userId: user.id } },
          update: {
            status: 'requested',
            requestNote: input.note ?? null,
            requestedAt: now,
            cancelledAt: null,
            attendanceVisibility,
          },
          create: {
            eventId,
            userId: user.id,
            status: 'requested',
            requestNote: input.note ?? null,
            requestedAt: now,
            attendanceVisibility,
            invitedByUserId,
          },
        });
        await this.outbox.add(
          tx,
          'notifications.participation_requested',
          { type: 'participation', id: p.id },
          {
            participationId: p.id,
          },
        );
        return { status: 'requested' as const };
      }

      await this.takeSpot(tx, event);
      const p = await tx.participation.upsert({
        where: { eventId_userId: { eventId, userId: user.id } },
        update: { status: 'going', committedAt: now, cancelledAt: null, attendanceVisibility },
        create: {
          eventId,
          userId: user.id,
          status: 'going',
          committedAt: now,
          attendanceVisibility,
          invitedByUserId,
        },
      });
      await this.outbox.add(
        tx,
        'notifications.participation_joined',
        { type: 'participation', id: p.id },
        {
          participationId: p.id,
        },
      );
      return { status: 'going' as const };
    });
    if ('paid' in result) return this.paid.afterCommit(result);
    return result;
  }

  /**
   * Free events: leave any time before the start. Paid events: screen 4.9 (payments).
   * `expected` is what the paid leave sheet showed; it is checked under the event's lock.
   * `only` (internal callers) ends the place only while it still has one of these
   * statuses under the lock, so a waitlist place that became a paid spot in between
   * is left alone (answers `not_participating`).
   */
  async leave(
    user: User,
    eventId: string,
    expected: LeaveExpectation = {},
    only?: ParticipationStatus[],
  ): Promise<ParticipationResultDto> {
    leaveExpectationSent(expected);
    return this.prisma.$transaction(async (tx) => {
      const event = await this.lockEvent(tx, eventId);
      const p = await tx.participation.findUnique({
        where: { eventId_userId: { eventId, userId: user.id } },
      });
      if (
        !p ||
        !['going', 'requested', 'waitlisted'].includes(p.status) ||
        (only && !only.includes(p.status))
      ) {
        throw new NotFoundException({ code: 'not_participating' });
      }
      if (event.starts_at <= new Date()) throw new ConflictException({ code: 'event_started' });
      if (p.status === 'waitlisted') {
        await this.paid.leaveWaitlist(tx, p.id);
        return { status: 'cancelled' };
      }
      if (p.paymentState && p.status === 'going') {
        // Before go/no-go it's free; after it, the refund policy applies.
        await this.paid.leave(tx, event.status, p.id, expected);
        return { status: 'cancelled' };
      }
      if (p.status === 'going') {
        await tx.event.update({
          where: { id: eventId },
          data: { committedCount: { decrement: 1 } },
        });
      }
      await tx.participation.update({
        where: { id: p.id },
        data: { status: 'cancelled', cancelledAt: new Date() },
      });
      return { status: 'cancelled' };
    });
  }

  /** Screen 5.9. */
  async decide(
    host: User,
    eventId: string,
    participationId: string,
    approve: boolean,
  ): Promise<ParticipationResultDto> {
    return this.prisma.$transaction(async (tx) => {
      const event = await this.lockEvent(tx, eventId);
      if (!(await this.isManager(tx, event, host.id))) {
        throw new ForbiddenException({ code: 'not_event_host' });
      }
      const p = await tx.participation.findUnique({
        where: { id: participationId },
        include: { user: { select: { status: true } } },
      });
      // A suspended or closed account's request is left off the manage page and
      // can't be decided: approving it would hold a spot nobody can use (F009).
      if (!p || p.eventId !== eventId || p.user.status !== 'active') {
        throw new NotFoundException({ code: 'request_not_found' });
      }
      if (p.status !== 'requested')
        throw new ConflictException({ code: 'request_already_decided' });

      const now = new Date();
      if (approve) {
        // A cancelled, finished or started event takes nobody new (B025).
        if (!takesSpotsNow(event, now)) {
          throw new ConflictException({ code: 'event_not_joinable' });
        }
        await this.takeSpot(tx, event);
        await tx.participation.update({
          where: { id: p.id },
          data: { status: 'going', decidedAt: now, committedAt: now },
        });
      } else {
        await tx.participation.update({
          where: { id: p.id },
          data: { status: 'declined', decidedAt: now },
        });
      }
      await this.outbox.add(
        tx,
        'notifications.participation_decided',
        { type: 'participation', id: p.id },
        {
          participationId: p.id,
          approved: approve,
        },
      );
      return { status: approve ? 'going' : 'declined' };
    });
  }
}
