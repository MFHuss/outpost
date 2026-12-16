import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config, proxy } from './proxy';
import { fakeJwt } from './test/tokens';

const APP = 'https://outpost.example';

function request(path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return new NextRequest(new URL(path, APP), { headers: cookie ? { cookie } : {} });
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

  it('carries on and keeps the refresh token on a public page when Cognito is unreachable', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const response = await proxy(request('/explore', { '__Host-op_rt': 'rt' }));
    expect(response.status).toBe(200);
    expect(setCookies(response).join('\n')).not.toContain('__Host-op_rt');
  });
});
