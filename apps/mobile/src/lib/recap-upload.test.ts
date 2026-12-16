import { describe, expect, it } from 'vitest';
import { t, tDynamic } from '@outpost/i18n';
import { MAX_UPLOAD_BYTES } from './recap-state';
import {
  afterFailure,
  canRetry,
  filePath,
  fitWithin,
  newItem,
  PHOTO_COPY_FOLDERS,
  photoCopiesToDelete,
  refusalKey,
  retry,
  runUpload,
  TICKET_FRESH_MS,
  toStart,
  uploadLine,
  type UploadCalls,
  type UploadItem,
} from './recap-upload';

const photo = { uri: 'file:///cache/a.jpg', width: 1600, height: 1200, byteSize: 400_000 };

/** Fake calls that record what was sent, and fail a step when told to. */
function fakeCalls(
  fail: Partial<Record<keyof UploadCalls, { status: number; code?: string }>> = {},
) {
  const sent: string[] = [];
  const step =
    <R>(name: keyof UploadCalls, value: R) =>
    async () => {
      sent.push(name);
      const f = fail[name];
      if (f) throw Object.assign(new Error('failed'), f);
      return value;
    };
  const calls: UploadCalls = {
    ticket: step('ticket', { mediaId: 'm1', uploadUrl: 'https://storage/put?sig=1' }),
    put: step('put', undefined),
    complete: step('complete', { status: 'pending', rejection: null }),
    attach: step('attach', undefined),
  };
  return { calls, sent };
}

describe('newItem', () => {
  it('queues a photo from the ticket step', () => {
    expect(newItem('u1', photo, 'guests')).toMatchObject({ step: 'ticket', status: 'queued' });
  });

  it('refuses a file over the API limit before sending anything', () => {
    const item = newItem('u1', { ...photo, byteSize: MAX_UPLOAD_BYTES + 1 }, 'guests');
    expect(item).toMatchObject({ status: 'refused', refusal: 'tooBig' });
    expect(t('photo.tooBig')).toBe(tDynamic(refusalKey(item.refusal)));
  });
});

describe('toStart', () => {
  const items = (statuses: UploadItem['status'][]) =>
    statuses.map((status, i) => ({ ...newItem(`u${i}`, photo, 'guests'), status }));

  it('runs two at a time', () => {
    expect(toStart(items(['queued', 'queued', 'queued']))).toEqual(['u0', 'u1']);
    expect(toStart(items(['uploading', 'queued', 'queued']))).toEqual(['u1']);
    expect(toStart(items(['uploading', 'uploading', 'queued']))).toEqual([]);
  });

  it('skips failed, refused and finished photos', () => {
    expect(toStart(items(['failed', 'refused', 'done', 'queued']))).toEqual(['u3']);
  });
});

