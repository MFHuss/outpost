import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Prisma } from '../generated/prisma/client.js';
import { exportAudit } from '../data-rights/data-export.service.js';
import { EXPORT_BUILD_STALE_MS, EXPORT_PURGE_RETRY_MS } from '../data-rights/export-state.js';
import { EXPORT_STORAGE, type ExportStorage } from '../data-rights/export-storage.js';
import { SeriesMaterializer } from '../events/series-materializer.js';
import { REMOVED_IDENTITY_RETENTION_DAYS } from '../identity/removed-identity.js';
import { MediaPurgeQueue, UNUSED_PHOTO_GRACE_MS } from '../media/purge.js';
import { MEDIA_STORAGE, MediaStorage } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { sweepDeletedRecaps } from '../recaps/recap-moderation.js';
import { VendorSweeper } from '../vendors/vendor-sweeper.js';
import { MAX_ATTEMPTS } from './outbox-relay.js';

const DAY = 86_400_000;
/** Stale photos are read in pages of MEDIA_BATCH, at most MEDIA_PAGES a run. */
const MEDIA_BATCH = 500;
const MEDIA_PAGES = 20;

/**
 * Retention from data-model.md ("Deletion and retention"): outbox and processed
 * message rows go after 90 days, read notifications after 180, abandoned
 * uploads after a day and rejected photos after 30. The audit log is kept.
 * Outbox rows that gave up after MAX_ATTEMPTS go after 30 days: they hold
 * payloads such as Cognito usernames (security review WRK-14). Each run logs how
 * many failed rows there are (`failedOutbox`), for an alarm on the log.
 * Photos still `pending` after a day are rejected (security review WRK-8).
 * Approved photos that nothing shows, uploaded over a day ago, are purged, and
 * the files of recap photos their uploader deleted once no report waits on them.
 * Webhook rows never processed after 90 days are counted (`staleWebhooks`)
 * like the failed outbox rows. How long processed webhook rows are kept is
 * still open (open-questions.md), so none are deleted yet.
 */
