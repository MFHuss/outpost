import { describe, expect, it } from 'vitest';
import { base64UrlDecode, jwtPayload, needsRefresh, secondsUntilExpiry } from './jwt';

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const jwt = (payload: object) =>
  `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify(payload))}.sig`;

describe('jwt helpers', () => {
  it('decodes base64url including multi-byte characters', () => {
    expect(base64UrlDecode(b64url('Montréal, ਪੰਜਾਬੀ'))).toBe('Montréal, ਪੰਜਾਬੀ');
  });

  it('reads the payload and the time to expiry', () => {
    const now = Date.UTC(2026, 9, 1);
    const token = jwt({ sub: 'a', exp: now / 1000 + 600 });
    expect(jwtPayload(token)?.sub).toBe('a');
    expect(secondsUntilExpiry(token, now)).toBe(600);
  });

  it('treats unreadable tokens as expired', () => {
    expect(secondsUntilExpiry('not-a-jwt')).toBe(0);
    expect(jwtPayload('a.%%%.b')).toBeNull();
  });

  it('refreshes inside the five-minute margin', () => {
    const now = Date.UTC(2026, 9, 1);
    expect(needsRefresh(jwt({ exp: now / 1000 + 3600 }), now)).toBe(false);
    expect(needsRefresh(jwt({ exp: now / 1000 + 120 }), now)).toBe(true);
    expect(needsRefresh(null, now)).toBe(true);
  });
});
