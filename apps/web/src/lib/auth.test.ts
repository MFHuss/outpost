import { describe, expect, it } from 'vitest';
import { authorizeUrl, createPkce, logoutUrl } from './cognito';
import { idTokenCookie, secondsUntilExpiry } from './session';

function fakeJwt(payload: object): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(payload)}.sig`;
}

describe('session cookies', () => {
  const now = Date.UTC(2026, 8, 30, 12);
  const exp = now / 1000 + 3600;

  it('reads seconds until expiry from the token', () => {
    expect(secondsUntilExpiry(fakeJwt({ exp }), now)).toBe(3600);
  });

  it('treats a malformed token as expired', () => {
    expect(secondsUntilExpiry('not-a-jwt', now)).toBe(0);
  });

  it('is httpOnly always and secure on https', () => {
    const cookie = idTokenCookie(
      fakeJwt({ exp: Math.floor(Date.now() / 1000) + 60 }),
      'https://outpost.example',
    );
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
    expect(idTokenCookie('x.e30.y', 'http://localhost:3000').secure).toBe(false);
  });
});

describe('Cognito OAuth URLs', () => {
  it('uses PKCE with S256 and a fresh state each time', () => {
    const a = createPkce();
    const b = createPkce();
    expect(a.state).not.toBe(b.state);
    expect(a.verifier).toMatch(/^[\w-]{43}$/);

    const url = new URL(
      authorizeUrl({
        domain: 'https://auth.example.com',
        clientId: 'client123',
        redirectUri: 'https://app.example.com/auth/callback',
        state: a.state,
        challenge: a.challenge,
        provider: 'Google',
      }),
    );
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client123',
      code_challenge_method: 'S256',
      code_challenge: a.challenge,
      identity_provider: 'Google',
    });
  });

  it('builds the logout URL', () => {
    const url = new URL(
      logoutUrl({
        domain: 'https://auth.example.com',
        clientId: 'c',
        logoutUri: 'https://app.example.com',
      }),
    );
    expect(url.pathname).toBe('/logout');
    expect(url.searchParams.get('logout_uri')).toBe('https://app.example.com');
  });
});
