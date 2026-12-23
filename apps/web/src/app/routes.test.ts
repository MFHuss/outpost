// The route handlers and the sign-out server helper, run as Next.js would call them.
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_ID, fakeJwt, POOL_ID, signedIdToken, trustTestKey } from '../test/tokens';

const jar = vi.hoisted(() => ({
  values: new Map<string, string>(),
  written: [] as { name: string; value: string; maxAge: number; secure: boolean }[],
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.values.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (cookie: (typeof jar.written)[number]) => jar.written.push(cookie),
  }),
}));

const APP = 'https://outpost.example';
const AUTH = 'https://auth.outpost.example';

beforeAll(() => {
  Object.assign(process.env, {
    API_URL: 'https://api.outpost.example',
    APP_URL: APP,
    AUTH_MODE: 'cognito',
    COGNITO_DOMAIN: AUTH,
    COGNITO_CLIENT_ID: CLIENT_ID,
    COGNITO_USER_POOL_ID: POOL_ID,
  });
  trustTestKey();
});

const calls: { url: string; body: string }[] = [];
let respond: () => Response;

beforeEach(() => {
  calls.length = 0;
  jar.values.clear();
  jar.written.length = 0;
  respond = () => new Response(null, { status: 200 });
  vi.stubGlobal('fetch', async (input: URL | Request | string, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, body: String(init?.body ?? '') });
    return respond();
  });
});
afterEach(() => vi.unstubAllGlobals());

function post(path: string, headers: Record<string, string>, body?: string) {
  return new NextRequest(new URL(path, APP), { method: 'POST', headers, body });
}

