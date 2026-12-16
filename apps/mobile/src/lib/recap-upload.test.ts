import { describe, expect, it } from 'vitest';
import { t, tDynamic } from '@outpost/i18n';
import { MAX_UPLOAD_BYTES } from './recap-state';
import {
  afterFailure,
  canRetry,
  fitWithin,
  newItem,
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
    // Storage refusing the PUT (a 403 for an expired link) also starts again.
    expect(afterFailure({ ...failed, step: 'put' }, { status: 403 }, 1).step).toBe('ticket');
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

describe('fitWithin', () => {
  it('shrinks the longest side to 1600 and never enlarges', () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ height: 1600 });
    expect(fitWithin(1200, 900, 1600)).toBeNull();
  });
});
