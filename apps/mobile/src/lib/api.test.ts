import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestTimeoutError } from './fetch-timeout';

vi.mock('./config', () => ({ config: { apiUrl: 'https://api.example' } }));
vi.mock('./session', () => ({
  clearSession: vi.fn(),
  getValidToken: () => undefined,
  hasSession: () => false,
}));

const { api, errorKey } = await import('./api');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the API client', () => {
  it('gives up on a stalled request after its deadline (G014)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const settled = expect(api.GET('/v1/me')).rejects.toBeInstanceOf(RequestTimeoutError);
    await vi.advanceTimersByTimeAsync(20_000);
    await settled;
  });

  it('says a timed-out request may have gone through, not that it failed', () => {
    expect(errorKey(new RequestTimeoutError())).toBe('errors.timeout');
  });
});
