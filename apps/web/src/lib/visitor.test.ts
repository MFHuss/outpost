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
        method: 'get',
        path: '/v1/events/by-slug/stampede-pancakes?invite=x',
        address: '203.0.113.7',
        timestamp: 1_797_422_400,
      }),
    ).toBe('4C32bX9_wzavRCW6lvJOu-HgpUX-WjAD9TI5oFGT__c');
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

  it('signs the method, the path with its query, the address and the time', () => {
    const value = visitorHeaderValue(SECRET, '203.0.113.7', at, NOW)!;
    const [version, address, stamp, sig] = value.split(';');
    expect([version, address, stamp]).toEqual(['v1', '203.0.113.7', String(NOW / 1000)]);
    expect(sig).toBe(
      visitorSignature(SECRET, {
        method: 'GET',
        path: '/v1/events?near=calgary',
        address: '203.0.113.7',
        timestamp: NOW / 1000,
      }),
    );
    expect(value).not.toContain(SECRET);
  });

  it('is nothing without a secret or an address', () => {
    expect(visitorHeaderValue(undefined, '203.0.113.7', at, NOW)).toBeUndefined();
    expect(visitorHeaderValue(SECRET, undefined, at, NOW)).toBeUndefined();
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
});
