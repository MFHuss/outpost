import { describe, expect, it } from 'vitest';
import { sessionRefused } from './session-refused';

describe('sessionRefused', () => {
  it('treats a 401 and a 429 with invalid_token as a refused session', () => {
    expect(sessionRefused(401, undefined)).toBe(true);
    expect(sessionRefused(429, { code: 'invalid_token' })).toBe(true);
  });

  it('leaves other answers alone, including an ordinary rate limit', () => {
    expect(sessionRefused(429, { code: 'rate_limited' })).toBe(false);
    expect(sessionRefused(429, undefined)).toBe(false);
    expect(sessionRefused(403, { code: 'invalid_token' })).toBe(false);
    expect(sessionRefused(200, undefined)).toBe(false);
  });

  it('keeps the session when the API could not check the token (D014)', () => {
    expect(sessionRefused(503, { code: 'auth_unavailable' })).toBe(false);
    expect(sessionRefused(429, { code: 'auth_unavailable' })).toBe(false);
  });
});
