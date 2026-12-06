import { DetectModerationLabelsCommand, RekognitionClient } from '@aws-sdk/client-rekognition';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MEDIA_STORAGE, MediaStorage, uploadKey } from './storage.js';

export interface ModerationVerdict {
  approved: boolean;
  labels: { name: string; confidence: number }[];
}

export interface ImageModerator {
  check(bucket: string, key: string): Promise<ModerationVerdict>;
}

/** Top-level Rekognition categories that block an image (UNVERIFIED names, check the docs). */
const BLOCKING = new Set([
  'Explicit Nudity',
  'Explicit',
  'Violence',
  'Visually Disturbing',
  'Hate Symbols',
  'Drugs',
]);
const MIN_CONFIDENCE = 80;

/** Amazon Rekognition content moderation (social-model.md). Availability in ca-west-1 is UNVERIFIED. */
export class RekognitionModerator implements ImageModerator {
  private readonly client: RekognitionClient;

  constructor(region: string) {
    this.client = new RekognitionClient({ region });
  }

  async check(bucket: string, key: string): Promise<ModerationVerdict> {
    const res = await this.client.send(
      new DetectModerationLabelsCommand({
        Image: { S3Object: { Bucket: bucket, Name: key } },
        MinConfidence: 50,
      }),
    );
    const labels = (res.ModerationLabels ?? []).map((l) => ({
      name: l.ParentName || l.Name || '',
      confidence: l.Confidence ?? 0,
    }));
    const blocked = labels.some((l) => BLOCKING.has(l.name) && l.confidence >= MIN_CONFIDENCE);
    return { approved: !blocked, labels };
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
  return env.MEDIA_MODERATION === 'none'
    ? new NoModeration()
    : new RekognitionModerator(env.AWS_REGION);
}

/** Worker side: checks an upload and publishes it, or rejects it. Safe to repeat. */
@Injectable()
export class MediaModeration {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(IMAGE_MODERATOR) private readonly moderator: ImageModerator,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async moderate(mediaId: string): Promise<void> {
    const media = await this.prisma.media.findUnique({ where: { id: mediaId } });
    if (!media || media.moderationStatus !== 'pending') return;
    const verdict = await this.moderator.check(this.env.MEDIA_BUCKET, uploadKey(media.id));
    if (verdict.approved) await this.storage.publish(media.id, media.mime);
    else await this.storage.discardUpload(media.id);
    await this.prisma.media.update({
      where: { id: media.id },
      data: {
        moderationStatus: verdict.approved ? 'approved' : 'rejected',
        moderationLabels: verdict.labels as unknown as Prisma.InputJsonValue,
      },
    });
  }
}