@Injectable()
export class Housekeeping {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly logger: PinoLogger,
    @Inject(EXPORT_STORAGE) private readonly exportStorage: ExportStorage,
    private readonly vendorSweeper: VendorSweeper,
    private readonly mediaPurge: MediaPurgeQueue,
    private readonly seriesMaterializer: SeriesMaterializer,
  ) {
    logger.setContext(Housekeeping.name);
  }

  /**
   * Every sweep runs whatever the others do: one that throws is logged and
   * named in `failedSweeps`, and the rest still run (a stuck photo must not
   * keep expired exports or a series that fell behind waiting).
   */
  async run(now = new Date()) {
    const failedSweeps: string[] = [];
    const step = async <T>(name: string, sweep: () => Promise<T>): Promise<T | null> => {
      try {
        return await sweep();
      } catch (error) {
        failedSweeps.push(name);
        this.logger.error({ err: error, sweep: name }, 'Housekeeping sweep failed');
        return null;
      }
    };
    const retention = await step('retention', () => this.sweepRetention(now));
    const stuck = await step('stuckMedia', () => this.rejectStuckMedia(now));
    const media = await step('media', () => this.sweepMedia(now));
    // Approved photos nothing shows any more, uploaded over a day ago: one whose
    // purge was skipped while another change held it (MediaPurgeQueue.purgeIfUnused).
    // A photo that fails is logged and left for the next run.
    const unused = await step('unusedMedia', () =>
      this.mediaPurge.purgeUnused(this.prisma, new Date(now.getTime() - UNUSED_PHOTO_GRACE_MS), {
        batch: MEDIA_BATCH,
        pages: MEDIA_PAGES,
      }),
    );
    for (const { mediaId, error } of unused?.failed ?? []) {
      this.logger.warn({ err: error, mediaId }, 'Could not purge an unused photo');
    }
    // Recap photos their uploader deleted, once no report waits on them, whose
    // purge was skipped while another request held the row (ADR 0050). Not by age.
    const deletedRecaps = await step('deletedRecaps', () =>
      sweepDeletedRecaps(this.prisma, this.mediaPurge, { batch: MEDIA_BATCH, pages: MEDIA_PAGES }),
    );
    for (const { recapId, error } of deletedRecaps?.failed ?? []) {
      this.logger.warn({ err: error, recapId }, 'Could not purge a deleted recap photo');
    }
    await step('vendors', () => this.vendorSweeper.run(now));
    const exports = await step('exports', () => this.sweepExports(now));
    // Repeating events that fell behind get their next dates (D005).
    const series = await step('series', () => this.seriesMaterializer.sweep(now));
    if (series?.failed.length) {
      this.logger.warn({ seriesIds: series.failed }, 'Could not make new dates for a series');
    }

    this.logger.info(
      {
        ...exports,
        ...retention,
        media: media ?? undefined,
        stuckMedia: stuck ?? undefined,
        unusedMedia: unused?.purged,
        unusedMediaErrors: unused?.failed.length,
        deletedRecaps: deletedRecaps?.purged,
        deletedRecapErrors: deletedRecaps?.failed.length,
        seriesBehind: series?.series,
        seriesDates: series?.created,
        failedSweeps,
      },
      'Housekeeping done',
    );
  }

  /** Old outbox, message, delivery, notification and removed-sign-in rows. */
  private async sweepRetention(now: Date) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const [outbox, failedPurged, processed, deliveries, notifications, removedIdentities] =
      await Promise.all([
        this.prisma.outboxMessage.deleteMany({ where: { publishedAt: { lt: ago(90) } } }),
        this.prisma.outboxMessage.deleteMany({
          where: { publishedAt: null, attempts: { gte: MAX_ATTEMPTS }, createdAt: { lt: ago(30) } },
        }),
        this.prisma.processedMessage.deleteMany({ where: { processedAt: { lt: ago(90) } } }),
        this.prisma.notificationDelivery.deleteMany({ where: { createdAt: { lt: ago(90) } } }),
        this.prisma.notification.deleteMany({ where: { readAt: { lt: ago(180) } } }),
        // Every token from before the removal has expired by then (B009).
        this.prisma.removedIdentity.deleteMany({
          where: { removedAt: { lt: ago(REMOVED_IDENTITY_RETENTION_DAYS) } },
        }),
      ]);
    const failedOutbox = await this.prisma.outboxMessage.count({
      where: { publishedAt: null, attempts: { gte: MAX_ATTEMPTS } },
    });
    if (failedOutbox) {
      this.logger.warn({ failedOutbox }, 'Outbox rows gave up and need a look');
    }
    const staleWebhooks = await this.prisma.webhookInbox.count({
      where: { receivedAt: { lt: ago(90) }, processedAt: null },
    });
    if (staleWebhooks) {
      this.logger.warn({ staleWebhooks }, 'Webhooks never processed in 90 days need a look');
    }
    return {
      outbox: outbox.count,
      failedPurged: failedPurged.count,
      failedOutbox,
      processed: processed.count,
      deliveries: deliveries.count,
      notifications: notifications.count,
      staleWebhooks,
      removedIdentities: removedIdentities.count,
    };
  }

  /**
   * Photos the worker never finished checking (moderation kept failing):
   * rejected after a day, then swept with the others (WRK-8).
   */
  private async rejectStuckMedia(now: Date) {
    const stuck = await this.prisma.media.updateMany({
      where: { moderationStatus: 'pending', updatedAt: { lt: new Date(now.getTime() - DAY) } },
      data: { moderationStatus: 'rejected' },
    });
    return stuck.count;
  }

  /**
   * Photos nobody finished uploading, and photos moderation turned down. In
   * pages by id, carrying on past rows whose files could not be deleted, so a
   * batch of rows that keep failing never hides the rows after them.
   */
  private async sweepMedia(now: Date) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const media = { count: 0 };
    let after: string | undefined;
    const staleMedia: Prisma.MediaWhereInput = {
      OR: [
        { moderationStatus: 'awaiting_upload', createdAt: { lt: ago(1) } },
        { moderationStatus: 'rejected', updatedAt: { lt: ago(30) } },
        // A recap photo uploaded but never added to an event (ADR 0050), like
        // an abandoned upload. Nothing else ever shows or deletes it.
        { purpose: 'recap', recap: { is: null }, createdAt: { lt: ago(1) } },
      ],
    };
    for (let page = 0; page < MEDIA_PAGES; page++) {
      const stale = await this.prisma.media.findMany({
        where: { ...staleMedia, ...(after && { id: { gt: after } }) },
        orderBy: { id: 'asc' },
        take: MEDIA_BATCH,
      });
      for (const m of stale) {
        try {
          if (m.purpose === 'recap') {
            // A recap upload can still be added to an event, so it goes under its
            // row lock, read again: adding a photo takes the same lock
            // (RecapsService.add), and an upload attached since the list was read
            // is kept, and its recap with it. No storage call under the lock: the
            // row goes with a queued purge in the same transaction, and the worker
            // deletes the files (`platform.media_purge`, retried until done).
            media.count += await this.prisma.$transaction(async (tx) => {
              await tx.$queryRaw`SELECT id FROM media WHERE id = ${m.id}::uuid FOR UPDATE`;
              return this.mediaPurge.purge(tx, { id: m.id, ...staleMedia });
            });
            continue;
          }
          // Covers and avatars are never attached after they fail or go unused:
          // files first, then the row, so a failed delete keeps the row that knows
          // about them (B135). A photo rejected after it was published (moderation
          // stopped between the two, then gave up) has a public copy too; nothing
          // else would delete it.
          if (m.moderationStatus === 'rejected') await this.storage.deletePublic(m.id, m.mime);
          await this.storage.discardUpload(m.id);
          media.count += (
            await this.prisma.media.deleteMany({ where: { id: m.id, ...staleMedia } })
          ).count;
        } catch (error) {
          // The row stays, so the next run tries again: without it, nothing would
          // know the files are there.
          this.logger.warn({ err: error, mediaId: m.id }, 'Could not delete upload');
        }
      }
      if (stale.length < MEDIA_BATCH) break;
      after = stale.at(-1)!.id;
    }
    return media.count;
  }

  /**
   * Data exports (ADR 0051): a ready copy past its expiry has its files deleted,
   * then becomes `expired`; a build queued or running for over an hour has its
   * files deleted, then becomes `failed`. Files first: if the delete fails the row
   * stays as it is and the next run tries again, so no file outlives its row.
   */
  private async sweepExports(now: Date) {
    const counts = { exportsExpired: 0, exportsFailed: 0, exportDeleteErrors: 0 };
    const stale = new Date(now.getTime() - EXPORT_BUILD_STALE_MS);
    const due = await this.prisma.dataExport.findMany({
      where: {
        OR: [
          { status: 'ready', expiresAt: { lte: now } },
          { status: { in: ['queued', 'building'] }, requestedAt: { lte: stale } },
        ],
      },
      select: { id: true, userId: true, status: true },
      orderBy: { id: 'asc' },
      take: MEDIA_BATCH,
    });
    for (const row of due) {
      try {
        await this.exportStorage.delete(row.id);
      } catch (error) {
        counts.exportDeleteErrors += 1;
        this.logger.warn({ err: error, exportId: row.id }, 'Could not delete export files');
        continue;
      }
      if (row.status === 'ready') {
        const { count } = await this.prisma.dataExport.updateMany({
          where: { id: row.id, status: 'ready' },
          data: { status: 'expired', endedAt: now },
        });
        counts.exportsExpired += count;
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.dataExport.updateMany({
          where: { id: row.id, status: { in: ['queued', 'building'] } },
          data: { status: 'failed', endedAt: now },
        });
        if (count)
          await tx.auditLogEntry.create({ data: exportAudit('failed', row.userId, row.id) });
        counts.exportsFailed += count;
      });
    }

    // A purge message that ended in the dead-letter queue leaves files behind a row
    // that is already `deleted` or `failed`. Deleting is idempotent, so try again
    // for copies that ended recently. Nothing marks a purge as confirmed, and no
    // personal data is kept to do so. Past the window, or once the account is gone
    // (its rows go with it), the dead-letter alarm and the bucket's lifecycle rule
    // are the backstops.
    const since = new Date(now.getTime() - EXPORT_PURGE_RETRY_MS);
    const ended = await this.prisma.dataExport.findMany({
      where: { status: { in: ['deleted', 'failed'] }, endedAt: { gte: since } },
      select: { id: true },
      orderBy: { endedAt: 'desc' },
      take: MEDIA_BATCH,
    });
    for (const row of ended) {
      try {
        await this.exportStorage.delete(row.id);
      } catch (error) {
        counts.exportDeleteErrors += 1;
        this.logger.warn({ err: error, exportId: row.id }, 'Could not delete export files');
      }
    }
    return counts;
  }
}
