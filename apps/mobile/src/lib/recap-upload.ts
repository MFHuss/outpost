// Adding a recap photo, one step at a time (ADR 0050): ask for an upload ticket,
// PUT the prepared JPEG to it, tell the API it's there, then attach it to the
// event. A failed step is tried again from where it stopped, not from the start,
// and two photos upload at a time. Pure apart from the injected calls, so every
// step and retry is unit-tested.
import { MAX_UPLOAD_BYTES } from './recap-state';

export type UploadStep = 'ticket' | 'put' | 'complete' | 'attach';
export type UploadStatus = 'queued' | 'uploading' | 'failed' | 'refused' | 'done';
export type Audience = 'guests' | 'community';

/** How many photos upload at once. */
export const UPLOAD_CONCURRENCY = 2;
/**
 * A ticket's upload link lasts 10 minutes (UploadTicketDto). Past this, a retried
 * PUT starts again with a new ticket instead of a link that has run out.
 */
export const TICKET_FRESH_MS = 9 * 60_000;

export interface UploadItem {
  /** Local key for the list; not sent anywhere. */
  key: string;
  /** The prepared JPEG in the app's own cache folder. */
  uri: string;
  width: number;
  height: number;
  byteSize: number;
  audience: Audience;
  step: UploadStep;
  status: UploadStatus;
  mediaId?: string;
  /** Kept in memory only, never logged: it can write to our storage for 10 minutes. */
  uploadUrl?: string;
  ticketAt?: number;
  /**
   * The API's error code, or `tooBig`, `tooLarge`, `rejected` or `storageRefused`,
   * for a refused photo.
   */
  refusal?: string;
  /** How many times storage refused a link that had not run out (see `afterFailure`). */
  storageRefusals?: number;
  /** A failed photo held back by the hourly upload limit: it says so instead of "Didn't upload". */
  limited?: boolean;
}

/** The calls a run needs; the screen passes the real ones, tests pass fakes. */
export interface UploadCalls {
  ticket(byteSize: number): Promise<{ mediaId: string; uploadUrl: string }>;
  put(uploadUrl: string, uri: string): Promise<void>;
  complete(mediaId: string): Promise<{ status: string; rejection: string | null }>;
  attach(mediaId: string, audience: Audience): Promise<void>;
}

/** A failed call: its HTTP status (0 when the network failed) and the API's code. */
export interface CallError {
  status: number;
  code?: string;
}

export function newItem(
  key: string,
  photo: { uri: string; width: number; height: number; byteSize: number },
  audience: Audience,
): UploadItem {
  const item: UploadItem = { key, ...photo, audience, step: 'ticket', status: 'queued' };
  // Checked before anything is sent: the API refuses files over 8 MB.
  return photo.byteSize > MAX_UPLOAD_BYTES
    ? { ...item, status: 'refused', refusal: 'tooBig' }
    : item;
}

/** Statuses a person can tap to try again. */
export function canRetry(item: Pick<UploadItem, 'status'>): boolean {
  return item.status === 'failed';
}

/** The next queued photos to start, keeping at most two running. */
export function toStart(items: UploadItem[]): string[] {
  const running = items.filter((i) => i.status === 'uploading').length;
  const free = Math.max(0, UPLOAD_CONCURRENCY - running);
  return items
    .filter((i) => i.status === 'queued')
    .slice(0, free)
    .map((i) => i.key);
}

const retryable = (e: CallError) => e.status === 0 || e.status === 429 || e.status >= 500;

/**
 * Where a failed step leaves the photo. Network and server trouble can be tried
 * again from the same step (or an earlier one, when that is what is missing);
 * the API's refusals (window closed, 10 added, 200 on the event, photos off) are
 * final and keep the API's code for the message.
 *
 * Tickets can't be closed through the API: each one counts as an open upload
 * until housekeeping drops it a day later, and the API refuses new ones at 10
 * open (`too_many_open_uploads`) or 30 an hour (a plain 429). So a link that has
 * not run out is used again, storage refusing a live link gets one new ticket and
 * then the photo is refused for good, and the open-uploads limit is final with
 * its own message instead of "Tap to try again" for ever.
 */
export function afterFailure(item: UploadItem, e: CallError, now: number): UploadItem {
  const failed = (step: UploadStep): UploadItem => ({
    ...item,
    step,
    status: 'failed',
    limited: undefined,
  });
  const refused = (refusal: string): UploadItem => ({ ...item, status: 'refused', refusal });
  const ticketStale = item.ticketAt === undefined || now - item.ticketAt > TICKET_FRESH_MS;
  switch (item.step) {
    case 'ticket':
      if (e.code === 'too_many_open_uploads') return refused(e.code);
      if (e.status === 429) return { ...failed('ticket'), limited: true };
      return retryable(e) ? failed('ticket') : refused(e.code ?? 'failed');
    case 'put': {
      // The link ran out: only a new ticket helps.
      if (ticketStale) return failed('ticket');
      // Network or storage trouble: the same link is still good for a few minutes.
      if (retryable(e)) return failed('put');
      // Storage refused a live link. One new ticket in case it was the link; a
      // second refusal is final, so retries don't keep opening tickets.
      const storageRefusals = (item.storageRefusals ?? 0) + 1;
      return storageRefusals >= 2
        ? { ...refused('storageRefused'), storageRefusals }
        : { ...failed('ticket'), storageRefusals };
    }
    case 'complete':
      if (e.code === 'upload_missing') return failed(ticketStale ? 'ticket' : 'put');
      if (e.code === 'media_not_found') return failed('ticket');
      if (e.code === 'upload_too_big') return refused('tooBig');
      return retryable(e) ? failed('complete') : refused(e.code ?? 'failed');
    case 'attach':
      return retryable(e) ? failed('attach') : refused(e.code ?? 'failed');
  }
}

