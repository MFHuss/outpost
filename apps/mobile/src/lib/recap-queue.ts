// Photos being added to an event, kept in memory while they upload, so leaving
// the screen doesn't stop them. Everything here goes on sign-out: uploads in
// flight are dropped, the picker's and resizer's copies are deleted, the image
// cache is emptied and "Before you post" will show again, so the next person on
// the phone sees nothing of the last one's photos. The same sweep of copies runs
// at start-up, for a copy left behind when the app was closed mid-upload.
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useSyncExternalStore } from 'react';
import { logWarning } from './log';
import { INTRO_SEEN_KEY, PREPARE_LONGEST_SIDE, PREPARE_QUALITY } from './recap-state';
import {
  fitWithin,
  newItem,
  PHOTO_COPY_FOLDERS,
  photoCopiesToDelete,
  retry,
  runUpload,
  toStart,
  type Audience,
  type UploadCalls,
  type UploadItem,
} from './recap-upload';
import { deleteSecure } from './secure-store';
import { onSessionCleared } from './session';

const queues = new Map<string, UploadItem[]>();
const listeners = new Set<() => void>();
let generation = 0;
let counter = 0;
const EMPTY: UploadItem[] = [];

function emit() {
  listeners.forEach((l) => l());
}

function set(eventId: string, items: UploadItem[]) {
  if (items.length === 0) queues.delete(eventId);
  else queues.set(eventId, items);
  emit();
}

function update(eventId: string, key: string, change: (i: UploadItem) => UploadItem) {
  const items = queues.get(eventId);
  if (!items) return;
  set(
    eventId,
    items.map((i) => (i.key === key ? change(i) : i)),
  );
}

/** Deletes a file only inside the app's own cache folder, where the picker and resizer write. */
function deleteCached(uri: string | undefined) {
  if (!uri || !uri.startsWith(Paths.cache.uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone, or the OS cleared the cache folder: nothing left to remove.
  }
}

/** Originals and prepared copies of photos being prepared right now. */
const preparing = new Set<string>();

/** Deletes picked photos the app won't use (more than the number left, say). */
export function discardPicked(uris: string[]) {
  uris.forEach(deleteCached);
}

/**
 * Deletes every copy the picker and the resizer left in the cache folder, except
 * the ones in `keep` (an upload in progress still needs them). Synchronous, so no
 * upload can start or finish half way through it.
 */
function sweepPhotoCopies(keep: Iterable<string>) {
  const kept = [...keep];
  // Each folder on its own: one that can't be read doesn't stop the others.
  const sweep = (folder: Directory, inCopyFolder: boolean) => {
    try {
      if (!folder.exists) return;
      const found: { uri: string; inCopyFolder: boolean }[] = [];
      for (const entry of folder.list()) {
        if (entry instanceof File) found.push({ uri: entry.uri, inCopyFolder });
      }
      photoCopiesToDelete(found, kept).forEach(deleteCached);
    } catch (e) {
      logWarning('Could not clear old photo copies', e);
    }
  };
  sweep(new Directory(Paths.cache), false);
  for (const name of PHOTO_COPY_FOLDERS) sweep(new Directory(Paths.cache, name), true);
}

/** What uploads in progress still need: every copy on a list or being prepared. */
function inUse(): string[] {
  const uris = [...preparing];
  for (const items of queues.values()) items.forEach((i) => uris.push(i.uri));
  return uris;
}

/**
 * Turns a picked photo into an upright JPEG, at most 1600 px on its longest side.
 * Re-encoding writes only pixels: the camera and location data in the original
 * file are not copied (UNVERIFIED on a device; the API strips them again anyway,
 * apps/api/src/media/image-bytes.ts).
 */
async function prepare(asset: { uri: string; width: number; height: number }) {
  const ctx = ImageManipulator.manipulate(asset.uri);
  const size = fitWithin(asset.width, asset.height, PREPARE_LONGEST_SIDE);
  if (size) ctx.resize(size);
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: PREPARE_QUALITY, format: SaveFormat.JPEG });
  const byteSize = new File(out.uri).size;
  return { uri: out.uri, width: out.width, height: out.height, byteSize };
}

