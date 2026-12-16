// M2 end to end: hosting, discovery, joining, approvals, capacity, invite links,
// cancellation, series and reminders. Runs the worker's relay and job poller
// in process, against the same database.
import type { INestApplication } from '@nestjs/common';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.EMAIL_FROM = '';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { JobPoller } = await import('../src/worker/jobs-runtime.js');

const DAY = 24 * 3600_000;

describe('M2 events (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagIds: Record<string, string>;

  const server = () => app.getHttpServer();

  /** Drains the outbox the way the worker does, including follow-on messages. */
  async function relay() {
    const r = await worker.resolve(OutboxRelay);
    for (let i = 0; i < 10 && (await r.relayBatch()) > 0; i++);
  }

  /**
   * The newest inbox item, once the handler has run. Polls briefly so a worker
   * running alongside the tests (which may take the outbox rows first) is fine.
   */
  async function latestNotification(auth: Record<string, string>) {
    for (let i = 0; i < 25; i++) {
      await relay();
      const { body } = await request(server()).get('/v1/notifications').set(auth);
      if (body.items.length) return body.items[0];
      await new Promise((r) => setTimeout(r, 200));
    }
    return undefined;
  }

  async function person(name = 'Sam') {
    const email = `${randomUUID()}@example.com`;
    const { body } = await request(server()).post('/local-auth/token').send({ email }).expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1991-05-20' })
      .expect(200);
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username: `u${randomUUID().replace(/-/g, '').slice(0, 12)}` })
      .expect(200);
    return auth;
  }

  function eventBody(overrides: Record<string, unknown> = {}) {
    return {
      title: 'Thursday pickup soccer',
      description: 'Friendly 7-a-side. Bring a light and a dark shirt.',
      venueId,
      startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
      durationMinutes: 90,
      minSpots: 1,
      maxSpots: 14,
      visibility: 'open',
      locationReveal: 'public',
      tagIds: [tagIds.soccer, tagIds['beginner-friendly']],
      repeat: 'none',
      ...overrides,
    };
  }

  async function publishedEvent(host: Record<string, string>, overrides = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host)
      .send(eventBody(overrides))
      .expect(201);
    const { body } = await request(server())
      .post(`/v1/events/${draft.id}/publish`)
      .set(host)
      .expect(200);
    return body as { id: string; slug: string; inviteLinkToken: string; seriesId: string | null };
  }

  /**
   * Runs due jobs until this event's are done. pollOnce takes the 50 oldest, and
   * the second CI pass (as the app role) shares the database with the first.
   */
  async function runDueJobs(
    poller: { pollOnce(now: Date): Promise<number> },
    now: Date,
    eventId: string,
  ) {
    for (let i = 0; i < 40; i++) {
      await poller.pollOnce(now);
      const left = await prisma.scheduledJob.count({
        where: { eventId, status: 'scheduled', runAt: { lte: now } },
      });
      if (!left) break;
    }
    // Reminders and after-event notices are outbox messages the jobs queue.
    await relay();
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    prisma = app.get(PrismaService);

    // Reference data from the seed, and one venue of our own.
    const { body: tags } = await request(server()).get('/v1/tags').expect(200);
    tagIds = Object.fromEntries(tags.map((t: { slug: string; id: string }) => [t.slug, t.id]));
    if (!tagIds.soccer) throw new Error('Run the seed first: pnpm --filter @outpost/api db:seed');
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Test Field', '1 Test Rd NW', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.1472, 51.0744), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('keeps drafts private, then shows the published page to anyone', async () => {
    const host = await person('Maya');
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host)
      .send(eventBody())
      .expect(201);
    expect(draft).toMatchObject({ status: 'draft', viewer: { role: 'host' } });
    await request(server()).get(`/v1/events/by-slug/${draft.slug}`).expect(404);

    await request(server()).post(`/v1/events/${draft.id}/publish`).set(host).expect(200);
    const { body } = await request(server()).get(`/v1/events/by-slug/${draft.slug}`).expect(200);
    expect(body).toMatchObject({
      status: 'open',
      place: { name: 'Test Field' },
      spots: { taken: 0, max: 14 },
      viewer: { role: 'none' },
      inviteLinkToken: null,
    });
    expect(body.tags.map((t: { slug: string }) => t.slug)).toEqual(
      expect.arrayContaining(['soccer', 'beginner-friendly']),
    );

    // Explore pages by start time and the database is shared with other files, so
    // pin the window to this event's own start to keep it on the first page
    // (`to` is exclusive, so it ends one millisecond later).
    const window = {
      from: draft.startsAt,
      to: new Date(new Date(draft.startsAt).getTime() + 1).toISOString(),
    };
    const explore = await request(server())
      .get('/v1/explore')
      .query({ tag: 'active-sports', q: 'pickup', ...window });
    expect(explore.body.items.map((e: { id: string }) => e.id)).toContain(draft.id);
    const near = await request(server())
      .get('/v1/explore')
      .query({ lat: 51.07, lng: -114.14, radiusKm: 2, ...window });
    expect(near.body.items.map((e: { id: string }) => e.id)).toContain(draft.id);
    const far = await request(server())
      .get('/v1/explore')
      .query({ lat: 50.9, lng: -113.9, radiusKm: 2, ...window });
    expect(far.body.items.map((e: { id: string }) => e.id)).not.toContain(draft.id);
  });

  it('lets people join, leave, and download a calendar file', async () => {
    const host = await person('Maya');
    const guest = await person('Jordan');
    const event = await publishedEvent(host);

    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({})
      .expect(200, {
        status: 'going',
      });
    const { body } = await request(server()).get(`/v1/events/by-slug/${event.slug}`).set(guest);
    expect(body).toMatchObject({ spots: { taken: 1 }, viewer: { participationStatus: 'going' } });
    // Default attendance is friends-only; people always see themselves (social.e2e-spec covers strangers).
    expect(body.going).toMatchObject({ count: 1, named: [{ displayName: 'Jordan' }] });

    const ics = await request(server())
      .get(`/v1/events/by-slug/${event.slug}/calendar.ics`)
      .expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('LOCATION:Test Field');

    const plans = await request(server()).get('/v1/me/plans').query({ tab: 'going' }).set(guest);
    expect(plans.body.map((e: { id: string }) => e.id)).toContain(event.id);
    const hosting = await request(server()).get('/v1/me/plans').query({ tab: 'hosting' }).set(host);
    expect(hosting.body.map((e: { id: string }) => e.id)).toContain(event.id);

    await request(server()).delete(`/v1/events/${event.id}/participation`).set(guest).expect(200);
    const after = await request(server()).get(`/v1/events/by-slug/${event.slug}`);
    expect(after.body.spots.taken).toBe(0);

    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(host)
      .send({})
      .expect(409);
  });

  it('never overbooks, even when everyone taps at once', async () => {
    const host = await person('Maya');
    const event = await publishedEvent(host, { maxSpots: 2 });
    const guests = await Promise.all(Array.from({ length: 6 }, () => person()));
    const results = await Promise.all(
      guests.map((g) =>
        request(server()).post(`/v1/events/${event.id}/participation`).set(g).send({}),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === 'event_full')).toBe(
      true,
    );
    const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    expect(row.committedCount).toBe(2);
  });

  it('runs the approval flow and tells both sides', async () => {
    const host = await person('Maya');
    const a = await person('Priya');
    const b = await person('Tomas');
    const event = await publishedEvent(host, {
      visibility: 'approval',
      locationReveal: 'after_approval',
      maxSpots: 1,
    });

    const anon = await request(server()).get(`/v1/events/by-slug/${event.slug}`);
    expect(anon.body.place).toBeNull();
    expect(anon.body.placeName).toBeNull();

    for (const g of [a, b]) {
      await request(server())
        .post(`/v1/events/${event.id}/participation`)
        .set(g)
        .send({ note: 'First time, is that ok?' })
        .expect(200, { status: 'requested' });
    }
    await relay();
    const hostInbox = await request(server()).get('/v1/notifications').set(host);
    expect(
      hostInbox.body.items.filter((n: { kind: string }) => n.kind === 'join_request'),
    ).toHaveLength(2);

    const { body: manage } = await request(server())
      .get(`/v1/events/${event.id}/manage`)
      .set(host)
      .expect(200);
    expect(manage.requests).toHaveLength(2);
    const [first, second] = manage.requests;
    expect(first.note).toBe('First time, is that ok?');
    await request(server())
      .post(`/v1/events/${event.id}/requests/${first.participationId}/approve`)
      .set(host)
      .expect(200, { status: 'going' });
    await request(server())
      .post(`/v1/events/${event.id}/requests/${second.participationId}/approve`)
      .set(host)
      .expect(409);
    await request(server())
      .post(`/v1/events/${event.id}/requests/${second.participationId}/decline`)
      .set(host)
      .expect(200, { status: 'declined' });
    await request(server())
      .post(`/v1/events/${event.id}/requests/${first.participationId}/approve`)
      .set(a)
      .expect(403);

    expect(await latestNotification(a)).toMatchObject({ kind: 'request_approved', read: false });
    const aView = await request(server()).get(`/v1/events/by-slug/${event.slug}`).set(a);
    expect(aView.body.place).toMatchObject({ name: 'Test Field' });
    expect((await latestNotification(b))?.kind).toBe('request_declined');
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(b)
      .send({})
      .expect(409);

    await request(server()).post('/v1/notifications/read').set(a).send({}).expect(204);
    const unread = await request(server()).get('/v1/notifications/unread-count').set(a);
    expect(unread.body.count).toBe(0);
  });

  it('hides invite-link events from anyone without the link', async () => {
    const host = await person('Maya');
    const guest = await person();
    const event = await publishedEvent(host, { visibility: 'invite_link' });
    expect(event.inviteLinkToken).toBeTruthy();

    await request(server()).get(`/v1/events/by-slug/${event.slug}`).expect(404);
    await request(server())
      .get(`/v1/events/by-slug/${event.slug}`)
      .query({ invite: event.inviteLinkToken })
      .expect(200);
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({})
      .expect(403);
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({ invite: event.inviteLinkToken })
      .expect(200);
    // Once in, no token needed.
    await request(server()).get(`/v1/events/by-slug/${event.slug}`).set(guest).expect(200);

    const explore = await request(server()).get('/v1/explore');
    expect(explore.body.items.map((e: { id: string }) => e.id)).not.toContain(event.id);
  });

  it('cancels, cancels the reminders, and tells everyone who was going', async () => {
    const host = await person('Maya');
    const guest = await person();
    const event = await publishedEvent(host);
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({})
      .expect(200);
    expect(
      await prisma.scheduledJob.count({ where: { eventId: event.id, status: 'scheduled' } }),
    ).toBe(3);

    await request(server())
      .post(`/v1/events/${event.id}/cancel`)
      .set(host)
      .send({ reason: 'Field is flooded' })
      .expect(200);
    expect(
      await prisma.scheduledJob.count({ where: { eventId: event.id, status: 'scheduled' } }),
    ).toBe(0);
    await relay();
    const inbox = await request(server()).get('/v1/notifications').set(guest);
    expect(inbox.body.items[0]).toMatchObject({
      kind: 'event_cancelled',
      payload: { eventSlug: event.slug },
    });
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({})
      .expect(409);
  });

  it('tells people when the time changes and moves the reminders', async () => {
    const host = await person('Maya');
    const guest = await person();
    const event = await publishedEvent(host);
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({})
      .expect(200);

    const later = new Date(Date.now() + 5 * DAY);
    await request(server())
      .patch(`/v1/events/${event.id}`)
      .set(host)
      .send({ startsAt: later.toISOString() })
      .expect(200);
    const job = await prisma.scheduledJob.findUniqueOrThrow({
      where: { scheduleName: `reminder_24h-${event.id}` },
    });
    expect(job.runAt.getTime()).toBe(Math.floor(later.getTime() / 60_000) * 60_000 - DAY);
    await request(server())
      .patch(`/v1/events/${event.id}`)
      .set(host)
      .send({ maxSpots: 0 })
      .expect(400);

    expect((await latestNotification(guest))?.kind).toBe('event_changed');
  });

  it('sends reminders when they fall due, and completes the event after it ends', async () => {
    const host = await person('Maya');
    const guest = await person();
    const event = await publishedEvent(host);
    await request(server())
      .post(`/v1/events/${event.id}/participation`)
      .set(guest)
      .send({})
      .expect(200);
    await relay();

    const poller = await worker.resolve(JobPoller);
    const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    // Pretend it's 23 hours before the start: only the 24-hour reminder is due.
    await runDueJobs(poller, new Date(row.startsAt.getTime() - 23 * 3600_000), event.id);
    const inbox = await request(server()).get('/v1/notifications').set(guest);
    expect(inbox.body.items[0]).toMatchObject({ kind: 'reminder', payload: { when: '24h' } });

    await runDueJobs(poller, new Date(row.endsAt.getTime() + 60_000), event.id);
    const done = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    expect(done.status).toBe('completed');
    const past = await request(server()).get('/v1/me/plans').query({ tab: 'going' }).set(guest);
    expect(past.body.map((e: { id: string }) => e.id)).toContain(event.id); // ends in the future in real time
  });

  it('creates weekly occurrences eight weeks ahead, and stops when paused', async () => {
    const host = await person('Maya');
    const event = await publishedEvent(host, { repeat: 'weekly', title: 'Wednesday run club' });
    expect(event.seriesId).toBeTruthy();
    await relay();

    const occurrences = await prisma.event.findMany({
      where: { seriesId: event.seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(occurrences.length).toBeGreaterThanOrEqual(8);
    expect(occurrences.every((e) => e.status === 'open')).toBe(true);
    const gap = occurrences[1]!.startsAt.getTime() - occurrences[0]!.startsAt.getTime();
    expect([7 * DAY - 3600_000, 7 * DAY, 7 * DAY + 3600_000]).toContain(gap); // DST can shift UTC by an hour

    const { body: series } = await request(server())
      .post(`/v1/series/${event.seriesId}/pause`)
      .set(host)
      .expect(200);
    expect(series).toMatchObject({ paused: true, repeat: 'weekly' });
  });
});
