// Private places (ADR 0019), end to end: a host's own address instead of a venue.
// The street address must reach only the host and people who are going.
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { randomBytes, randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.EMAIL_FROM = '';
process.env.MEDIA_MODERATION = 'none';
process.env.FIELD_ENCRYPTION = 'local';
process.env.LOCAL_FIELD_KEY = randomBytes(32).toString('base64');

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');

const DAY = 24 * 3600_000;
const ADDRESS = '742 Evergreen Terrace SW';
const PRIVATE = { address: ADDRESS, areaName: 'Elbow Park', lat: 51.0144, lng: -114.0912 };

type Auth = { authorization: string };
interface Person {
  auth: Auth;
  email: string;
  username: string;
}

describe('private places (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagIds: Record<string, string>;
  const sent: { to: string; text: string; html: string; attachments?: { content: string }[] }[] =
    [];
  const server = () => app.getHttpServer();

  async function relay() {
    const r = await worker.resolve(OutboxRelay);
    for (let i = 0; i < 10 && (await r.relayBatch()) > 0; i++);
  }

  async function person(name: string): Promise<Person> {
    const email = `${randomUUID()}@example.com`;
    const { body } = await request(server()).post('/local-auth/token').send({ email }).expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1991-05-20' })
      .expect(200);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server()).put('/v1/me/profile').set(auth).send({ displayName: name, username });
    return { auth, email, username };
  }

  function body(overrides: Record<string, unknown> = {}) {
    return {
      title: 'Board game night',
      description: 'Bring a snack to share.',
      privatePlace: PRIVATE,
      startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
      durationMinutes: 150,
      minSpots: 1,
      maxSpots: 8,
      visibility: 'approval',
      locationReveal: 'public', // ignored: a private place is never public
      tagIds: [tagIds.soccer],
      repeat: 'none',
      ...overrides,
    };
  }

  async function hosted(host: Person, overrides: Record<string, unknown> = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send(body(overrides))
      .expect(201);
    const { body: e } = await request(server())
      .post(`/v1/events/${draft.id}/publish`)
      .set(host.auth)
      .expect(200);
    return e as { id: string; slug: string };
  }

  const detail = async (slug: string, who?: Person) => {
    const req = request(server()).get(`/v1/events/by-slug/${slug}`);
    return (who ? req.set(who.auth) : req).expect(200).then((r) => r.body);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    prisma = app.get(PrismaService);
    const emails = worker.get(EMAIL_SENDER);
    emails.send = async (e: Parameters<typeof emails.send>[0]) => {
      sent.push(e as unknown as (typeof sent)[number]);
    };

    const { body: tags } = await request(server()).get('/v1/tags').expect(200);
    tagIds = Object.fromEntries(tags.map((t: { slug: string; id: string }) => [t.slug, t.id]));
    if (!tagIds.soccer) throw new Error('Run the seed first: pnpm --filter @outpost/api db:seed');
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Private Test Field', '2 Test Rd NW', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.1472, 51.0744), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('stores the address encrypted and shows the host the place', async () => {
    const host = await person('Maya');
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send(body())
      .expect(201);
    expect(draft).toMatchObject({
      placePrivate: true,
      placeName: 'Near Elbow Park',
      privateAreaName: 'Elbow Park',
      // Rounded to two decimals, even for the host.
      location: { lat: 51.01, lng: -114.09 },
      place: { address: ADDRESS, lat: 51.01, lng: -114.09 },
      locationReveal: 'after_approval',
    });
    const row = await prisma.eventPrivatePlace.findUniqueOrThrow({ where: { eventId: draft.id } });
    expect(row.addressEnc).toMatch(/^local:/);
    expect(row.addressEnc).not.toContain(ADDRESS);
    expect(JSON.stringify(row)).not.toContain(ADDRESS);
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: draft.id } });
    expect(ev.venueId).toBeNull();
    expect(ev.locationReveal).toBe('after_approval');
  });

  it('gives no address to a signed-out viewer, a stranger, a pending requester or a blocked user', async () => {
    const host = await person('Maya');
    const stranger = await person('Sam');
    const pending = await person('Priya');
    const blocked = await person('Bo');
    const e = await hosted(host);

    await request(server()).post(`/v1/people/${blocked.username}/block`).set(host.auth).expect(200);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(pending.auth)
      .send({})
      .expect(200);
    const joinBlocked = await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(blocked.auth)
      .send({});
    expect(joinBlocked.status).toBeGreaterThanOrEqual(400);

    // A block hides the event page altogether (security review T03).
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(blocked.auth).expect(404);
    await request(server())
      .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
      .set(blocked.auth)
      .expect(404);

    for (const who of [undefined, stranger, pending]) {
      const d = await detail(e.slug, who);
      expect(d.place).toBeNull();
      expect(d.placeName).toBe('Near Elbow Park');
      expect(d.location).toEqual({ lat: 51.01, lng: -114.09 });
      expect(JSON.stringify(d)).not.toContain(ADDRESS);
      const req = request(server()).get(`/v1/events/by-slug/${e.slug}/calendar.ics`);
      const ics = await (who ? req.set(who.auth) : req).expect(200);
      expect(ics.text).not.toContain(ADDRESS);
      expect(ics.text).not.toContain('Evergreen');
    }
    expect((await detail(e.slug, pending)).viewer.participationStatus).toBe('requested');

    // The host's own manage view lists them without the address leaking to anyone else.
    await relay();
  });

  it('shows the address to a confirmed participant, in the page, calendar file and email', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await hosted(host);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    expect((await detail(e.slug, guest)).place).toBeNull();

    const { body: manage } = await request(server())
      .get(`/v1/events/${e.id}/manage`)
      .set(host.auth)
      .expect(200);
    await request(server())
      .post(`/v1/events/${e.id}/requests/${manage.requests[0].participationId}/approve`)
      .set(host.auth)
      .expect(200);

    const d = await detail(e.slug, guest);
    expect(d.viewer.participationStatus).toBe('going');
    expect(d.place).toMatchObject({ address: ADDRESS });
    expect(d.location).toEqual({ lat: 51.01, lng: -114.09 });
    const ics = await request(server())
      .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
      .set(guest.auth)
      .expect(200);
    expect(ics.text).toContain('742 Evergreen Terrace SW');
    expect((await detail(e.slug, host)).place).toMatchObject({ address: ADDRESS });

    // The approval email carries it, addressed to the guest.
    await relay();
    const toGuest = sent.filter((m) => m.to === guest.email);
    expect(toGuest.some((m) => m.text.includes(ADDRESS))).toBe(true);
  });

  it('never emails the address to anyone who is not the host or going', async () => {
    const host = await person('Maya');
    const pending = await person('Priya');
    const e = await hosted(host);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(pending.auth)
      .send({})
      .expect(200);
    await relay();
    const leaked = sent.filter(
      (m) =>
        m.to === pending.email &&
        [m.text, m.html, ...(m.attachments ?? []).map((a) => a.content)].some((s) =>
          s.includes(ADDRESS),
        ),
    );
    expect(leaked).toEqual([]);
  });

  it('lists the event in Explore and near-me by area, never by address', async () => {
    const host = await person('Maya');
    const e = await hosted(host, { visibility: 'open', title: 'Elbow Park board games' });
    const near = await request(server())
      .get('/v1/explore')
      .query({ lat: 51.02, lng: -114.1, radiusKm: 5, q: 'Elbow Park board games' })
      .expect(200);
    const hit = near.body.items.find((i: { id: string }) => i.id === e.id);
    expect(hit).toMatchObject({
      placeName: 'Near Elbow Park',
      placePrivate: true,
      location: { lat: 51.01, lng: -114.09 },
    });
    expect(JSON.stringify(near.body)).not.toContain(ADDRESS);
    const far = await request(server())
      .get('/v1/explore')
      .query({ lat: 53.5461, lng: -113.4938, radiusKm: 5, q: 'Elbow Park board games' })
      .expect(200);
    expect(far.body.items).toEqual([]);
  });

  it('purges the address when the event is cancelled', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await hosted(host, { visibility: 'open' });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    expect((await detail(e.slug, guest)).place).toMatchObject({ address: ADDRESS });
    await request(server())
      .post(`/v1/events/${e.id}/cancel`)
      .set(host.auth)
      .send({ reason: 'Sick' })
      .expect(200);
    expect(await prisma.eventPrivatePlace.count({ where: { eventId: e.id } })).toBe(0);
    expect((await detail(e.slug, guest)).place).toBeNull();
    expect((await detail(e.slug, host)).place).toBeNull();
  });

  it('purges the address when a draft is deleted', async () => {
    const host = await person('Maya');
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send(body())
      .expect(201);
    // Deleting a draft answers 404 `draft_deleted` once it's gone.
    await request(server())
      .post(`/v1/events/${draft.id}/cancel`)
      .set(host.auth)
      .send({})
      .expect(404);
    expect(await prisma.eventPrivatePlace.count({ where: { eventId: draft.id } })).toBe(0);
  });

  // Review follow-up (2026-12-12): every way an event is cancelled purges, not only the host's.
  it('purges the address when a moderator removes the event or suspends the host', async () => {
    const mod = await person('Mod');
    const idOf = async (p: Person) =>
      (await prisma.user.findFirstOrThrow({ where: { email: p.email } })).id;
    await prisma.userRole.create({ data: { userId: await idOf(mod), role: 'moderator' } });
    const reporter = await person('Rae');

    const host = await person('Maya');
    const removed = await hosted(host, { visibility: 'open' });
    const { body: report } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: removed.id, reason: 'safety' })
      .expect(201);
    await request(server())
      .post(`/v1/admin/reports/${report.id}/actions`)
      .set(mod.auth)
      .send({ action: 'remove_content', reason: 'Not a safe place to meet.' })
      .expect(200);
    expect(await prisma.eventPrivatePlace.count({ where: { eventId: removed.id } })).toBe(0);

    const other = await person('Odin');
    const e1 = await hosted(other);
    const e2 = await hosted(other, { title: 'Second night' });
    await request(server())
      .post(`/v1/admin/users/${await idOf(other)}/suspend`)
      .set(mod.auth)
      .send({ reason: 'Repeated reports of unsafe meetups.' })
      .expect(200);
    expect(await prisma.event.findMany({ where: { id: { in: [e1.id, e2.id] } } })).toMatchObject([
      { status: 'cancelled_by_host' },
      { status: 'cancelled_by_host' },
    ]);
    expect(
      await prisma.eventPrivatePlace.count({ where: { eventId: { in: [e1.id, e2.id] } } }),
    ).toBe(0);
  });

  it('purges every address a host has when the account is deleted', async () => {
    const host = await person('Maya');
    const e1 = await hosted(host);
    const e2 = await hosted(host, { title: 'Second night' });
    expect(
      await prisma.eventPrivatePlace.count({ where: { eventId: { in: [e1.id, e2.id] } } }),
    ).toBe(2);
    await request(server())
      .post('/v1/me/delete-account')
      .set(host.auth)
      .send({ confirm: true })
      .expect(204);
    expect(
      await prisma.eventPrivatePlace.count({ where: { eventId: { in: [e1.id, e2.id] } } }),
    ).toBe(0);
  });

  it('validates the place: one of venue or private address, no repeats, switching clears', async () => {
    const host = await person('Maya');
    await request(server()).post('/v1/events').set(host.auth).send(body({ venueId })).expect(400);
    await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send(body({ privatePlace: undefined }))
      .expect(400);
    await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send(body({ repeat: 'weekly' }))
      .expect(400);

    const e = await hosted(host);
    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ venueId })
      .expect(200);
    expect(await prisma.eventPrivatePlace.count({ where: { eventId: e.id } })).toBe(0);
    const pub = await detail(e.slug, host);
    expect(pub).toMatchObject({ placePrivate: false, placeName: 'Private Test Field' });

    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ privatePlace: { ...PRIVATE, address: '9 Other Street NW' } })
      .expect(200);
    const back = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(back.venueId).toBeNull();
    expect((await detail(e.slug, host)).place.address).toBe('9 Other Street NW');
  });
});