/** Try a failed photo again, from the step it stopped at. */
export function retry(item: UploadItem): UploadItem {
  return canRetry(item) ? { ...item, status: 'queued' } : item;
}

function asCallError(e: unknown): CallError {
  if (e && typeof e === 'object' && 'status' in e && typeof e.status === 'number') {
    const code = 'code' in e && typeof e.code === 'string' ? e.code : undefined;
    return { status: e.status, code };
  }
  return { status: 0 };
}

/**
 * Runs one photo from its current step to the end, or to the step that failed.
 * `onStep` reports progress so the list can show it. `alive` is asked before
 * every call: after sign-out it says no, and nothing more is sent, so a photo
 * can never carry on under the next person's session.
 */
export async function runUpload(
  start: UploadItem,
  calls: UploadCalls,
  options: {
    now?: () => number;
    onStep?: (item: UploadItem) => void;
    alive?: () => boolean;
  } = {},
): Promise<UploadItem> {
  const now = options.now ?? Date.now;
  const alive = options.alive ?? (() => true);
  let item: UploadItem = { ...start, status: 'uploading' };
  const report = (next: UploadItem) => {
    item = next;
    options.onStep?.(item);
  };
  const stopped = (): UploadItem => ({ ...item, status: 'failed', uploadUrl: undefined });
  report(item);
  try {
    if (item.step === 'put' && (!item.uploadUrl || !item.mediaId))
      report({ ...item, step: 'ticket' });
    if (item.step === 'ticket') {
      if (!alive()) return stopped();
      const t = await calls.ticket(item.byteSize);
      report({ ...item, mediaId: t.mediaId, uploadUrl: t.uploadUrl, ticketAt: now(), step: 'put' });
    }
    if (item.step === 'put') {
      if (!alive()) return stopped();
      await calls.put(item.uploadUrl!, item.uri);
      report({ ...item, step: 'complete' });
    }
    if (item.step === 'complete') {
      if (!alive()) return stopped();
      const media = await calls.complete(item.mediaId!);
      // The link is spent once the file is in; drop it.
      report({ ...item, uploadUrl: undefined });
      if (media.status === 'rejected') {
        const refusal = media.rejection === 'too_many_pixels' ? 'tooLarge' : 'rejected';
        return { ...item, status: 'refused', refusal };
      }
      report({ ...item, step: 'attach' });
    }
    if (!alive()) return stopped();
    await calls.attach(item.mediaId!, item.audience);
    return { ...item, status: 'done', uploadUrl: undefined };
  } catch (e) {
    return afterFailure(item, asCallError(e), now());
  }
}

/** The line under a photo in the upload list. */
export function uploadLine(item: Pick<UploadItem, 'status' | 'refusal' | 'limited'>): {
  key: string;
  tone: 'muted' | 'danger';
} | null {
  switch (item.status) {
    case 'queued':
    case 'uploading':
      return { key: 'recap.uploading', tone: 'muted' };
    case 'failed':
      return { key: item.limited ? 'recap.uploadLater' : 'recap.uploadFailed', tone: 'danger' };
    case 'refused':
      return { key: refusalKey(item.refusal), tone: 'danger' };
    default:
      return null;
  }
}

/** The message for a refused photo: our own size checks, the photo check, or the API's code. */
export function refusalKey(refusal: string | undefined): string {
  if (refusal === 'tooBig') return 'photo.tooBig';
  if (refusal === 'tooLarge') return 'recap.tooLarge';
  if (refusal === 'rejected') return 'recap.rejected';
  if (refusal === 'storageRefused') return 'recap.uploadRefused';
  if (!refusal || refusal === 'failed') return 'photo.failed';
  return `errors.api.${refusal}`;
}

/**
 * The folders inside the app's cache where `expo-image-picker` copies the photos
 * you choose (byte for byte, metadata included) and `expo-image-manipulator`
 * writes the prepared JPEGs. Names read from both packages' iOS and Android
 * sources (SDK 57).
 */
export const PHOTO_COPY_FOLDERS = ['ImagePicker', 'ImageManipulator'] as const;

const IMAGE_FILE = /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/i;

/** A file path compared without its `file://` prefix or percent-encoding. */
export function filePath(uri: string): string {
  const path = uri.replace(/^file:\/\//, '');
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/**
 * Which files found in the cache to delete: everything in the picker's and
 * resizer's folders, and loose image files at the top of the cache folder (the
 * iOS picker writes there when the cache path already ends in "/"), except the
 * ones in `keep`: photos still on an upload list or being prepared.
 */
export function photoCopiesToDelete(
  found: { uri: string; inCopyFolder: boolean }[],
  keep: Iterable<string>,
): string[] {
  const kept = new Set([...keep].map(filePath));
  return found
    .filter((f) => f.inCopyFolder || IMAGE_FILE.test(f.uri))
    .filter((f) => !kept.has(filePath(f.uri)))
    .map((f) => f.uri);
}

/** The size to resize to: the longest side at most `max`, never enlarged. */
export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number } | { height: number } | null {
  if (width <= max && height <= max) return null;
  return width >= height ? { width: max } : { height: max };
}
