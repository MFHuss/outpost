import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ENV, type Env } from '../config/env.js';
import type { MediaPurpose, Prisma } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { PrismaService, Tx } from '../prisma/prisma.service.js';
import { extensionFor, MEDIA_STORAGE, MediaStorage } from './storage.js';

export interface PurgeItem {
  id: string;
  mime: string;
}

/** One message per this many photos, to stay well inside the SQS message size. */
const PURGE_BATCH = 200;

/**
 * The ONE list of places a photo is shown. A new kind of use (a recap, say) is
 * added here, or an edit elsewhere and housekeeping purge its photo out from
 * under it. Each entry counts what still shows the photo: a removed event, a
 * suspended community and an ended series' template (moderation clears it) no
 * longer count. `unusedFilter` below is a first cut of the same list.
 * A photo staff took down goes whatever this says (`MediaPurgeQueue.takeDown`).
 */
const PHOTO_USES: ((tx: Tx, mediaId: string) => Promise<number>)[] = [
  (tx, mediaId) => tx.profile.count({ where: { avatarMediaId: mediaId } }),
  (tx, mediaId) => tx.event.count({ where: { coverMediaId: mediaId, removedAt: null } }),
  (tx, mediaId) =>
    tx.community.count({ where: { coverMediaId: mediaId, status: { not: 'suspended' } } }),
  // The dates of a series copy the cover from the template, kept as JSON.
  (tx, mediaId) =>
    tx.eventSeries.count({ where: { template: { path: ['coverMediaId'], equals: mediaId } } }),
  // A recap photo (ADR 0050) in any state, removed and held included: staff or
  // the uploader's report can still restore it.
  (tx, mediaId) => tx.recap.count({ where: { mediaId } }),
];

/**
 * Which kinds of photo housekeeping may purge when nothing shows them. Every
 * kind must be listed, so a new one (a recap, say) does not compile until
 * someone decides here, after adding its uses to PHOTO_USES, whether it is
 * swept. Until then a kind is never swept (`purge.spec.ts` checks the list).
 */
export const UNUSED_PHOTO_SWEEP: Record<MediaPurpose, boolean> = {
  avatar: true,
  event_cover: true,
  community_cover: true,
  // Never by this sweep: a recap photo goes with its recap, its uploader's
  // deletion or account, and one never added to an event goes after a day
  // (`Housekeeping.sweepMedia`, ADR 0050).
  recap: false,
};

/** The kinds UNUSED_PHOTO_SWEEP marks as swept. */
export function sweptPurposes(): MediaPurpose[] {
  return (Object.keys(UNUSED_PHOTO_SWEEP) as MediaPurpose[]).filter((p) => UNUSED_PHOTO_SWEEP[p]);
}

/**
 * Photos that no profile, live event or open community shows, for housekeeping
 * to look at. Only a first cut: series templates (JSON) cannot be put in a
 * relation filter, so every photo it finds is checked against PHOTO_USES
 * before it goes. A use missing here costs a wasted check, never a photo.
 */
const unusedFilter: Prisma.MediaWhereInput = {
  profileAvatars: { none: {} },
  eventCovers: { none: { removedAt: null } },
  communityCovers: { none: { status: { not: 'suspended' } } },
};

/**
 * How long an approved photo nothing uses is kept before housekeeping purges
 * it: the day an unfinished upload is kept (housekeeping.ts), so a photo
 * uploaded for a form the person has not sent yet is not taken from them.
 */
