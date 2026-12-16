// The visitor's address behind the web server (B091, ADR 0058), through the
// real AppModule: the secret is read from the environment at start-up, the
// load balancer is one trusted hop, and the per-address limit is the age
// waitlist's 5 a minute. Fails without the fix: both visitors share the web
// server's bucket.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

const SECRET = 'e2e-visitor-secret-that-is-at-least-32-chars';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.TRUST_PROXY_HOPS = '1';
// With a trailing newline, as a pasted value might have: trimmed on load.
process.env.VISITOR_ADDRESS_SECRET = `${SECRET}\n`;

const { AppModule } = await import('../src/app.module.js');
const { VISITOR_HEADER, visitorSignature, configureClientAddress } =
  await import('../src/common/client-address.js');

const PATH = '/v1/onboarding/age-waitlist';

describe('visitor address behind the web server (e2e, B091)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.VISITOR_ADDRESS_SECRET;
    configureClientAddress({ secret: undefined, environment: '' });
  });

  const signed = (visitor: string, secret = SECRET) => {
    const timestamp = Math.floor(Date.now() / 1000);
    const sig = visitorSignature(secret, {
      environment: 'local',
      method: 'POST',
      path: PATH,
      address: visitor,
      timestamp,
    });
    return `v1;${visitor};${timestamp};${sig}`;
  };
  const join = (source: string, visitorHeader?: string) => {
    const r = request(server()).post(PATH).set('x-forwarded-for', source);
    if (visitorHeader) r.set(VISITOR_HEADER, visitorHeader);
    return r.send({ email: `${randomUUID()}@example.com`, consent: true });
  };

  it('gives two visitors behind one web server address their own limits', async () => {
    const web = '192.0.2.80';
    for (let i = 0; i < 5; i++) expect((await join(web, signed('203.0.113.81'))).status).toBe(204);
    expect((await join(web, signed('203.0.113.81'))).status).toBe(429);
    expect((await join(web, signed('203.0.113.82'))).status).toBe(204);
  });

  it('counts a forged header against the source address and never refuses for it', async () => {
    const source = '192.0.2.90';
    // Unsigned, wrong secret, signed for another route: each one still answered.
    expect((await join(source, '203.0.113.91')).status).toBe(204);
    expect((await join(source, signed('203.0.113.92', 'x'.repeat(40)))).status).toBe(204);
    expect((await join(source, signed('203.0.113.93').replace('.93', '.94'))).status).toBe(204);
    expect((await join(source)).status).toBe(204);
    expect((await join(source, signed('203.0.113.95', 'y'.repeat(40)))).status).toBe(204);
    // All five counted against the source: the sixth is over the limit.
    expect((await join(source, '203.0.113.96')).status).toBe(429);
    // A direct caller (the browser or the app) is counted on its own address.
    expect((await join('192.0.2.91')).status).toBe(204);
  });
});
