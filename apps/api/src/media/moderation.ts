import {
  DetectModerationLabelsCommand,
  type Image,
  RekognitionClient,
} from '@aws-sdk/client-rekognition';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import {
  dimensionsOf,
  MalformedImage,
  sniffImageType,
  stripMetadata,
  TOO_MANY_PIXELS,
  tooManyPixels,
} from './image-bytes.js';
import { CannotShrink, shrinkForCheck } from './shrink.js';
import { MEDIA_STORAGE, MediaStorage, uploadKey } from './storage.js';

export interface ModerationVerdict {
  approved: boolean;
  labels: { name: string; confidence: number }[];
}

/** The image to check: its bytes, and where the original sits in the bucket. */
export interface ImageToCheck {
  bytes: Uint8Array;
  bucket: string;
  key: string;
  versionId?: string;
}

export interface ImageModerator {
  check(image: ImageToCheck): Promise<ModerationVerdict>;
}

/**
 * Top-level Rekognition categories that may pass: things an events app shows
 * (a pub night, a beach volleyball game, a poker night). Any other label at or
 * above MIN_CONFIDENCE blocks the image, including a name this list doesn't
 * know (security review WRK-8: fail closed). Names are UNVERIFIED against the
 * Rekognition taxonomy; an unknown name only ever rejects.
 */
const ALLOWED_CATEGORIES = new Set([
  'Suggestive',
  'Swimwear or Underwear',
  'Alcohol',
  'Alcoholic Beverages',
  'Tobacco',
  'Gambling',
  'Rude Gestures',
]);
export const MIN_CONFIDENCE = 80;

export function verdictFor(labels: ModerationVerdict['labels']): ModerationVerdict {
  const blocked = labels.some(
    (l) => l.confidence >= MIN_CONFIDENCE && !ALLOWED_CATEGORIES.has(l.name),
  );
  return { approved: !blocked, labels };
}

/**
 * Rekognition takes image bytes up to 5 MB
 * (https://docs.aws.amazon.com/rekognition/latest/dg/limits.html, read 2026-12-22).
 */
const REKOGNITION_BYTES_MAX = 5 * 1024 * 1024;

/**
 * Amazon Rekognition content moderation (social-model.md), in a region that
 * offers it (ADR 0063). It can read a photo from S3 only when the bucket is in
 * its own region; otherwise it gets the bytes, or a smaller copy of a photo over
 * the byte limit.
 */
export class RekognitionModerator implements ImageModerator {
  private readonly client: RekognitionClient;

  constructor(
    private readonly region: string,
    private readonly bucketRegion: string,
  ) {
    this.client = new RekognitionClient({ region });
  }

  async check(image: ImageToCheck): Promise<ModerationVerdict> {
    const refuse = (name: string) => ({ approved: false, labels: [{ name, confidence: 100 }] });
    let input: Image;
    if (image.bytes.length <= REKOGNITION_BYTES_MAX) {
      input = { Bytes: image.bytes };
    } else if (this.region !== this.bucketRegion) {
      try {
        input = { Bytes: await shrinkForCheck(image.bytes) };
      } catch (error) {
        // Nothing to check, so nothing to publish.
        if (error instanceof CannotShrink) return refuse(error.label);
        throw error;
      }
    } else if (image.versionId) {
      input = { S3Object: { Bucket: image.bucket, Name: image.key, Version: image.versionId } };
    } else {
      // Read from S3 only when the version is pinned: the latest object could be
      // a later upload than the bytes being published.
      return refuse('unpinned_large_upload');
    }
    const res = await this.client.send(
      new DetectModerationLabelsCommand({ Image: input, MinConfidence: 50 }),
    );
    return verdictFor(
      (res.ModerationLabels ?? []).map((l) => ({
        name: l.ParentName || l.Name || '',
        confidence: l.Confidence ?? 0,
      })),
    );
  }
}

/** Developer machines only (config refuses it elsewhere): everything passes. */
export class NoModeration implements ImageModerator {
  async check(): Promise<ModerationVerdict> {
    return { approved: true, labels: [] };
  }
}

export const IMAGE_MODERATOR = Symbol('IMAGE_MODERATOR');

export function createModerator(env: Env): ImageModerator {
  if (env.MEDIA_MODERATION === 'none') return new NoModeration();
  // Config already refuses this outside a developer machine.
  if (!env.MEDIA_MODERATION_REGION) {
    throw new Error('MEDIA_MODERATION=rekognition needs MEDIA_MODERATION_REGION (ADR 0063)');
  }
  return new RekognitionModerator(env.MEDIA_MODERATION_REGION, env.AWS_REGION);
}