describe('sign-in and callback', () => {
  async function startSignIn() {
    const { GET } = await import('./auth/sign-in/route');
    const response = GET(new NextRequest(`${APP}/auth/sign-in`));
    const authorize = new URL(response.headers.get('location')!);
    const state = authorize.searchParams.get('state')!;
    const cookie = response.cookies.get(`__Secure-op_oauth_${state}`)!;
    return { state, cookie, nonce: authorize.searchParams.get('nonce')! };
  }

  async function callback(state: string, cookie: { name: string; value: string }) {
    const { GET } = await import('./auth/callback/route');
    const request = new NextRequest(`${APP}/auth/callback?code=c0de&state=${state}`, {
      headers: { cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` },
    });
    return GET(request);
  }

  it('limits the state cookie to the callback path, one per attempt', async () => {
    const a = await startSignIn();
    const b = await startSignIn();
    expect(a.cookie.name).not.toBe(b.cookie.name);
    expect(a.cookie).toMatchObject({ path: '/auth/callback', secure: true, httpOnly: true });
  });

  it('remembers ?next, and keeps the saved one when there is none', async () => {
    const { GET } = await import('./auth/sign-in/route');
    const withNext = GET(new NextRequest(`${APP}/auth/sign-in?next=/e/thursday-pickleball`));
    expect(withNext.cookies.get('__Host-op_next')?.value).toBe('/e/thursday-pickleball');
    // The welcome page's buttons (after a failed sign-in, or a page the proxy sent away) carry
    // no next: the one saved before must survive them.
    const without = GET(new NextRequest(`${APP}/auth/sign-in`));
    expect(without.cookies.get('__Host-op_next')).toBeUndefined();
    expect(without.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('takes the way back from a form post, invite token and all, and only from this site', async () => {
    const { POST } = await import('./auth/sign-in/route');
    const form = (origin: string, next: string) =>
      POST(
        post(
          '/auth/sign-in',
          { origin, 'content-type': 'application/x-www-form-urlencoded' },
          new URLSearchParams({ next }).toString(),
        ),
      );
    const ok = await form(APP, '/e/thursday-pickleball?invite=s3cret');
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toMatch(new RegExp(`^${AUTH}/`));
    expect(ok.headers.get('location')).not.toContain('s3cret');
    expect(ok.cookies.get('__Host-op_next')).toMatchObject({
      value: '/e/thursday-pickleball?invite=s3cret',
      httpOnly: true,
    });
    expect(ok.headers.get('referrer-policy')).toBe('no-referrer');

    // A post we can't place still signs in, plainly: no dead-end JSON, and no page saved.
    const noHeaders = await POST(
      post(
        '/auth/sign-in',
        { 'content-type': 'application/x-www-form-urlencoded' },
        new URLSearchParams({ next: '/e/x' }).toString(),
      ),
    );
    for (const res of [noHeaders, await form('https://evil.example', '/e/x')]) {
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toMatch(new RegExp(`^${AUTH}/`));
      expect(res.cookies.get('__Host-op_next')).toBeUndefined();
    }
    for (const next of ['https://evil.example', '//evil.example', '/\\evil.example']) {
      expect((await form(APP, next)).cookies.get('__Host-op_next')).toBeUndefined();
    }
  });

  it('sends a set-up person to where they started, once', async () => {
    const { GET } = await import('./auth/next/route');
    jar.values.set('__Host-op_next', '/e/thursday-pickleball');
    const first = await GET();
    expect(first.headers.get('location')).toBe(`${APP}/e/thursday-pickleball`);
    expect(first.cookies.get('__Host-op_next')).toMatchObject({ value: '', maxAge: 0 });
    jar.values.clear();
    expect((await GET()).headers.get('location')).toBe(`${APP}/home`);
  });

  it('starts a session when the ID token carries our nonce', async () => {
    const { state, nonce, cookie } = await startSignIn();
    const idToken = signedIdToken({ nonce });
    respond = () => Response.json({ id_token: idToken, access_token: 'a', refresh_token: 'rt' });
    const response = await callback(state, cookie);
    expect(response.headers.get('location')).toBe(`${APP}/onboarding`);
    expect(response.cookies.get('__Host-op_id')?.value).toBe(idToken);
    expect(response.cookies.get('__Host-op_rt')?.value).toBe('rt');
    expect(response.cookies.get(cookie.name)?.value).toBe('');
    // A finished sign-in settles an earlier method conflict (E013).
    expect(response.cookies.get('__Host-op_conflict')).toMatchObject({ value: '', maxAge: 0 });
  });

  it('keeps the page to come back to for one sign-in attempt, then an hour once signed in', async () => {
    const { GET } = await import('./auth/sign-in/route');
    const started = GET(new NextRequest(`${APP}/auth/sign-in?next=/e/thursday-pickleball`));
    // A shared computer: someone who gives up leaves it for minutes, not an hour.
    expect(started.cookies.get('__Host-op_next')?.maxAge).toBe(10 * 60);

    const { state, nonce, cookie } = await startSignIn();
    respond = () => Response.json({ id_token: signedIdToken({ nonce }), refresh_token: 'rt' });
    const { GET: callbackGet } = await import('./auth/callback/route');
    const response = await callbackGet(
      new NextRequest(`${APP}/auth/callback?code=c0de&state=${state}`, {
        headers: {
          cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}; __Host-op_next=/e/thursday-pickleball`,
        },
      }),
    );
    expect(response.cookies.get('__Host-op_next')).toMatchObject({
      value: '/e/thursday-pickleball',
      maxAge: 60 * 60,
    });
  });

  it.each([
    ['carries another nonce', () => signedIdToken({ nonce: 'someone-elses' })],
    ['is not signed by the pool', () => signedIdToken({}, { forged: true })],
  ])('sets no session when the ID token %s', async (_name, token) => {
    const { state, cookie } = await startSignIn();
    respond = () => Response.json({ id_token: token(), refresh_token: 'rt' });
    const response = await callback(state, cookie);
    expect(response.headers.get('location')).toBe(`${APP}/?signIn=failed`);
    expect(response.cookies.get('__Host-op_id')).toBeUndefined();
    expect(response.cookies.get('__Host-op_rt')).toBeUndefined();
  });

  it('fails without the matching state cookie', async () => {
    const a = await startSignIn();
    const b = await startSignIn();
    const response = await callback(a.state, b.cookie);
    expect(response.headers.get('location')).toBe(`${APP}/?signIn=failed`);
    expect(calls).toHaveLength(0);
  });
});

