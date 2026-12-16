import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ENV, type Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { Tx } from '../prisma/prisma.service.js';
import { extensionFor, MEDIA_STORAGE, MediaStorage } from './storage.js';

export interface PurgeItem {
  id: string;
  mime: string;
}

/** One message per this many photos, to stay well inside the SQS message size. */
const PURGE_BATCH = 200;

/**
 * API side of erasing photos (security review T06, WRK-1). In the caller's
 * transaction it deletes the media rows (covers and avatars that pointed at
 * them become null) and queues `platform.media_purge`, which removes the
 * objects from the bucket and the CDN. The rows carry the only record of the
 * file type, so the message carries it too.
 */
@Injectable()
export class MediaPurgeQueue {
  constructor(private readonly outbox: OutboxService) {}

  async purge(tx: Tx, where: Prisma.MediaWhereInput): Promise<number> {
    const rows = await tx.media.findMany({ where, select: { id: true, mime: true } });
    for (let i = 0; i < rows.length; i += PURGE_BATCH) {
      const batch = rows.slice(i, i + PURGE_BATCH);
      await this.outbox.add(
        tx,
        'platform.media_purge',
        { type: 'media', id: batch[0]!.id },
        { media: batch },
      );
    }
    if (rows.length) await tx.media.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    return rows.length;
  }

  /**
   * Whether anything still shows this photo. The ONE list of places a photo is
   * attached: a new kind of use (a recap, say) is added here, or its photo is
   * purged out from under it. A removed event, a suspended community and an
   * ended series' template (moderation clears it) no longer count.
   */
  async inUse(tx: Tx, mediaId: string, except: { eventIds?: string[] } = {}): Promise<boolean> {
    const [avatars, events, communities, series] = await Promise.all([
      tx.profile.count({ where: { avatarMediaId: mediaId } }),
      tx.event.count({
        where: {
          coverMediaId: mediaId,
          removedAt: null,
          id: { notIn: except.eventIds ?? [] },
        },
      }),
      tx.community.count({ where: { coverMediaId: mediaId, status: { not: 'suspended' } } }),
      // The dates of a series copy the cover from the template, kept as JSON.
      tx.eventSeries.count({ where: { template: { path: ['coverMediaId'], equals: mediaId } } }),
    ]);
    return avatars + events + communities + series > 0;
  }

  /**
   * Called when a profile, event, community or series stops pointing at a photo
   * (removed, replaced), in the same transaction as the change: purges it unless
   * something else still uses it. The photo's row is locked first, skipping a row
   * someone else holds: a photo being attached holds it (`MediaService.assertAttachable`,
   * FOR SHARE), so it is left alone rather than purged under them, and a second
   * purge of the same photo finds the row gone and does nothing.
   */
  async purgeIfUnused(
    tx: Tx,
    mediaId: string | null | undefined,
    except: { eventIds?: string[] } = {},
  ): Promise<number> {
    if (!mediaId) return 0;
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM media WHERE id = ${mediaId}::uuid FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return 0;
    if (await this.inUse(tx, mediaId, except)) return 0;
    return this.purge(tx, { id: mediaId });
  }
}

/** Removes cached copies from the CDN in front of `public/`. */
export interface CdnInvalidator {
  invalidate(paths: string[]): Promise<void>;
}

export const CDN_INVALIDATOR = Symbol('CDN_INVALIDATOR');

/**
 * CloudFront in AWS. The caller reference is derived from the paths, so a
 * redelivered message asks for the same invalidation again rather than a new
 * one (CloudFront treats a repeated reference with the same paths as the same
 * request: UNVERIFIED against the docs).
 */
export class CloudFrontInvalidator implements CdnInvalidator {
  private readonly client: CloudFrontClient;

  constructor(
    region: string,
    private readonly distributionId: string,
  ) {
    this.client = new CloudFrontClient({ region });
  }

  async invalidate(paths: string[]): Promise<void> {
    if (!paths.length) return;
    const ref = createHash('sha256').update(paths.join('\n')).digest('hex').slice(0, 32);
    await this.client.send(
      new CreateInvalidationCommand({
        DistributionId: this.distributionId,
        InvalidationBatch: {
          CallerReference: `purge-${ref}`,
          Paths: { Quantity: paths.length, Items: paths },
        },
      }),
    );
  }
}

/** No CDN in front of the bucket (a developer machine with the local SeaweedFS). */
export class NoCdnInvalidator implements CdnInvalidator {
  async invalidate(): Promise<void> {}
}

export function createCdnInvalidator(env: Env): CdnInvalidator {
  return env.MEDIA_CDN_DISTRIBUTION_ID
    ? new CloudFrontInvalidator(env.AWS_REGION, env.MEDIA_CDN_DISTRIBUTION_ID)
    : new NoCdnInvalidator();
}

/** The CDN path of a published photo, from MEDIA_PUBLIC_BASE_URL. */
export function cdnPath(publicBaseUrl: string, item: PurgeItem): string {
  const base = new URL(publicBaseUrl).pathname.replace(/\/$/, '');
  return `${base}/${item.id}.${extensionFor(item.mime)}`;
}

/** Worker side of `platform.media_purge`. Safe to repeat: deleting a missing key succeeds. */
@Injectable()
export class MediaPurger {
  constructor(
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(CDN_INVALIDATOR) private readonly cdn: CdnInvalidator,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async purge(items: PurgeItem[]): Promise<void> {
    for (const m of items) {
      await this.storage.deletePublic(m.id, m.mime);
      await this.storage.discardUpload(m.id);
    }
    await this.cdn.invalidate(items.map((m) => cdnPath(this.env.MEDIA_PUBLIC_BASE_URL, m)));
  }
}