/**
 * Worker side: checks an upload and publishes it, or rejects it. Safe to
 * repeat. In order (security review WRK-8):
 * 1. read the uploaded bytes once;
 * 2. the bytes must be the declared type (magic bytes, not the client's word);
 * 3. strip camera and location metadata;
 * 4. moderate those bytes;
 * 5. write those same bytes to the public prefix.
 * A row the worker never manages to finish stays `pending` and is rejected by
 * housekeeping after a day.
 */
@Injectable()
export class MediaModeration {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(IMAGE_MODERATOR) private readonly moderator: ImageModerator,
    @Inject(ENV) private readonly env: Env,
    private readonly logger: PinoLogger,
    private readonly outbox: OutboxService,
  ) {
    logger.setContext(MediaModeration.name);
  }

  async moderate(mediaId: string): Promise<void> {
    const media = await this.prisma.media.findUnique({ where: { id: mediaId } });
    if (!media) return;
    // A retry after the public copy of a rejected photo failed to go (below).
    const recap = media.purpose === 'recap';
    // Recap photos are never public: they go under recaps/ (ADR 0050).
    const put = (bytes: Uint8Array) =>
      recap
        ? this.storage.putPrivate(media.id, media.mime, bytes)
        : this.storage.putPublic(media.id, media.mime, bytes);
    const unpublish = () =>
      recap
        ? this.storage.deletePrivate(media.id, media.mime)
        : this.storage.deletePublic(media.id, media.mime);
    if (media.moderationStatus === 'rejected') {
      await unpublish();
      return this.storage.discardUpload(media.id);
    }
    if (media.moderationStatus !== 'pending') return;

    const upload = await this.storage.readUpload(media.id);
    if (!upload) return this.reject(media.id, 'upload_missing');
    const type = sniffImageType(upload.bytes);
    if (!type || type !== media.mime) return this.reject(media.id, 'type_mismatch');
    let clean: Uint8Array;
    try {
      clean = stripMetadata(upload.bytes, type);
    } catch (error) {
      if (error instanceof MalformedImage) return this.reject(media.id, 'malformed');
      throw error;
    }
    // Before the paid check, and before anyone's device has to decode it: a small
    // file can still claim a huge frame (a decompression bomb).
    if (tooManyPixels(dimensionsOf(clean, type))) {
      return this.reject(media.id, TOO_MANY_PIXELS);
    }

    const verdict = await this.moderator.check({
      bytes: clean,
      bucket: this.env.MEDIA_BUCKET,
      key: uploadKey(media.id),
      versionId: upload.versionId,
    });
    if (verdict.approved) await put(clean);
    const size = verdict.approved ? dimensionsOf(clean, type) : null;
    // The verdict is recorded before the upload goes (B095): a retry after a
    // failure in between finds the row decided, not a missing upload to reject.
    // A recap already attached to this photo is announced in the same transaction
    // (ADR 0050); one attached later is announced by the attach itself.
    const count = await this.prisma.$transaction(async (tx) => {
      const { count: n } = await tx.media.updateMany({
        where: { id: media.id, moderationStatus: 'pending' },
        data: {
          moderationStatus: verdict.approved ? 'approved' : 'rejected',
          byteSize: verdict.approved ? clean.length : media.byteSize,
          moderationLabels: verdict.labels as unknown as Prisma.InputJsonValue,
          ...(size && { width: size.width, height: size.height }),
        },
      });
      if (n === 1 && verdict.approved && recap) {
        const row = await tx.recap.findUnique({ where: { mediaId: media.id } });
        if (row) {
          await this.outbox.add(
            tx,
            'notifications.recap_posted',
            { type: 'recap', id: row.id },
            { recapId: row.id },
          );
        }
      }
      return n;
    });
    if (count === 0 && verdict.approved) {
      // Someone else decided first, or the row went (a purge while this ran). Keep
      // the copy just written only if the row says it is approved; otherwise
      // nothing would ever delete it.
      const now = await this.prisma.media.findUnique({ where: { id: media.id } });
      if (now?.moderationStatus !== 'approved') await unpublish();
    }
    if (!verdict.approved) {
      // An earlier run may have published it and failed before saving its verdict:
      // a photo turned down now must not stay readable (B135). If this fails, the
      // retry finds the row rejected and tries again.
      await unpublish();
    }
    await this.storage.discardUpload(media.id);
  }

  private async reject(mediaId: string, reason: string): Promise<void> {
    this.logger.info({ mediaId, reason }, 'Upload rejected before moderation');
    await this.prisma.media.updateMany({
      where: { id: mediaId, moderationStatus: 'pending' },
      data: {
        moderationStatus: 'rejected',
        moderationLabels: [{ name: reason, confidence: 100 }] as Prisma.InputJsonValue,
      },
    });
    await this.storage.discardUpload(mediaId);
  }
}
