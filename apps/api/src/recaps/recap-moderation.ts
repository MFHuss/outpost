import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ModerationActionKind, type User } from '../generated/prisma/client.js';
import { isManager } from '../events/event-view.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { RecapAccess } from './recap-access.js';
import { recapState } from './recap-policy.js';

/**
 * The moderation side of recap photos (ADR 0050, spec section 3.7), called by
 * ModerationService for reports whose target is a `recap`:
 *
 * | action         | the photo                                             |
 * | dismiss        | hold cleared, reviewedAt set                          |
 * | remove_content | removed, reason moderator                             |
 * | warn, suspend  | if held, also removed, reason moderator               |
 * | restore        | hold and removal cleared, reviewedAt set, file needed |
 *
 * A photo its uploader deleted while a report waited on it is purged once no
 * open report waits on it (`purgeDeleted`, or housekeeping's `sweepDeletedRecaps`
 * when that skipped it), and is never restored.
 */

/**
 * Purges a photo its uploader deleted, once no report waits on it. One someone
 * else took down first loses only its files: the row stays, so it still counts
 * against her limit (ADR 0050, E002), with no image (`photoGone`), marked
 * `filesPurgedAt` so they are queued once. The row must be locked.
 */
export async function purgeForUploader(
  tx: Tx,
  mediaPurge: MediaPurgeQueue,
  r: {
    id: string;
    mediaId: string;
    mime: string;
    removedReason: string | null;
    filesPurgedAt: Date | null;
  },
) {
  if (r.removedReason && r.removedReason !== 'uploader') {
    if (r.filesPurgedAt) return;
    await mediaPurge.purgeFiles(tx, [{ id: r.mediaId, mime: r.mime }]);
    await tx.recap.update({ where: { id: r.id }, data: { filesPurgedAt: new Date() } });
  } else {
    await mediaPurge.purge(tx, { id: r.mediaId });
  }
}

/**
 * Purges each of these photos its uploader deleted whose files are still there,
 * unless an open report still waits on it (E002, E018). Rows are locked in id
 * order, skipping one someone else holds, never waiting for it: whoever holds
 * it purges it, or housekeeping does on its next run (`sweepDeletedRecaps`).
 * Returns how many it purged.
 */
async function purgeDeletedRows(tx: Tx, mediaPurge: MediaPurgeQueue, ids: string[]) {
  const deleted = await tx.$queryRaw<
    {
      id: string;
      mediaId: string;
      mime: string;
      removedReason: string | null;
      filesPurgedAt: Date | null;
    }[]
  >`
    SELECT r.id, r.media_id AS "mediaId", m.mime, r.removed_reason::text AS "removedReason",
      r.files_purged_at AS "filesPurgedAt"
    FROM recaps r JOIN media m ON m.id = r.media_id
    WHERE r.id = ANY(${ids}::uuid[]) AND r.uploader_deleted_at IS NOT NULL
      AND r.files_purged_at IS NULL
    ORDER BY r.id FOR UPDATE OF r SKIP LOCKED`;
  let purged = 0;
  for (const r of deleted) {
    if (await awaitingStaff(tx, r.id)) continue;
    await purgeForUploader(tx, mediaPurge, r);
    purged++;
  }
  return purged;
}

/**
 * Housekeeping: photos their uploader deleted whose files are still there and
 * that no report waits on any more. Catches what `purgeDeleted` skipped (two
 * moderators closing two reports on one photo at once, or a take-down at that
 * moment), and rows from before `filesPurgedAt` existed (their files are queued
 * once more; deleting a missing file succeeds). Each photo in its own short
 * transaction; one that fails is returned in `failed` and the rest carry on. At
 * most `pages` pages of `batch` a run. Nothing here depends on age: how long a
 * photo is kept is not decided (OQ-5).
 */