describe('runUpload', () => {
  it('runs ticket, PUT, complete and attach in order', async () => {
    const { calls, sent } = fakeCalls();
    const done = await runUpload(newItem('u1', photo, 'community'), calls, { now: () => 0 });
    expect(sent).toEqual(['ticket', 'put', 'complete', 'attach']);
    expect(done).toMatchObject({ status: 'done', mediaId: 'm1' });
    // The signed upload link is not kept once it is used.
    expect(done.uploadUrl).toBeUndefined();
  });

  it('retries a failed PUT from the PUT, with the same ticket', async () => {
    const first = fakeCalls({ put: { status: 0 } });
    const failed = await runUpload(newItem('u1', photo, 'guests'), first.calls, { now: () => 0 });
    expect(failed).toMatchObject({ status: 'failed', step: 'put', mediaId: 'm1' });
    expect(canRetry(failed)).toBe(true);

    const second = fakeCalls();
    const done = await runUpload(retry(failed), second.calls, { now: () => 60_000 });
    expect(second.sent).toEqual(['put', 'complete', 'attach']);
    expect(done.status).toBe('done');
  });

  it('asks for a new ticket when the upload link has run out', async () => {
    const first = fakeCalls({ put: { status: 0 } });
    const failed = await runUpload(newItem('u1', photo, 'guests'), first.calls, {
      now: () => 0,
    });
    const stale = afterFailure({ ...failed, step: 'put' }, { status: 0 }, TICKET_FRESH_MS + 1);
    expect(stale.step).toBe('ticket');
    // Storage refusing the PUT (a 403 for an expired link) also starts again, once.
    expect(afterFailure({ ...failed, step: 'put' }, { status: 403 }, 1).step).toBe('ticket');
  });

  it('stops taking new tickets when storage keeps refusing a live link', async () => {
    // Each retry used to take a new ticket until the API's open-uploads limit,
    // then said "Tap to try again" for ever.
    const refusing = fakeCalls({ put: { status: 403 } });
    const once = await runUpload(newItem('u1', photo, 'guests'), refusing.calls, {
      now: () => 0,
    });
    expect(once).toMatchObject({ status: 'failed', step: 'ticket', storageRefusals: 1 });
    const twice = await runUpload(retry(once), refusing.calls, { now: () => 1_000 });
    expect(twice).toMatchObject({ status: 'refused', refusal: 'storageRefused' });
    expect(canRetry(twice)).toBe(false);
    expect(refusing.sent.filter((s) => s === 'ticket')).toHaveLength(2);
    expect(tDynamic(uploadLine(twice)!.key)).toBe(t('recap.uploadRefused'));
  });

  it('is final with its own message at the open-uploads limit', async () => {
    const { calls } = fakeCalls({ ticket: { status: 429, code: 'too_many_open_uploads' } });
    const done = await runUpload(newItem('u1', photo, 'guests'), calls, { now: () => 0 });
    expect(done).toMatchObject({ status: 'refused', refusal: 'too_many_open_uploads' });
    expect(tDynamic(uploadLine(done)!.key)).toBe(t('errors.api.too_many_open_uploads'));
  });

  it('says when the hourly limit holds a photo back, and lets it try again later', async () => {
    const { calls } = fakeCalls({ ticket: { status: 429 } });
    const done = await runUpload(newItem('u1', photo, 'guests'), calls, { now: () => 0 });
    expect(done).toMatchObject({ status: 'failed', step: 'ticket', limited: true });
    expect(canRetry(done)).toBe(true);
    expect(uploadLine(done)?.key).toBe('recap.uploadLater');
    // A later, different failure says the usual thing again.
    expect(afterFailure(done, { status: 0 }, 1).limited).toBeUndefined();
  });

  it('retries a failed complete from the complete', async () => {
    const first = fakeCalls({ complete: { status: 503 } });
    const failed = await runUpload(newItem('u1', photo, 'guests'), first.calls, { now: () => 0 });
    expect(failed).toMatchObject({ status: 'failed', step: 'complete' });
    const second = fakeCalls();
    await runUpload(retry(failed), second.calls, { now: () => 1 });
    expect(second.sent).toEqual(['complete', 'attach']);
  });

  it('goes back to the PUT when the API did not find the file', async () => {
    const { calls } = fakeCalls({ complete: { status: 409, code: 'upload_missing' } });
    const failed = await runUpload(newItem('u1', photo, 'guests'), calls, { now: () => 0 });
    expect(failed).toMatchObject({ status: 'failed', step: 'put' });
  });

  it('retries a failed attach from the attach', async () => {
    const first = fakeCalls({ attach: { status: 0 } });
    const failed = await runUpload(newItem('u1', photo, 'guests'), first.calls, { now: () => 0 });
    expect(failed).toMatchObject({ status: 'failed', step: 'attach' });
    const second = fakeCalls();
    await runUpload(retry(failed), second.calls, { now: () => 1 });
    expect(second.sent).toEqual(['attach']);
  });

  it("keeps the API's refusals final, with its message", async () => {
    for (const code of [
      'recap_window_closed',
      'recap_cap_reached',
      'recap_event_full',
      'photos_off',
      'audience_not_allowed',
    ]) {
      const { calls } = fakeCalls({ attach: { status: 409, code } });
      const refused = await runUpload(newItem('u1', photo, 'guests'), calls, { now: () => 0 });
      expect(refused).toMatchObject({ status: 'refused', refusal: code });
      expect(canRetry(refused)).toBe(false);
      expect(retry(refused)).toBe(refused);
      expect(uploadLine(refused)?.key).toBe(`errors.api.${code}`);
    }
  });

  it('stops at a photo that failed the check, saying why', async () => {
    const { calls, sent } = fakeCalls();
    calls.complete = async () => ({ status: 'rejected', rejection: 'too_many_pixels' });
    const refused = await runUpload(newItem('u1', photo, 'guests'), calls, { now: () => 0 });
    expect(refused).toMatchObject({ status: 'refused', refusal: 'tooLarge' });
    expect(sent).not.toContain('attach');
    expect(tDynamic(refusalKey('tooLarge'))).toBe(t('recap.tooLarge'));
    expect(tDynamic(refusalKey('rejected'))).toBe(t('recap.rejected'));
  });

  it('refuses a file the API found too big', async () => {
    const { calls } = fakeCalls({ complete: { status: 400, code: 'upload_too_big' } });
    const refused = await runUpload(newItem('u1', photo, 'guests'), calls, { now: () => 0 });
    expect(refused).toMatchObject({ status: 'refused', refusal: 'tooBig' });
  });

  it('sends nothing more once the session is gone', async () => {
    const { calls, sent } = fakeCalls();
    let alive = true;
    calls.put = async () => {
      sent.push('put');
      alive = false;
    };
    const stopped = await runUpload(newItem('u1', photo, 'guests'), calls, {
      now: () => 0,
      alive: () => alive,
    });
    expect(sent).toEqual(['ticket', 'put']);
    expect(stopped.status).toBe('failed');
    expect(stopped.uploadUrl).toBeUndefined();
  });

  it('reports each step as it goes', async () => {
    const { calls } = fakeCalls();
    const steps: string[] = [];
    await runUpload(newItem('u1', photo, 'guests'), calls, {
      now: () => 0,
      onStep: (i) => steps.push(`${i.status}:${i.step}`),
    });
    expect(steps).toEqual([
      'uploading:ticket',
      'uploading:put',
      'uploading:complete',
      'uploading:complete',
      'uploading:attach',
    ]);
  });
});

