import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestTimeoutError } from './fetch-timeout';

let signedIn = false;
const clearSession = vi.fn();
vi.mock('./config', () => ({ config: { apiUrl: 'https://api.example' } }));
vi.mock('./session', () => ({
  clearSession,
  getValidToken: () => undefined,
  hasSession: () => signedIn,
}));

const { api, errorKey } = await import('./api');

afterEach(() => {
  signedIn = false;
  clearSession.mockClear();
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

  it.each([
    ['account_deleted', true],
    ['invalid_token', false],
  ])('ends the session on a 401 %s, saying whether the account is gone', async (code, gone) => {
    signedIn = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ code }, { status: 401 })),
    );
    await api.GET('/v1/me');
    expect(clearSession).toHaveBeenCalledTimes(1);
    expect(clearSession).toHaveBeenCalledWith({ accountDeleted: gone });
  });
});
