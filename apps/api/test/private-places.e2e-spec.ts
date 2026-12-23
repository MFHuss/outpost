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

  // ADR 0062: the arrival note may say which house, so it goes where the address goes.
  describe('the arrival note follows the exact place', () => {
    const NOTE = 'Buzz 204, the blue door behind the garage.';
    const TEXTS = {
      hostNote: 'First time? Come anyway.',
      arrivalNote: NOTE,
      dayPlan: '7:00 Doors\n\n 7:30 First game ',
    };
    const get = (path: string, who?: Person) => {
      const req = request(server()).get(path);
      return who ? req.set(who.auth) : req;
    };
    const join = (e: { id: string }, who: Person) =>
      request(server()).post(`/v1/events/${e.id}/participation`).set(who.auth).send({});
    const idOf = async (p: Person) =>
      (await prisma.user.findFirstOrThrow({ where: { email: p.email } })).id;
    const answer = async (e: { id: string }, host: Person, verb: 'approve' | 'decline') => {
      const { body: manage } = await get(`/v1/events/${e.id}/manage`, host).expect(200);
      await request(server())
        .post(`/v1/events/${e.id}/requests/${manage.requests[0].participationId}/${verb}`)
        .set(host.auth)
        .expect(200);
    };
    const moderator = async () => {
      const mod = await person('Mod');
      await prisma.userRole.create({ data: { userId: await idOf(mod), role: 'moderator' } });
      return mod;
    };
    const report = async (e: { id: string }) => {
      const { body: r } = await request(server())
        .post('/v1/reports')
        .set((await person('Rae')).auth)
        .send({ targetType: 'event', targetId: e.id, reason: 'safety' })
        .expect(201);
      return r.id as string;
    };
    const row = (e: { id: string }) =>
      prisma.event.findUniqueOrThrow({
        where: { id: e.id },
        select: { hostNote: true, arrivalNote: true, dayPlan: true },
      });

    it.each([
      ['a private place', false],
      ['a venue shown after approval', true],
    ])('on %s, only the host and people going get it', async (_name, after) => {
      const host = await person('Maya');
      const e = await hosted(host, {
        ...TEXTS,
        ...(after && { privatePlace: undefined, venueId, locationReveal: 'after_approval' }),
      });
      const [stranger, pending, declined, blocked, going, left, suspended] = (await Promise.all(
        ['Sam', 'Priya', 'Dee', 'Bo', 'Gus', 'Lee', 'Sue'].map(person),
      )) as [Person, Person, Person, Person, Person, Person, Person];
      for (const [p, verb] of [
        [declined, 'decline'],
        [going, 'approve'],
        [left, 'approve'],
        [suspended, 'approve'],
      ] as const) {
        await join(e, p).expect(200);
        await answer(e, host, verb);
      }
      expect((await detail(e.slug, left)).arrivalNote).toBe(NOTE);
      await request(server())
        .delete(`/v1/events/${e.id}/participation`)
        .set(left.auth)
        .expect((r) => expect(r.status).toBeLessThan(300));
      await join(e, pending).expect(200);
      await prisma.user.update({
        where: { id: await idOf(suspended) },
        data: { status: 'suspended' },
      });
      await request(server())
        .post(`/v1/people/${blocked.username}/block`)
        .set(host.auth)
        .expect(200);

      const cohost = await person('Cora');
      await prisma.eventCohost.create({ data: { eventId: e.id, userId: await idOf(cohost) } });
      for (const who of [host, cohost, going]) {
        const d = await detail(e.slug, who);
        expect(d.place).not.toBeNull();
        expect(d.arrivalNote).toBe(NOTE);
      }
      // A moderator with no report to look into is a stranger here.
      for (const who of [
        undefined,
        stranger,
        pending,
        declined,
        left,
        suspended,
        await moderator(),
      ]) {
        const d = await detail(e.slug, who);
        expect(d.place).toBeNull();
        expect(d.arrivalNote).toBeNull();
        expect(JSON.stringify(d)).not.toContain(NOTE);
        // The other two are as public as the title.
        expect(d.hostNote).toBe(TEXTS.hostNote);
        expect(d.dayPlan).toEqual(['7:00 Doors', '7:30 First game']);
      }
      await get(`/v1/events/by-slug/${e.slug}`, blocked).expect(404);
    });

    it('on a venue shown to everyone, everyone who can open the page gets it', async () => {
      const e = await hosted(await person('Maya'), {
        ...TEXTS,
        privatePlace: undefined,
        venueId,
      });
      for (const who of [undefined, await person('Sam')]) {
        const d = await detail(e.slug, who);
        expect(d.place).not.toBeNull();
        expect(d.arrivalNote).toBe(NOTE);
      }
    });

    it('is in no list, search, calendar file, notice or email, for anyone', async () => {
      const host = await person('Maya');
      const guest = await person('Gus');
      const title = `Blue door games ${randomUUID().slice(0, 8)}`;
      const e = await hosted(host, { ...TEXTS, title, visibility: 'open' });
      await join(e, guest).expect(200);
      await relay();
      const seen: string[] = [];
      for (const who of [host, guest, undefined]) {
        const paths = [
          `/v1/explore?q=${encodeURIComponent(title)}`,
          '/v1/explore/popular',
          `/v1/events/by-slug/${e.slug}/calendar.ics`,
          ...(who
            ? [
                '/v1/home',
                '/v1/explore/for-you',
                '/v1/me/plans?tab=going',
                '/v1/me/plans?tab=hosting',
              ]
            : []),
        ];
        for (const path of paths) {
          const res = await get(path, who).expect(200);
          expect(res.text).not.toContain('Buzz 204');
          expect(res.text).not.toContain('arrivalNote');
          seen.push(res.text);
        }
      }
      // The cards were really there, with the public note on them.
      expect(
        seen.filter((s) => s.includes(title) && s.includes(TEXTS.hostNote)).length,
      ).toBeGreaterThan(3);
      // Searching for its words must not say which event has them.
      const { body: found } = await get('/v1/explore?q=Buzz%20204').expect(200);
      expect(found.items.map((i: { id: string }) => i.id)).not.toContain(e.id);
      const mail = sent.filter((m) => m.to === guest.email || m.to === host.email);
      expect(mail.length).toBeGreaterThan(0);
      expect(JSON.stringify(mail)).not.toContain('Buzz 204');
      const attached = mail.flatMap((m) => m.attachments ?? []).map((a) => a.content);
      for (const a of attached) {
        expect(a).not.toContain('Buzz 204');
        expect(Buffer.from(a, 'base64').toString('utf8')).not.toContain('Buzz 204');
      }
      const inbox = await prisma.notification.findMany({
        where: { userId: { in: [await idOf(guest), await idOf(host)] } },
      });
      expect(JSON.stringify(inbox)).not.toContain('Buzz 204');
    });

    it('goes when the host cancels, or is suspended; the other two stay', async () => {
      const host = await person('Maya');
      const cancelled = await hosted(host, TEXTS);
      await request(server())
        .post(`/v1/events/${cancelled.id}/cancel`)
        .set(host.auth)
        .send({})
        .expect(200);
      const upcoming = await hosted(host, TEXTS);
      await request(server())
        .post(`/v1/admin/users/${await idOf(host)}/suspend`)
        .set((await moderator()).auth)
        .send({ reason: 'Repeated reports of unsafe meetups.' })
        .expect(200);
      for (const e of [cancelled, upcoming]) {
        expect(await row(e)).toEqual({
          hostNote: TEXTS.hostNote,
          arrivalNote: null,
          dayPlan: '7:00 Doors\n7:30 First game',
        });
      }
    });

    it("goes with the host's account, on past events too, and takes the host note along", async () => {
      const host = await person('Maya');
      const past = await hosted(host, TEXTS);
      await prisma.event.update({
        where: { id: past.id },
        data: {
          status: 'completed',
          startsAt: new Date(Date.now() - 2 * DAY),
          endsAt: new Date(Date.now() - 2 * DAY + 3600_000),
        },
      });
      const upcoming = await hosted(host, TEXTS);
      const other = await hosted(await person('Noor'), TEXTS);
      await request(server())
        .post('/v1/me/delete-account')
        .set(host.auth)
        .send({ confirm: true })
        .expect(204);
      for (const e of [past, upcoming]) {
        expect(await row(e)).toEqual({
          hostNote: null,
          arrivalNote: null,
          dayPlan: '7:00 Doors\n7:30 First game',
        });
      }
      expect((await row(other)).arrivalNote).toBe(NOTE);
    });

    it('staff read it on a reported or removed event, audited; its host no longer can', async () => {
      const host = await person('Maya');
      const mod = await moderator();
      const e = await hosted(host, { ...TEXTS, visibility: 'open' });
      const reads = () =>
        prisma.auditLogEntry.count({
          where: { action: 'admin.event_evidence_read', subjectId: e.id },
        });
      expect((await detail(e.slug, mod)).arrivalNote).toBeNull();
      expect(await reads()).toBe(0);

      const reportId = await report(e);
      const reported = await detail(e.slug, mod);
      expect(reported.arrivalNote).toBe(NOTE);
      expect(reported.place).toBeNull();
      expect(await reads()).toBe(1);
      // A report changes nothing for anyone else.
      expect((await detail(e.slug, await person('Sam'))).arrivalNote).toBeNull();

      await request(server())
        .post(`/v1/admin/reports/${reportId}/actions`)
        .set(mod.auth)
        .send({ action: 'remove_content', reason: 'Not a safe place to meet.' })
        .expect(200);
      expect((await row(e)).arrivalNote).toBe(NOTE);
      expect((await detail(e.slug, mod)).arrivalNote).toBe(NOTE);
      await get(`/v1/events/by-slug/${e.slug}`, host).expect(404);
    });

    it('after a removal is undone, it is back where its place is, and nowhere else', async () => {
      const mod = await moderator();
      const act = async (e: { id: string }, action: string) =>
        request(server())
          .post(`/v1/admin/reports/${await report(e)}/actions`)
          .set(mod.auth)
          .send({ action, reason: 'Looked into it.' })
          .expect(200);
      const host = await person('Maya');
      const guest = await person('Gus');
      const home = await hosted(host, { ...TEXTS, visibility: 'open' });
      const venue = await hosted(host, { ...TEXTS, privatePlace: undefined, venueId });
      await join(home, guest).expect(200);
      expect((await detail(home.slug, guest)).arrivalNote).toBe(NOTE);
      for (const e of [home, venue]) {
        await act(e, 'remove_content');
        await get(`/v1/events/by-slug/${e.slug}`, guest).expect(404);
        await act(e, 'restore');
      }
      // The private address went with the removal, so only the host reads the note.
      expect((await detail(home.slug, host)).arrivalNote).toBe(NOTE);
      for (const who of [guest, undefined]) {
        const d = await detail(home.slug, who);
        expect(d.place).toBeNull();
        expect(d.arrivalNote).toBeNull();
        expect(d.hostNote).toBe(TEXTS.hostNote);
      }
      expect((await detail(venue.slug)).arrivalNote).toBe(NOTE);
    });

    it('a series edit reaches a draft whose place was made public, and publishing keeps it', async () => {
      const host = await person('Maya');
      const { body: draft } = await request(server())
        .post('/v1/events')
        .set(host.auth)
        .send(
          body({
            privatePlace: undefined,
            venueId,
            locationReveal: 'after_approval',
            repeat: 'weekly',
          }),
        )
        .expect(201);
      const send = async (path: string, data: object) =>
        (await request(server()).patch(path).set(host.auth).send(data).expect(200)).body;
      await send(`/v1/events/${draft.id}`, { locationReveal: 'public' });
      const edited = await send(`/v1/series/${draft.seriesId}`, { arrivalNote: 'North doors.' });
      expect(edited.arrivalNoteKept).toEqual([]);
      await request(server()).post(`/v1/events/${draft.id}/publish`).set(host.auth).expect(200);
      await relay();
      const series = await prisma.eventSeries.findUniqueOrThrow({ where: { id: draft.seriesId } });
      expect(series.template).toMatchObject({
        locationReveal: 'public',
        arrivalNote: 'North doors.',
      });
      const dates = await prisma.event.findMany({ where: { seriesId: draft.seriesId } });
      expect(dates.length).toBeGreaterThan(1);
      for (const d of dates) {
        expect(d).toMatchObject({ locationReveal: 'public', arrivalNote: 'North doors.' });
      }
    });

    it('a series that hides its place never puts its note on a date shown to everyone', async () => {
      const host = await person('Maya');
      const e = await hosted(host, {
        ...TEXTS,
        privatePlace: undefined,
        venueId,
        locationReveal: 'after_approval',
        repeat: 'weekly',
      });
      await relay();
      const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
      const dates = await prisma.event.findMany({
        where: { seriesId },
        orderBy: { startsAt: 'asc' },
      });
      const open = dates[1]!;
      const hidden = dates[2]!;
      await request(server())
        .patch(`/v1/events/${open.id}`)
        .set(host.auth)
        .send({ locationReveal: 'public' })
        .expect(200);
      expect((await detail(open.slug)).arrivalNote).toBeNull();

      const edit = async (data: object) => {
        const res = await request(server())
          .patch(`/v1/series/${seriesId}`)
          .set(host.auth)
          .send(data)
          .expect(200);
        return res.body;
      };
      const NEW = 'Buzz 310, the red door.';
      expect((await edit({ arrivalNote: NEW, hostNote: 'Hi' })).arrivalNoteKept).toEqual([open.id]);
      const shown = await detail(open.slug);
      expect(shown.place).not.toBeNull();
      expect(shown.arrivalNote).toBeNull();
      expect(shown.hostNote).toBe('Hi');
      expect((await row(hidden)).arrivalNote).toBe(NEW);
      expect((await detail(hidden.slug)).arrivalNote).toBeNull();
      expect((await edit({ arrivalNote: null })).arrivalNoteKept).toEqual([]);
      expect((await row(hidden)).arrivalNote).toBeNull();
    });

    it('an edit that opens the place up clears a note it does not mention', async () => {
      const host = await person('Maya');
      const patch = (e: { id: string }, data: object) =>
        request(server()).patch(`/v1/events/${e.id}`).set(host.auth).send(data).expect(200);
      const e = await hosted(host, TEXTS);
      // The same address sent again, as a form does, is not a new place.
      await patch(e, { title: 'Games night, again', privatePlace: PRIVATE });
      expect((await row(e)).arrivalNote).toBe(NOTE);
      await patch(e, { privatePlace: { ...PRIVATE, address: '9 Other Street NW' } });
      expect((await row(e)).arrivalNote).toBeNull();
      await patch(e, { arrivalNote: NOTE });
      await patch(e, { venueId, locationReveal: 'public' });
      expect((await detail(e.slug)).arrivalNote).toBeNull();
      expect((await row(e)).hostNote).toBe(TEXTS.hostNote);
      await patch(e, { arrivalNote: 'North doors.', hostNote: '', dayPlan: null });
      expect(await detail(e.slug)).toMatchObject({
        arrivalNote: 'North doors.',
        hostNote: null,
        dayPlan: [],
      });
    });

    it('refuses links and notes that are too long', async () => {
      const host = await person('Maya');
      for (const bad of [
        { hostNote: 'a'.repeat(81) },
        { arrivalNote: 'a'.repeat(281) },
        { dayPlan: 'a\n'.repeat(7) },
        { hostNote: 'See example.com' },
        { arrivalNote: 'https://example.com/map' },
        { dayPlan: 'Meet\nwww.example.com' },
      ]) {
        await request(server()).post('/v1/events').set(host.auth).send(body(bad)).expect(400);
      }
    });

    it('a repeating event keeps the three on every date, and a series edit changes them', async () => {
      const host = await person('Maya');
      const e = await hosted(host, {
        ...TEXTS,
        privatePlace: undefined,
        venueId,
        repeat: 'weekly',
      });
      await relay();
      const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
      const dates = () =>
        prisma.event.findMany({
          where: { seriesId },
          select: { hostNote: true, arrivalNote: true, dayPlan: true },
        });
      const all = await dates();
      expect(all.length).toBeGreaterThan(1);
      for (const d of all) {
        expect(d).toEqual({
          hostNote: TEXTS.hostNote,
          arrivalNote: NOTE,
          dayPlan: '7:00 Doors\n7:30 First game',
        });
      }
      await request(server())
        .patch(`/v1/series/${seriesId}`)
        .set(host.auth)
        .send({ arrivalNote: null, hostNote: 'New day, same table.' })
        .expect(200);
      for (const d of await dates()) {
        expect(d).toMatchObject({ hostNote: 'New day, same table.', arrivalNote: null });
        expect(d.dayPlan).not.toBeNull();
      }
      const series = await prisma.eventSeries.findUniqueOrThrow({ where: { id: seriesId! } });
      expect(series.template).toMatchObject({
        hostNote: 'New day, same table.',
        arrivalNote: null,
        dayPlan: '7:00 Doors\n7:30 First game',
      });
    });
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