describe('uploadLine', () => {
  it('says uploading, failed with a tap to retry, or why it was refused', () => {
    expect(t(uploadLine({ status: 'uploading' })!.key as 'recap.uploading')).toBe('Uploading');
    expect(t(uploadLine({ status: 'failed' })!.key as 'recap.uploadFailed')).toBe(
      "Didn't upload. Tap to try again.",
    );
    expect(uploadLine({ status: 'done' })).toBeNull();
    expect(tDynamic(refusalKey(undefined))).toBe(t('photo.failed'));
  });
});

describe('photoCopiesToDelete', () => {
  const cache = 'file:///data/user/0/app/cache';
  const inFolder = (name: string) => ({ uri: `${cache}/ImagePicker/${name}`, inCopyFolder: true });

  it("deletes the picker's and resizer's copies that no upload needs", () => {
    const found = [
      inFolder('a.jpg'),
      inFolder('b.heic'),
      { uri: `${cache}/ImageManipulator/c.jpg`, inCopyFolder: true },
    ];
    expect(photoCopiesToDelete(found, [])).toEqual(found.map((f) => f.uri));
  });

  it('keeps every copy an upload in progress still needs', () => {
    const found = [inFolder('a.jpg'), inFolder('my%20photo.jpg'), inFolder('b.jpg')];
    // The same file, written with and without the prefix or percent-encoding.
    const keep = ['/data/user/0/app/cache/ImagePicker/my photo.jpg', `${cache}/ImagePicker/b.jpg`];
    expect(photoCopiesToDelete(found, keep)).toEqual([`${cache}/ImagePicker/a.jpg`]);
  });

  it('takes loose photos at the top of the cache folder, nothing else there', () => {
    const found = [
      { uri: `${cache}/ABC-123.jpg`, inCopyFolder: false },
      { uri: `${cache}/IMG_0001.HEIC`, inCopyFolder: false },
      { uri: `${cache}/http-cache.db`, inCopyFolder: false },
    ];
    expect(photoCopiesToDelete(found, [])).toEqual([found[0]!.uri, found[1]!.uri]);
  });

  it('names the folders the picker and the resizer write to', () => {
    expect(PHOTO_COPY_FOLDERS).toEqual(['ImagePicker', 'ImageManipulator']);
    expect(filePath('file:///a/b%20c.jpg')).toBe('/a/b c.jpg');
  });
});

describe('fitWithin', () => {
  it('shrinks the longest side to 1600 and never enlarges', () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ height: 1600 });
    expect(fitWithin(1200, 900, 1600)).toBeNull();
  });
});
