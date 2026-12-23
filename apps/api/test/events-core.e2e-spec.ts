// Events core, end to end: who may open an invite-only event, what later dates of
// a series inherit, hidden venues in near-me search, invite lists and quiet
// attendance, and which participation changes each event status allows.
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { wallTimeIn } from '@outpost/validation';
import { backendPid, waitUntilBlockedBy } from './support/locks.js';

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
const { SeriesMaterializer } = await import('../src/events/series-materializer.js');

const DAY = 86_400_000;
type Auth = Record<string, string>;
interface Person {
  auth: Auth;
  username: string;
  id: string;
}

describe('Events core (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: InstanceType<typeof PrismaService>;
  let cityId: string;
  let venueId: string;
  let tagIds: Record<string, string>;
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
      .send({ dateOfBirth: '1990-03-03' })
      .expect(200);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username })
      .expect(200);
    const me = await request(server()).get('/v1/me').set(auth);
    return { auth, username, id: me.body.id as string };
  }

  async function befriend(a: Person, b: Person) {
    await request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200);
    const res = await request(server())
      .post(`/v1/people/${a.username}/save`)
      .set(b.auth)
      .send({})
      .expect(200);
    expect(res.body).toEqual({ saved: true, friends: true });
  }

  function eventBody(overrides: Record<string, unknown> = {}) {
    return {
      title: 'Kensington board games',
      description: 'Catan, Azul and a lot of tea.',
      venueId,
      startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
      durationMinutes: 120,
      minSpots: 1,
      maxSpots: 20,
      visibility: 'open',
      locationReveal: 'public',
      tagIds: [tagIds['board-games']],
      repeat: 'none',
      ...overrides,
    };
  }

  async function draft(host: Auth, overrides: Record<string, unknown> = {}) {
    const { body } = await request(server())
      .post('/v1/events')
      .set(host)
      .send(eventBody(overrides))
      .expect(201);
    return body as { id: string; slug: string };
  }

  async function published(host: Auth, overrides: Record<string, unknown> = {}) {
    const d = await draft(host, overrides);
    const { body } = await request(server())
      .post(`/v1/events/${d.id}/publish`)
      .set(host)
      .expect(200);
    return body as { id: string; slug: string; inviteLinkToken: string; seriesId: string | null };
  }

  /** A venue of our own, so near-me tests know exactly where it is. */
  async function venueAt(lat: number, lng: number) {
    const id = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${id}::uuid, 'Core Test Hall', '10 Test St SW', ${cityId}::uuid,
              ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${`test:${id}`})`;
    return id;
  }

  async function community(owner: Auth, name: string) {
    const { body } = await request(server())
      .post('/v1/communities')
      .set(owner)
      .send({
        name,
        description: 'We meet most weeks.',
        neighbourhood: 'Inglewood',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'members',
      })
      .expect(201);
    return body as { id: string; slug: string };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    prisma = app.get(PrismaService);
    const { body: tags } = await request(server()).get('/v1/tags').expect(200);
    tagIds = Object.fromEntries(tags.map((t: { slug: string; id: string }) => [t.slug, t.id]));
    if (!tagIds['board-games'])
      throw new Error('Run the seed first: pnpm --filter @outpost/api db:seed');
    cityId = (await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } })).id;
    venueId = await venueAt(51.0447, -114.0719);
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  // -------------------------------------------------------------------------
  // Who may open an invite-only event
  // -------------------------------------------------------------------------

  it('opens an invite-link event to a friend invited in the app, and nobody else', async () => {
    const host = await person('Priya');
    const jo = await person('Jo');
    const stranger = await person('Stranger');
    await befriend(host, jo);
    const e = await published(host.auth, { visibility: 'invite_link', guestsCanInvite: false });

    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(jo.auth).expect(404);
    await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(host.auth)
      .send({ usernames: [jo.username] })
      .expect(200);

    // The inbox links to the plain page, with no token.
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(jo.auth).expect(200);
    await request(server())
      .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
      .set(jo.auth)
      .expect(200);
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(stranger.auth).expect(404);
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).expect(404);

    // A dismissed invite no longer opens it.
    await prisma.eventInvite.updateMany({
      where: { eventId: e.id, toUserId: jo.id },
      data: { status: 'dismissed' },
    });
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(jo.auth).expect(404);
  });

  it("counts a guest's invite only while the guest could still send it", async () => {
    const host = await person('Priya');
    const maya = await person('Maya');
    const jo = await person('Jo');
    await befriend(maya, jo);
    const e = await published(host.auth, { visibility: 'invite_link', guestsCanInvite: true });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(maya.auth)
      .send({ invite: e.inviteLinkToken })
      .expect(200);
    await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(maya.auth)
      .send({ usernames: [jo.username] })
      .expect(200);
    const page = (status: number) =>
      request(server()).get(`/v1/events/by-slug/${e.slug}`).set(jo.auth).expect(status);
    await page(200);

    // The host turns guest invites off.
    const guests = (on: boolean) =>
      request(server())
        .patch(`/v1/events/${e.id}`)
        .set(host.auth)
        .send({ guestsCanInvite: on })
        .expect(200);
    await guests(false);
    await page(404);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(jo.auth)
      .send({})
      .expect(403);
    await guests(true);
    await page(200);

    // The guest's account is suspended.
    await prisma.user.update({ where: { id: maya.id }, data: { status: 'suspended' } });
    await page(404);
    await prisma.user.update({ where: { id: maya.id }, data: { status: 'active' } });
    await page(200);

    // A block either way between the guest and the host.
    for (const [blockerId, blockedId] of [
      [host.id, maya.id],
      [maya.id, host.id],
    ] as const) {
      await prisma.block.create({ data: { blockerId, blockedId } });
      await page(404);
      await prisma.block.delete({ where: { blockerId_blockedId: { blockerId, blockedId } } });
      await page(200);
    }

    // The guest gives up their spot.
    await request(server()).delete(`/v1/events/${e.id}/participation`).set(maya.auth).expect(200);
    await page(404);
  });

  it('opens an invite-only event to people on its list only, the same for the page and joining', async () => {
    const host = await person('Kai');
    const asker = await person('Asker');
    const withdrew = await person('Withdrew');
    const e = await published(host.auth, { visibility: 'approval' });
    for (const p of [asker, withdrew]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server())
      .delete(`/v1/events/${e.id}/participation`)
      .set(withdrew.auth)
      .expect(200);
    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ visibility: 'invite_link' })
      .expect(200);
    // A pending request and a withdrawn one both count as not on the list.
    for (const p of [asker, withdrew]) {
      await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(p.auth).expect(404);
      await request(server())
        .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
        .set(p.auth)
        .expect(404);
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(403);
    }

    // People who went keep their own history: a cancelled or finished event stays readable.
    const going = await person('Going');
    const went = await person('Went');
    const cancelled = await published(host.auth, { visibility: 'invite_link' });
    const finished = await published(host.auth, { visibility: 'invite_link' });
    await request(server())
      .post(`/v1/events/${cancelled.id}/participation`)
      .set(going.auth)
      .send({ invite: cancelled.inviteLinkToken })
      .expect(200);
    await request(server())
      .post(`/v1/events/${cancelled.id}/cancel`)
      .set(host.auth)
      .send({})
      .expect(200);
    await request(server()).get(`/v1/events/by-slug/${cancelled.slug}`).set(going.auth).expect(200);
    await prisma.participation.create({
      data: { eventId: finished.id, userId: went.id, status: 'attended' },
    });
    await prisma.event.update({ where: { id: finished.id }, data: { status: 'completed' } });
    await request(server()).get(`/v1/events/by-slug/${finished.slug}`).set(went.auth).expect(200);
  });

  it('lets someone whose paid spot ended read the page, without the address or a way back in', async () => {
    const host = await person('Priya');
    const address = '1407 Prospect Ave SW';
    const e = await published(host.auth, {
      visibility: 'invite_link',
      venueId: undefined,
      privatePlace: { address, areaName: 'Mount Royal', lat: 51.03, lng: -114.09 },
    });
    for (const paymentState of ['refund_pending', 'capture_failed', 'released'] as const) {
      const p = await person('Former');
      await prisma.participation.create({
        data: { eventId: e.id, userId: p.id, status: 'cancelled', paymentState },
      });
      const { body } = await request(server())
        .get(`/v1/events/by-slug/${e.slug}`)
        .set(p.auth)
        .expect(200);
      expect(body).toMatchObject({ place: null, joinNeedsInvite: true });
      expect(body.viewer.participationStatus).toBe('cancelled');
      const ics = await request(server())
        .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
        .set(p.auth)
        .expect(200);
      expect(ics.text).not.toContain('Prospect');
      const { body: refused } = await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(403);
      expect(refused.code).toBe('invite_required');
      // With the link they are let back in, as anyone with it is.
      const withLink = await request(server())
        .get(`/v1/events/by-slug/${e.slug}`)
        .query({ invite: e.inviteLinkToken })
        .set(p.auth)
        .expect(200);
      expect(withLink.body.joinNeedsInvite).toBe(false);
    }
    // Someone going sees the address, and nobody else is let in.
    const guest = await person('Guest');
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({ invite: e.inviteLinkToken })
      .expect(200);
    const { body: going } = await request(server())
      .get(`/v1/events/by-slug/${e.slug}`)
      .set(guest.auth)
      .expect(200);
    expect(going.place.address).toBe(address);
    expect(going.joinNeedsInvite).toBe(false);
    const stranger = await person('Stranger');
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(stranger.auth).expect(404);
  });

  // -------------------------------------------------------------------------
  // What later dates of a series inherit
  // -------------------------------------------------------------------------

  it('gives every later date of a series the community, cover, invite setting and length', async () => {
    const host = await person('Dana');
    const c = await community(host.auth, `Inglewood Games ${randomUUID().slice(0, 6)}`);
    const cover = await prisma.media.create({
      data: {
        ownerId: host.id,
        purpose: 'event_cover',
        s3Key: `test/${randomUUID()}.jpg`,
        mime: 'image/jpeg',
        byteSize: 1000,
        moderationStatus: 'approved',
      },
    });
    const first = await published(host.auth, {
      repeat: 'weekly',
      title: 'Inglewood games night',
      communityId: c.id,
      coverMediaId: cover.id,
      guestsCanInvite: false,
      durationMinutes: 150,
    });
    await relay();
    const dates = await prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(dates.length).toBeGreaterThanOrEqual(2);
    for (const d of dates) {
      expect(d).toMatchObject({
        communityId: c.id,
        coverMediaId: cover.id,
        guestsCanInvite: false,
      });
      expect(d.endsAt.getTime() - d.startsAt.getTime()).toBe(150 * 60_000);
    }

    // A series edit that leaves the length alone keeps it for dates made later.
    await request(server())
      .patch(`/v1/series/${first.seriesId}`)
      .set(host.auth)
      .send({ title: 'Inglewood games night (upstairs)' })
      .expect(200);
    const series = await prisma.eventSeries.findUniqueOrThrow({ where: { id: first.seriesId! } });
    expect(series.durationMinutes).toBe(150);
    const materializer = await worker.resolve(SeriesMaterializer);
    const made = await materializer.materialize(series.id, new Date(Date.now() + 21 * DAY));
    expect(made).toBeGreaterThan(0);
    const later = await prisma.event.findMany({
      where: { seriesId: series.id, startsAt: { gt: series.materializedUntil } },
    });
    expect(later.length).toBe(made);
    for (const d of later) {
      expect(d.title).toBe('Inglewood games night (upstairs)');
      expect(d.endsAt.getTime() - d.startsAt.getTime()).toBe(150 * 60_000);
      expect(d).toMatchObject({
        communityId: c.id,
        coverMediaId: cover.id,
        guestsCanInvite: false,
      });
    }

    // Once the host is no longer a host of the community, new dates are personal.
    await prisma.communityMember.update({
      where: { communityId_userId: { communityId: c.id, userId: host.id } },
      data: { role: 'member' },
    });
    const before = (await prisma.eventSeries.findUniqueOrThrow({ where: { id: series.id } }))
      .materializedUntil;
    expect(
      await materializer.materialize(series.id, new Date(Date.now() + 35 * DAY)),
    ).toBeGreaterThan(0);
    const personal = await prisma.event.findMany({
      where: { seriesId: series.id, startsAt: { gt: before } },
    });
    expect(personal.every((d) => d.communityId === null)).toBe(true);
  });

  it('makes new dates again for a series whose upcoming dates were all cancelled, unless its host is suspended (D005)', async () => {
    const host = await person('Ines');
    const first = await published(host.auth, { repeat: 'weekly', title: 'Nose Hill walk' });
    await relay();
    const seriesId = first.seriesId!;
    const live = () =>
      prisma.event.findMany({
        where: { seriesId, status: { in: ['open', 'confirmed'] } },
        select: { id: true },
      });
    const dates = await live();
    expect(dates.length).toBeGreaterThanOrEqual(4);
    // The host cancels every date instead of pausing (a summer break).
    for (const d of dates) {
      await request(server()).post(`/v1/events/${d.id}/cancel`).set(host.auth).send({}).expect(200);
    }
    await relay();
    expect(await live()).toEqual([]);

    // Three weeks on, with no completion to ask for more dates, the sweep does.
    const later = new Date(Date.now() + 21 * DAY);
    const materializer = await worker.resolve(SeriesMaterializer);
    await prisma.user.update({ where: { id: host.id }, data: { status: 'suspended' } });
    await materializer.sweep(later);
    expect(await live()).toEqual([]);
    // Restored: the next sweep brings the series back.
    await prisma.user.update({ where: { id: host.id }, data: { status: 'active' } });
    await materializer.sweep(later);
    expect((await live()).length).toBeGreaterThan(0);
  });

  it('E023: a lifted suspension brings back the dates it cancelled, and only those, once', async () => {
    const host = await person('Ines');
    const c = await community(host.auth, `Bowness Skaters ${randomUUID().slice(0, 6)}`);
    const follower = await person('Follower');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: follower.id } });
    const first = await published(host.auth, {
      repeat: 'weekly',
      title: 'Bowness Park skate',
      communityId: c.id,
    });
    await relay();
    const seriesId = first.seriesId!;
    const before = await prisma.event.findMany({
      where: { seriesId, status: { in: ['open', 'confirmed'] } },
      orderBy: { startsAt: 'asc' },
    });
    expect(before.length).toBeGreaterThanOrEqual(5);
    // The host skips two dates themselves, one with the very words a suspension
    // writes; both must stay skipped.
    const skipped = [before[3]!, before[4]!];
    await request(server())
      .post(`/v1/events/${skipped[0]!.id}/cancel`)
      .set(host.auth)
      .send({})
      .expect(200);
    await request(server())
      .post(`/v1/events/${skipped[1]!.id}/cancel`)
      .set(host.auth)
      .send({ reason: 'The host is no longer available.' })
      .expect(200);
    // The cancels ask for new dates at once; that runs before the suspension.
    await relay();
    const { materializedUntil } = await prisma.eventSeries.findUniqueOrThrow({
      where: { id: seriesId },
    });

    const mod = await person('Moderator');
    await prisma.userRole.create({ data: { userId: mod.id, role: 'admin' } });
    const reason = { reason: 'Suspended by mistake' };
    await request(server())
      .post(`/v1/admin/users/${host.id}/suspend`)
      .set(mod.auth)
      .send(reason)
      .expect(200);
    await request(server())
      .post(`/v1/admin/users/${host.id}/restore`)
      .set(mod.auth)
      .send(reason)
      .expect(200);
    await relay();
    const told = () =>
      prisma.notification.count({ where: { userId: follower.id, kind: 'community_event' } });
    const toldBefore = await told();

    // The sweep runs a week and a day on: the first dates have gone by meanwhile.
    const materializer = await worker.resolve(SeriesMaterializer);
    const later = new Date(Date.now() + 8 * DAY);
    await materializer.sweep(later);
    const live = await prisma.event.findMany({
      where: {
        seriesId,
        status: { in: ['open', 'confirmed'] },
        startsAt: { lte: materializedUntil },
      },
      orderBy: { startsAt: 'asc' },
    });
    // The same dates as before, less those the host skipped and those gone by:
    // none past, none twice.
    const skippedIds = skipped.map((e) => e.id);
    const expected = before.filter(
      (e) => !skippedIds.includes(e.id) && e.startsAt.getTime() > later.getTime() + 3600_000,
    );
    expect(expected.length).toBeGreaterThan(0);
    expect(live.map((e) => e.startsAt.toISOString())).toEqual(
      expected.map((e) => e.startsAt.toISOString()),
    );
    // Running again makes nothing more, and no follower is told of the new dates.
    expect(await materializer.materialize(seriesId, later)).toBe(0);
    await relay();
    expect(await told()).toBe(toldBefore);
    expect(
      await prisma.outboxMessage.count({
        where: {
          messageType: 'notifications.community_event',
          aggregateId: { in: live.map((e) => e.id) },
        },
      }),
    ).toBe(0);
  });

  it('changes no date of a series when one date refuses the edit', async () => {
    const host = await person('Omar');
    const first = await published(host.auth, {
      repeat: 'weekly',
      title: 'Bowness run',
      maxSpots: 20,
    });
    await relay();
    const dates = await prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(dates.length).toBeGreaterThanOrEqual(4);
    await prisma.event.update({ where: { id: dates[3]!.id }, data: { committedCount: 15 } });

    const { body } = await request(server())
      .patch(`/v1/series/${first.seriesId}`)
      .set(host.auth)
      .send({ maxSpots: 10, title: 'Bowness evening run' })
      .expect(409);
    expect(body.code).toBe('max_below_taken');
    const after = await prisma.event.findMany({ where: { seriesId: first.seriesId! } });
    expect(after.every((d) => d.maxSpots === 20 && d.title === 'Bowness run')).toBe(true);
    const series = await prisma.eventSeries.findUniqueOrThrow({ where: { id: first.seriesId! } });
    expect(series.template).toMatchObject({ maxSpots: 20, title: 'Bowness run' });
  });

  it('skips a date cancelled while a series edit waits for it', async () => {
    const host = await person('Omar');
    const first = await published(host.auth, { repeat: 'weekly', title: 'Nose Hill walk' });
    await relay();
    const dates = await prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    const target = dates[1]!;
    // Hold the date's lock and cancel it, while the edit reads the list and waits.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: (pid: number) => void;
    const isLocked = new Promise<number>((r) => (locked = r));
    const cancel = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${target.id}::uuid FOR UPDATE`;
        await tx.event.update({ where: { id: target.id }, data: { status: 'cancelled_by_host' } });
        locked(await backendPid(tx));
        await held;
      },
      { timeout: 30_000 },
    );
    const holder = await isLocked;
    const edit = request(server())
      .patch(`/v1/series/${first.seriesId}`)
      .set(host.auth)
      .send({ title: 'Nose Hill evening walk' })
      .then((r) => r);
    // The edit has read the list (the date still open) and waits for the date.
    await waitUntilBlockedBy(prisma, holder);
    release();
    await cancel;
    expect((await edit).status).toBe(200);
    const after = await prisma.event.findMany({ where: { seriesId: first.seriesId! } });
    for (const d of after) {
      expect(d.title).toBe(d.id === target.id ? 'Nose Hill walk' : 'Nose Hill evening walk');
    }
  });

  it('C012: a series edit made while the first date is a draft is kept when it is published', async () => {
    const host = await person('Omar');
    const d = await draft(host.auth, { repeat: 'weekly', title: 'Edworthy walk' });
    const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: d.id } });
    await request(server())
      .patch(`/v1/series/${seriesId}`)
      .set(host.auth)
      .send({ title: 'Edworthy morning walk' })
      .expect(200);
    await request(server()).post(`/v1/events/${d.id}/publish`).set(host.auth).expect(200);
    await relay();
    const dates = await prisma.event.findMany({ where: { seriesId: seriesId! } });
    expect(dates.length).toBeGreaterThanOrEqual(2);
    for (const e of dates) expect(e.title).toBe('Edworthy morning walk');
  });

  it('C013: a series time change keeps a date it would start too soon, and changes the rest', async () => {
    const host = await person('Omar');
    const first = await published(host.auth, { repeat: 'weekly', title: 'Bow River run' });
    await relay();
    const dates = await prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(dates.length).toBeGreaterThanOrEqual(2);
    const tz = dates[0]!.timezone;
    // The app's own wall clock (pinned offsets, ADR 0035), not the runtime's data.
    const local = (t: Date) => {
      const w = wallTimeIn(t, tz);
      return `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
    };
    // The first date starts in about 20 minutes; the new time is 10 minutes from
    // now, on the same local day. From 23:40 to 23:50 that would cross midnight, so
    // both move to before it: a start in about 10 minutes and a new time in 5.
    let soon = new Date(Math.floor((Date.now() + 20 * 60_000) / 60_000) * 60_000);
    let back = 10;
    const [hh, mm] = local(soon).split(':').map(Number) as [number, number];
    if (hh * 60 + mm < back) {
      soon = new Date(soon.getTime() - 10 * 60_000);
      back = 5;
    }
    await prisma.event.update({
      where: { id: dates[0]!.id },
      data: { startsAt: soon, endsAt: new Date(soon.getTime() + 120 * 60_000) },
    });
    const startTime = local(new Date(soon.getTime() - back * 60_000));

    const { body } = await request(server())
      .patch(`/v1/series/${first.seriesId}`)
      .set(host.auth)
      .send({ startTime, title: 'Bow River early run' })
      .expect(200);
    expect(body.startTimeKept).toEqual([dates[0]!.id]);
    const after = await prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    const kept = after.find((e) => e.id === dates[0]!.id)!;
    expect(kept.startsAt).toEqual(soon);
    expect(kept.title).toBe('Bow River early run');
    for (const e of after.filter((e) => e.id !== dates[0]!.id)) {
      expect(local(e.startsAt)).toBe(startTime);
      expect(e.title).toBe('Bow River early run');
    }
  });

  it('account deletion takes the host series before the events, as series edits do', async () => {
    const host = await person('Priya');
    const first = await published(host.auth, { repeat: 'weekly', title: 'Kensington run' });
    await relay();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: (pid: number) => void;
    const isLocked = new Promise<number>((r) => (locked = r));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM event_series WHERE id = ${first.seriesId!}::uuid FOR UPDATE`;
        locked(await backendPid(tx));
        await held;
      },
      { timeout: 30_000 },
    );
    const holderPid = await isLocked;
    const deletion = request(server())
      .post('/v1/me/delete-account')
      .set(host.auth)
      .send({ confirm: true })
      .then((r) => r);
    await waitUntilBlockedBy(prisma, holderPid);
    // Waiting on the series: none of the host's events may be locked yet (the old
    // order locked them first, so a series edit holding the series could deadlock).
    const free = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM events WHERE host_user_id = ${host.id}::uuid FOR UPDATE SKIP LOCKED`;
      return rows.length;
    });
    const total = await prisma.event.count({ where: { hostUserId: host.id } });
    release();
    await holder;
    expect((await deletion).status).toBe(204);
    expect(free).toBe(total);
  });

  it('refuses to publish a community draft once the host no longer hosts the community', async () => {
    const owner = await person('Rae');
    const c = await community(owner.auth, `Bridgeland Games ${randomUUID().slice(0, 6)}`);
    const d = await draft(owner.auth, { communityId: c.id });
    await prisma.communityMember.update({
      where: { communityId_userId: { communityId: c.id, userId: owner.id } },
      data: { role: 'member' },
    });
    const { body } = await request(server())
      .post(`/v1/events/${d.id}/publish`)
      .set(owner.auth)
      .expect(403);
    expect(body.code).toBe('not_community_host');
    expect((await prisma.event.findUniqueOrThrow({ where: { id: d.id } })).status).toBe('draft');
    expect(
      await prisma.outboxMessage.count({
        where: { messageType: 'notifications.community_event', aggregateId: d.id },
      }),
    ).toBe(0);
  });

  it('gives the downloaded calendar file the same revision as the emailed copy', async () => {
    const host = await person('Sofia');
    const e = await published(host.auth);
    const { updatedAt } = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    const ics = await request(server())
      .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
      .expect(200);
    expect(ics.text).toContain(`SEQUENCE:${Math.floor(updatedAt.getTime() / 1000)}`);
  });

  it('stops naming a suspended friend on event cards', async () => {
    const host = await person('Host');
    const maya = await person('Maya');
    const rae = await person('Rae');
    await befriend(maya, rae);
    const e = await published(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(rae.auth)
      .send({})
      .expect(200);
    const card = async () =>
      (await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(maya.auth).expect(200)).body
        .friendsGoing as { displayName: string }[];
    expect((await card()).map((p) => p.displayName)).toEqual(['Rae']);
    await prisma.user.update({ where: { id: rae.id }, data: { status: 'suspended' } });
    expect(await card()).toEqual([]);
  });

  it('stops showing a suspended friend on Home and on community pages (B086, B117)', async () => {
    const owner = await person('Owner');
    const maya = await person('Maya');
    const rae = await person('Rae');
    await befriend(maya, rae);
    const c = await community(owner.auth, `Inglewood board games ${randomUUID().slice(0, 6)}`);
    await prisma.community.update({
      where: { id: c.id },
      data: { memberListVisibility: 'public' },
    });
    await prisma.communityMember.create({
      data: { communityId: c.id, userId: rae.id, role: 'host' },
    });
    await prisma.profile.update({
      where: { userId: rae.id },
      data: { openToPlansText: 'Free Saturday', openToPlansUntil: new Date(Date.now() + DAY) },
    });
    // On Maya's Home only because Rae is going.
    const e = await published((await person('Host')).auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(rae.auth)
      .send({})
      .expect(200);

    type Named = { displayName: string }[];
    const names = (people: Named) => people.map((p) => p.displayName);
    const seen = async () => {
      const home = (await request(server()).get('/v1/home').set(maya.auth).expect(200)).body;
      const page = (
        await request(server()).get(`/v1/communities/${c.slug}`).set(maya.auth).expect(200)
      ).body;
      return {
        open: names(home.openToPlans.map((o: { person: Named[number] }) => o.person)),
        feed: home.events.some((s: { id: string }) => s.id === e.id),
        hosts: names(page.hosts).sort(),
        friendsInIt: names(page.friendsInIt),
      };
    };
    expect(await seen()).toEqual({
      open: ['Rae'],
      feed: true,
      hosts: ['Owner', 'Rae'],
      friendsInIt: ['Rae'],
    });
    await prisma.user.update({ where: { id: rae.id }, data: { status: 'suspended' } });
    expect(await seen()).toEqual({ open: [], feed: false, hosts: ['Owner'], friendsInIt: [] });
    // Nothing was deleted: it all comes back with the account.
    await prisma.user.update({ where: { id: rae.id }, data: { status: 'active' } });
    expect((await seen()).open).toEqual(['Rae']);
  });

  it('lists waitlisted plans under Going and past-dated drafts under Hosting', async () => {
    const host = await person('Priya');
    const guest = await person('Ben');
    const e = await published(host.auth);
    await prisma.participation.create({
      data: { eventId: e.id, userId: guest.id, status: 'waitlisted', waitlistPosition: 1 },
    });
    const ids = async (who: Person, tab: string) =>
      (
        await request(server()).get('/v1/me/plans').query({ tab }).set(who.auth).expect(200)
      ).body.map((s: { id: string }) => s.id);
    expect(await ids(guest, 'going')).toContain(e.id);
    expect(await ids(guest, 'past')).not.toContain(e.id);

    const d = await draft(host.auth);
    const past = new Date(Date.now() - 2 * DAY);
    await prisma.event.update({
      where: { id: d.id },
      data: { startsAt: past, endsAt: new Date(past.getTime() + 3600_000) },
    });
    expect(await ids(host, 'hosting')).toContain(d.id);
    expect(await ids(host, 'past')).not.toContain(d.id);

    // Co-hosted events are under Hosting, and once over under Past, as are events
    // the person went to; another person's events are not (D023 reads ids first).
    const cohost = await person('Tomas');
    const other = await published((await person('Lena')).auth);
    await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    expect(await ids(cohost, 'hosting')).toEqual([e.id]);
    await prisma.participation.update({
      where: { eventId_userId: { eventId: e.id, userId: guest.id } },
      data: { status: 'going', waitlistPosition: null },
    });
    const ended = new Date(Date.now() - DAY);
    for (const id of [e.id, other.id]) {
      await prisma.event.update({
        where: { id },
        data: { startsAt: new Date(ended.getTime() - 3600_000), endsAt: ended },
      });
    }
    expect(await ids(cohost, 'hosting')).toEqual([]);
    expect(await ids(cohost, 'past')).toEqual([e.id]);
    expect(await ids(guest, 'past')).toEqual([e.id]);
    expect(await ids(host, 'past')).toEqual([e.id]);
  });

  // -------------------------------------------------------------------------
  // Which participation changes each event status allows
  // -------------------------------------------------------------------------

  it('does not approve a request once the event is cancelled, but still lets the host decline', async () => {
    const host = await person('Kai');
    const sam = await person('Sam');
    const lee = await person('Lee');
    const e = await published(host.auth, { visibility: 'approval' });
    for (const p of [sam, lee]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    const { body: manage } = await request(server())
      .get(`/v1/events/${e.id}/manage`)
      .set(host.auth)
      .expect(200);
    const [first, second] = manage.requests as { participationId: string }[];
    await request(server()).post(`/v1/events/${e.id}/cancel`).set(host.auth).send({}).expect(200);

    const { body } = await request(server())
      .post(`/v1/events/${e.id}/requests/${first!.participationId}/approve`)
      .set(host.auth)
      .expect(409);
    expect(body.code).toBe('event_not_joinable');
    const after = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(after.committedCount).toBe(0);
    expect(
      (await prisma.participation.findUniqueOrThrow({ where: { id: first!.participationId } }))
        .status,
    ).toBe('requested');
    await request(server())
      .post(`/v1/events/${e.id}/requests/${second!.participationId}/decline`)
      .set(host.auth)
      .expect(200);
  });

  it('lets someone who asked join once the host makes the event open', async () => {
    const host = await person('Kai');
    const sam = await person('Sam');
    const e = await published(host.auth, { visibility: 'approval' });
    const join = () =>
      request(server()).post(`/v1/events/${e.id}/participation`).set(sam.auth).send({});
    expect((await join().expect(200)).body.status).toBe('requested');
    expect((await join().expect(200)).body.status).toBe('requested');

    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ visibility: 'open' })
      .expect(200);
    expect((await join().expect(200)).body.status).toBe('going');
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).committedCount).toBe(1);

    // A request made while it needed approval is not an invite to an invite-only event.
    const lee = await person('Lee');
    const other = await published(host.auth, { visibility: 'approval' });
    await request(server())
      .post(`/v1/events/${other.id}/participation`)
      .set(lee.auth)
      .send({})
      .expect(200);
    await request(server())
      .patch(`/v1/events/${other.id}`)
      .set(host.auth)
      .send({ visibility: 'invite_link' })
      .expect(200);
    await request(server())
      .post(`/v1/events/${other.id}/participation`)
      .set(lee.auth)
      .send({})
      .expect(403);
  });

  it('applies quiet rules to people who come back, and to tags added after they joined', async () => {
    const host = await person('Imam');
    const amina = await person('Amina');
    const ali = await person('Ali');
    const e = await published(host.auth, { tagIds: [tagIds.muslim] });
    const join = (p: Person) =>
      request(server()).post(`/v1/events/${e.id}/participation`).set(p.auth).send({}).expect(200);
    const visibility = async (p: Person) =>
      (
        await prisma.participation.findUniqueOrThrow({
          where: { eventId_userId: { eventId: e.id, userId: p.id } },
        })
      ).attendanceVisibility;

    await join(amina);
    expect(await visibility(amina)).toBe('friends');
    await request(server()).delete(`/v1/events/${e.id}/participation`).set(amina.auth).expect(200);
    await request(server())
      .patch('/v1/me/privacy')
      .set(amina.auth)
      .send({ quietByTagCategory: { faith: true } })
      .expect(200);
    await join(amina);
    expect(await visibility(amina)).toBe('quiet');

    // A tag in a quiet category added by an edit makes existing attendees quiet.
    const games = await published(host.auth);
    await request(server())
      .post(`/v1/events/${games.id}/participation`)
      .set(ali.auth)
      .send({})
      .expect(200);
    await request(server())
      .patch('/v1/me/privacy')
      .set(ali.auth)
      .send({ quietByTagCategory: { faith: true } })
      .expect(200);
    await request(server())
      .patch(`/v1/events/${games.id}`)
      .set(host.auth)
      .send({ tagIds: [tagIds['board-games'], tagIds.muslim] })
      .expect(200);
    const aliOnGames = async () =>
      (
        await prisma.participation.findUniqueOrThrow({
          where: { eventId_userId: { eventId: games.id, userId: ali.id } },
        })
      ).attendanceVisibility;
    expect(await aliOnGames()).toBe('quiet');

    // C011: Ali then chooses to be seen on it. The host's next save sends the same
    // tags again; it does not undo his choice.
    await request(server())
      .patch(`/v1/events/${games.id}/participation`)
      .set(ali.auth)
      .send({ attendanceVisibility: 'friends' })
      .expect(200);
    await request(server())
      .patch(`/v1/events/${games.id}`)
      .set(host.auth)
      .send({
        description: 'Bring a game if you have one.',
        tagIds: [tagIds['board-games'], tagIds.muslim],
      })
      .expect(200);
    expect(await aliOnGames()).toBe('friends');
  });

  it('lets a host fix the details just before the start without moving it', async () => {
    const host = await person('Jess');
    const e = await published(host.auth);
    const soon = new Date(Math.floor((Date.now() + 10 * 60_000) / 60_000) * 60_000);
    await prisma.event.update({
      where: { id: e.id },
      data: { startsAt: soon, endsAt: new Date(soon.getTime() + 120 * 60_000) },
    });
    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ startsAt: soon.toISOString(), description: "We're at the north entrance." })
      .expect(200);
    const { body } = await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ startsAt: new Date(soon.getTime() + 60_000).toISOString() })
      .expect(400);
    expect(body.code).toBe('starts_too_soon');
  });

  // -------------------------------------------------------------------------
  // Hidden venues in near-me search
  // -------------------------------------------------------------------------

  it('matches a hidden venue in near-me search only on its rounded point', async () => {
    const host = await person('Noor');
    // Rounds to 51.05, -114.07: about 540 m north-west of the venue.
    const hall = await venueAt(51.04621, -114.06512);
    const tag = randomUUID().slice(0, 8);
    const hidden = await published(host.auth, {
      venueId: hall,
      title: `Quiet hall ${tag}`,
      visibility: 'approval',
      locationReveal: 'after_approval',
    });
    const open = await published(host.auth, { venueId: hall, title: `Open hall ${tag}` });
    const near = async (lat: number, lng: number) => {
      const { body } = await request(server())
        .get('/v1/explore')
        .query({ q: tag, lat, lng, radiusKm: 1 })
        .expect(200);
      return (body.items as { id: string; location: unknown; placeName: unknown }[]).map(
        (i) => i.id,
      );
    };

    // 800 m south-east of the venue: inside 1 km of it, about 1.3 km from the rounded point.
    const southEast = await near(51.04064, -114.05792);
    expect(southEast).toContain(open.id);
    expect(southEast).not.toContain(hidden.id);
    // On the rounded point the hidden event is found, still without a place.
    expect(await near(51.05, -114.07)).toContain(hidden.id);
    const { body } = await request(server()).get('/v1/explore').query({ q: tag }).expect(200);
    const card = body.items.find((i: { id: string }) => i.id === hidden.id);
    expect(card).toMatchObject({ placeName: null, location: null });
  });

  it('leaves an event starting exactly at the end of an explore range to the next range (D024)', async () => {
    const host = await person('Mei');
    const tag = randomUUID().slice(0, 8);
    const e = await published(host.auth, { title: `Midnight skate ${tag}` });
    const startsAt = (await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).startsAt;
    const found = async (to: Date) => {
      const { body } = await request(server())
        .get('/v1/explore')
        .query({
          q: tag,
          from: new Date(startsAt.getTime() - DAY).toISOString(),
          to: to.toISOString(),
        })
        .expect(200);
      return (body.items as { id: string }[]).map((i) => i.id);
    };
    expect(await found(startsAt)).not.toContain(e.id);
    expect(await found(new Date(startsAt.getTime() + 1))).toContain(e.id);
  });

  // -------------------------------------------------------------------------
  // Invite lists and quiet attendance
  // -------------------------------------------------------------------------

  it('never shows a friend who goes quietly, or only asked, as going on the invite list', async () => {
    const host = await person('Host');
    const maya = await person('Maya');
    const amina = await person('Amina');
    const lee = await person('Lee');
    await befriend(maya, amina);
    await befriend(maya, lee);
    await befriend(host, amina);
    const e = await published(host.auth, { guestsCanInvite: true });
    for (const p of [maya, amina, lee]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server())
      .patch(`/v1/events/${e.id}/participation`)
      .set(amina.auth)
      .send({ attendanceVisibility: 'quiet' })
      .expect(200);

    const states = async (who: Person) => {
      const { body } = await request(server())
        .get(`/v1/events/${e.id}/invitable`)
        .set(who.auth)
        .expect(200);
      return Object.fromEntries(
        (body as { person: { displayName: string }; state: string }[]).map((r) => [
          r.person.displayName,
          r.state,
        ]),
      );
    };
    expect(await states(maya)).toEqual({ Amina: 'can_invite', Lee: 'going' });
    // The host sees everyone going, as on the manage page.
    expect((await states(host)).Amina).toBe('going');
    // Sending to the quiet friend reads like any invite, so the count tells no
    // more than the list (F004); she is not told, being on the list already.
    const { body: sent } = await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(maya.auth)
      .send({ usernames: [amina.username] })
      .expect(200);
    expect(sent).toMatchObject({ sent: 1, skipped: 0 });
    expect((await states(maya)).Amina).toBe('invited');

    // A friend whose request is pending is not "going".
    const approval = await published(host.auth, { visibility: 'approval', guestsCanInvite: true });
    await befriend(host, lee);
    await request(server())
      .post(`/v1/events/${approval.id}/participation`)
      .set(lee.auth)
      .send({})
      .expect(200);
    const { body: hostList } = await request(server())
      .get(`/v1/events/${approval.id}/invitable`)
      .set(host.auth)
      .expect(200);
    expect(
      hostList.find((r: { person: { displayName: string } }) => r.person.displayName === 'Lee')
        .state,
    ).toBe('can_invite');
  });
});
