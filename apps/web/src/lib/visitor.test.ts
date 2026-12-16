import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  platformVisitorAddress,
  VISITOR_HEADER,
  visitorHeaderValue,
  visitorSignature,
} from './visitor';

vi.mock('server-only', () => ({}));
const incoming = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers([...incoming]),
}));

const SECRET = 'web-visitor-secret-that-is-at-least-32-chars';

describe('visitorSignature (ADR 0058)', () => {
  // The same vector is in apps/api/src/common/client-address.spec.ts.
  it('matches the API test vector', () => {
    expect(
      visitorSignature('0123456789abcdef0123456789abcdef', {
        environment: 'staging',
        method: 'get',
        path: '/v1/events/by-slug/stampede-pancakes?invite=x',
        address: '203.0.113.7',
        timestamp: 1_797_422_400,
      }),
    ).toBe('HOYW654chNie3Lh9kdfJkOnU-84oq5WrvV1127oVJnM');
  });
});

describe('platformVisitorAddress', () => {
  const h = (entries: Record<string, string>) => new Headers(entries);

  it("reads Vercel's x-real-ip on Vercel", () => {
    expect(platformVisitorAddress(h({ 'x-real-ip': '203.0.113.7' }), '1')).toBe('203.0.113.7');
    expect(platformVisitorAddress(h({ 'x-real-ip': '2001:db8::7' }), '1')).toBe('2001:db8::7');
  });

  it('sends nothing off Vercel, where any header could come from the visitor', () => {
    expect(platformVisitorAddress(h({ 'x-real-ip': '203.0.113.7' }), undefined)).toBeUndefined();
    expect(platformVisitorAddress(h({ 'x-real-ip': '203.0.113.7' }), '0')).toBeUndefined();
  });

  it('never reads X-Forwarded-For', () => {
    expect(platformVisitorAddress(h({ 'x-forwarded-for': '203.0.113.7' }), '1')).toBeUndefined();
  });

  it.each(['', 'not-an-ip', '203.0.113.7, 198.51.100.9', '203.0.113.7:443', 'fe80::1%eth0'])(
    'sends nothing for %j',
    (value) => {
      expect(platformVisitorAddress(h({ 'x-real-ip': value }), '1')).toBeUndefined();
    },
  );
});

describe('visitorHeaderValue', () => {
  const at = { method: 'GET', url: 'https://api.outpost.example/v1/events?near=calgary' };
  const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

  const key = { secret: SECRET, environment: 'prod' };

  it('signs the environment, the method, the path with its query, the address and the time', () => {
    const value = visitorHeaderValue(key, '203.0.113.7', at, NOW)!;
    const [version, address, stamp, sig] = value.split(';');
    expect([version, address, stamp]).toEqual(['v1', '203.0.113.7', String(NOW / 1000)]);
    expect(sig).toBe(
      visitorSignature(SECRET, {
        environment: 'prod',
        method: 'GET',
        path: '/v1/events?near=calgary',
        address: '203.0.113.7',
        timestamp: NOW / 1000,
      }),
    );
    expect(value).not.toContain(SECRET);
  });

  it('is nothing without a secret, an environment or an address', () => {
    expect(visitorHeaderValue({ ...key, secret: undefined }, '203.0.113.7', at, NOW)).toBe(
      undefined,
    );
    expect(visitorHeaderValue({ ...key, environment: undefined }, '203.0.113.7', at, NOW)).toBe(
      undefined,
    );
    expect(visitorHeaderValue(key, undefined, at, NOW)).toBeUndefined();
  });
});

