import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  ModerationActionKind,
  ParticipationStatus,
  Prisma,
  ReportReason,
  ReportTarget,
  TagCategory,
  User,
} from '../generated/prisma/client.js';
import { JobScheduler } from '../platform/jobs.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxMessages } from '../outbox/messages.js';
import { PaidCommit } from '../payments/commit.js';
import { PaidEvents } from '../payments/paid-events.js';
import { personRemovalTx, settleTxOptions } from '../payments/settle-tx.js';
import { VendorBookings } from '../vendors/vendor-bookings.js';
import { SUSPENSION_CANCEL_REASON } from '../events/cancel-reason.js';
import { lockEvents } from '../events/event-locks.js';
import { chatLinksOf } from '../events/event-view.js';
import { purgePrivatePlaces } from '../events/private-place.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { MediaUrls } from '../media/media.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { personSelect, toPerson } from '../social/person.js';
import { emailHash } from '../identity/email-hash.js';
import { RecapModeration } from '../recaps/recap-moderation.js';
import { fileReport, lockReporter, priorityFor } from './report-filing.js';

/** Reasons that only make sense for a photo or an event (ADR 0050). */
const PHOTO_REASONS: readonly ReportReason[] = ['photo_consent'];

export { priorityFor };

/** How far an action goes, for acting again on a report that was already handled. */
const STRICTNESS: Record<ModerationActionKind, number> = {
  restore: 0,
  dismiss: 1,
  warn: 2,
  remove_content: 3,
  suspend: 4,
};

/** On a date still to come: in, paying, waiting or asking. Their place ends with it. */
const HOLDS_A_PLACE: ParticipationStatus[] = [
  'requested',
  'approved',
  'waitlisted',
  'committed',
  'hold_pending',
  'held',
  'hold_failed',
  'captured',
  'going',
];
/** On a date already over: they were there, or were meant to be. */
const WENT: ParticipationStatus[] = ['going', 'attended', 'captured'];

/** Postgres ended the transaction to break a deadlock (40P01), as Prisma reports it. */
export function isDeadlock(error: unknown): boolean {
  const seen = new Set<unknown>();
  let e = error;
  while (e && typeof e === 'object' && !seen.has(e)) {
    seen.add(e);
    const o = e as {
      code?: unknown;
      meta?: { code?: unknown };
      message?: unknown;
      cause?: unknown;
    };
    if (o.code === '40P01' || o.code === 'P2034' || o.meta?.code === '40P01') return true;
    if (typeof o.message === 'string' && o.message.includes('deadlock detected')) return true;
    e = o.cause;
  }
  return false;
}

