import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestTimeoutError } from './fetch-timeout';

const { clearSession, hasSession } = vi.hoisted(() => ({
  clearSession: vi.fn(),
  hasSession: vi.fn(() => false),
}));
vi.mock('./config', () => ({ config: { apiUrl: 'https://api.example' } }));
vi.mock('./session', () => ({ clearSession, getValidToken: () => undefined, hasSession }));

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
    hasSession.mockReturnValueOnce(true);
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
});
