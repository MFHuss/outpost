import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config, proxy } from './proxy';
import { fakeJwt } from './test/tokens';

const APP = 'https://outpost.example';

function request(
  path: string,
  cookies: Record<string, string> = {},
  headers: Record<string, string> = {},
) {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return new NextRequest(new URL(path, APP), {
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
  });
}

const setCookies = (response: Response) => response.headers.getSetCookie();
const nonceOf = (policy: string | null) => /'nonce-([^']+)'/.exec(policy ?? '')?.[1];

beforeEach(() => {
  vi.stubEnv('APP_URL', APP);
  vi.stubEnv('AUTH_MODE', 'cognito');
  vi.stubEnv('COGNITO_DOMAIN', 'https://auth.outpost.example');
  vi.stubEnv('COGNITO_CLIENT_ID', 'c');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('security headers', () => {
  it.each(['/', '/explore', '/e/pancakes-k3m9qa', '/api/media/1', '/help'])(
    'sets CSP and HSTS on %s',
    async (path) => {
      const response = await proxy(request(path));
      expect(response.headers.get('content-security-policy')).toContain("'strict-dynamic'");
      expect(response.headers.get('strict-transport-security')).toContain('max-age=63072000');
    },
  );

  it('passes the same nonce to the render and uses a new one each time', async () => {
    const first = await proxy(request('/explore'));
    const second = await proxy(request('/explore'));
    const nonce = nonceOf(first.headers.get('content-security-policy'));
    expect(nonce).toBeTruthy();
    // How NextResponse.next() carries request headers to Next.js.
    const forwarded = first.headers.get('x-middleware-request-content-security-policy');
    expect(nonceOf(forwarded)).toBe(nonce);
    expect(nonceOf(second.headers.get('content-security-policy'))).not.toBe(nonce);
  });

  it("lets only the mobile app's sign-out page post on to the app's scheme", async () => {
    const formAction = async (path: string) =>
      /form-action ([^;]*)/.exec(
        (await proxy(request(path))).headers.get('content-security-policy') ?? '',
      )?.[1];
    expect(await formAction('/auth/app-sign-out')).toContain('outpost:');
    for (const path of ['/', '/auth/sign-out', '/auth/app-sign-out/x', '/you'])
      expect(await formAction(path)).not.toContain('outpost:');
    expect(await formAction('/')).toContain('https://auth.outpost.example');
  });

  it('sends no HSTS over http', async () => {
    vi.stubEnv('APP_URL', 'http://localhost:3000');
    const response = await proxy(request('/explore'));
    expect(response.headers.get('strict-transport-security')).toBeNull();
  });

  it('runs on every route except build output', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ['/', '/help', '/api/media', '/auth/callback']) {
      expect(matcher.test(path)).toBe(true);
    }
    expect(matcher.test('/_next/static/chunks/a.js')).toBe(false);
  });
});

