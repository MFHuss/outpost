import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeUrl, createPkce, logoutUrl, revokeRefreshToken } from './cognito';
import { verifyIdToken } from './id-token';
import {
  bearerToken,
  cookieNames,
  eventReturnPath,
  expiredSessionCookies,
  idTokenCookie,
  oauthCookieName,
  safeNextPath,
  secondsUntilExpiry,
  tokenCookies,
} from './session';
import { CLIENT_ID, fakeJwt, POOL_ID, signedIdToken, trustTestKey } from '../test/tokens';

const HTTPS = 'https://outpost.example';
const HTTP = 'http://localhost:3000';

describe('session cookies', () => {
  it('reads seconds until expiry from the token', () => {
    expect(secondsUntilExpiry(fakeJwt(3600))).toBeGreaterThan(3590);
  });

  it('treats a malformed token as expired', () => {
    expect(secondsUntilExpiry('not-a-jwt')).toBe(0);
  });

  it('uses __Host- names with Secure and Path=/ on https', () => {
    expect(idTokenCookie(fakeJwt(60), HTTPS)).toMatchObject({
      name: '__Host-op_id',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
    for (const name of Object.values(cookieNames(HTTPS))) expect(name).toMatch(/^__Host-/);
  });

  it('drops the prefix on plain http, where the browser would refuse it', () => {
    expect(idTokenCookie(fakeJwt(60), HTTP)).toMatchObject({ name: 'op_id', secure: false });
  });

  it('expires cookies in a way the browser accepts for __Host- names', () => {
    const cleared = expiredSessionCookies(HTTPS);
    expect(cleared.map((c) => c.name)).toEqual([
      '__Host-op_id',
      '__Host-op_at',
      '__Host-op_rt',
      '__Host-op_staff_seen',
    ]);
    for (const c of cleared) {
      expect(c).toMatchObject({ value: '', maxAge: 0, secure: true, path: '/' });
    }
  });

  it('names the sign-in cookie after its state, and only for a well formed state', () => {
    const { state } = createPkce();
    expect(oauthCookieName(state, HTTPS)).toBe(`__Secure-op_oauth_${state}`);
    expect(oauthCookieName('a; Path=/', HTTPS)).toBeNull();
    expect(oauthCookieName('', HTTPS)).toBeNull();
  });

  it('sends the ID token to the API unless told to use the access token', () => {
    const tokens = { id_token: fakeJwt(60), access_token: fakeJwt(90), refresh_token: 'r' };
    const jarFor = (use?: string) => {
      const cookies = new Map(tokenCookies(tokens, HTTPS, use).map((c) => [c.name, c]));
      return { get: (name: string) => cookies.get(name) };
    };
    expect(bearerToken(jarFor(), HTTPS, undefined)).toBe(tokens.id_token);
    expect(jarFor().get('__Host-op_at')).toBeUndefined();
    expect(bearerToken(jarFor('access'), HTTPS, 'access')).toBe(tokens.access_token);
  });
});

describe('safeNextPath', () => {
  it('keeps paths on this site', () => {
    expect(safeNextPath('/e/stampede-pancakes-k3m9qa?invite=abc')).toBe(
      '/e/stampede-pancakes-k3m9qa?invite=abc',
    );
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    'javascript:alert(1)',
  ])('refuses %j', (value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it('builds the way back to an event with its invite token, as a path on this site', () => {
    expect(eventReturnPath('stampede-pancakes-k3m9qa', 'a b&c')).toBe(
      '/e/stampede-pancakes-k3m9qa?invite=a%20b%26c',
    );
    expect(eventReturnPath('stampede-pancakes-k3m9qa')).toBe('/e/stampede-pancakes-k3m9qa');
    // A slug can't turn it into another host.
    expect(safeNextPath(eventReturnPath('/evil.example'))).toBe('/e/%2Fevil.example');
  });
});

describe('Cognito OAuth', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses PKCE with S256 and a fresh state and nonce each time', () => {
    const a = createPkce();
    const b = createPkce();
    expect(a.state).not.toBe(b.state);
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.verifier).toMatch(/^[\w-]{43}$/);

    const url = new URL(
      authorizeUrl({
        domain: 'https://auth.example.com',
        clientId: 'client123',
        redirectUri: 'https://app.example.com/auth/callback',
        state: a.state,
        nonce: a.nonce,
        challenge: a.challenge,
        provider: 'Google',
      }),
    );
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client123',
      nonce: a.nonce,
      code_challenge_method: 'S256',
      code_challenge: a.challenge,
      identity_provider: 'Google',
    });
    expect(url.searchParams.has('prompt')).toBe(false);
  });

  it('asks for a new sign-in when the staff console needs one (ADR 0054)', () => {
    const a = createPkce();
    const url = new URL(
      authorizeUrl({
        domain: 'https://auth.example.com',
        clientId: 'client123',
        redirectUri: 'https://app.example.com/auth/callback',
        state: a.state,
        nonce: a.nonce,
        challenge: a.challenge,
        freshSignIn: true,
      }),
    );
    expect(url.searchParams.get('prompt')).toBe('login');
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

  it('revokes a refresh token at the revoke endpoint', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const done = await revokeRefreshToken({
      domain: 'https://auth.example.com',
      clientId: 'c',
      refreshToken: 'rt',
    });
    expect(done).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('https://auth.example.com/oauth2/revoke');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      token: 'rt',
      client_id: 'c',
    });
  });

  it('does not throw when revocation fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    await expect(
      revokeRefreshToken({ domain: 'https://auth.example.com', clientId: 'c', refreshToken: 'r' }),
    ).resolves.toBe(false);
  });
});

describe('ID token check', () => {
  const opts = { userPoolId: POOL_ID, clientId: CLIENT_ID, nonce: 'expected' };
  trustTestKey();

  it('accepts a signed token with our nonce', async () => {
    const token = signedIdToken({ nonce: 'expected' });
    await expect(verifyIdToken(token, opts)).resolves.toBeUndefined();
  });

  it.each([
    ['another nonce', signedIdToken({ nonce: 'replayed' })],
    ['no nonce', signedIdToken({})],
    ['a bad signature', signedIdToken({ nonce: 'expected' }, { forged: true })],
    ['another app client', signedIdToken({ nonce: 'expected', aud: 'someone-else' })],
    ['another issuer', signedIdToken({ nonce: 'expected', iss: 'https://evil.example' })],
    ['an access token', signedIdToken({ nonce: 'expected', token_use: 'access' })],
    ['an expired token', signedIdToken({ nonce: 'expected', exp: 1 })],
  ])('refuses %s', async (_name, token) => {
    await expect(verifyIdToken(token, opts)).rejects.toThrow();
  });
});
