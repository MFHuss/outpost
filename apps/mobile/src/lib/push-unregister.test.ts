import { describe, expect, it, vi } from 'vitest';
import {
  pushTokenResult,
  shouldRetryUnregister,
  tokenRegistered,
  tokenRemoved,
  unregisterWithRetry,
  type PushTokenResult,
} from './push-unregister';

const sleep = vi.fn(async () => {});
const opts = { attempts: 3, delayMs: 10, sleep };

function sender(...results: PushTokenResult[]) {
  const queue = [...results];
  return vi.fn(async (): Promise<PushTokenResult> => queue.shift() ?? 'failed');
}

describe('pushTokenResult', () => {
  it('calls a refusal from a suspended or removed account refused, so it is not retried', () => {
    expect(pushTokenResult(403, 'DELETE')).toBe('refused');
    expect(pushTokenResult(401, 'DELETE')).toBe('refused');
  });

  it('treats a missing token on DELETE as done and a missing endpoint on POST as unavailable', () => {
    expect(pushTokenResult(404, 'DELETE')).toBe('ok');
    expect(pushTokenResult(404, 'POST')).toBe('unavailable');
    expect(pushTokenResult(204, 'DELETE')).toBe('ok');
  });

  it('treats a server error as retryable', () => {
    expect(pushTokenResult(500, 'DELETE')).toBe('failed');
  });
});

describe('tokenRegistered', () => {
  it('records a registration only when the API took the token', () => {
    expect(tokenRegistered('ok')).toBe(true);
    // A 403 while the person is still onboarding must be tried again later.
    expect(tokenRegistered(pushTokenResult(403, 'POST'))).toBe(false);
    expect(tokenRegistered('unavailable')).toBe(false);
    expect(tokenRegistered('failed')).toBe(false);
  });
});

describe('push unregister decision', () => {
  it('retries only failures that might pass', () => {
    expect(shouldRetryUnregister('failed', 1, 3)).toBe(true);
    expect(shouldRetryUnregister('failed', 3, 3)).toBe(false);
    expect(shouldRetryUnregister('refused', 1, 3)).toBe(false);
    expect(shouldRetryUnregister('ok', 1, 3)).toBe(false);
  });

  it('forgets the stored token only when the API removed it', () => {
    expect(tokenRemoved('ok')).toBe(true);
    expect(tokenRemoved('failed')).toBe(false);
    expect(tokenRemoved('refused')).toBe(false);
  });

  it('stops on the first success', async () => {
    const send = sender('failed', 'ok');
    expect(await unregisterWithRetry(send, opts)).toBe('ok');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not retry a refusal, as for a suspended account', async () => {
    const send = sender('refused');
    expect(await unregisterWithRetry(send, opts)).toBe('refused');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('gives up after the attempts and survives a thrown request', async () => {
    const send = vi.fn(async (): Promise<PushTokenResult> => {
      throw new Error('offline');
    });
    expect(await unregisterWithRetry(send, opts)).toBe('failed');
    expect(send).toHaveBeenCalledTimes(3);
  });
});
