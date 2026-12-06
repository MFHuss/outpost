// Runs against a real Postgres (docker compose locally, a service container in CI).
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');

describe('M1 onboarding (e2e)', () => {
  let app: INestApplication;
  let prisma: InstanceType<typeof PrismaService>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  async function signIn(email = `${randomUUID()}@example.com`) {
    const res = await request(app.getHttpServer())
      .post('/local-auth/token')
      .send({ email })
      .expect(200);
    return { token: res.body.idToken as string, email };
  }

  it('rejects requests without a token', async () => {
    await request(app.getHttpServer()).get('/v1/me').expect(401, { code: 'unauthenticated' });
  });

  it('rejects a token signed with another key', async () => {
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad')
      .expect(401, { code: 'invalid_token' });
  });

  it('walks an adult through onboarding', async () => {
    const { token, email } = await signIn();
    const auth = { authorization: `Bearer ${token}` };
    const server = app.getHttpServer();

    const me = await request(server).get('/v1/me').set(auth).expect(200);
    expect(me.body).toMatchObject({ email, status: 'pending_onboarding', profile: null });

    // Only onboarding endpoints are open until the age check passes.
    await request(server)
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: 'Amara', username: 'amara' })
      .expect(403, { code: 'onboarding_required' });

    await request(server)
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1994-07-08' })
      .expect(200, { status: 'active' });

    const username = `u${randomUUID().slice(0, 8)}`;
    await request(server)
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: 'Amara', username: username.toUpperCase() })
      .expect(200);

    const after = await request(server).get('/v1/me').set(auth).expect(200);
    expect(after.body).toMatchObject({ status: 'active', profile: { username } });

    await request(server)
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1994-07-08' })
      .expect(409, { code: 'already_onboarded' });
  });

  it('removes an under-18 account and queues the identity provider deletion', async () => {
    const { token, email } = await signIn();
    const auth = { authorization: `Bearer ${token}` };
    const server = app.getHttpServer();

    const me = await request(server).get('/v1/me').set(auth).expect(200);
    await request(server)
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '2012-03-14' })
      .expect(200, { status: 'not_yet' });

    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    const message = await prisma.outboxMessage.findFirst({
      where: { aggregateId: me.body.id, messageType: 'identity.user_rejected_underage' },
    });
    expect(message?.publishedAt).toBeNull();

    await request(server)
      .post('/v1/onboarding/age-waitlist')
      .send({ email, consent: true })
      .expect(204);
  });

  it('refuses a username someone else has', async () => {
    const server = app.getHttpServer();
    const username = `u${randomUUID().slice(0, 8)}`;
    for (const [i, expected] of [200, 409].entries()) {
      const { token } = await signIn();
      const auth = { authorization: `Bearer ${token}` };
      await request(server).get('/v1/me').set(auth);
      await request(server)
        .post('/v1/onboarding/date-of-birth')
        .set(auth)
        .send({ dateOfBirth: '1990-01-01' });
      await request(server)
        .put('/v1/me/profile')
        .set(auth)
        .send({ displayName: `Person ${i}`, username })
        .expect(expected);
    }
  });
});