describe('sign-out', () => {
  const signOut = async (origin: string) => {
    const { POST } = await import('./auth/sign-out/route');
    return POST(post('/auth/sign-out', { origin, cookie: '__Host-op_rt=rt' }));
  };

  it('revokes the refresh token and clears the cookies', async () => {
    const response = await signOut(APP);
    expect(calls).toEqual([
      { url: `${AUTH}/oauth2/revoke`, body: `token=rt&client_id=${CLIENT_ID}` },
    ]);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toContain(`${AUTH}/logout`);
    const cleared = response.headers.getSetCookie().join('\n');
    expect(cleared).toMatch(/__Host-op_id=;[^\n]*Secure/i);
    expect(cleared).toMatch(/__Host-op_rt=;[^\n]*Secure/i);
  });

  it('still signs out when Cognito cannot be reached', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    respond = () => new Response(null, { status: 503 });
    expect((await signOut(APP)).status).toBe(303);
  });

  it('refuses another site', async () => {
    expect((await signOut('https://evil.example')).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('revokes from server actions too (account deletion)', async () => {
    jar.values.set('__Host-op_rt', 'rt');
    const { endSession } = await import('../lib/end-session');
    await endSession();
    expect(calls.map((c) => c.url)).toEqual([`${AUTH}/oauth2/revoke`]);
    expect(jar.written.map((c) => [c.name, c.maxAge, c.secure])).toEqual([
      ['__Host-op_id', 0, true],
      ['__Host-op_at', 0, true],
      ['__Host-op_rt', 0, true],
      ['__Host-op_staff_seen', 0, true],
      ['__Host-op_next', 0, true],
      ['__Host-op_policy_later', 0, true],
    ]);
  });

  it('forgets where the last person was headed', async () => {
    const cleared = (await signOut(APP)).headers.getSetCookie().join('\n');
    expect(cleared).toMatch(/__Host-op_next=;[^\n]*Max-Age=0/i);
  });
});

describe("the mobile app's sign-out page (E015)", () => {
  const open = async (headers: Record<string, string>) => {
    const { GET } = await import('./auth/app-sign-out/route');
    return GET(
      new NextRequest(`${APP}/auth/app-sign-out`, {
        headers: { cookie: '__Host-op_id=id; __Host-op_rt=rt', ...headers },
      }),
    );
  };

  it("ends this site's session in the app's browser, then the managed login's, back to the app", async () => {
    const response = await open({ 'sec-fetch-site': 'none' });
    expect(calls.map((c) => c.url)).toEqual([`${AUTH}/oauth2/revoke`]);
    const target = new URL(response.headers.get('location')!);
    expect(`${target.origin}${target.pathname}`).toBe(`${AUTH}/logout`);
    expect(target.searchParams.get('logout_uri')).toBe('outpost://auth/signed-out');
    const cleared = response.headers.getSetCookie().join('\n');
    expect(cleared).toMatch(/__Host-op_id=;[^\n]*Max-Age=0/i);
    expect(cleared).toMatch(/__Host-op_rt=;[^\n]*Max-Age=0/i);
    // Only expires cookies: it can't sign anyone in.
    for (const cookie of response.headers.getSetCookie())
      expect(cookie).toMatch(/^[^=]+=;.*Max-Age=0/i);
  });

  it.each<Record<string, string>>([
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    {},
  ])(
    'changes nothing when another site sends someone there, but offers a button (%o)',
    async (headers) => {
      const response = await open(headers);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('<form method="post" action="/auth/app-sign-out">');
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(calls).toHaveLength(0);
    },
  );

  it('shows the button, and changes nothing, for an address-bar prerender', async () => {
    const response = await open({ 'sec-fetch-site': 'none', 'sec-purpose': 'prefetch;prerender' });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<form method="post"');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("signs out from that button, and only from this site's page", async () => {
    const { POST } = await import('./auth/app-sign-out/route');
    const press = (origin: string) =>
      POST(post('/auth/app-sign-out', { origin, cookie: '__Host-op_id=id; __Host-op_rt=rt' }));
    expect((await press('https://evil.example')).status).toBe(403);
    expect(calls).toHaveLength(0);
    const response = await press(APP);
    expect(response.headers.get('location')).toContain(`${AUTH}/logout`);
    expect(response.headers.getSetCookie().join('\n')).toMatch(/__Host-op_id=;[^\n]*Max-Age=0/i);
  });
});

describe('sign-in method conflict', () => {
  const location = async () => {
    const { GET } = await import('./auth/conflict/route');
    try {
      await GET();
    } catch (e) {
      // next/navigation's redirect() throws; the digest carries the target.
      return String((e as { digest?: string }).digest).split(';')[2];
    }
    throw new Error('expected a redirect');
  };

  it('ends the unusable session before showing the reason', async () => {
    jar.values.set('__Host-op_id', 'id');
    jar.values.set('__Host-op_rt', 'rt');
    respond = () =>
      new Response(JSON.stringify({ code: 'email_in_use_other_method' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      });
    // E013: Cognito's own session ends too, or Sign in hands back the same account.
    const target = new URL((await location())!);
    expect(`${target.origin}${target.pathname}`).toBe(`${AUTH}/logout`);
    expect(target.searchParams.get('logout_uri')).toBe(APP);
    expect(calls.map((c) => c.url)).toContain(`${AUTH}/oauth2/revoke`);
    expect(jar.written.find((c) => c.name === '__Host-op_id')?.maxAge).toBe(0);
    const notice = jar.written.find((c) => c.name === '__Host-op_conflict');
    expect(notice).toMatchObject({ value: '1', maxAge: 600, secure: true });
  });

  it('asks for a new login on the next sign-in until one finishes (E013)', async () => {
    const { GET } = await import('./auth/sign-in/route');
    const authorize = (cookie?: string) => {
      const response = GET(
        new NextRequest(`${APP}/auth/sign-in`, { headers: cookie ? { cookie } : {} }),
      );
      return new URL(response.headers.get('location')!).searchParams.get('prompt');
    };
    expect(authorize()).toBeNull();
    expect(authorize('__Host-op_conflict=1')).toBe('login');
  });

  it('leaves a working session alone', async () => {
    jar.values.set('__Host-op_rt', 'rt');
    respond = () =>
      new Response(JSON.stringify({ status: 'active' }), {
        headers: { 'content-type': 'application/json' },
      });
    expect(await location()).toBe('/onboarding');
    expect(jar.written).toHaveLength(0);
    expect(calls.map((c) => c.url)).not.toContain(`${AUTH}/oauth2/revoke`);
  });
});

describe('a suspended account (E014)', () => {
  const suspended = () =>
    new Response(JSON.stringify({ code: 'account_suspended' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    });
  const redirectOf = async (render: () => Promise<unknown>) => {
    try {
      await render();
    } catch (e) {
      const digest = (e as { digest?: string }).digest;
      if (digest?.startsWith('NEXT_REDIRECT')) return digest.split(';')[2];
      throw e;
    }
    return null;
  };

  beforeEach(() => {
    jar.values.set('__Host-op_id', fakeJwt(3600));
  });

  it('is sent from onboarding (where pages that read the account lead) to its own page', async () => {
    respond = suspended;
    const { default: Onboarding } = await import('./onboarding/page');
    expect(await redirectOf(() => Onboarding())).toBe('/suspended');
  });

  it.each([
    ['plans', './(app)/plans/page', { searchParams: Promise.resolve({}) }],
    ['notifications', './(app)/notifications/page', { searchParams: Promise.resolve({}) }],
    ['create', './(app)/create/page', { searchParams: Promise.resolve({}) }],
  ])(
    'sends %s to its own page instead of showing an empty list',
    async (_name, path, props) => {
      respond = suspended;
      const { default: Page } = await import(/* @vite-ignore */ path);
      expect(await redirectOf(() => Page(props))).toBe('/suspended');
    },
    30_000,
  );

  it('leaves other API failures to the page', async () => {
    const { redirectIfSuspended } = await import('@/lib/suspended');
    expect(() => redirectIfSuspended({ code: 'rate_limited' })).not.toThrow();
    expect(() => redirectIfSuspended(undefined)).not.toThrow();
  });

  it('sees that it is suspended and a way to sign out, not an error', async () => {
    respond = suspended;
    const { default: Suspended } = await import('./suspended/page');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(await Suspended());
    const { t } = await import('@outpost/i18n');
    expect(html).toContain(t('suspended.title'));
    expect(html).toContain('href="/help/guidelines"');
    expect(html).toMatch(/<form action="\/auth\/sign-out" method="post">/);
    // The first render loads the page and React's server renderer, slow on a busy runner.
  }, 30_000);

  it('is never shown to an account that is not suspended, or to nobody', async () => {
    respond = () =>
      new Response(JSON.stringify({ status: 'active' }), {
        headers: { 'content-type': 'application/json' },
      });
    const { default: Suspended } = await import('./suspended/page');
    expect(await redirectOf(() => Suspended())).toBe('/onboarding');
    jar.values.clear();
    expect(await redirectOf(() => Suspended())).toBe('/');
  });
});

describe('who is looking at an event page (D008)', () => {
  const me = (body: object) => () =>
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  const kind = async () => (await import('@/lib/api')).viewerKind();

  it('tells a visitor, someone partway through onboarding and a member apart', async () => {
    expect(await kind()).toBe('visitor');
    jar.values.set('__Host-op_id', fakeJwt(3600));
    respond = me({ status: 'pending_onboarding', profile: null });
    expect(await kind()).toBe('settingUp');
    // Date of birth given, then stopped before the profile: joining would leave a nameless guest.
    respond = me({ status: 'active', profile: null });
    expect(await kind()).toBe('settingUp');
    respond = me({ status: 'active', profile: { displayName: 'Priya' } });
    expect(await kind()).toBe('member');
  });
});

describe('JSON route handlers', () => {
  const json = { 'content-type': 'application/json' };
  const evil = { ...json, origin: 'https://evil.example' };
  const params = { params: Promise.resolve({ id: 'm1' }) };

  it('refuse requests from other sites without calling the API', async () => {
    const media = await import('./api/media/route');
    const complete = await import('./api/media/[id]/complete/route');
    const venues = await import('./api/venues/search/route');
    const responses = [
      await media.POST(post('/api/media', evil, '{}')),
      await complete.POST(post('/api/media/m1/complete', evil), params),
      await venues.POST(post('/api/venues/search', evil, '{"placeId":"p"}')),
    ];
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403]);
    expect(calls).toHaveLength(0);
  });

  it('refuse bodies that are not JSON objects', async () => {
    const media = await import('./api/media/route');
    const venues = await import('./api/venues/search/route');
    const text = { origin: APP, 'content-type': 'text/plain' };
    const responses = [
      await media.POST(post('/api/media', text, '{}')),
      await media.POST(post('/api/media', { ...json, origin: APP }, 'not json')),
      await venues.POST(post('/api/venues/search', { ...json, origin: APP }, '{}')),
    ];
    expect(responses.map((r) => r.status)).toEqual([400, 400, 400]);
    expect(calls).toHaveLength(0);
  });

  it('forward our own requests', async () => {
    respond = () => Response.json({ mediaId: 'm1', uploadUrl: 'https://upload.example' });
    const media = await import('./api/media/route');
    const response = await media.POST(post('/api/media', { ...json, origin: APP }, '{}'));
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe('https://api.outpost.example/v1/media');
  });
});

describe('venue answer form post (ADR 0049)', () => {
  const TOKEN = 'A'.repeat(40) + 'b_-';
  const params = (token = TOKEN) => ({ params: Promise.resolve({ token }) });
  const sent: { url: string; auth: string | null; cookie: string | null; body: string }[] = [];
  let reply: () => Response;

  beforeEach(() => {
    sent.length = 0;
    reply = () => Response.json({ state: 'accepted' });
    // Records the headers of each API call, to prove no session goes with it.
    vi.stubGlobal('fetch', async (input: Request | string) => {
      const req = input instanceof Request ? input : new Request(String(input));
      sent.push({
        url: req.url,
        auth: req.headers.get('authorization'),
        cookie: req.headers.get('cookie'),
        body: await req.text(),
      });
      return reply();
    });
  });

  const submit = async (
    fields: Record<string, string>,
    headers: Record<string, string> = {},
    token = TOKEN,
  ) => {
    const route = await import('./venue/answer/[token]/submit/route');
    const body = new URLSearchParams(fields).toString();
    return route.POST(
      post(
        `/venue/answer/${token}/submit`,
        {
          origin: APP,
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body,
      ),
      params(token),
    );
  };

  it('answers as the link, never as whoever is signed in, then 303s back to the page', async () => {
    jar.values.set('outpost_id', 'signed-in');
    const res = await submit(
      { op: 'answer', answer: 'yes', note: 'Back room is free' },
      { cookie: '__Host-outpost_id=abc; __Host-outpost_refresh=def' },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${APP}/venue/answer/${TOKEN}?done=answered`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://api.outpost.example/v1/venue-links/answer',
      auth: null,
      cookie: null,
    });
    expect(JSON.parse(sent[0]!.body)).toEqual({
      token: TOKEN,
      answer: 'yes',
      note: 'Back room is free',
    });
  });

  it('refuses another site without calling the API', async () => {
    const res = await submit({ op: 'answer', answer: 'yes' }, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('sends a wrong-shaped link to the plain not-valid page without calling the API', async () => {
    const res = await submit({ op: 'answer', answer: 'yes' }, {}, 'short');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${APP}/venue/answer/not-valid`);
    expect(sent).toHaveLength(0);
  });

  it('carries only known error codes back', async () => {
    reply = () => Response.json({ code: 'request_changed' }, { status: 409 });
    expect((await submit({ op: 'answer', answer: 'no' })).headers.get('location')).toContain(
      '?e=request_changed',
    );
    reply = () => Response.json({ code: 'something_internal' }, { status: 409 });
    expect((await submit({ op: 'answer', answer: 'no' })).headers.get('location')).toContain(
      '?e=generic',
    );
    reply = () => Response.json({ code: 'throttled' }, { status: 429 });
    expect((await submit({ op: 'withdraw' })).headers.get('location')).toContain('?e=slow_down');
    reply = () => Response.json({ code: 'link_not_valid' }, { status: 404 });
    expect((await submit({ op: 'flag', kind: 'not_us' })).headers.get('location')).toBe(
      `${APP}/venue/answer/${TOKEN}`,
    );
  });

  it('checks the note before sending it', async () => {
    const res = await submit({ op: 'answer', answer: 'no', note: 'see www.example.com' });
    expect(res.headers.get('location')).toContain('?e=note_has_link');
    expect(sent).toHaveLength(0);
  });

  it('confirms a flag by its kind', async () => {
    const res = await submit({ op: 'flag', kind: 'stop_emails' });
    expect(res.headers.get('location')).toContain('?done=stop_emails');
    expect(JSON.parse(sent[0]!.body)).toEqual({ token: TOKEN, kind: 'stop_emails' });
  });
});

describe('calendar download', () => {
  async function download(slug: string) {
    const { GET } = await import('./(app)/e/[slug]/calendar.ics/route');
    return GET(new NextRequest(`${APP}/e/x/calendar.ics`), {
      params: Promise.resolve({ slug }),
    });
  }

  it('names the file after the event', async () => {
    respond = () => new Response('BEGIN:VCALENDAR');
    const response = await download('pancakes-k3m9qa');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="pancakes-k3m9qa.ics"',
    );
  });

  it('refuses anything that is not a slug', async () => {
    const response = await download('x"; filename="evil.exe');
    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe('assetlinks.json', () => {
  const KEY = Array.from({ length: 32 }, (_, i) => (i + 160).toString(16)).join(':');
  afterEach(() => {
    delete process.env.ANDROID_PACKAGE;
    delete process.env.ANDROID_CERT_SHA256;
  });

  async function fetchFile(pkg?: string, keys?: string) {
    if (pkg) process.env.ANDROID_PACKAGE = pkg;
    if (keys) process.env.ANDROID_CERT_SHA256 = keys;
    const { GET } = await import('./.well-known/assetlinks.json/route');
    return GET();
  }

  it('is not served until the package and every fingerprint are set and well formed', async () => {
    expect((await fetchFile()).status).toBe(404);
    expect((await fetchFile('app.outpost.mobile')).status).toBe(404);
    expect((await fetchFile('app.outpost.mobile', `${KEY},not-a-key`)).status).toBe(404);
    expect((await fetchFile('not a package', KEY)).status).toBe(404);
  });

  it('names the app with both signing keys', async () => {
    const response = await fetchFile('app.outpost.mobile', `${KEY}, ${KEY.toUpperCase()}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await response.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'app.outpost.mobile',
          sha256_cert_fingerprints: [KEY.toUpperCase(), KEY.toUpperCase()],
        },
      },
    ]);
  });
});

// Mobile review MOB-12: universal links open the app for event pages only.
describe('apple-app-site-association', () => {
  afterEach(() => {
    delete process.env.APPLE_TEAM_ID;
    delete process.env.IOS_BUNDLE_ID;
  });

  async function fetchFile() {
    const { GET } = await import('./.well-known/apple-app-site-association/route');
    return GET();
  }

  it('is not served until the team ID and bundle ID are set and well formed', async () => {
    expect((await fetchFile()).status).toBe(404);
    process.env.APPLE_TEAM_ID = 'ABCDE12345';
    expect((await fetchFile()).status).toBe(404);
    process.env.IOS_BUNDLE_ID = 'app.outpost.mobile';
    process.env.APPLE_TEAM_ID = 'not-a-team';
    expect((await fetchFile()).status).toBe(404);
  });

  it('claims event pages and their manage screen only', async () => {
    process.env.APPLE_TEAM_ID = 'ABCDE12345';
    process.env.IOS_BUNDLE_ID = 'app.outpost.mobile';
    const response = await fetchFile();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({
      applinks: {
        apps: [],
        details: [
          {
            appIDs: ['ABCDE12345.app.outpost.mobile'],
            appID: 'ABCDE12345.app.outpost.mobile',
            paths: ['/e/*/manage', 'NOT /e/*/*', '/e/*'],
            components: [{ '/': '/e/*/manage' }, { '/': '/e/*/*', exclude: true }, { '/': '/e/*' }],
          },
        ],
      },
    });
  });

  it('opens the app for no path it has no screen for', async () => {
    process.env.APPLE_TEAM_ID = 'ABCDE12345';
    process.env.IOS_BUNDLE_ID = 'app.outpost.mobile';
    const { components } = (await (await fetchFile()).json()).applinks.details[0] as {
      components: { '/': string; exclude?: boolean }[];
    };
    // Apple's matching as documented: first match wins, `*` matches any characters.
    const opensApp = (path: string) => {
      const rule = components.find((c) =>
        new RegExp(`^${c['/'].replace(/[.]/g, '\\.').replace(/\*/g, '.*')}$`).test(path),
      );
      return !!rule && !rule.exclude;
    };
    expect(opensApp('/e/pancakes-k3m9qa')).toBe(true);
    expect(opensApp('/e/pancakes-k3m9qa/manage')).toBe(true);
    for (const path of [
      '/e/pancakes-k3m9qa/edit',
      '/e/pancakes-k3m9qa/calendar.ics',
      '/e/pancakes-k3m9qa/opengraph-image',
      '/auth/callback',
      '/explore',
      '/',
    ])
      expect(opensApp(path)).toBe(false);
  });
});
