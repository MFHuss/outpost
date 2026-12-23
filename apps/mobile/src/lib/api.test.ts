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

  // Expo's fetch answers with its own class, not the global Response. On the first run on an
  // emulator (2026-12-22) that made every call fail.
  const expoResponse = (status: number, body: unknown) => {
    const text = JSON.stringify(body);
    const response = {
      ok: status < 400,
      status,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: () => Promise.resolve(text),
      json: () => Promise.resolve(body),
      clone: () => response,
    };
    return response as unknown as Response;
  };

  it("accepts a response that is not the global Response, as Expo's fetch gives", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(expoResponse(200, [{ slug: 'running' }]))),
    );
    expect((await api.GET('/v1/tags')).data).toEqual([{ slug: 'running' }]);
  });

  it('still signs out on a refused token with such a response', async () => {
    signedIn = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(expoResponse(401, { code: 'invalid_token' }))),
    );
    expect((await api.GET('/v1/me')).response.status).toBe(401);
    expect(clearSession).toHaveBeenCalledOnce();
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
    expect(clearSession).toHaveBeenCalledWith({ refused: true, accountDeleted: gone });
  });
});
