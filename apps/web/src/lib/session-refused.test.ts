import { describe, expect, it } from 'vitest';
import { sessionRefused } from './session-refused';

describe('sessionRefused (SOC-APP-25)', () => {
  it('sends the person to sign in on a refused token, whether 401 or the over-limit 429', () => {
    expect(sessionRefused(401, { code: 'invalid_token' })).toBe(true);
    expect(sessionRefused(401, undefined)).toBe(true);
    expect(sessionRefused(429, { code: 'invalid_token' })).toBe(true);
  });

  it('leaves an ordinary rate limit and other errors alone', () => {
    expect(sessionRefused(429, { message: 'ThrottlerException: Too Many Requests' })).toBe(false);
    expect(sessionRefused(429, undefined)).toBe(false);
    expect(sessionRefused(403, { code: 'account_suspended' })).toBe(false);
    expect(sessionRefused(500, undefined)).toBe(false);
  });

  it('keeps the person signed in when the API could not check the token (D014)', () => {
    expect(sessionRefused(503, { code: 'auth_unavailable' })).toBe(false);
    expect(sessionRefused(429, { code: 'auth_unavailable' })).toBe(false);
  });
});