export async function sweepDeletedRecaps(
  prisma: PrismaService,
  mediaPurge: MediaPurgeQueue,
  { batch, pages }: { batch: number; pages: number },
): Promise<{ purged: number; failed: { recapId: string; error: unknown }[] }> {
  let purged = 0;
  const failed: { recapId: string; error: unknown }[] = [];
  let after: string | undefined;
  for (let page = 0; page < pages; page++) {
    const rows = await prisma.recap.findMany({
      where: {
        uploaderDeletedAt: { not: null },
        filesPurgedAt: null,
        ...(after && { id: { gt: after } }),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batch,
    });
    for (const { id } of rows) {
      try {
        purged += await prisma.$transaction((tx) => purgeDeletedRows(tx, mediaPurge, [id]));
      } catch (error) {
        failed.push({ recapId: id, error });
      }
    }
    if (rows.length < batch) break;
    after = rows.at(-1)!.id;
  }
  return { purged, failed };
}

/** The uploader deleted it and no report waits on it: its files are gone or going. */
export async function photoGone(
  client: Tx,
  r: { id: string; uploaderDeletedAt: Date | null },
): Promise<boolean> {
  return !!r.uploaderDeletedAt && !(await awaitingStaff(client, r.id));
}

/**
 * Whether an open report still waits on staff for this photo: a plain report on
 * it, or a cover report (ADR 0050) that lists it with no action on it yet. A
 * cover report staying open for its other photos doesn't count. With `lock`, the
 * reports found are locked FOR SHARE in id order, like `markHandled`: a moderator
 * closing one at that moment is waited for, and its status read again
 * (RecapsService.remove), and two requests never wait on each other in a circle.
 */
export async function awaitingStaff(tx: Tx, recapId: string, lock = false): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM reports r
    WHERE r.status::text IN ('open', 'in_review')
      AND (
        (r.target_type::text = 'recap' AND r.target_id = ${recapId}::uuid
          AND NOT EXISTS (SELECT 1 FROM recap_report_photos p WHERE p.report_id = r.id))
        OR EXISTS (
          SELECT 1 FROM recap_report_photos p
          WHERE p.report_id = r.id AND p.recap_id = ${recapId}::uuid AND p.handled_at IS NULL)
      )
    ORDER BY r.id ${lock ? Prisma.sql`FOR SHARE OF r` : Prisma.empty}`;
  return rows.length > 0;
}

@Injectable()
export class RecapModeration {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RecapAccess,
    private readonly outbox: OutboxService,
    private readonly mediaPurge: MediaPurgeQueue,
  ) {}

  async exists(id: string) {
    return !!(await this.prisma.recap.findUnique({ where: { id }, select: { id: true } }));
  }

  /**
   * A reporter must be able to see the photo, or have been there on the other side
   * of a block (`actorOf`); their own photo is a 400.
   */
  async assertReportable(user: User, id: string) {
    const r = await this.prisma.recap.findUnique({
      where: { id },
      include: { media: { select: { moderationStatus: true } } },
    });
    if (!r) throw new NotFoundException({ code: 'report_target_not_found' });
    if (r.uploaderId === user.id) throw new BadRequestException({ code: 'own_photo' });
    if (!(await this.access.actorOf(r, user.id))) {
      throw new NotFoundException({ code: 'report_target_not_found' });
    }
  }

  async ownerOf(id: string): Promise<string | null> {
    return (await this.prisma.recap.findUnique({ where: { id } }))?.uploaderId ?? null;
  }

  /** The hosts of the photo's event run it alongside its uploader. */
  async runs(id: string, userId: string): Promise<boolean> {
    const r = await this.prisma.recap.findUnique({
      where: { id },
      include: { event: { select: { hostUserId: true, cohosts: { select: { userId: true } } } } },
    });
    return !!r && isManager(r.event, userId);
  }

  async describe(id: string) {
    const r = await this.prisma.recap.findUnique({
      where: { id },
      include: { media: true, event: { select: { title: true, slug: true } } },
    });
    if (!r) return { label: 'Deleted photo', status: 'deleted', link: null, hasPhoto: false };
    return {
      label: `Photo from ${r.event.title}`,
      status: recapState(r, r.media),
      link: `/e/${r.event.slug}`,
      hasPhoto: r.media.moderationStatus === 'approved' && !(await photoGone(this.prisma, r)),
    };
  }

  private async removeByModerator(tx: Tx, id: string, actorId: string) {
    const { count } = await tx.recap.updateMany({
      where: { id, removedAt: null },
      data: {
        removedAt: new Date(),
        removedReason: 'moderator',
        removedByUserId: actorId,
        heldAt: null,
      },
    });
    if (count) {
      await this.outbox.add(
        tx,
        'notifications.recap_removed',
        { type: 'recap', id },
        { recapId: id, reason: 'moderator' },
      );
    }
  }

  /**
   * The photo's side of a moderation action, in the action's transaction. Returns
   * extra audit metadata (`confirmAbuse` on a restore over a take-down request).
   */
  async onAction(
    tx: Tx,
    actor: User,
    id: string,
    action: ModerationActionKind,
    opts: { confirmAbuse?: boolean },
  ): Promise<Record<string, unknown>> {
    await tx.$queryRaw`SELECT id FROM recaps WHERE id = ${id}::uuid FOR UPDATE`;
    const r = await tx.recap.findUnique({
      where: { id },
      include: { media: true, event: { select: { photosBlockedAt: true } } },
    });
    if (!r) return {};
    const extra: Record<string, unknown> = {};
    switch (action) {
      case 'dismiss':
        if (!r.removedAt) {
          await tx.recap.update({
            where: { id },
            data: { heldAt: null, reviewedAt: new Date() },
          });
        }
        break;
      case 'remove_content':
        await this.removeByModerator(tx, id, actor.id);
        break;
      case 'warn':
      case 'suspend':
        if (r.heldAt && !r.removedAt) await this.removeByModerator(tx, id, actor.id);
        break;
      case 'restore': {
        // The uploader deleted it, whoever took it down first (E002).
        if (
          r.uploaderDeletedAt ||
          r.event.photosBlockedAt ||
          r.media.moderationStatus !== 'approved'
        ) {
          throw new ConflictException({ code: 'recap_not_restorable' });
        }
        if (r.removedReason === 'person_in_photo') {
          if (!opts.confirmAbuse) throw new ConflictException({ code: 'confirm_abuse_required' });
          extra.confirmAbuse = true;
        }
        await tx.recap.update({
          where: { id },
          data: {
            heldAt: null,
            removedAt: null,
            removedReason: null,
            removedByUserId: null,
            reviewedAt: new Date(),
          },
        });
        break;
      }
    }
    return extra;
  }

  /**
   * After a moderation action, in its transaction, once the reports it closes are
   * marked: every photo its uploader deleted among the acted-on photo and the
   * photos the closed reports target or list is purged, unless another open report
   * still waits on it (E002, E018). A photo whose row someone else holds is
   * skipped, never waited for: an uploader deleting it right now waits on the
   * closed reports' locks (`awaitingStaff` with `lock`), then finds them closed
   * and purges it, a moderator acting on it runs this for it, and housekeeping
   * finds any left over (`sweepDeletedRecaps`).
   */
  async purgeDeleted(tx: Tx, recapId: string, closedReportIds: string[]) {
    const closed = closedReportIds.length
      ? await tx.report.findMany({
          where: { id: { in: closedReportIds }, targetType: 'recap' },
          select: { targetId: true, coverPhotos: { select: { recapId: true } } },
        })
      : [];
    const ids = [
      ...new Set([
        recapId,
        ...closed.map((r) => r.targetId),
        ...closed.flatMap((r) => r.coverPhotos.map((p) => p.recapId)),
      ]),
    ];
    await purgeDeletedRows(tx, this.mediaPurge, ids);
  }

  /**
   * An event removed by a moderator (ADR 0056): photos off for good and every photo
   * removed, whatever the event's status. Restoring the event clears neither. The
   * uploaders aren't told: no notice goes out about a removed event.
   */
  async onEventsRemoved(tx: Tx, eventIds: string[], at: Date, actorId: string) {
    if (!eventIds.length) return;
    await tx.event.updateMany({
      where: { id: { in: eventIds }, photosBlockedAt: null },
      data: { photosBlockedAt: at },
    });
    await tx.recap.updateMany({
      where: { eventId: { in: eventIds }, removedAt: null },
      data: { removedAt: at, removedReason: 'moderator', removedByUserId: actorId },
    });
  }

  /**
   * The photos a report covers when it stands for someone's instant take-downs on
   * one event (ADR 0050): staff see each one and may restore any of them. Empty
   * for any other report.
   */
  async coveredBy(reportId: string) {
    const rows = await this.prisma.recapReportPhoto.findMany({
      where: { reportId },
      include: { recap: { include: { media: true } } },
      orderBy: [{ createdAt: 'asc' }, { recapId: 'asc' }],
    });
    return Promise.all(
      rows.map(async (t) => ({
        recapId: t.recapId,
        status: recapState(t.recap, t.recap.media),
        hasPhoto:
          t.recap.media.moderationStatus === 'approved' && !(await photoGone(this.prisma, t.recap)),
        at: t.createdAt.toISOString(),
        handledAt: t.handledAt?.toISOString() ?? null,
      })),
    );
  }

  /** Whether a report covers this photo as one of someone's instant take-downs. */
  async covers(reportId: string, recapId: string): Promise<boolean> {
    return !!(await this.prisma.recapReportPhoto.findUnique({
      where: { reportId_recapId: { reportId, recapId } },
      select: { recapId: true },
    }));
  }

  /**
   * Staff acted on this photo: every cover report that lists it counts it as dealt
   * with. Locks those reports first (by id, `FOR NO KEY UPDATE`, so a take-down
   * adding a photo to one still goes through), so two moderators acting on two
   * photos of one report at once can't both miss that the other finished it.
   */
  async markHandled(tx: Tx, recapId: string, at: Date) {
    await tx.$queryRaw`
      SELECT id FROM reports
      WHERE id IN (SELECT report_id FROM recap_report_photos WHERE recap_id = ${recapId}::uuid)
      ORDER BY id FOR NO KEY UPDATE`;
    await tx.recapReportPhoto.updateMany({
      where: { recapId, handledAt: null },
      data: { handledAt: at },
    });
  }

  /**
   * A short-lived link for staff, only for a photo someone reported, or one a
   * cover report lists as taken down. Audited.
   */
  async staffPhoto(actor: User, id: string): Promise<{ url: string }> {
    const r = await this.prisma.recap.findUnique({ where: { id }, include: { media: true } });
    const reported =
      r &&
      ((await this.prisma.report.count({ where: { targetType: 'recap', targetId: id } })) ||
        (await this.prisma.recapReportPhoto.count({ where: { recapId: id } })));
    if (
      !r ||
      !reported ||
      r.media.moderationStatus !== 'approved' ||
      (await photoGone(this.prisma, r))
    ) {
      throw new NotFoundException({ code: 'recap_not_found' });
    }
    await this.prisma.auditLogEntry.create({
      data: {
        actorId: actor.id,
        action: 'admin.recap_viewed',
        subjectType: 'recap',
        subjectId: id,
        metadata: { eventId: r.eventId },
      },
    });
    return { url: await this.access.presignRead(r.media) };
  }
}
