import { DetectModerationLabelsCommand, RekognitionClient } from '@aws-sdk/client-rekognition';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Env } from '../config/env.js';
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
import { CannotCheck, imagesToCheck, plainCopy } from './shrink.js';
import { MEDIA_STORAGE, MediaStorage } from './storage.js';

export interface ModerationVerdict {
  approved: boolean;
  labels: { name: string; confidence: number }[];
}

/** The image to check: the exact bytes that will be published. */
export interface ImageToCheck {
  bytes: Uint8Array;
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
 * Amazon Rekognition content moderation (social-model.md), in a region that
 * offers it (ADR 0063). It is sent the image itself: it can't read a bucket in
 * another region.
 */
export class RekognitionModerator implements ImageModerator {
  private readonly client: RekognitionClient;

  constructor(region: string) {
    this.client = new RekognitionClient({ region });
  }

  async check(image: ImageToCheck): Promise<ModerationVerdict> {
    let images: Uint8Array[];
    try {
      images = await imagesToCheck(image.bytes);
    } catch (error) {
      // Nothing to check, so nothing to publish.
      if (error instanceof CannotCheck) {
        return { approved: false, labels: [{ name: error.label, confidence: 100 }] };
      }
      throw error;
    }
    // One verdict over the labels of all of them: any blocked label is enough.
    const labels: ModerationVerdict['labels'] = [];
    for (const Bytes of images) {
      const res = await this.client.send(
        new DetectModerationLabelsCommand({ Image: { Bytes }, MinConfidence: 50 }),
      );
      labels.push(
        ...(res.ModerationLabels ?? []).map((l) => ({
          name: l.ParentName || l.Name || '',
          confidence: l.Confidence ?? 0,
        })),
      );
    }
    return verdictFor(labels);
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
  return new RekognitionModerator(env.MEDIA_MODERATION_REGION);
}

/**
 * Worker side: checks an upload and publishes it, or rejects it. Safe to
 * repeat. In order (security review WRK-8):
 * 1. read the uploaded bytes once;
 * 2. the bytes must be the declared type (magic bytes, not the client's word);
 * 3. strip camera and location metadata;
 * 4. redraw a file that could look different from one decoder to the next
 *    (a colour profile, CMYK, transparency) as a plain one (ADR 0063);
 * 5. moderate those bytes;
 * 6. write those same bytes to the public prefix.
 * A row the worker never manages to finish stays `pending` and is rejected by
 * housekeeping after a day.
 */
@Injectable()
export class MediaModeration {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(IMAGE_MODERATOR) private readonly moderator: ImageModerator,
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
    const reject = (reason: string) => this.reject(media.id, reason, unpublish);
    if (!upload) return reject('upload_missing');
    const type = sniffImageType(upload.bytes);
    if (!type || type !== media.mime) return reject('type_mismatch');
    let clean: Uint8Array;
    try {
      clean = stripMetadata(upload.bytes, type);
    } catch (error) {
      if (error instanceof MalformedImage) return reject('malformed');
      throw error;
    }
    // Before the paid check, and before anyone's device has to decode it: a small
    // file can still claim a huge frame (a decompression bomb).
    if (tooManyPixels(dimensionsOf(clean, type))) {
      return reject(TOO_MANY_PIXELS);
    }
    try {
      clean = await plainCopy(clean);
    } catch (error) {
      if (error instanceof CannotCheck) return reject(error.label);
      throw error;
    }

    const verdict = await this.moderator.check({ bytes: clean });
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

  private async reject(
    mediaId: string,
    reason: string,
    unpublish: () => Promise<unknown>,
  ): Promise<void> {
    this.logger.info({ mediaId, reason }, 'Upload rejected before moderation');
    const { count } = await this.prisma.media.updateMany({
      where: { id: mediaId, moderationStatus: 'pending' },
      data: {
        moderationStatus: 'rejected',
        moderationLabels: [{ name: reason, confidence: 100 }] as Prisma.InputJsonValue,
      },
    });
    // An earlier run may have published it and failed before saving its verdict
    // (B135). Not when another run has approved it meanwhile: a second delivery
    // of the job finds the upload gone, and that photo's copy must stay.
    const now = count ? null : await this.prisma.media.findUnique({ where: { id: mediaId } });
    if (now?.moderationStatus !== 'approved') await unpublish();
    await this.storage.discardUpload(mediaId);
  }
}
