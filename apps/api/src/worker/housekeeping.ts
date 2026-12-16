import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { REMOVED_IDENTITY_RETENTION_DAYS } from '../identity/removed-identity.js';
import { MEDIA_STORAGE, MediaStorage } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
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
    private readonly vendorSweeper: VendorSweeper,
  ) {
    logger.setContext(Housekeeping.name);
  }

  async run(now = new Date()) {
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

    // Photos the worker never finished checking (moderation kept failing):
    // rejected after a day, then swept with the others (WRK-8).
    const stuck = await this.prisma.media.updateMany({
      where: { moderationStatus: 'pending', updatedAt: { lt: ago(1) } },
      data: { moderationStatus: 'rejected' },
    });

    // Photos nobody finished uploading, and photos moderation turned down. In
    // pages by id, carrying on past rows whose files could not be deleted, so a
    // batch of rows that keep failing never hides the rows after them.
    const media = { count: 0 };
    let after: string | undefined;
    for (let page = 0; page < MEDIA_PAGES; page++) {
      const stale = await this.prisma.media.findMany({
        where: {
          OR: [
            { moderationStatus: 'awaiting_upload', createdAt: { lt: ago(1) } },
            { moderationStatus: 'rejected', updatedAt: { lt: ago(30) } },
            // A recap photo uploaded but never added to an event (ADR 0050), like
            // an abandoned upload. Nothing else ever shows or deletes it.
            { purpose: 'recap', recap: { is: null }, createdAt: { lt: ago(1) } },
          ],
          ...(after && { id: { gt: after } }),
        },
        orderBy: { id: 'asc' },
        take: MEDIA_BATCH,
      });
      const swept: string[] = [];
      for (const m of stale) {
        try {
          // A photo rejected after it was published (moderation stopped between the
          // two, then gave up) has a public copy too; nothing else would delete it.
          if (m.moderationStatus === 'rejected') await this.storage.deletePublic(m.id, m.mime);
          if (m.purpose === 'recap') await this.storage.deletePrivate(m.id, m.mime);
          await this.storage.discardUpload(m.id);
          swept.push(m.id);
        } catch (error) {
          // The row stays, so the next run tries again: without it, nothing would
          // know the files are there.
          this.logger.warn({ err: error, mediaId: m.id }, 'Could not delete upload');
        }
      }
      media.count += (await this.prisma.media.deleteMany({ where: { id: { in: swept } } })).count;
      if (stale.length < MEDIA_BATCH) break;
      after = stale.at(-1)!.id;
    }
    await this.vendorSweeper.run(now);

    this.logger.info(
      {
        outbox: outbox.count,
        failedPurged: failedPurged.count,
        failedOutbox,
        processed: processed.count,
        deliveries: deliveries.count,
        notifications: notifications.count,
        staleWebhooks,
        removedIdentities: removedIdentities.count,
        media: media.count,
        stuckMedia: stuck.count,
      },
      'Housekeeping done',
    );
  }
}
