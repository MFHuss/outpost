import {
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../config/env.js';

/**
 * Object layout in the media bucket:
 *   uploads/<media id>          what the browser uploads; never served
 *   public/<media id>.<ext>     copied here once moderation approves it
 * Only `public/` is readable (CloudFront in AWS, an anonymous-read prefix locally).
 */
export const uploadKey = (id: string) => `uploads/${id}`;
export const publicKey = (id: string, mime: string) => `public/${id}.${extensionFor(mime)}`;

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export function extensionFor(mime: string): string {
  return mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
}

export const MEDIA_STORAGE = Symbol('MEDIA_STORAGE');

export class MediaStorage {
  readonly client: S3Client;
  readonly bucket: string;

  constructor(env: Env) {
    this.bucket = env.MEDIA_BUCKET;
    this.client = new S3Client({
      region: env.AWS_REGION,
      // Without this the SDK signs a CRC32 of an empty body into presigned PUT URLs,
      // which S3-compatible servers (SeaweedFS) reject as BadDigest. AWS S3 does not need it.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(env.S3_ENDPOINT && { endpoint: env.S3_ENDPOINT, forcePathStyle: true }),
    });
  }

  /** A short-lived URL the browser PUTs the file to, locked to its type and size. */
  presignUpload(id: string, mime: string, byteSize: number): Promise<string> {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: uploadKey(id),
        ContentType: mime,
        ContentLength: byteSize,
      }),
      { expiresIn: 600 },
    );
  }

  /** Size of the uploaded object, or null if nothing was uploaded. */
  async uploadedSize(id: string): Promise<number | null> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: uploadKey(id) }),
      );
      return head.ContentLength ?? null;
    } catch (error) {
      if (error instanceof NotFound || (error as { name?: string }).name === 'NotFound')
        return null;
      throw error;
    }
  }

  async publish(id: string, mime: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: `${this.bucket}/${uploadKey(id)}`,
        Key: publicKey(id, mime),
        ContentType: mime,
        CacheControl: 'public, max-age=31536000, immutable',
        MetadataDirective: 'REPLACE',
      }),
    );
    await this.discardUpload(id);
  }

  async discardUpload(id: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: uploadKey(id) }));
  }

  async deletePublic(id: string, mime: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: publicKey(id, mime) }),
    );
  }
}
