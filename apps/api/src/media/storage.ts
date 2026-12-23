import {
  DeleteObjectCommand,
  GetObjectCommand,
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
 *   public/<media id>.<ext>     the checked, metadata-free bytes, once approved
 *   recaps/<media id>.<ext>     event recap photos once approved (ADR 0050): private,
 *                               read only through a short-lived signed link
 * Only `public/` is readable (CloudFront in AWS, an anonymous-read prefix locally).
 */
export const uploadKey = (id: string) => `uploads/${id}`;
export const publicKey = (id: string, mime: string) => `public/${id}.${extensionFor(mime)}`;
export const privateKey = (id: string, mime: string) => `recaps/${id}.${extensionFor(mime)}`;

/** How long a signed read link lasts. Never logged, never put in Open Graph tags. */
export const READ_LINK_SECONDS = 15 * 60;
/** Signing times are rounded down to this, so a browser can reuse a link it has cached. */
const READ_LINK_ROUND_MS = 5 * 60_000;

/**
 * JPEG and PNG only (security review WRK-8): the worker checks and cleans
 * these byte by byte, and Rekognition reads them (WebP it does not, UNVERIFIED).
 * The web app re-encodes every photo to JPEG before upload.
 */
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;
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

  /**
   * The upload's bytes, read once (WRK-8). The worker checks, cleans and
   * moderates these bytes and publishes the same bytes, so a second PUT to the
   * presigned URL after the check can't reach the public copy. `versionId` pins
   * the object for a moderation call that reads it from S3 instead.
   */
  async readUpload(id: string): Promise<{ bytes: Uint8Array; versionId?: string } | null> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: uploadKey(id) }),
      );
      if (!res.Body) return null;
      return { bytes: await res.Body.transformToByteArray(), versionId: res.VersionId };
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') return null;
      throw error;
    }
  }

  /** Writes the approved, cleaned bytes to the public prefix. */
  async putPublic(id: string, mime: string, bytes: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: publicKey(id, mime),
        Body: bytes,
        ContentType: mime,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }

  async discardUpload(id: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: uploadKey(id) }));
  }

  async deletePublic(id: string, mime: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: publicKey(id, mime) }),
    );
  }

  /** Writes approved, cleaned bytes under the private `recaps/` prefix (ADR 0050). */
  async putPrivate(id: string, mime: string, bytes: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: privateKey(id, mime),
        Body: bytes,
        ContentType: mime,
        CacheControl: 'private, max-age=900',
      }),
    );
  }

  async deletePrivate(id: string, mime: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: privateKey(id, mime) }),
    );
  }

  /**
   * A signed GET for a private photo, valid READ_LINK_SECONDS from a signing time
   * rounded down to five minutes, so the same photo gets the same link for a while
   * and the browser's cache works. Whether SeaweedFS accepts a signing time in the
   * past is UNVERIFIED; AWS S3 does.
   */
  presignRead(id: string, mime: string, now = new Date()): Promise<string> {
    const signingDate = new Date(
      Math.floor(now.getTime() / READ_LINK_ROUND_MS) * READ_LINK_ROUND_MS,
    );
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: privateKey(id, mime) }),
      { expiresIn: READ_LINK_SECONDS, signingDate },
    );
  }
}