@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly jobs: JobScheduler,
    private readonly urls: MediaUrls,
    private readonly mediaPurge: MediaPurgeQueue,
    private readonly paid: PaidEvents,
    private readonly paidCommit: PaidCommit,
    private readonly vendorBookings: VendorBookings,
    private readonly recaps: RecapModeration,
  ) {}

  private async targetExists(type: ReportTarget, id: string) {
    switch (type) {
      case 'user':
        return !!(await this.prisma.user.findUnique({ where: { id } }));
      case 'event':
        return !!(await this.prisma.event.findUnique({ where: { id } }));
      case 'community':
        return !!(await this.prisma.community.findUnique({ where: { id } }));
      case 'announcement':
        return !!(await this.prisma.communityAnnouncement.findUnique({ where: { id } }));
      case 'recap':
        return this.recaps.exists(id);
    }
  }

  /** Screen 10.1. */
  async report(
    user: User,
    input: { targetType: ReportTarget; targetId: string; reason: ReportReason; details?: string },
  ) {
    if (input.targetType === 'user' && input.targetId === user.id) {
      throw new BadRequestException({ code: 'cannot_report_self' });
    }
    if (
      PHOTO_REASONS.includes(input.reason) &&
      input.targetType !== 'recap' &&
      input.targetType !== 'event'
    ) {
      throw new BadRequestException({ code: 'report_reason_not_allowed' });
    }
    // A photo can be reported only by someone who can see it, or who was there and
    // is kept from it by a block (ADR 0050).
    if (input.targetType === 'recap') await this.recaps.assertReportable(user, input.targetId);
    else if (!(await this.targetExists(input.targetType, input.targetId))) {
      throw new NotFoundException({ code: 'report_target_not_found' });
    }
    // One open report per person and target, the daily cap, and the automatic
    // hold on a photo: report-filing.ts, shared with recap take-downs.
    // One reporter's reports go one at a time (`lockReporter`, the `reports:<id>`
    // lock), so reports sent at the same moment can't all pass the cap, and each
    // hide a photo, before any is saved (D032).
    return this.prisma.$transaction(async (tx) => {
      await lockReporter(tx, user.id);
      return fileReport(tx, this.outbox, { ...input, reporterId: user.id }, { cap: true });
    });
  }

  // Admin console (screen 11.6) ---------------------------------------------------

  /** A short, human description of what was reported, for the queue. */
  private async describe(type: ReportTarget, id: string) {
    switch (type) {
      case 'user': {
        const u = await this.prisma.user.findUnique({
          where: { id },
          select: { status: true, ...personSelect },
        });
        return {
          label: u?.profile ? `${u.profile.displayName} (@${u.profile.username})` : 'Former member',
          status: u?.status ?? 'deleted',
          link: u?.profile ? `/u/${u.profile.username}` : null,
        };
      }
      case 'event': {
        const e = await this.prisma.event.findUnique({ where: { id } });
        return {
          label: e ? `${e.title}${e.seriesId ? ' (repeating)' : ''}` : 'Deleted event',
          status: e?.removedAt ? 'removed' : (e?.status ?? 'deleted'),
          link: e ? `/e/${e.slug}` : null,
          // Moderators only (this view): a report may be about the group chat link.
          chatLink: e?.chatLink ?? null,
        };
      }
      case 'community': {
        const c = await this.prisma.community.findUnique({ where: { id } });
        return {
          label: c?.name ?? 'Deleted community',
          status: c?.status ?? 'deleted',
          link: c ? `/c/${c.slug}` : null,
        };
      }
      case 'announcement': {
        const a = await this.prisma.communityAnnouncement.findUnique({
          where: { id },
          include: { community: true },
        });
        return {
          label: a ? `${a.community.name}: "${a.body.slice(0, 80)}"` : 'Deleted announcement',
          status: a?.deletedAt ? 'removed' : 'visible',
          link: a ? `/c/${a.community.slug}` : null,
        };
      }
      case 'recap':
        // The photo itself only through the audited staff route (Show photo).
        return this.recaps.describe(id);
    }
  }

  async queue(status: 'open' | 'in_review' | 'actioned' | 'dismissed' = 'open') {
    const reports = await this.prisma.report.findMany({
      where: { status },
      include: { reporter: { select: personSelect } },
      // Handled reports newest first, so a recent mistake can be found and
      // restored; open ones keep the oldest, most urgent first.
      orderBy:
        status === 'actioned' || status === 'dismissed'
          ? [{ resolvedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
          : [{ priority: 'asc' }, { createdAt: 'asc' }],
      take: 100,
    });
    const counts = await this.prisma.report.groupBy({
      by: ['targetType', 'targetId'],
      where: { targetId: { in: reports.map((r) => r.targetId) } },
      _count: { _all: true },
    });
    const countFor = (r: { targetType: string; targetId: string }) =>
      counts.find((c) => c.targetType === r.targetType && c.targetId === r.targetId)?._count._all ??
      1;
    return Promise.all(
      reports.map(async (r) => ({
        id: r.id,
        targetType: r.targetType,
        targetId: r.targetId,
        target: await this.describe(r.targetType, r.targetId),
        reason: r.reason,
        details: r.details,
        priority: r.priority,
        status: r.status,
        reportsOnTarget: countFor(r),
        reporter: toPerson(r.reporter.profile, this.urls),
        createdAt: r.createdAt.toISOString(),
        takenDown: r.targetType === 'recap' ? await this.recaps.coveredBy(r.id) : [],
      })),
    );
  }

  private async record(
    tx: Tx,
    actor: User,
    input: {
      reportId?: string;
      targetType: ReportTarget;
      targetId: string;
      action: ModerationActionKind;
      reason: string;
    },
    extra: Record<string, unknown> = {},
  ) {
    await tx.moderationAction.create({
      data: {
        reportId: input.reportId ?? null,
        targetType: input.targetType,
        targetId: input.targetId,
        action: input.action,
        actorId: actor.id,
        reason: input.reason,
      },
    });
    await tx.auditLogEntry.create({
      data: {
        actorId: actor.id,
        action: `moderation.${input.action}`,
        subjectType: input.targetType,
        subjectId: input.targetId,
        metadata: {
          reportId: input.reportId ?? null,
          reason: input.reason,
          ...extra,
        } as Prisma.InputJsonValue,
      },
    });
  }

  /** The owner of a piece of content, for "suspend the person behind this". */
  private async ownerOf(type: ReportTarget, id: string): Promise<string | null> {
    if (type === 'user') return id;
    if (type === 'event')
      return (await this.prisma.event.findUnique({ where: { id } }))?.hostUserId ?? null;
    if (type === 'community')
      return (await this.prisma.community.findUnique({ where: { id } }))?.createdById ?? null;
    if (type === 'recap') return this.recaps.ownerOf(id);
    if (type === 'announcement') {
      return (
        (await this.prisma.communityAnnouncement.findUnique({ where: { id } }))?.authorId ?? null
      );
    }
    return null;
  }

  /**
   * Whether this person runs the reported content alongside its owner: a co-host
   * of the event, or an owner or host of the community it belongs to.
   */
  private async runs(type: ReportTarget, id: string, userId: string): Promise<boolean> {
    const runsCommunity = async (communityId: string | null | undefined) =>
      !!communityId &&
      (await this.prisma.communityMember.count({
        where: { communityId, userId, status: 'active', role: { in: ['owner', 'host'] } },
      })) > 0;
    if (type === 'event') {
      const e = await this.prisma.event.findUnique({
        where: { id },
        select: { communityId: true, cohosts: { where: { userId }, select: { userId: true } } },
      });
      return !!e && (e.cohosts.length > 0 || (await runsCommunity(e.communityId)));
    }
    if (type === 'community') return runsCommunity(id);
    if (type === 'recap') return this.recaps.runs(id, userId);
    if (type === 'announcement') {
      const a = await this.prisma.communityAnnouncement.findUnique({ where: { id } });
      return runsCommunity(a?.communityId);
    }
    return false;
  }

  async act(
    actor: User,
    reportId: string,
    input: {
      action: ModerationActionKind;
      reason: string;
      confirmAbuse?: boolean;
      recapId?: string;
    },
  ) {
    const report = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (!report) throw new NotFoundException({ code: 'report_not_found' });
    const { targetType } = report;
    // A report covering someone's instant take-downs on an event (ADR 0050) acts on
    // any photo it covers, named by `recapId`; any other report on its own target.
    let targetId = report.targetId;
    if (input.recapId && input.recapId !== report.targetId) {
      if (targetType !== 'recap' || !(await this.recaps.covers(reportId, input.recapId))) {
        throw new BadRequestException({ code: 'recap_not_covered' });
      }
      targetId = input.recapId;
    }
    // Nobody rules on a report about themselves or their own content: another
    // moderator does (B083). Someone who runs the content without being its
    // author (a co-host, a community owner or host) may take it down, warn or
    // suspend, so abuse in their community can still go when nobody else is on
    // staff, but may not dismiss or restore it (ADR 0056).
    const ownerId = await this.ownerOf(targetType, targetId);
    if (ownerId === actor.id) throw new ForbiddenException({ code: 'cannot_act_on_own_report' });
    if (
      (input.action === 'dismiss' || input.action === 'restore') &&
      (await this.runs(targetType, targetId, actor.id))
    ) {
      throw new ForbiddenException({ code: 'cannot_act_on_own_report' });
    }
    const limits =
      input.action === 'suspend' && ownerId
        ? await personRemovalTx(this.prisma, ownerId)
        : input.action === 'remove_content' && targetType === 'event'
          ? await this.removalTx(targetId)
          : undefined;
    // Two removals whose content shares a photo go one after the other
    // (`MediaPurgeQueue.reserveTakeDown`). A deadlock can still come from a cover
    // changed between that read and its lock, or a path outside moderation. A
    // removal does nothing outside the database (payments are cancelled through
    // the outbox), so it is run once more, and a second deadlock is a 409 to try again.
    for (let attempt = 1; ; attempt++) {
      try {
        await this.actTx(actor, report, targetId, input, limits);
        return { done: true };
      } catch (error) {
        if (input.action !== 'remove_content' || !isDeadlock(error)) throw error;
        if (attempt >= 2) throw new ConflictException({ code: 'try_again' });
      }
    }
  }

  private async actTx(
    actor: User,
    report: { id: string; targetType: ReportTarget; targetId: string },
    /** The report target, or the covered photo named by `recapId`. */
    targetId: string,
    input: {
      action: ModerationActionKind;
      reason: string;
      confirmAbuse?: boolean;
      recapId?: string;
    },
    limits: Awaited<ReturnType<ModerationService['removalTx']>> | undefined,
  ) {
    const { id: reportId, targetType } = report;
    const { confirmAbuse } = input;
    const logged = { action: input.action, reason: input.reason };
    await this.prisma.$transaction(async (tx) => {
      // One moderator at a time per target. The status is read again under the
      // lock, so two moderators can't both act on the same report. A restore may
      // follow an action: that is how a mistaken removal is undone.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`report-target:${targetId}`}, 0))`;
      const current = await tx.report.findUnique({
        where: { id: reportId },
        select: { status: true },
      });
      if (!current) throw new NotFoundException({ code: 'report_not_found' });
      // An open report takes any action. A handled one takes only a stricter action
      // than the latest one on its target (dismiss < warn < remove < suspend), or a
      // restore; after a restore every action is open again. A handled report is
      // never dismissed. A suspension acts on the person and leaves the content
      // up, so Remove is still open after it, and is compared only with what came
      // before the suspension; a second suspension is refused (E007).
      if (
        current.status !== 'open' &&
        current.status !== 'in_review' &&
        input.action !== 'restore'
      ) {
        const latestOf = (kinds?: ModerationActionKind[]) =>
          tx.moderationAction.findFirst({
            where: { targetType, targetId, ...(kinds && { action: { in: kinds } }) },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { action: true },
          });
        const latest = await latestOf(
          input.action === 'remove_content'
            ? ['restore', 'dismiss', 'warn', 'remove_content']
            : undefined,
        );
        let stricter =
          !latest ||
          latest.action === 'restore' ||
          STRICTNESS[input.action] > STRICTNESS[latest.action];
        if (stricter && input.action === 'suspend') {
          stricter = (await latestOf(['restore', 'suspend']))?.action !== 'suspend';
        }
        if (!stricter || (input.action === 'dismiss' && current.status === 'actioned'))
          throw new ConflictException({ code: 'report_already_handled' });
      }
      let alsoTaken: string[] = [];
      let extra: Record<string, unknown> = {};
      // A recap photo has its own effects for each action (ADR 0050), taken first so
      // a refused restore changes nothing.
      if (targetType === 'recap') {
        extra = await this.recaps.onAction(tx, actor, targetId, input.action, { confirmAbuse });
      }
      switch (input.action) {
        case 'dismiss':
          break;
        case 'warn': {
          const owner = await this.ownerOf(targetType, targetId);
          if (owner)
            await this.outbox.add(
              tx,
              'notifications.warning',
              { type: 'user', id: owner },
              { userId: owner },
            );
          break;
        }
        case 'remove_content':
          // A recap photo was removed above.
          if (targetType !== 'recap') {
            alsoTaken = await this.removeContent(tx, actor, targetType, targetId);
          }
          break;
        case 'suspend': {
          const owner = await this.ownerOf(targetType, targetId);
          if (owner) {
            await this.assertCanSuspend(tx, actor, owner);
            await this.suspendUser(tx, owner, input.reason);
            // The entry names the content; this names the person (E019).
            extra = { ...extra, suspendedUserId: owner };
          }
          break;
        }
        case 'restore': {
          if (targetType !== 'recap') await this.restore(tx, actor, targetType, targetId);
          // Restoring content brings back the content only. A suspension of the
          // person behind it stays until staff lift it in People (E019, default in
          // open-questions.md), and the entry says so.
          const owner = targetType === 'user' ? null : await this.ownerOf(targetType, targetId);
          const suspended =
            owner && (await tx.user.count({ where: { id: owner, status: 'suspended' } })) > 0;
          if (suspended) extra = { ...extra, stillSuspendedUserId: owner };
          break;
        }
      }
      await this.record(tx, actor, { reportId, targetType, targetId, ...logged }, extra);
      // A report covering someone's instant take-downs (ADR 0050) lists several
      // photos: this one is dealt with in every such report that lists it.
      if (targetType === 'recap') await this.recaps.markHandled(tx, targetId, new Date());
      // Every open report on the same target is resolved together, and on the
      // other dates of a series a removal took down with it. A cover report stays
      // open while a photo it lists is still to be looked at, unless staff close
      // it: an action on it without `recapId`.
      const closing = await tx.report.findMany({
        where: {
          status: { in: ['open', 'in_review'] },
          OR: [
            { targetType, targetId: { in: [targetId, ...alsoTaken] } },
            ...(input.recapId ? [] : [{ id: reportId }]),
            ...(targetType === 'recap' ? [{ coverPhotos: { some: { recapId: targetId } } }] : []),
          ],
        },
        select: {
          id: true,
          coverPhotos: { where: { handledAt: null }, select: { recapId: true }, take: 1 },
        },
      });
      const closed = closing
        .filter((r) => !r.coverPhotos.length || (r.id === reportId && !input.recapId))
        .map((r) => r.id);
      await tx.report.updateMany({
        where: { id: { in: closed } },
        data: {
          status: input.action === 'dismiss' ? 'dismissed' : 'actioned',
          resolvedAt: new Date(),
          assignedTo: actor.id,
        },
      });
      // Photos their uploader deleted while these reports waited go now (E002, E018).
      if (targetType === 'recap') await this.recaps.purgeDeleted(tx, targetId, closed);
    }, limits);
  }

  /**
   * Transaction limits for removing an event: every place on every date it
   * cancels (the whole series) is released in the one transaction, so the limit
   * grows with the number of places, as for a suspension.
   */
  private async removalTx(eventId: string) {
    const target = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { seriesId: true },
    });
    const spots = await this.prisma.participation.count({
      where: {
        status: { in: HOLDS_A_PLACE },
        event: {
          status: { in: ['open', 'confirmed'] },
          ...(target?.seriesId ? { seriesId: target.seriesId } : { id: eventId }),
        },
      },
    });
    return settleTxOptions(spots);
  }

  /**
   * Removing an event takes it down whatever its status (B034, ADR 0056): it is
   * marked removed, which hides it from everyone but staff, and its text stays in
   * the row as the evidence. An event still to come is cancelled as well. The dates
   * of a series are copies of one template, so the whole series goes: every date
   * is removed, the ones to come are cancelled, and the series makes no more
   * (B035).
   */
  private async removeEvent(tx: Tx, id: string, actor: User) {
    const target = await tx.event.findUnique({ where: { id }, select: { seriesId: true } });
    if (!target) return;
    const { seriesId } = target;
    const siblings = async () =>
      seriesId
        ? (await tx.event.findMany({ where: { seriesId }, select: { id: true } })).map((e) => e.id)
        : [id];
    // Before any row: the photos this removal will take down, so another removal
    // of content showing the same photo goes first or after, never half way.
    await this.mediaPurge.reserveTakeDown(
      tx,
      (
        await tx.event.findMany({
          where: seriesId ? { seriesId } : { id },
          select: { coverMediaId: true },
        })
      ).map((e) => e.coverMediaId),
    );
    // The series row first, then the dates by id (the row locks every payment
    // result is recorded under), before reading a status: the order the
    // materializer and a host's series edit take, so a removal can't deadlock with
    // either. With the series held, no new date can appear meanwhile.
    if (seriesId) {
      await tx.$queryRaw`SELECT id FROM event_series WHERE id = ${seriesId}::uuid FOR UPDATE`;
    }
    const locked = await lockEvents(tx, await siblings());
    if (seriesId) {
      const series = await tx.eventSeries.findUniqueOrThrow({ where: { id: seriesId } });
      const now = new Date();
      await tx.eventSeries.update({
        where: { id: seriesId },
        data: {
          // Ended, not only paused: a host resuming it makes no new dates.
          pausedAt: series.pausedAt ?? now,
          activeUntil: now,
          // The cover is purged below; a later copy must not point at it.
          template: {
            ...(series.template as Record<string, unknown>),
            coverMediaId: null,
          } as Prisma.InputJsonValue,
        },
      });
    }

    const removedAt = new Date();
    const ids = [...locked.keys()];
    const dates = await tx.event.findMany({
      where: { id: { in: ids } },
      include: { cohosts: { select: { userId: true } } },
    });
    // A date removed before (another report on the same series) keeps its mark
    // and its people are not told again.
    const fresh = dates.filter((d) => !d.removedAt);
    const cancelling = new Set(
      fresh
        .filter((d) => ['open', 'confirmed', 'draft'].includes(locked.get(d.id)!))
        .map((d) => d.id),
    );
    const notice = await this.removalNotice(tx, id, fresh, cancelling, removedAt);
    const covers = new Set<string>();
    for (const e of fresh) {
      const eventId = e.id;
      if (e.coverMediaId) covers.add(e.coverMediaId);
      // The chat link goes whatever the status, past events included (ADR 0047).
      const removed = { removedAt, chatLink: null, chatLinkSetByUserId: null };
      // Every date: one still to come ends its venue request; one that has started
      // keeps its booking and only loses the stored title and note (ADR 0049).
      await this.vendorBookings.onEventEnded(tx, eventId, 'removed_by_staff');
      if (!cancelling.has(eventId)) {
        await tx.event.update({ where: { id: eventId }, data: removed });
        continue;
      }
      // Holds released, charges dealt with, as when the host cancels.
      if (e.status !== 'draft') await this.paid.onCancelled(tx, e);
      await tx.event.update({
        where: { id: eventId },
        data: {
          ...removed,
          status: 'cancelled_by_host',
          cancelledAt: removedAt,
          cancelReason: 'Removed by Outpost for breaking the community guidelines.',
        },
      });
      // A private address goes with the event, as when the host cancels (ADR 0023).
      // The arrival note is text, so it stays for staff with the rest (ADR 0056).
      await purgePrivatePlaces(tx, { eventId }, 'keep');
      await this.jobs.cancelEventJobs(tx, eventId);
    }
    // One notice for the whole removal, to the hosts and guests of the dates it
    // took down, in place of a cancellation notice per date that would repeat its
    // title. What it says is fixed now: a restore before the worker runs leaves
    // the dates cancelled, so the people must still hear it.
    if (notice) {
      await this.outbox.add(tx, 'notifications.event_removed', { type: 'event', id }, notice);
    }
    // Photos off for good on every date it took down, and their photos removed (ADR 0050).
    await this.recaps.onEventsRemoved(
      tx,
      fresh.map((e) => e.id),
      removedAt,
      actor.id,
    );
    // Removed content takes its cover photo with it, off the bucket and the CDN
    // (T06, WRK-1), from every page that shows it, the host's other events
    // included: nothing says whether the photo was the problem (open-questions.md).
    await this.mediaPurge.takeDown(tx, covers);
    return ids;
  }

  /**
   * Who hears about a removal and what about, read before any hold is released
   * or any place given up (B034): the hosts and co-hosts, and everyone holding,
   * waiting for or asking for a spot on a date being cancelled, plus who went to
   * a date already over. Hosts are not told as guests.
   */
  private async removalNotice(
    tx: Tx,
    reportedId: string,
    fresh: {
      id: string;
      hostUserId: string;
      startsAt: Date;
      endsAt: Date;
      timezone: string;
      cohosts: { userId: string }[];
    }[],
    cancelling: Set<string>,
    now: Date,
  ): Promise<OutboxMessages['notifications.event_removed'] | null> {
    if (!fresh.length) return null;
    const reported = fresh.find((d) => d.id === reportedId) ?? fresh[0]!;
    const hosts = new Set(fresh.flatMap((d) => [d.hostUserId, ...d.cohosts.map((c) => c.userId)]));
    const byId = new Map(fresh.map((d) => [d.id, d]));
    const parts = await tx.participation.findMany({
      where: { eventId: { in: [...byId.keys()] }, userId: { notIn: [...hosts] } },
      select: { userId: true, eventId: true, status: true },
    });
    const guests = new Map<
      string,
      OutboxMessages['notifications.event_removed']['guests'][number]
    >();
    for (const p of parts) {
      const d = byId.get(p.eventId)!;
      // Over is decided by the clock, not by status: a future date the host had
      // already cancelled has not "taken place".
      const over = d.endsAt <= now;
      const upcoming = cancelling.has(d.id) && !over && HOLDS_A_PLACE.includes(p.status);
      const went = over && WENT.includes(p.status);
      const wasCancelled = !cancelling.has(d.id) && !over && WENT.includes(p.status);
      if (!upcoming && !went && !wasCancelled) continue;
      const g = guests.get(p.userId) ?? {
        userId: p.userId,
        upcoming: [],
        lastPast: null,
        lastCancelled: null,
      };
      if (upcoming) {
        g.upcoming.push({
          eventId: d.id,
          startsAt: d.startsAt.toISOString(),
          endsAt: d.endsAt.toISOString(),
          // Only "going" got a calendar file ("You're in"), as with a host's cancel.
          calendar: p.status === 'going',
        });
      } else if (wasCancelled) {
        if (!g.lastCancelled || d.startsAt.toISOString() > g.lastCancelled)
          g.lastCancelled = d.startsAt.toISOString();
      } else if (!g.lastPast || d.startsAt.toISOString() > g.lastPast) {
        g.lastPast = d.startsAt.toISOString();
      }
      guests.set(p.userId, g);
    }
    for (const g of guests.values())
      g.upcoming.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return {
      eventId: reportedId,
      timezone: reported.timezone,
      startsAt: reported.startsAt.toISOString(),
      hosts: [...hosts],
      guests: [...guests.values()],
    };
  }

  /** Returns the other targets the removal took down with it (the dates of a series). */
  private async removeContent(
    tx: Tx,
    actor: User,
    type: ReportTarget,
    id: string,
  ): Promise<string[]> {
    if (type === 'event') {
      return (await this.removeEvent(tx, id, actor)) ?? [];
    } else if (type === 'community') {
      const before = await tx.community.findUnique({
        where: { id },
        select: { coverMediaId: true },
      });
      await this.mediaPurge.reserveTakeDown(tx, [before?.coverMediaId]);
      const c = await tx.community.update({ where: { id }, data: { status: 'suspended' } });
      // As for an event: the cover goes from the owner's other communities too.
      await this.mediaPurge.takeDown(tx, [c.coverMediaId]);
    } else if (type === 'announcement') {
      await tx.communityAnnouncement.update({ where: { id }, data: { deletedAt: new Date() } });
    } else {
      throw new BadRequestException({ code: 'use_suspend_for_people' });
    }
    return [];
  }

  /**
   * Staff safety (T09, API-4; OQ-4, proposed): nobody suspends themselves or an
   * admin, and only an admin suspends a moderator. Otherwise one compromised
   * moderator account could lock out everyone able to undo it.
   */
  private async assertCanSuspend(tx: Tx, actor: User, targetId: string) {
    if (targetId === actor.id) throw new ForbiddenException({ code: 'cannot_suspend_self' });
    const [targetRoles, actorRoles] = await Promise.all([
      tx.userRole.findMany({ where: { userId: targetId } }),
      tx.userRole.findMany({ where: { userId: actor.id } }),
    ]);
    const target = new Set(targetRoles.map((r) => r.role));
    const actorIsAdmin = actorRoles.some((r) => r.role === 'admin');
    if (target.has('admin') || (target.has('moderator') && !actorIsAdmin)) {
      throw new ForbiddenException({ code: 'cannot_suspend_staff' });
    }
  }

  /**
   * Undoes a suspension, and only a suspension (T09, API-5): a deleted account
   * is never revived, and someone suspended before passing the 18+ check goes
   * back to onboarding rather than straight to active (ADR 0011).
   */
  private async restoreUser(tx: Tx, actor: User, userId: string): Promise<string> {
    const u = await tx.user.findUnique({ where: { id: userId } });
    if (!u || u.status === 'deleted') throw new NotFoundException({ code: 'person_not_found' });
    if (u.status !== 'suspended') return u.status;
    if (userId === actor.id) throw new ForbiddenException({ code: 'cannot_restore_self' });
    const status = u.dateOfBirth ? 'active' : 'pending_onboarding';
    await tx.user.update({ where: { id: userId }, data: { status } });
    return status;
  }

  /** Suspended people can't sign in; their upcoming hosted events are cancelled. */
  private async suspendUser(tx: Tx, userId: string, reason: string) {
    const where = {
      hostUserId: userId,
      status: { in: ['open' as const, 'confirmed' as const] },
      startsAt: { gt: new Date() },
    };
    const candidates = await tx.event.findMany({ where, select: { id: true } });
    // Every chat link on an event they host, and every link they set on anyone's
    // event (as a co-host), past and running events included: it points into their
    // group (ADR 0047). A plain read here; the rows are locked below.
    const chatLinked = chatLinksOf(userId);
    const linked = await tx.event.findMany({ where: chatLinked, select: { id: true } });
    // Their own paid spots and waitlist places on events that haven't started.
    const paidSpots = {
      userId,
      OR: [
        { status: 'going' as const, paymentState: { not: null } },
        { status: 'waitlisted' as const },
      ],
      event: { startsAt: { gt: new Date() } },
    };
    const spots = await tx.participation.findMany({
      where: paidSpots,
      select: { eventId: true },
    });
    // Events first, by id, then the user row: the order account deletion takes,
    // so the two cannot deadlock. Nothing above locks an event. Read again under the
    // lock: an event the worker completed in between is not cancelled (its early
    // payout would be reversed with nobody refunded).
    const locked = await lockEvents(tx, [
      ...candidates.map((c) => c.id),
      ...linked.map((c) => c.id),
      ...spots.map((s) => s.eventId),
    ]);
    // Lifting the suspension does not bring a link back. A link set after the read
    // above is not cleared, but attendees never see it: its setter is not active.
    await tx.event.updateMany({
      where: { ...chatLinked, id: { in: [...locked.keys()] } },
      data: { chatLink: null, chatLinkSetByUserId: null },
    });
    const upcoming = await tx.event.findMany({
      where: { ...where, id: { in: [...locked.keys()] } },
      orderBy: { id: 'asc' },
    });
    // Not over a deletion that committed while this waited for the locks.
    await tx.user.updateMany({
      where: { id: userId, status: { not: 'deleted' } },
      data: { status: 'suspended' },
    });
    for (const e of upcoming) {
      // Holds released, charges dealt with, as when the host cancels.
      await this.paid.onCancelled(tx, e);
      await this.vendorBookings.onEventEnded(tx, e.id, 'host_suspended');
      await tx.event.update({
        where: { id: e.id },
        data: {
          status: 'cancelled_by_host',
          cancelledAt: new Date(),
          // Marks the date for a lifted suspension; nobody is shown it (shownCancelReason).
          cancelReason: SUSPENSION_CANCEL_REASON,
          chatLink: null,
          chatLinkSetByUserId: null,
        },
      });
      // A private address goes with the event, as when the host cancels (ADR 0023).
      await purgePrivatePlaces(tx, { eventId: e.id }, 'clear');
      await this.jobs.cancelEventJobs(tx, e.id);
      await this.outbox.add(
        tx,
        'notifications.event_cancelled',
        { type: 'event', id: e.id },
        { eventId: e.id },
      );
    }
    // Read again under the locks. Nobody who can't open the app keeps a spot that
    // counts towards the minimum, or is charged for it.
    const leaving = await tx.participation.findMany({
      where: { ...paidSpots, eventId: { in: [...locked.keys()] } },
      orderBy: { eventId: 'asc' },
      select: { id: true },
    });
    for (const p of leaving) await this.paidCommit.leaveOnSuspension(tx, p.id);
    void reason;
  }

  private async restore(tx: Tx, actor: User, type: ReportTarget, id: string) {
    if (type === 'user') await this.restoreUser(tx, actor, id);
    else if (type === 'community')
      await tx.community.update({ where: { id }, data: { status: 'active' } });
    else if (type === 'announcement')
      await tx.communityAnnouncement.update({ where: { id }, data: { deletedAt: null } });
    else if (type === 'event') {
      // Shown again, with the dates removed alongside it. A cancelled event stays
      // cancelled (people were told it's off), and an ended series stays ended.
      const e = await tx.event.findUnique({ where: { id } });
      if (e?.removedAt) {
        await tx.event.updateMany({
          where: e.seriesId ? { seriesId: e.seriesId, removedAt: e.removedAt } : { id },
          data: { removedAt: null },
        });
      }
    }
  }

  /** User lookup by email or username. Every lookup is audited (data-model.md, audit_log). */
  async lookup(actor: User, q: string) {
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          { email: { equals: q, mode: 'insensitive' } },
          { profile: { username: { equals: q.replace(/^@/, ''), mode: 'insensitive' } } },
        ],
      },
      include: { profile: { select: personSelect.profile.select }, roles: true },
      take: 5,
    });
    const address = /[^\s@]+@[^\s@]+/.exec(q)?.[0];
    await this.prisma.auditLogEntry.create({
      data: {
        actorId: actor.id,
        action: 'admin.user_lookup',
        subjectType: 'query',
        subjectId: actor.id,
        // Who was found, not what was typed: an email in the append-only log would
        // outlive the account's deletion (B111). A hash still answers "was this
        // address looked up?". Anything with an address in it counts, "@x@mail.com"
        // included; only a plain "@username" is kept as typed.
        metadata: address
          ? { kind: 'email', emailHash: emailHash(address), matched: users.map((u) => u.id) }
          : { kind: 'username', q, matched: users.map((u) => u.id) },
      },
    });
    return Promise.all(
      users.map(async (u) => ({
        id: u.id,
        email: u.email,
        status: u.status,
        roles: u.roles.map((r) => r.role),
        person: toPerson(u.profile, this.urls),
        createdAt: u.createdAt.toISOString(),
        hosted: await this.prisma.event.count({ where: { hostUserId: u.id } }),
        reportsAgainst: await this.prisma.report.count({
          where: { targetType: 'user', targetId: u.id },
        }),
      })),
    );
  }

  async setUserStatus(actor: User, userId: string, suspend: boolean, reason: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u || u.status === 'deleted') throw new NotFoundException({ code: 'person_not_found' });
    const limits = suspend ? await personRemovalTx(this.prisma, userId) : undefined;
    return this.prisma.$transaction(async (tx) => {
      let status: string;
      if (suspend) {
        await this.assertCanSuspend(tx, actor, userId);
        await this.suspendUser(tx, userId, reason);
        status = 'suspended';
      } else {
        status = await this.restoreUser(tx, actor, userId);
      }
      await this.record(tx, actor, {
        targetType: 'user',
        targetId: userId,
        action: suspend ? 'suspend' : 'restore',
        reason,
      });
      return { status };
    }, limits);
  }

  // Tag requests (identity-communities.md: hosts request, Outpost reviews) --------

  async requestTag(user: User, input: { label: string; category: TagCategory; reason?: string }) {
    const r = await this.prisma.tagRequest.create({
      data: {
        requestedById: user.id,
        proposedLabel: input.label,
        category: input.category,
        reason: input.reason ?? null,
      },
    });
    return { id: r.id };
  }

  tagRequests() {
    return this.prisma.tagRequest
      .findMany({ where: { status: 'pending' }, orderBy: { createdAt: 'asc' } })
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          label: r.proposedLabel,
          category: r.category,
          reason: r.reason,
          createdAt: r.createdAt.toISOString(),
        })),
      );
  }

  async decideTag(actor: User, id: string, approve: boolean, slug?: string) {
    const r = await this.prisma.tagRequest.findUnique({ where: { id } });
    if (!r || r.status !== 'pending')
      throw new NotFoundException({ code: 'tag_request_not_found' });
    await this.prisma.$transaction(async (tx) => {
      if (approve) {
        const finalSlug = (slug ?? r.proposedLabel)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
        // A label with no letters or digits would make an empty slug (API-12).
        if (!finalSlug) throw new BadRequestException({ code: 'tag_slug_empty' });
        if (await tx.tag.findUnique({ where: { slug: finalSlug } })) {
          throw new ConflictException({ code: 'tag_exists' });
        }
        await tx.tag.create({
          data: {
            slug: finalSlug,
            category: r.category,
            labelI18n: { en: r.proposedLabel },
            isSensitive: ['culture_heritage', 'faith', 'identity', 'language'].includes(r.category),
          },
        });
      }
      await tx.tagRequest.update({
        where: { id },
        data: { status: approve ? 'approved' : 'rejected', reviewedById: actor.id },
      });
      await tx.auditLogEntry.create({
        data: {
          actorId: actor.id,
          action: approve ? 'tag.approved' : 'tag.rejected',
          subjectType: 'tag_request',
          subjectId: id,
        },
      });
    });
    return { done: true };
  }
}