describe('serverApi and visitorHeaders', () => {
  const sent: Request[] = [];

  beforeEach(() => {
    vi.resetModules();
    sent.length = 0;
    incoming.clear();
    vi.stubEnv('API_URL', 'https://api.outpost.example');
    vi.stubEnv('APP_URL', 'https://outpost.example');
    vi.stubEnv('AUTH_MODE', 'cognito');
    vi.stubEnv('COGNITO_DOMAIN', 'https://auth.outpost.example');
    vi.stubEnv('COGNITO_CLIENT_ID', 'c');
    vi.stubEnv('COGNITO_USER_POOL_ID', 'ca-west-1_Pool1');
    vi.stubEnv('VISITOR_ADDRESS_ENV', 'staging');
    vi.stubGlobal('fetch', async (input: Request) => {
      sent.push(input);
      return Response.json([]);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function call() {
    const { serverApi } = await import('./api');
    await (await serverApi()).GET('/v1/me');
    return sent[0]!.headers.get(VISITOR_HEADER);
  }

  it('adds the signed header on Vercel when the secret is set', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', SECRET);
    vi.stubEnv('VERCEL', '1');
    incoming.set('x-real-ip', '203.0.113.7');
    const value = await call();
    expect(value).toMatch(/^v1;203\.0\.113\.7;\d+;[A-Za-z0-9_-]{43}$/);
    expect(sent[0]!.headers.get('x-real-ip')).toBeNull();
  });

  it('sends nothing without the secret: everything works as before', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', '');
    vi.stubEnv('VERCEL', '1');
    incoming.set('x-real-ip', '203.0.113.7');
    expect(await call()).toBeNull();
  });

  it('sends nothing off Vercel, even with the secret and a visitor-supplied x-real-ip', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', SECRET);
    vi.stubEnv('VERCEL', '');
    incoming.set('x-real-ip', '203.0.113.7');
    expect(await call()).toBeNull();
  });

  it('refuses to start with a secret shorter than 32 characters', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', 'short');
    await expect(call()).rejects.toThrow(/VISITOR_ADDRESS_SECRET must be at least 32/);
  });

  it('refuses to start with the secret but no VISITOR_ADDRESS_ENV', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', SECRET);
    vi.stubEnv('VISITOR_ADDRESS_ENV', '');
    await expect(call()).rejects.toThrow(/VISITOR_ADDRESS_ENV/);
  });

  it('trims a pasted newline from the secret and signs for the configured environment', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', `${SECRET}\n`);
    vi.stubEnv('VISITOR_ADDRESS_ENV', 'staging\n');
    vi.stubEnv('VERCEL', '1');
    incoming.set('x-real-ip', '203.0.113.7');
    const [, , stamp, sig] = (await call())!.split(';');
    expect(sig).toBe(
      visitorSignature(SECRET, {
        environment: 'staging',
        method: 'GET',
        path: '/v1/me',
        address: '203.0.113.7',
        timestamp: Number(stamp),
      }),
    );
  });

  it('gives a direct fetch (the calendar file) the same header', async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', SECRET);
    vi.stubEnv('VERCEL', '1');
    incoming.set('x-real-ip', '198.51.100.9');
    const { visitorHeaders } = await import('./api');
    const out = await visitorHeaders({
      method: 'GET',
      url: 'https://api.outpost.example/v1/events/by-slug/x/calendar.ics',
    });
    expect(out[VISITOR_HEADER]).toMatch(/^v1;198\.51\.100\.9;/);
  });

  it("signs the venue answer page's calls too, still with no session or cookie", async () => {
    vi.stubEnv('VISITOR_ADDRESS_SECRET', SECRET);
    vi.stubEnv('VERCEL', '1');
    incoming.set('x-real-ip', '192.0.2.44');
    incoming.set('cookie', 'session=abc');
    const { publicApi } = await import('./public-api');
    await (await publicApi()).POST('/v1/venue-links/view', { body: { token: 'x'.repeat(43) } });
    const request = sent[0]!;
    expect(request.headers.get(VISITOR_HEADER)).toMatch(/^v1;192\.0\.2\.44;\d+;/);
    expect(request.headers.get('authorization')).toBeNull();
    expect(request.headers.get('cookie')).toBeNull();
  });
});
