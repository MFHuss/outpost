// Trust and safety fixes from the 2026-12 bug hunt, end to end. Each test names
// its finding and fails without the fix.
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.EMAIL_FROM = '';
process.env.MEDIA_MODERATION = 'none';
process.env.TRUST_PROXY_HOPS = '1';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { Housekeeping } = await import('../src/worker/housekeeping.js');
const { MEDIA_STORAGE } = await import('../src/media/storage.js');
const { subHash } = await import('../src/identity/removed-identity.js');

const DAY = 86_400_000;
type Auth = Record<string, string>;
type Person = { auth: Auth; username: string; id: string; email: string };

/** Records what the worker asks of the bucket, instead of talking to S3. */
class FakeStorage {
  deleted: string[] = [];
  discarded: string[] = [];
  async deletePublic(id: string) {
    this.deleted.push(id);
  }
  async discardUpload(id: string) {
    this.discarded.push(id);
  }
  async putPublic() {}
  async readUpload() {
    return null;
  }
  async uploadedSize() {
    return null;
  }
  async presignUpload() {
    return 'http://example.invalid/upload';
  }
}

describe('Trust fixes (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagId: string;
  const storage = new FakeStorage();
  const server = () => app.getHttpServer();

  async function relay() {
    const r = worker.get(OutboxRelay);
    for (let i = 0; i < 20 && (await r.relayBatch()) > 0; i++);
  }

  let signIns = 0;
  async function token(email: string) {
    // Each sign-in from its own address, clear of the per-IP limit on the route.
    signIns += 1;
    const ip = `198.51.${100 + Math.floor(signIns / 250)}.${signIns % 250}`;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', ip)
      .send({ email })
      .expect(200);
    return { authorization: `Bearer ${body.idToken}` };
  }

  async function person(name: string, email = `${randomUUID()}@example.com`): Promise<Person> {
    const auth = await token(email);
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1990-03-03' })
      .expect(200);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username })
      .expect(200);
    const me = await request(server()).get('/v1/me').set(auth);
    return { auth, username, id: me.body.id as string, email };
  }

  async function moderator(name: string) {
    const p = await person(name);
    await prisma.userRole.create({ data: { userId: p.id, role: 'moderator' } });
    return p;
  }

  async function event(host: Auth, overrides: Record<string, unknown> = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host)
      .send({
        title: `Trust check ${randomUUID().slice(0, 8)}`,
        description: 'Board games at the hall in Bridgeland.',
        venueId,
        startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
        durationMinutes: 120,
        minSpots: 1,
        maxSpots: 20,
        visibility: 'open',
        locationReveal: 'public',
        tagIds: [tagId],
        repeat: 'none',
        ...overrides,
      })
      .expect(201);
    const { body } = await request(server())
      .post(`/v1/events/${draft.id}/publish`)
      .set(host)
      .expect(200);
    return body as { id: string; slug: string; title: string };
  }

  async function report(reporter: Person, targetType: string, targetId: string) {
    const { body } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType, targetId, reason: 'hate' })
      .expect(201);
    return body.id as string;
  }

  function act(mod: Person, reportId: string, action: string) {
    return request(server())
      .post(`/v1/admin/reports/${reportId}/actions`)
      .set(mod.auth)
      .send({ action, reason: 'Checked against the guidelines.' });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(storage)
      .compile();
    await worker.init();
    prisma = app.get(PrismaService);
    const { body: tags } = await request(server()).get('/v1/tags').expect(200);
    tagId = (tags as { slug: string; id: string }[]).find((t) => t.slug === 'board-games')!.id;
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Trust Test Hall', '4 Test Rd NE', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.06, 51.05), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  // B009 -------------------------------------------------------------------------

  it('B009: a token from before an account was deleted does not bring it back', async () => {
    const leaver = await person('Token Leaver');
    const sub = (await prisma.user.findUniqueOrThrow({ where: { id: leaver.id } })).cognitoSub;
    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);

    await request(server()).get('/v1/me').set(leaver.auth).expect(401, { code: 'account_deleted' });
    expect(await prisma.user.count({ where: { cognitoSub: sub } })).toBe(0);
    expect(await prisma.user.count({ where: { email: leaver.email } })).toBe(0);
    // Only a hash of the subject is kept.
    const marker = await prisma.removedIdentity.findUniqueOrThrow({
      where: { subHash: subHash(sub) },
    });
    expect(marker.subHash).not.toContain(sub);

    // Signing in again later starts a new account with the same email.
    await new Promise((r) => setTimeout(r, 1100));
    const again = await token(leaver.email);
    await request(server()).get('/v1/me').set(again).expect(200);
    expect(await prisma.user.count({ where: { email: leaver.email } })).toBe(1);
  });

  it('B009: a token from before an under-18 refusal does not bring the account back', async () => {
    const email = `${randomUUID()}@example.com`;
    const auth = await token(email);
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '2012-03-14' })
      .expect(200, { status: 'not_yet' });
    await request(server()).get('/v1/me').set(auth).expect(401, { code: 'account_deleted' });
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it('B009: housekeeping forgets a removed sign-in once its tokens have expired', async () => {
    const old = subHash(`gone-${randomUUID()}`);
    const recent = subHash(`gone-${randomUUID()}`);
    await prisma.removedIdentity.createMany({
      data: [
        { subHash: old, removedAt: new Date(Date.now() - 16 * DAY) },
        { subHash: recent, removedAt: new Date(Date.now() - 14 * DAY) },
      ],
    });
    await worker.get(Housekeeping).run();
    expect(await prisma.removedIdentity.count({ where: { subHash: old } })).toBe(0);
    expect(await prisma.removedIdentity.count({ where: { subHash: recent } })).toBe(1);
  });
});
