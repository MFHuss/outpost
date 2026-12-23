import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  lastRequestReached,
  RequestTimeoutError,
  UnreachableError,
  withTimeout,
} from './fetch-timeout';

afterEach(() => {
  vi.useRealTimers();
});

describe('withTimeout', () => {
  it('rejects a request that never answers once the deadline passes, and aborts it', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    // A stalled link: the request neither answers nor listens to the abort.
    const stalled = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const result = withTimeout(stalled, 20_000)('https://api.example/v1/events', {
      method: 'POST',
    });
    const settled = expect(result).rejects.toBeInstanceOf(RequestTimeoutError);
    await vi.advanceTimersByTimeAsync(20_000);
    await settled;
    expect(signal?.aborted).toBe(true);
  });

  it('passes a timely answer through and leaves no timer behind', async () => {
    vi.useFakeTimers();
    const ok = Response.json({ id: 1 }, { status: 201, headers: { 'x-request-id': 'r' } });
    const fast = vi.fn(() => Promise.resolve(ok));
    const answer = await withTimeout(fast, 20_000)('https://api.example/v1/me');
    expect(answer.status).toBe(201);
    expect(answer.headers.get('x-request-id')).toBe('r');
    expect(await answer.json()).toEqual({ id: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes an answer without a body through', async () => {
    const empty = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const answer = await withTimeout(empty)('https://api.example/v1/me');
    expect([answer.status, await answer.text()]).toEqual([204, '']);
  });

  it('gives up on a body that stalls after the headers arrived', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const stalled = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return Promise.resolve(new Response(new ReadableStream()));
    });
    const settled = expect(
      withTimeout(stalled, 20_000)('https://api.example/v1/events').then((r) => r.text()),
    ).rejects.toBeInstanceOf(RequestTimeoutError);
    await vi.advanceTimersByTimeAsync(20_000);
    await settled;
    expect(signal?.aborted).toBe(true);
  });

  it('tells no connection apart from an answer', async () => {
    const failing = vi.fn(() => Promise.reject(new TypeError('Network request failed')));
    await expect(withTimeout(failing)('https://api.example/v1/me')).rejects.toThrow(
      new UnreachableError(new TypeError('Network request failed')),
    );
    expect(lastRequestReached()).toBe(false);

    const failed = vi.fn(() => Promise.resolve(new Response('{}', { status: 500 })));
    await withTimeout(failed)('https://api.example/v1/me');
    expect(lastRequestReached()).toBe(true);
  });

  it('still honours a caller that aborts first', async () => {
    const caller = new AbortController();
    let signal: AbortSignal | undefined;
    const spy = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return Promise.resolve(new Response('{}'));
    });
    caller.abort();
    await withTimeout(spy, 20_000)('https://api.example/v1/me', { signal: caller.signal });
    expect(signal?.aborted).toBe(true);
  });
});