function pump(eventId: string, calls: UploadCalls, onUploaded: () => void) {
  const items = queues.get(eventId) ?? [];
  const gen = generation;
  for (const key of toStart(items)) {
    const item = items.find((i) => i.key === key)!;
    update(eventId, key, (i) => ({ ...i, status: 'uploading' }));
    void runUpload(item, calls, {
      onStep: (next) => gen === generation && update(eventId, key, () => next),
      alive: () => gen === generation,
    }).then((done) => {
      if (gen !== generation) return;
      if (done.status === 'done') {
        // It shows in the gallery now (as "Checking" to you), so it leaves this list.
        deleteCached(done.uri);
        set(
          eventId,
          (queues.get(eventId) ?? []).filter((i) => i.key !== key),
        );
        onUploaded();
      } else {
        update(eventId, key, () => done);
      }
      pump(eventId, calls, onUploaded);
    });
  }
}

/** Which session the queue is in; take it before opening the picker. */
export function sessionMark(): number {
  return generation;
}

/** Prepares the chosen photos and starts uploading them, two at a time. */
export async function addPhotos(
  eventId: string,
  assets: { uri: string; width: number; height: number }[],
  audience: Audience,
  calls: UploadCalls,
  onUploaded: () => void,
  /** `sessionMark()` from before the picker opened: photos picked as the session ended are dropped. */
  gen: number,
) {
  assets.forEach((a) => preparing.add(a.uri));
  for (const [n, asset] of assets.entries()) {
    if (gen !== generation) {
      // Signed out while these waited: delete the picker's copies of the rest too.
      assets.slice(n).forEach((a) => {
        preparing.delete(a.uri);
        deleteCached(a.uri);
      });
      return;
    }
    const key = `u${++counter}`;
    let item: UploadItem;
    try {
      item = newItem(key, await prepare(asset), audience);
    } catch (e) {
      logWarning('Could not prepare a photo', e);
      item = {
        ...newItem(key, { uri: '', width: 0, height: 0, byteSize: 0 }, audience),
        status: 'refused',
        refusal: 'failed',
      };
    }
    preparing.delete(asset.uri);
    deleteCached(asset.uri);
    if (gen !== generation) {
      deleteCached(item.uri);
      continue;
    }
    set(eventId, [...(queues.get(eventId) ?? []), item]);
    pump(eventId, calls, onUploaded);
  }
}

export function retryUpload(
  eventId: string,
  key: string,
  calls: UploadCalls,
  onUploaded: () => void,
) {
  update(eventId, key, retry);
  pump(eventId, calls, onUploaded);
}

/** Takes a photo that can't or won't upload off the list, and deletes its prepared copy. */
export function dismissUpload(eventId: string, key: string) {
  const items = queues.get(eventId) ?? [];
  deleteCached(items.find((i) => i.key === key)?.uri);
  set(
    eventId,
    items.filter((i) => i.key !== key),
  );
}

export function useUploads(eventId: string): UploadItem[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => queues.get(eventId) ?? EMPTY,
  );
}

// Start-up: nothing is uploading yet, so any copy left from a closed app goes.
sweepPhotoCopies(inUse());

onSessionCleared(() => {
  generation++;
  for (const items of queues.values()) items.forEach((i) => deleteCached(i.uri));
  queues.clear();
  preparing.clear();
  // Nothing carries on after sign-out, so every copy goes, including the photo
  // being prepared at this moment (its prepared copy is deleted when it finishes).
  sweepPhotoCopies([]);
  emit();
  // Decoded photos are kept in memory only (cachePolicy "memory"); the disk cache is
  // cleared too in case anything ever wrote to it.
  void Image.clearMemoryCache().catch(() => {});
  void Image.clearDiskCache().catch(() => {});
  void deleteSecure(INTRO_SEEN_KEY).catch(() => {});
});
