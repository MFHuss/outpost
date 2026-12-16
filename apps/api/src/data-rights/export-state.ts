import type { Env } from '../config/env.js';

/** One copy a day: a request within this time of a non-failed one is refused. */
export const EXPORT_COOLDOWN_MS = 24 * 3_600_000;
/** At most this many requests of any kind in EXPORT_COOLDOWN_MS (failed builds included). */
export const EXPORT_REQUESTS_PER_DAY = 3;
/** A copy still queued or building after this long has failed. */
export const EXPORT_BUILD_STALE_MS = 3_600_000;
/**
 * How long after a copy ended its files may still need deleting: housekeeping deletes
 * them again for this long, and account deletion purges ended copies this recent. The
 * runbook waits this long between deleting the files and removing the bucket setting.
 */
export const EXPORT_PURGE_RETRY_MS = 7 * 24 * 3_600_000;

export type StoredStatus = 'queued' | 'building' | 'ready' | 'failed' | 'expired' | 'deleted';
export type ShownStatus = 'queued' | 'building' | 'ready' | 'failed' | 'expired';

export interface ExportRow {
  id: string;
  status: StoredStatus;
  includeAddresses: boolean;
  requestedAt: Date;
  readyAt: Date | null;
  expiresAt: Date | null;
  endedAt: Date | null;
  jsonBytes: number | null;
  htmlBytes: number | null;
  counts: unknown;
}

export interface ExportView {
  status: ShownStatus;
  includeAddresses: boolean;
  requestedAt: string;
  readyAt: string | null;
  expiresAt: string | null;
  jsonBytes: number | null;
  htmlBytes: number | null;
  counts: Record<string, number> | null;
}

/**
 * What a row is now, whatever housekeeping has done so far: a ready copy past its
 * expiry is expired, and a build older than EXPORT_BUILD_STALE_MS has failed.
 */
export function effectiveStatus(
  row: Pick<ExportRow, 'status' | 'requestedAt' | 'expiresAt'>,
  now: Date,
): StoredStatus {
  if (row.status === 'ready' && row.expiresAt && row.expiresAt <= now) return 'expired';
  if (
    (row.status === 'queued' || row.status === 'building') &&
    now.getTime() - row.requestedAt.getTime() >= EXPORT_BUILD_STALE_MS
  ) {
    return 'failed';
  }
  return row.status;
}

/** The newest row as the screen shows it; a deleted copy shows as none. */
export function exportState(row: ExportRow | null | undefined, now: Date): ExportView | null {
  if (!row) return null;
  const status = effectiveStatus(row, now);
  if (status === 'deleted') return null;
  const counts =
    row.counts && typeof row.counts === 'object' ? (row.counts as Record<string, number>) : null;
  return {
    status,
    includeAddresses: row.includeAddresses,
    requestedAt: row.requestedAt.toISOString(),
    readyAt: row.readyAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    jsonBytes: row.jsonBytes,
    htmlBytes: row.htmlBytes,
    counts,
  };
}

/**
 * When the person may ask again, or null if they may now. Refused within a day of
 * a request that didn't fail (ready, expired and deleted all count), and after
 * EXPORT_REQUESTS_PER_DAY requests of any kind in a day.
 */
export function nextAllowedAt(
  rows: Pick<ExportRow, 'status' | 'requestedAt' | 'expiresAt'>[],
  now: Date,
): Date | null {
  const since = now.getTime() - EXPORT_COOLDOWN_MS;
  const recent = rows
    .filter((r) => r.requestedAt.getTime() > since)
    .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
  const until: number[] = [];
  const counted = recent.find((r) => effectiveStatus(r, now) !== 'failed');
  if (counted) until.push(counted.requestedAt.getTime() + EXPORT_COOLDOWN_MS);
  if (recent.length >= EXPORT_REQUESTS_PER_DAY) {
    until.push(recent[EXPORT_REQUESTS_PER_DAY - 1]!.requestedAt.getTime() + EXPORT_COOLDOWN_MS);
  }
  if (!until.length) return null;
  return new Date(Math.max(...until));
}

export type Unavailable = 'feature_unavailable' | 'export_retention_unset';

/**
 * Whether data export can run here. It needs the private bucket, and a retention
 * the owner has chosen (OQ-5): there is no default for how long a copy is kept.
 * Retention is checked first, so switched off on purpose (no retention, with or
 * without a bucket) is `export_retention_unset`, logged at warn. A bucket missing
 * while a retention is set means a deploy lost it: `feature_unavailable`, an error.
 */
export function exportAvailability(
  env: Pick<Env, 'EXPORTS_BUCKET' | 'DATA_EXPORT_RETENTION_HOURS'>,
): { available: true; retentionHours: number } | { available: false; code: Unavailable } {
  if (!env.DATA_EXPORT_RETENTION_HOURS) return { available: false, code: 'export_retention_unset' };
  if (!env.EXPORTS_BUCKET) return { available: false, code: 'feature_unavailable' };
  return { available: true, retentionHours: env.DATA_EXPORT_RETENTION_HOURS };
}
