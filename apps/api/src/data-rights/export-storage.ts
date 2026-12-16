import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../config/env.js';

/**
 * Object layout in the private exports bucket (ADR 0051):
 *   exports/<export id>/data.json
 *   exports/<export id>/data.html
 * Nothing in it is public. The API may only read (to sign a link); the worker may
 * only write and delete (infra/modules/environment).
 */
export type ExportFormat = 'json' | 'html';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['json', 'html'];

export const exportKey = (exportId: string, format: ExportFormat) =>
  `exports/${exportId}/data.${format}`;

/** How long a download link works. Short: it is a bearer link to someone's data. */
export const DOWNLOAD_LINK_SECONDS = 60;

const CONTENT_TYPE: Record<ExportFormat, string> = {
  json: 'application/json; charset=utf-8',
  html: 'text/html; charset=utf-8',
};

/**
 * Always an attachment, on the stored object and again on the signed link, so a file
 * never opens inside the browser. `day` is yyyy-mm-dd.
 */
export function downloadDisposition(day: string, format: ExportFormat): string {
  return `attachment; filename="outpost-data-${day}.${format}"`;
}

export interface ExportStorage {
  /** Writes both files. `day` (yyyy-mm-dd) names the downloaded file. */
  put(exportId: string, files: Record<ExportFormat, string>, day: string): Promise<void>;
  /** A GET link valid for DOWNLOAD_LINK_SECONDS, naming the file as `put` did with `day`. */
  presign(exportId: string, format: ExportFormat, day: string): Promise<string>;
  /** Removes both files; missing ones are fine. */
  delete(exportId: string): Promise<void>;
}

export const EXPORT_STORAGE = Symbol('EXPORT_STORAGE');

/** Client settings as in media/storage.ts (SeaweedFS locally, S3 in AWS). */
export class S3ExportStorage implements ExportStorage {
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    env: Pick<Env, 'AWS_REGION' | 'S3_ENDPOINT'>,
  ) {
    this.client = new S3Client({
      region: env.AWS_REGION,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(env.S3_ENDPOINT && { endpoint: env.S3_ENDPOINT, forcePathStyle: true }),
    });
  }

  async put(exportId: string, files: Record<ExportFormat, string>, day: string): Promise<void> {
    for (const format of EXPORT_FORMATS) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: exportKey(exportId, format),
          Body: files[format],
          ContentType: CONTENT_TYPE[format],
          CacheControl: 'private, no-store',
          ContentDisposition: downloadDisposition(day, format),
        }),
      );
    }
  }

  presign(exportId: string, format: ExportFormat, day: string): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: exportKey(exportId, format),
        ResponseContentDisposition: downloadDisposition(day, format),
      }),
      { expiresIn: DOWNLOAD_LINK_SECONDS },
    );
  }

  async delete(exportId: string): Promise<void> {
    // DeleteObjects reports a missing key as deleted (UNVERIFIED on SeaweedFS).
    const res = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: {
          Objects: EXPORT_FORMATS.map((f) => ({ Key: exportKey(exportId, f) })),
          Quiet: true,
        },
      }),
    );
    const failed = (res.Errors ?? []).filter((e) => e.Code !== 'NoSuchKey');
    if (failed.length) throw new Error(`Could not delete export files: ${failed[0]!.Code}`);
  }
}

/** With no bucket configured: the feature is off, and nothing should reach this. */
export class UnconfiguredExportStorage implements ExportStorage {
  async put(): Promise<void> {
    throw new Error('EXPORTS_BUCKET is not set');
  }
  async presign(): Promise<string> {
    throw new Error('EXPORTS_BUCKET is not set');
  }
  /**
   * Throws, never "nothing to delete": if the bucket setting was removed while
   * copies still exist, reporting success would let housekeeping mark the rows
   * expired while the files stay. A throw keeps the row, warns, and sends a purge
   * to retry and then the dead-letter queue.
   */
  async delete(): Promise<void> {
    throw new Error('EXPORTS_BUCKET is not set: cannot delete export files');
  }
}

export function createExportStorage(env: Env): ExportStorage {
  return env.EXPORTS_BUCKET
    ? new S3ExportStorage(env.EXPORTS_BUCKET, env)
    : new UnconfiguredExportStorage();
}