export const UNUSED_PHOTO_GRACE_MS = 86_400_000;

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
    await this.purgeFiles(tx, rows);
    if (rows.length) await tx.media.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    return rows.length;
  }

  /**
   * Queues the deletion of these photos' files and CDN copies, keeping their rows:
   * a recap photo others took down and its uploader deleted stays counted against
   * her limit (ADR 0050, E002).
   */
  async purgeFiles(tx: Tx, rows: PurgeItem[]): Promise<void> {
    for (let i = 0; i < rows.length; i += PURGE_BATCH) {
      const batch = rows.slice(i, i + PURGE_BATCH);
      await this.outbox.add(
        tx,
        'platform.media_purge',
        { type: 'media', id: batch[0]!.id },
        { media: batch },
      );
    }
  }

  /** Whether anything on PHOTO_USES still shows this photo. */
  async inUse(tx: Tx, mediaId: string): Promise<boolean> {
    const counts = await Promise.all(PHOTO_USES.map((count) => count(tx, mediaId)));
    return counts.some((n) => n > 0);
  }

  /**
   * Called when a profile, event, community or series stops pointing at a photo
   * (removed, replaced), in the same transaction as the change: purges it unless
   * something else still uses it. The photo's row is locked first, skipping a row
   * someone else holds: a photo being attached holds it (`MediaService.assertAttachable`,
   * FOR SHARE), so it is left alone rather than purged under them, and a second
   * purge of the same photo finds the row gone and does nothing. Skipping, not
   * waiting, so two edits swapping photos can never wait on each other. A photo
   * skipped here and then left unused (two events dropping it at once, an
   * attach that failed after its check) is found later by housekeeping
   * (`purgeUnused`).
   */
  async purgeIfUnused(tx: Tx, mediaId: string | null | undefined): Promise<number> {
    if (!mediaId) return 0;
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM media WHERE id = ${mediaId}::uuid FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return 0;
    if (await this.inUse(tx, mediaId)) return 0;
    return this.purge(tx, { id: mediaId });
  }

  /**
   * Staff took down what showed these photos (moderation). Each one goes from
   * everywhere it is shown, whatever else uses it, so a photo staff removed
   * never stays public: the events, communities and profiles still pointing at
   * it lose it when its row goes (ON DELETE SET NULL), and a series template
   * that still names it copies nothing (the materializer drops a cover whose
   * row is gone). Unlike `purgeIfUnused` it waits for a transaction attaching
   * the photo at that moment rather than skipping it: that attach then loses it
   * the same way, or, if this goes first, finds it gone (`assertAttachable`).
   * Locked in id order, so two takedowns never wait on each other in a circle.
   */
  /**
   * Taken by a staff removal before it locks anything else: one transaction
   * lock per photo it is about to take down, in id order. Two removals whose
   * content shares a photo then go one after the other. Without it each holds
   * its own event or community and waits for the photo, and the photo's row
   * going clears the cover on both, so each needs what the other holds. Only
   * staff removals take these locks, and before any row lock, so they join no
   * cycle with another path. A cover that changes between the read and the
   * lock is still caught by the removal's one retry on a deadlock.
   */
  async reserveTakeDown(tx: Tx, mediaIds: Iterable<string | null | undefined>): Promise<void> {
    const ids = [...new Set([...mediaIds].filter((id): id is string => !!id))].sort();
    for (const id of ids) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('media-takedown:' || ${id}, 0))`;
    }
  }

  async takeDown(tx: Tx, mediaIds: Iterable<string | null | undefined>): Promise<number> {
    const ids = [...new Set([...mediaIds].filter((id): id is string => !!id))].sort();
    for (const id of ids) {
      await tx.$queryRaw`SELECT id FROM media WHERE id = ${id}::uuid FOR UPDATE`;
    }
    return ids.length ? this.purge(tx, { id: { in: ids } }) : 0;
  }

  /**
   * Housekeeping: purges approved photos that nothing on PHOTO_USES shows and
   * that were uploaded before `before` (see UNUSED_PHOTO_GRACE_MS). It catches
   * what `purgeIfUnused` skipped, and anything a path forgot. Each photo in its
   * own short transaction through `purgeIfUnused`, so one being attached right
   * now is left for the next run. A photo that fails is returned in `failed`
   * and the rest carry on. Only the kinds UNUSED_PHOTO_SWEEP marks. At most
   * `pages` pages of `batch` a run.
   */
  async purgeUnused(
    prisma: PrismaService,
    before: Date,
    { batch, pages }: { batch: number; pages: number },
  ): Promise<{ purged: number; failed: { mediaId: string; error: unknown }[] }> {
    let purged = 0;
    const failed: { mediaId: string; error: unknown }[] = [];
    let after: string | undefined;
    for (let page = 0; page < pages; page++) {
      const rows = await prisma.media.findMany({
        where: {
          ...unusedFilter,
          purpose: { in: sweptPurposes() },
          moderationStatus: 'approved',
          createdAt: { lt: before },
          ...(after && { id: { gt: after } }),
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: batch,
      });
      for (const { id } of rows) {
        try {
          purged += await prisma.$transaction((tx) => this.purgeIfUnused(tx, id));
        } catch (error) {
          failed.push({ mediaId: id, error });
        }
      }
      if (rows.length < batch) break;
      after = rows.at(-1)!.id;
    }
    return { purged, failed };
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
      // Recap photos live under recaps/ (ADR 0050). The message doesn't carry the
      // purpose, so every purge deletes both keys; deleting a missing key succeeds.
      await this.storage.deletePrivate(m.id, m.mime);
      await this.storage.discardUpload(m.id);
    }
    await this.cdn.invalidate(items.map((m) => cdnPath(this.env.MEDIA_PUBLIC_BASE_URL, m)));
  }
}
