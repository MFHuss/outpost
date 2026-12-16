import { Controller, Get, Module, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { Logger, LoggerModule } from 'nestjs-pino';
import { Writable } from 'node:stream';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { Public } from '../auth/decorators.js';
import { RefusedTokenLimiter, throttleTracker, UserThrottlerGuard } from '../auth/throttle.js';
import { TOKEN_VERIFIER } from '../auth/token-verifier.js';
import { loadEnv } from '../config/env.js';
import { IdentityService } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  addressKey,
  clientAddress,
  configureClientAddress,
  normalizeAddress,
  verifiedVisitor,
  VISITOR_HEADER,
  visitorSignature,
} from './client-address.js';
import { pinoHttpOptions, SecurityEventsModule } from './logging.js';

const SECRET = 'test-visitor-secret-that-is-at-least-32-chars';
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const NOW_S = NOW / 1000;

/** What apps/web/src/lib/visitor.ts sends. */
function header(
  address: string,
  { method = 'GET', path = '/v1/events', timestamp = NOW_S, secret = SECRET } = {},
) {
  const sig = visitorSignature(secret, { method, path, address, timestamp });
  return `v1;${address};${timestamp};${sig}`;
}

const at = { method: 'GET', path: '/v1/events' };

describe('visitorSignature (ADR 0058)', () => {
  // The same vector is in apps/web/src/lib/visitor.test.ts, so the two sides
  // cannot drift apart without a test failing.
  it('matches the shared test vector', () => {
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

describe('verifiedVisitor (ADR 0058)', () => {
  it('accepts a normal visitor', () => {
    expect(verifiedVisitor(header('203.0.113.7'), at, SECRET, NOW)).toBe('203.0.113.7');
    expect(verifiedVisitor(header('2001:db8::7'), at, SECRET, NOW)).toBe('2001:db8::7');
  });

  it('ignores an address with no HMAC (a visitor forging the header)', () => {
    expect(verifiedVisitor('203.0.113.7', at, SECRET, NOW)).toBeUndefined();
    expect(verifiedVisitor(`v1;203.0.113.7;${NOW_S};`, at, SECRET, NOW)).toBeUndefined();
  });

  it('ignores a wrong HMAC: another secret, another address, another request', () => {
    const other = 'another-secret-that-is-at-least-32-chars!!';
    expect(verifiedVisitor(header('203.0.113.7', { secret: other }), at, SECRET, NOW)).toBe(
      undefined,
    );
    // Signed for one address, sent with another.
    const swapped = header('203.0.113.7').replace('203.0.113.7', '198.51.100.9');
    expect(verifiedVisitor(swapped, at, SECRET, NOW)).toBeUndefined();
    // Replayed on another route or with another method.
    const h = header('203.0.113.7');
    expect(verifiedVisitor(h, { method: 'GET', path: '/v1/me' }, SECRET, NOW)).toBeUndefined();
    expect(verifiedVisitor(h, { method: 'POST', path: '/v1/events' }, SECRET, NOW)).toBe(
      undefined,
    );
    // Signature of the right length but one character off.
    const sig = h.split(';')[3]!;
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    expect(verifiedVisitor(h.replace(sig, flipped), at, SECRET, NOW)).toBeUndefined();
  });

  it('ignores an old or future timestamp beyond five minutes, allows clock skew within', () => {
    expect(verifiedVisitor(header('203.0.113.7', { timestamp: NOW_S - 301 }), at, SECRET, NOW)).toBe(
      undefined,
    );
    expect(verifiedVisitor(header('203.0.113.7', { timestamp: NOW_S + 301 }), at, SECRET, NOW)).toBe(
      undefined,
    );
    expect(verifiedVisitor(header('203.0.113.7', { timestamp: NOW_S - 299 }), at, SECRET, NOW)).toBe(
      '203.0.113.7',
    );
    expect(verifiedVisitor(header('203.0.113.7', { timestamp: NOW_S + 60 }), at, SECRET, NOW)).toBe(
      '203.0.113.7',
    );
  });

  it.each([
    'not-an-ip',
    '203.0.113.7:443',
    '203.0.113.7, 198.51.100.9',
    'fe80::1%eth0',
    '999.0.0.1',
    '',
  ])('ignores a signed value that is not a plain IP address: %j', (address) => {
    expect(verifiedVisitor(header(address), at, SECRET, NOW)).toBeUndefined();
  });

  it('ignores the header entirely when no secret is set here', () => {
    expect(verifiedVisitor(header('203.0.113.7'), at, undefined, NOW)).toBeUndefined();
    expect(verifiedVisitor(header('203.0.113.7'), at, '', NOW)).toBeUndefined();
  });

  it('ignores a repeated header, an unknown version and oversized input', () => {
    const h = header('203.0.113.7');
    expect(verifiedVisitor([h, h], at, SECRET, NOW)).toBeUndefined();
    expect(verifiedVisitor(`${h}, ${h}`, at, SECRET, NOW)).toBeUndefined();
    expect(verifiedVisitor(h.replace(/^v1/, 'v2'), at, SECRET, NOW)).toBeUndefined();
    expect(verifiedVisitor(`${h}${'x'.repeat(300)}`, at, SECRET, NOW)).toBeUndefined();
  });
});

describe('VISITOR_ADDRESS_SECRET setting', () => {
  const local = {
    APP_ENV: 'local',
    AUTH_MODE: 'local',
    LOCAL_AUTH_SECRET: 'x'.repeat(32),
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  };

  it('is optional, and empty means unset (an empty secret never stops the API)', () => {
    expect(loadEnv(local).VISITOR_ADDRESS_SECRET).toBeUndefined();
    expect(loadEnv({ ...local, VISITOR_ADDRESS_SECRET: '' }).VISITOR_ADDRESS_SECRET).toBe(
      undefined,
    );
    expect(loadEnv({ ...local, VISITOR_ADDRESS_SECRET: SECRET }).VISITOR_ADDRESS_SECRET).toBe(
      SECRET,
    );
  });

  it('refuses a secret shorter than 32 characters', () => {
    expect(() => loadEnv({ ...local, VISITOR_ADDRESS_SECRET: 'short' })).toThrow(
      /VISITOR_ADDRESS_SECRET must be at least 32 characters/,
    );
  });
});

describe('addresses and rate-limit keys', () => {
  it('counts IPv6 per /64 and IPv4 per address', () => {
    expect(addressKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:db8:1:2:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:DB8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(addressKey('::1')).toBe('0:0:0:0::/64');
    expect(addressKey('203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey(undefined)).toBe('unknown');
  });

  it('treats an IPv4-mapped IPv6 address as IPv4', () => {
    expect(normalizeAddress('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('::FFFF:cb00:7107')).toBe('203.0.113.7');
    expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('64:ff9b::203.0.113.7')).toBe('64:ff9b::203.0.113.7');
  });
});

describe('clientAddress', () => {
  afterEach(() => configureClientAddress(undefined));

  const req = (h?: string, ip = '192.0.2.10') => ({
    ip,
    method: 'GET',
    originalUrl: '/v1/events',
    headers: h ? { [VISITOR_HEADER]: h } : {},
  });

  it('uses the source address when no secret is configured', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(clientAddress(req(header('203.0.113.7', { timestamp: now })))).toEqual({
      address: '192.0.2.10',
      viaWebServer: false,
    });
  });

  it('uses the signed visitor address once a secret is configured', () => {
    configureClientAddress(SECRET);
    const now = Math.floor(Date.now() / 1000);
    expect(clientAddress(req(header('203.0.113.7', { timestamp: now })))).toEqual({
      address: '203.0.113.7',
      viaWebServer: true,
    });
    expect(throttleTracker(req(header('203.0.113.7', { timestamp: now })))).toBe('ip:203.0.113.7');
    // A caller without the header (the browser, the mobile app) keeps its own address.
    expect(throttleTracker(req())).toBe('ip:192.0.2.10');
  });

  it('works out the answer once per request', () => {
    configureClientAddress(SECRET);
    const r = req();
    expect(clientAddress(r)).toBe(clientAddress(r));
  });
});

// ---------------------------------------------------------------------------
// Over HTTP, the way the API is wired: trust proxy 1 (the load balancer), the
// throttle, the refused-token limiter and the request log.
// ---------------------------------------------------------------------------

@Controller()
class VisitorProbeController {
  @Get('events')
  @Public()
  events() {
    return { ok: true };
  }

  @Get('me')
  me() {
    return { ok: true };
  }
}

describe('visitor address over HTTP (B091)', () => {
  let app: INestApplication;
  const written: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, done) {
      written.push(...chunk.toString().split('\n').filter(Boolean));
      done();
    },
  });
  const lines = () => written.map((l) => JSON.parse(l) as Record<string, unknown>);
  /** The web server's egress address, as the load balancer reports it. */
  const WEB_SERVER = '192.0.2.50';
  const now = () => Math.floor(Date.now() / 1000);
  const viaWeb = (visitor: string, path = '/events') =>
    request(app.getHttpServer())
      .get(path)
      .set('x-forwarded-for', WEB_SERVER)
      .set(VISITOR_HEADER, header(visitor, { path, timestamp: now() }));

  beforeAll(async () => {
    configureClientAddress(SECRET);
    @Module({
      imports: [
        LoggerModule.forRoot({ pinoHttp: [pinoHttpOptions({ LOG_LEVEL: 'info' }, false), sink] }),
        SecurityEventsModule,
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 3 }]),
      ],
      controllers: [VisitorProbeController],
      providers: [
        RefusedTokenLimiter,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: UserThrottlerGuard },
        { provide: TOKEN_VERIFIER, useValue: { verify: () => Promise.reject(new Error('bad')) } },
        { provide: IdentityService, useValue: {} },
        { provide: PrismaService, useValue: {} },
      ],
    })
    class TestModule {}
    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    app.useLogger(app.get(Logger));
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set(
      'trust proxy',
      1,
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    configureClientAddress(undefined);
  });

  beforeEach(() => {
    written.length = 0;
  });

  it('gives two visitors behind one web server their own limits', async () => {
    for (let i = 0; i < 3; i++) expect((await viaWeb('203.0.113.1')).status).toBe(200);
    expect((await viaWeb('203.0.113.1')).status).toBe(429);
    expect((await viaWeb('203.0.113.2')).status).toBe(200);
  });

  it('counts a forged or unsigned header against the source address, and never refuses for it', async () => {
    const from = (source: string, value?: string) => {
      const r = request(app.getHttpServer()).get('/events').set('x-forwarded-for', source);
      return value === undefined ? r : r.set(VISITOR_HEADER, value);
    };
    const source = '198.51.100.77';
    expect((await from(source, '203.0.113.99')).status).toBe(200);
    expect((await from(source, `v1;203.0.113.98;${now()};${'A'.repeat(43)}`)).status).toBe(200);
    expect((await from(source, header('203.0.113.97', { timestamp: now() - 3600 }))).status).toBe(
      200,
    );
    // Three requests, each claiming a different visitor, all counted against the source.
    expect((await from(source, header('203.0.113.96', { secret: 'x'.repeat(40) }))).status).toBe(
      429,
    );
    // A direct caller (browser or app) with no header is counted on its own address.
    expect((await from('198.51.100.78')).status).toBe(200);
  });

  it('counts refused tokens per visitor, not per web server', async () => {
    const bad = (visitor: string) => viaWeb(visitor, '/me').set('authorization', 'Bearer nope');
    let status = 0;
    for (let i = 0; i < 31; i++) status = (await bad('203.0.113.30')).status;
    expect(status).toBe(429);
    expect((await bad('203.0.113.31')).status).toBe(401);
  });

  it('logs the visitor as clientIp and never the header itself', async () => {
    await viaWeb('203.0.113.40').expect(200);
    const line = lines().find((l) => l.req);
    expect(line).toMatchObject({ clientIp: '203.0.113.40', clientIpVia: 'web' });
    const text = written.join('\n');
    expect(text).not.toMatch(/v1;203\.0\.113\.40;/);
    expect(text).toContain('[redacted]');
  });

  it('logs the source address for a direct call, with no clientIpVia', async () => {
    await request(app.getHttpServer()).get('/events').set('x-forwarded-for', '198.51.100.41');
    const line = lines().find((l) => l.req);
    expect(line?.clientIp).toBe('198.51.100.41');
    expect(line).not.toHaveProperty('clientIpVia');
  });
});
