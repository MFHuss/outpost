import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { MEDIA_STORAGE, MediaStorage } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;

/**
 * Retention from data-model.md ("Deletion and retention"): outbox and processed
 * message rows go after 90 days, read notifications after 180, abandoned
 * uploads after a day and rejected photos after 30. The audit log is kept.
 */
@Injectable()
export class Housekeeping {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(Housekeeping.name);
  }

  async run(now = new Date()) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const [outbox, processed, notifications] = await Promise.all([
      this.prisma.outboxMessage.deleteMany({ where: { publishedAt: { lt: ago(90) } } }),
      this.prisma.processedMessage.deleteMany({ where: { processedAt: { lt: ago(90) } } }),
      this.prisma.notification.deleteMany({ where: { readAt: { lt: ago(180) } } }),
    ]);

    // Photos nobody finished uploading, and photos moderation turned down.
    const stale = await this.prisma.media.findMany({
      where: {
        OR: [
          { moderationStatus: 'awaiting_upload', createdAt: { lt: ago(1) } },
          { moderationStatus: 'rejected', updatedAt: { lt: ago(30) } },
        ],
      },
      take: 500,
    });
    for (const m of stale) {
      try {
        await this.storage.discardUpload(m.id);
      } catch (error) {
        this.logger.warn({ err: error, mediaId: m.id }, 'Could not delete upload');
      }
    }
    const media = await this.prisma.media.deleteMany({
      where: { id: { in: stale.map((m) => m.id) } },
    });

    this.logger.info(
      {
        outbox: outbox.count,
        processed: processed.count,
        notifications: notifications.count,
        media: media.count,
      },
      'Housekeeping done',
    );
  }
}