describe('sessions', () => {
  it('lets a fresh token through', async () => {
    const response = await proxy(request('/home', { '__Host-op_id': fakeJwt(3600) }));
    expect(response.status).toBe(200);
  });

  it('sends someone without a session to the welcome page', async () => {
    const response = await proxy(request('/home'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${APP}/`);
  });

  it('remembers where they were going, in the cookie and not the URL', async () => {
    const response = await proxy(request('/you/settings/payouts?return=1'));
    expect(response.headers.get('location')).toBe(`${APP}/`);
    expect(setCookies(response).join('\n')).toMatch(
      /__Host-op_next=%2Fyou%2Fsettings%2Fpayouts%3Freturn%3D1;[^\n]*HttpOnly/i,
    );
  });

  it('does not take a prefetch as somewhere to go back to', async () => {
    const response = await proxy(request('/you', {}, { 'next-router-prefetch': '1' }));
    expect(response.status).toBe(303);
    expect(setCookies(response).join('\n')).not.toMatch(/op_next/);
  });

  it('ignores the old cookie names', async () => {
    const response = await proxy(request('/home', { op_id: fakeJwt(3600) }));
    expect(response.status).toBe(303);
  });

  it('refreshes an expiring token and hands it to this render too', async () => {
    const fresh = fakeJwt(3600);
    vi.stubGlobal('fetch', async () => Response.json({ id_token: fresh }));
    const response = await proxy(
      request('/home', { '__Host-op_id': fakeJwt(10), '__Host-op_rt': 'rt' }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-cookie')).toContain(fresh);
    expect(setCookies(response).join('\n')).toMatch(/__Host-op_id=.*Secure/i);
  });

  it('clears the session and redirects when Cognito refuses the refresh token', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    const response = await proxy(
      request('/home', { '__Host-op_id': fakeJwt(-10), '__Host-op_rt': 'revoked' }),
    );
    expect(response.status).toBe(303);
    const cleared = setCookies(response);
    for (const name of ['__Host-op_id', '__Host-op_rt']) {
      const header = cleared.find((c) => c.startsWith(`${name}=;`));
      // Without Secure the browser ignores this for a __Host- cookie.
      expect(header).toMatch(/Max-Age=0/i);
      expect(header).toMatch(/Secure/i);
      expect(header).toMatch(/Path=\//i);
    }
  });

  it('lets a server action post through when the session ended, instead of a redirect', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    const post = (headers: Record<string, string>) =>
      proxy(
        new NextRequest(new URL('/create', APP), {
          method: 'POST',
          headers: { ...headers, cookie: `__Host-op_id=${fakeJwt(-10)}; __Host-op_rt=revoked` },
        }),
      );
    const action = await post({ 'next-action': 'abc' });
    expect(action.status).toBe(200);
    // The dead session is cleared, so the action's own call to the API is refused.
    expect(setCookies(action).find((c) => c.startsWith('__Host-op_rt=;'))).toMatch(/Max-Age=0/i);
    // A page request still goes to the welcome page.
    expect((await post({})).status).toBe(303);
  });

  it('redirects but keeps the refresh token when Cognito is unreachable', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const response = await proxy(
      request('/home', { '__Host-op_id': fakeJwt(-10), '__Host-op_rt': 'rt' }),
    );
    expect(response.status).toBe(303);
    expect(setCookies(response).join('\n')).not.toContain('__Host-op_rt');
  });

  it('keeps using a still valid token if Cognito is briefly unreachable', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const response = await proxy(
      request('/home', { '__Host-op_id': fakeJwt(30), '__Host-op_rt': 'rt' }),
    );
    expect(response.status).toBe(200);
  });

  it('does not let an expired token through without a refresh token', async () => {
    const response = await proxy(request('/home', { '__Host-op_id': fakeJwt(-10) }));
    expect(response.status).toBe(303);
  });

  it('never refreshes on public pages for a visitor with no refresh token', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await proxy(request('/explore', { '__Host-op_id': fakeJwt(-10) }));
    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['/auth/sign-out', '/auth/callback', '/auth/conflict'])(
    'leaves %s to set and clear the session itself',
    async (path) => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      await proxy(request(path, { '__Host-op_rt': 'rt' }));
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('does not refresh a fresh token on a public page', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await proxy(
      request('/e/pancakes-k3m9qa', { '__Host-op_id': fakeJwt(3600), '__Host-op_rt': 'rt' }),
    );
    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['/e/pancakes-k3m9qa', '/explore', '/c/bow-river-runners', '/api/venues'])(
    'refreshes a signed-in person on %s, without redirecting',
    async (path) => {
      const fresh = fakeJwt(3600);
      vi.stubGlobal('fetch', async () => Response.json({ id_token: fresh }));
      // The ID token cookie expires with the token, so after an hour it is gone.
      const response = await proxy(request(path, { '__Host-op_rt': 'rt' }));
      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-request-cookie')).toContain(fresh);
      expect(setCookies(response).join('\n')).toMatch(/__Host-op_id=.*Secure/i);
    },
  );

  it('carries on as a visitor on a public page when Cognito refuses, and ends the session', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    const response = await proxy(
      request('/e/pancakes-k3m9qa', { '__Host-op_id': fakeJwt(-10), '__Host-op_rt': 'revoked' }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-cookie') ?? '').not.toContain('op_rt');
    const cleared = setCookies(response);
    expect(cleared.find((c) => c.startsWith('__Host-op_rt=;'))).toMatch(/Max-Age=0/i);
  });

  it('treats a 429 from Cognito like an outage and keeps the session', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'slow_down' }, { status: 429 }));
    const page = await proxy(request('/explore', { '__Host-op_rt': 'rt' }));
    expect(page.status).toBe(200);
    expect(setCookies(page).join('\n')).not.toContain('__Host-op_rt');
    const home = await proxy(
      request('/home', { '__Host-op_id': fakeJwt(-10), '__Host-op_rt': 'rt' }),
    );
    expect(home.status).toBe(303);
    expect(setCookies(home).join('\n')).not.toContain('__Host-op_rt');
  });

  it.each([
    '/.well-known/apple-app-site-association',
    '/e/pancakes-k3m9qa/opengraph-image',
    // The venue's answer page answers as the link, never as a session (ADR 0049).
    `/venue/answer/${'k'.repeat(43)}`,
    `/venue/answer/${'k'.repeat(43)}/submit`,
  ])('does not refresh on %s', async (path) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await proxy(request(path, { '__Host-op_rt': 'rt' }));
    expect(fetch).not.toHaveBeenCalled();
    expect(setCookies(response)).toEqual([]);
  });

  it('marks every response that sets or clears session cookies private and no-store', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ id_token: fakeJwt(3600) }));
    const refreshed = await proxy(request('/explore', { '__Host-op_rt': 'rt' }));
    expect(refreshed.headers.get('cache-control')).toBe('private, no-store');
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    const cleared = await proxy(request('/explore', { '__Host-op_rt': 'revoked' }));
    expect(cleared.headers.get('cache-control')).toBe('private, no-store');
    const ended = await proxy(request('/home', { '__Host-op_rt': 'revoked' }));
    expect(ended.headers.get('cache-control')).toBe('private, no-store');
    const plain = await proxy(request('/explore'));
    expect(plain.headers.get('cache-control')).toBeNull();
  });

  it('carries on and keeps the refresh token on a public page when Cognito is unreachable', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const response = await proxy(request('/explore', { '__Host-op_rt': 'rt' }));
    expect(response.status).toBe(200);
    expect(setCookies(response).join('\n')).not.toContain('__Host-op_rt');
  });
});

// SOC-APP-18 (ADR 0054): the staff console locks after 15 minutes without use.
describe('staff console idle timeout', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const signedIn = (secondsAgo: number) => fakeJwt(3600, { auth_time: now() - secondsAgo });
  const seenCookie = (response: Response) =>
    setCookies(response).find((c) => c.startsWith('__Host-op_staff_seen='));

  it('opens right after signing in and marks the console as used', async () => {
    const response = await proxy(request('/admin', { '__Host-op_id': signedIn(60) }));
    expect(response.status).toBe(200);
    expect(seenCookie(response)).toMatch(/Max-Age=900.*/i);
    expect(seenCookie(response)).toMatch(/HttpOnly/i);
  });

  it('stays open while it is used, however long ago the sign-in was', async () => {
    const response = await proxy(
      request('/admin', {
        '__Host-op_id': signedIn(5 * 3600),
        '__Host-op_staff_seen': String(now() - 600),
      }),
    );
    expect(response.status).toBe(200);
  });

  it.each([
    ['idle too long', { '__Host-op_staff_seen': String(now() - 16 * 60) }],
    ['never used since an old sign-in', {}],
    ['a malformed last-use value', { '__Host-op_staff_seen': 'later' }],
  ])('locks when %s', async (_case, extra: Record<string, string>) => {
    const response = await proxy(
      request('/admin', { '__Host-op_id': signedIn(2 * 3600), ...extra }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${APP}/admin/sign-in-again`);
    expect(seenCookie(response)).toMatch(/Max-Age=0/i);
  });

  it('locks after 12 hours from sign-in even while in use, as the API does', async () => {
    const response = await proxy(
      request('/admin', {
        '__Host-op_id': signedIn(13 * 3600),
        '__Host-op_staff_seen': String(now() - 60),
      }),
    );
    expect(response.status).toBe(303);
  });

  it('locks for a token with no auth_time', async () => {
    const response = await proxy(request('/admin', { '__Host-op_id': fakeJwt(3600) }));
    expect(response.status).toBe(303);
  });

  it('leaves the sign-in-again page and the rest of the app alone', async () => {
    const old = { '__Host-op_id': signedIn(2 * 3600) };
    expect((await proxy(request('/admin/sign-in-again', old))).status).toBe(200);
    const home = await proxy(request('/home', old));
    expect(home.status).toBe(200);
    expect(seenCookie(home)).toBeUndefined();
  });

  it.each([
    ['a router prefetch', { 'next-router-prefetch': '1' }],
    ['a segment prefetch', { 'next-router-segment-prefetch': '/_tree' }],
    ['a browser prefetch', { 'sec-purpose': 'prefetch' }],
  ])('does not renew the idle clock on %s', async (_case, headers: Record<string, string>) => {
    const response = await proxy(
      request(
        '/admin',
        { '__Host-op_id': signedIn(5 * 3600), '__Host-op_staff_seen': String(now() - 600) },
        headers,
      ),
    );
    expect(response.status).toBe(200);
    expect(seenCookie(response)).toBeUndefined();
  });

  it('still renews on a visit that is not a prefetch', async () => {
    const response = await proxy(
      request(
        '/admin',
        { '__Host-op_id': signedIn(5 * 3600), '__Host-op_staff_seen': String(now() - 600) },
        { rsc: '1' },
      ),
    );
    expect(seenCookie(response)).toBeDefined();
  });

  it('remembers which tab was open, from a fixed list only', async () => {
    const old = { '__Host-op_id': signedIn(2 * 3600) };
    const where = async (path: string) => (await proxy(request(path, old))).headers.get('location');
    expect(await where('/admin?tab=people')).toBe(`${APP}/admin/sign-in-again?tab=people`);
    expect(await where('/admin?tab=tags')).toBe(`${APP}/admin/sign-in-again?tab=tags`);
    expect(await where('/admin?tab=actioned')).toBe(`${APP}/admin/sign-in-again?tab=actioned`);
    for (const tab of ['https://evil.example', '//evil.example', 'reports', '../x', 'people%0d']) {
      expect(await where(`/admin?tab=${encodeURIComponent(tab)}`)).toBe(
        `${APP}/admin/sign-in-again`,
      );
    }
    expect(await where('/admin/other?tab=people')).toBe(`${APP}/admin/sign-in-again`);
  });

  it('lets a locked action post through to the action, which refuses it', async () => {
    const old = { '__Host-op_id': signedIn(2 * 3600) };
    const post = (headers: Record<string, string>, method = 'POST') =>
      proxy(
        new NextRequest(new URL('/admin', APP), {
          method,
          headers: { ...headers, cookie: `__Host-op_id=${old['__Host-op_id']}` },
        }),
      );
    const action = await post({ 'next-action': 'abc' });
    expect(action.status).toBe(200);
    // It does not count as use.
    expect(seenCookie(action)).toBeUndefined();
    // Without the header, or as a GET, the console stays locked.
    expect((await post({})).status).toBe(303);
    expect((await post({ 'next-action': 'abc' }, 'GET')).status).toBe(303);
  });

  it('checks the refreshed token when the proxy refreshes one', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ id_token: signedIn(3 * 3600) }));
    const response = await proxy(
      request('/admin', { '__Host-op_id': fakeJwt(10), '__Host-op_rt': 'rt' }),
    );
    expect(response.status).toBe(303);
    // The session itself carries on with the new token.
    expect(setCookies(response).join('\n')).toMatch(/__Host-op_id=ey/);
  });
});
