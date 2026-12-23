// Security review fixes (docs/security/review-2026-12.md), end to end. Each test
// names its ticket and fails without the fix.
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import type { Tx } from '../src/prisma/prisma.service.js';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.EMAIL_FROM = '';
process.env.MEDIA_MODERATION = 'none';
process.env.FIELD_ENCRYPTION = 'local';
process.env.LOCAL_FIELD_KEY = randomBytes(32).toString('base64');
process.env.TRUST_PROXY_HOPS = '1';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { Housekeeping } = await import('../src/worker/housekeeping.js');
const { MEDIA_STORAGE } = await import('../src/media/storage.js');
const { MediaService } = await import('../src/media/media.js');
const { MediaPurgeQueue, UNUSED_PHOTO_SWEEP } = await import('../src/media/purge.js');
const { SeriesMaterializer } = await import('../src/events/series-materializer.js');
const { ModerationService } = await import('../src/moderation/moderation.service.js');
const { ACCOUNT_DELETION_COVERAGE } = await import('../src/identity/account.js');
const { PLACES_PROVIDER } = await import('../src/venues/places.js');
const { LocalTokenVerifier } = await import('../src/auth/token-verifier.js');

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
  /** Recap photos (ADR 0050): the private prefix. */
  async putPrivate() {}
  async deletePrivate() {}
  async presignRead(id: string) {
    return `https://media.test/recaps/${id}.jpg?X-Amz-Signature=test`;
  }
  async discardUpload(id: string) {
    this.discarded.push(id);
  }
  async publish() {}
  async uploadedSize() {
    return null;
  }
  async presignUpload() {
    return 'http://example.invalid/upload';
  }
}

/** Google sometimes answers a details call with a newer id for the same place. */
class FakePlaces {
  name = 'fake';
  renamed = new Map<string, string>();
  async search() {
    return [];
  }
  async details(placeId: string) {
    const now = this.renamed.get(placeId);
    return now
      ? { placeId: now, name: 'Renamed Hall', address: '1 New St NE', lat: 51.05, lng: -114.06 }
      : null;
  }
}

describe('Security review fixes (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagIds: Record<string, string>;
  const storage = new FakeStorage();
  const places = new FakePlaces();
  const server = () => app.getHttpServer();

  async function relay() {
    const r = worker.get(OutboxRelay);
    for (let i = 0; i < 20 && (await r.relayBatch()) > 0; i++);
  }

  async function inbox(auth: Auth) {
    await relay();
    return (await request(server()).get('/v1/notifications').set(auth)).body.items as {
      kind: string;
      payload: Record<string, string>;
    }[];
  }

  let signIns = 0;
  async function signIn(email: string) {
    // Each sign-in comes from its own address, so the many people these tests
    // make don't run into the per-IP limit on the token route.
    signIns += 1;
    const ip = `198.51.${Math.floor(signIns / 250)}.${signIns % 250}`;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', ip)
      .send({ email })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    return auth;
  }

  async function person(name: string, email = `${randomUUID()}@example.com`): Promise<Person> {
    const auth = await signIn(email);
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

  async function event(host: Auth, overrides: Record<string, unknown> = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host)
      .send({
        title: `Security check ${randomUUID().slice(0, 8)}`,
        description: 'Coffee and a walk along the Bow.',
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
      })
      .expect(201);
    const { body } = await request(server())
      .post(`/v1/events/${draft.id}/publish`)
      .set(host)
      .expect(200);
    return body as { id: string; slug: string; title: string };
  }

  async function join(p: Person, eventId: string) {
    return request(server()).post(`/v1/events/${eventId}/participation`).set(p.auth).send({});
  }

  async function befriend(a: Person, b: Person) {
    await request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200);
    await request(server()).post(`/v1/people/${a.username}/save`).set(b.auth).send({}).expect(200);
  }

  async function block(blocker: Person, blocked: Person) {
    await request(server())
      .post(`/v1/people/${blocked.username}/block`)
      .set(blocker.auth)
      .send({})
      .expect((r) => expect([200, 201, 204]).toContain(r.status));
  }

  /** Moves an event into the past, as if it had happened. */
  async function endEvent(eventId: string) {
    await prisma.event.update({
      where: { id: eventId },
      data: {
        startsAt: new Date(Date.now() - 3 * 3600_000),
        endsAt: new Date(Date.now() - 60_000),
      },
    });
  }

  async function approvedMedia(
    ownerId: string,
    purpose: 'avatar' | 'event_cover' | 'community_cover',
  ) {
    const id = uuidv7();
    await prisma.media.create({
      data: {
        id,
        ownerId,
        purpose,
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${id}`,
        moderationStatus: 'approved',
      },
    });
    return id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(storage)
      .overrideProvider(PLACES_PROVIDER)
      .useValue(places)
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
    tagIds = Object.fromEntries(tags.map((t: { slug: string; id: string }) => [t.slug, t.id]));
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Security Test Hall', '3 Test Rd NE', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.06, 51.05), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  // T01 (API-1) ------------------------------------------------------------------

  it('T01: rate limits each forwarded client IP separately, not the proxy', async () => {
    const send = (ip: string) =>
      request(server())
        .post('/v1/onboarding/age-waitlist')
        .set('x-forwarded-for', ip)
        .send({ email: `${randomUUID()}@example.com`, consent: true });
    for (let i = 0; i < 5; i++) expect((await send('203.0.113.7')).status).toBe(204);
    expect((await send('203.0.113.7')).status).toBe(429);
    // Another caller behind the same load balancer is unaffected.
    expect((await send('198.51.100.9')).status).toBe(204);
  });

  it('T01: counts signed-in requests per user, so one user cannot use up everyone else', async () => {
    const greedy = await person('Greedy');
    const other = await person('Other');
    let status = 0;
    for (let i = 0; i < 130 && status !== 429; i++) {
      status = (await request(server()).get('/v1/me').set(greedy.auth)).status;
    }
    expect(status).toBe(429);
    await request(server()).get('/v1/me').set(other.auth).expect(200);
  });

  it('SOC-APP-25: the 31st refused token from one address in a minute is a 429', async () => {
    const valid = await person('Office');
    const bad = { authorization: 'Bearer not-a-real-token' };
    const from = (ip: string, auth: Auth) =>
      request(server()).get('/v1/me').set('x-forwarded-for', ip).set(auth);
    for (let i = 0; i < 30; i++) {
      const res = await from('203.0.113.25', bad);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('invalid_token');
    }
    const limited = await from('203.0.113.25', bad);
    expect(limited.status).toBe(429);
    // Still says why, so the web app can send the person to sign in again.
    expect(limited.body.code).toBe('invalid_token');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Someone else at the same address (an office, a campus) still gets in.
    await from('203.0.113.25', valid.auth).expect(200);
    // A bad token from another address is an ordinary 401.
    expect((await from('198.51.100.25', bad)).status).toBe(401);
  });

  // T02 (API-2) ------------------------------------------------------------------

  it('T02: hides quiet attendees from other guests, and lists nobody before the end', async () => {
    const host = await person('Host');
    const quiet = await person('Quiet');
    const open = await person('Open');
    const stranger = await person('Stranger');
    const e = await event(host.auth);
    for (const p of [quiet, open, stranger]) expect((await join(p, e.id)).status).toBe(200);
    await request(server())
      .patch(`/v1/events/${e.id}/participation`)
      .set(quiet.auth)
      .send({ attendanceVisibility: 'quiet' })
      .expect(200);

    // While the event is upcoming, joining does not reveal who else is going.
    const before = await request(server())
      .get(`/v1/events/${e.id}/people`)
      .set(stranger.auth)
      .expect(200);
    expect(before.body).toMatchObject({ ended: false, people: [] });

    await endEvent(e.id);
    const names = async (p: Person) =>
      (
        await request(server()).get(`/v1/events/${e.id}/people`).set(p.auth).expect(200)
      ).body.people.map((x: { person: { username: string } }) => x.person.username);
    const seen = await names(stranger);
    expect(seen).toContain(open.username);
    expect(seen).toContain(host.username);
    expect(seen).not.toContain(quiet.username);
    // The host sees everyone, as on the manage page.
    expect(await names(host)).toContain(quiet.username);
  });

  // T03 (API-3, WRK-6 block part; OQ-3 stricter reading) ----------------------

  it('T03: a block hides the host’s events in Explore, event pages and communities, and stops joins', async () => {
    const host = await person('Blocker');
    const blocked = await person('Blocked');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Inglewood Walkers ${randomUUID().slice(0, 6)}`,
        description: 'Morning walks by the river.',
        neighbourhood: 'Inglewood',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'public',
      })
      .expect(201);
    const e = await event(host.auth, { communityId: c.id });

    const explore = (p: Person) =>
      request(server()).get('/v1/explore').query({ q: e.title }).set(p.auth).expect(200);
    expect((await explore(blocked)).body.items.map((x: { id: string }) => x.id)).toContain(e.id);

    // Blocked by the host: the blocked person loses sight of the event.
    await block(host, blocked);
    expect((await explore(blocked)).body.items).toEqual([]);
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(blocked.auth).expect(404);
    await request(server())
      .get(`/v1/events/by-slug/${e.slug}/calendar.ics`)
      .set(blocked.auth)
      .expect(404);
    expect((await join(blocked, e.id)).status).toBe(403);
    const community = await request(server())
      .get(`/v1/communities/${c.slug}`)
      .set(blocked.auth)
      .expect(200);
    expect(community.body.upcoming.map((x: { id: string }) => x.id)).not.toContain(e.id);

    // The other direction too: someone who blocked a host doesn't see their events.
    const host2 = await person('Host Two');
    const blocker = await person('Blocker Two');
    const e2 = await event(host2.auth);
    await block(blocker, host2);
    await request(server()).get(`/v1/events/by-slug/${e2.slug}`).set(blocker.auth).expect(404);
    expect((await join(blocker, e2.id)).status).toBe(403);
  });

  it('T03: a block made after a save or invite was queued stops its delivery', async () => {
    const a = await person('Ana');
    const b = await person('Ben');
    await relay();
    await request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200);
    // b blocks a before the worker gets to the "saved you" message.
    await block(b, a);
    expect((await inbox(b.auth)).map((n) => n.kind)).not.toContain('saved_you');
  });

  // T06 (WRK-1) ------------------------------------------------------------------

  it('T06: deleting an account removes its public photos from the bucket and the CDN', async () => {
    const leaver = await person('Photo Leaver');
    const avatar = await approvedMedia(leaver.id, 'avatar');
    await prisma.profile.update({ where: { userId: leaver.id }, data: { avatarMediaId: avatar } });
    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await prisma.media.count({ where: { id: avatar } })).toBe(0);
    await relay();
    expect(storage.deleted).toContain(avatar);
    expect(storage.discarded).toContain(avatar);
  });

  it('T06: removing an event as a moderator removes its cover photo', async () => {
    const host = await person('Cover Host');
    const reporter = await person('Cover Reporter');
    const mod = await person('Cover Mod');
    await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const cover = await approvedMedia(host.id, 'event_cover');
    const e = await event(host.auth, { coverMediaId: cover });
    const { body: r } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: e.id, reason: 'hate' })
      .expect(201);
    await request(server())
      .post(`/v1/admin/reports/${r.id}/actions`)
      .set(mod.auth)
      .send({ action: 'remove_content', reason: 'Hateful imagery on the cover.' })
      .expect(200);
    expect(await prisma.media.count({ where: { id: cover } })).toBe(0);
    await relay();
    expect(storage.deleted).toContain(cover);
  });

  // D016: a photo that is removed or replaced leaves the bucket, unless still shown -----

  it('D016: removing or replacing a profile photo purges the old one, once', async () => {
    const p = await person('Photo Person');
    const first = await approvedMedia(p.id, 'avatar');
    const second = await approvedMedia(p.id, 'avatar');
    const set = (avatarMediaId: string | null) =>
      request(server()).patch('/v1/me/profile').set(p.auth).send({ avatarMediaId }).expect(200);
    await set(first);
    expect(await prisma.media.count({ where: { id: first } })).toBe(1);
    // Replaced.
    await set(second);
    expect(await prisma.media.count({ where: { id: first } })).toBe(0);
    expect(await prisma.media.count({ where: { id: second } })).toBe(1);
    // Removed.
    await set(null);
    expect(await prisma.media.count({ where: { id: second } })).toBe(0);
    await relay();
    expect(storage.deleted).toContain(first);
    expect(storage.deleted).toContain(second);
    // A save that leaves the photo as it is purges nothing.
    const third = await approvedMedia(p.id, 'avatar');
    await set(third);
    await request(server()).patch('/v1/me/profile').set(p.auth).send({ bio: 'Hi' }).expect(200);
    expect(await prisma.media.count({ where: { id: third } })).toBe(1);
  });

  it('D016: replacing an event cover purges it, but not while another event or a series still shows it', async () => {
    const host = await person('Cover Replacer');
    const next = () => approvedMedia(host.id, 'event_cover');
    const replace = (id: string, coverMediaId: string | null) =>
      request(server()).patch(`/v1/events/${id}`).set(host.auth).send({ coverMediaId }).expect(200);
    const exists = async (id: string) => (await prisma.media.count({ where: { id } })) === 1;

    // Alone: replaced, then removed.
    const one = await next();
    const e = await event(host.auth, { coverMediaId: one });
    const two = await next();
    await replace(e.id, two);
    expect(await exists(one)).toBe(false);
    await replace(e.id, null);
    expect(await exists(two)).toBe(false);

    // The same photo on two events: the first to change keeps it, the last to leave purges it.
    const shared = await next();
    const a = await event(host.auth, { coverMediaId: shared });
    const b = await event(host.auth, { coverMediaId: shared });
    await replace(a.id, null);
    expect(await exists(shared)).toBe(true);
    await replace(b.id, null);
    expect(await exists(shared)).toBe(false);

    // A series: every date and the template share one cover.
    const seriesCover = await next();
    const first = await event(host.auth, { repeat: 'weekly', coverMediaId: seriesCover });
    await relay();
    const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: first.id } });
    const dates = await prisma.event.findMany({
      where: { seriesId: seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(dates.length).toBeGreaterThan(2);
    expect(dates.every((d) => d.coverMediaId === seriesCover)).toBe(true);
    await replace(dates[0]!.id, await next());
    expect(await exists(seriesCover)).toBe(true);
    // Even with every date moved off it, the template still copies it onto new dates.
    for (const d of dates.slice(1)) await replace(d.id, null);
    expect(await exists(seriesCover)).toBe(true);
  });

  it('D016: replacing a community cover purges it', async () => {
    const host = await person('Community Cover');
    const first = await approvedMedia(host.id, 'community_cover');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Cover Club ${randomUUID().slice(0, 6)}`,
        description: 'Short walks, long talks.',
        neighbourhood: 'Mission',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'public',
        coverMediaId: first,
      })
      .expect(201);
    const second = await approvedMedia(host.id, 'community_cover');
    await request(server())
      .patch(`/v1/communities/${c.slug}`)
      .set(host.auth)
      .send({ coverMediaId: second })
      .expect(200);
    expect(await prisma.media.count({ where: { id: first } })).toBe(0);
    expect(await prisma.media.count({ where: { id: second } })).toBe(1);
    await relay();
    expect(storage.deleted).toContain(first);
  });

  it('D016: purging the same photo twice queues one purge, and a photo being attached is left alone', async () => {
    const owner = await person('Twice Purger');
    const queue = app.get(MediaPurgeQueue);
    const id = await approvedMedia(owner.id, 'event_cover');
    const run = () => prisma.$transaction((tx) => queue.purgeIfUnused(tx, id));
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(await prisma.outboxMessage.count({ where: { aggregateId: id } })).toBe(1);

    // A transaction attaching the photo holds its row; a purge meanwhile skips it.
    const held = await approvedMedia(owner.id, 'event_cover');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const hasLock = new Promise<void>((r) => (locked = r));
    const attaching = prisma.$transaction(async (tx) => {
      await app.get(MediaService).assertAttachable(tx, owner.id, held, 'event_cover');
      locked();
      await gate;
    });
    await hasLock;
    expect(await prisma.$transaction((tx) => queue.purgeIfUnused(tx, held))).toBe(0);
    release();
    await attaching;
    expect(await prisma.media.count({ where: { id: held } })).toBe(1);
  });

  // D016 review: staff takedowns, retries, lock order ------------------------------

  /**
   * Runs `body` in a transaction that stays open until `commit()` is called,
   * standing in for another request caught half way.
   */
  function holdOpen(body: (tx: Tx) => Promise<void>) {
    let commit!: () => void;
    const gate = new Promise<void>((r) => (commit = r));
    let ready!: () => void;
    const started = new Promise<void>((r) => (ready = r));
    const done = prisma.$transaction(
      async (tx) => {
        await body(tx);
        ready();
        await gate;
      },
      { timeout: 20_000 },
    );
    return { started, commit, done };
  }

  /**
   * Waits until a statement like `pattern` is waiting for a lock. Gives up after
   * about 3 s without failing: the test then fails on what it checks.
   */
  async function waitForLockWait(pattern: string, atLeast = 1) {
    for (let i = 0; i < 60; i++) {
      const [row] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query ILIKE ${pattern}`;
      if (row!.n >= atLeast) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async function moderator(name: string) {
    const mod = await person(name);
    await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    return mod;
  }

  /** Reports a target and has a moderator remove it, as staff do. */
  async function staffRemove(targetType: 'event' | 'community', targetId: string) {
    const reporter = await person('Photo Reporter');
    const mod = await moderator('Photo Mod');
    const { body: r } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType, targetId, reason: 'hate' })
      .expect(201);
    return () =>
      request(server())
        .post(`/v1/admin/reports/${r.id}/actions`)
        .set(mod.auth)
        .send({ action: 'remove_content', reason: 'Hateful imagery on the cover.' })
        .expect(200);
  }

  async function community(host: Person, coverMediaId: string | null) {
    const { body } = await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Bowness Walkers ${randomUUID().slice(0, 6)}`,
        description: 'Evening loops of Bowness Park.',
        neighbourhood: 'Bowness',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'public',
        coverMediaId,
      })
      .expect(201);
    return body as { id: string; slug: string };
  }

  const mediaExists = async (id: string) => (await prisma.media.count({ where: { id } })) === 1;
  const coverOf = async (eventId: string) =>
    (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).coverMediaId;

  it('D016: a photo staff removed with an event goes from the host’s other events and series too', async () => {
    const host = await person('Shared Cover Host');
    const cover = await approvedMedia(host.id, 'event_cover');
    const reported = await event(host.auth, { coverMediaId: cover });
    // The same photo on another upcoming event, a past one and a series.
    const fine = await event(host.auth, { coverMediaId: cover });
    const past = await event(host.auth, { coverMediaId: cover });
    await endEvent(past.id);
    const weekly = await event(host.auth, { repeat: 'weekly', coverMediaId: cover });
    await relay();
    const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: weekly.id } });
    expect(await prisma.event.count({ where: { seriesId: seriesId! } })).toBeGreaterThan(1);

    await (
      await staffRemove('event', reported.id)
    )();

    expect(await mediaExists(cover)).toBe(false);
    expect(await coverOf(fine.id)).toBeNull();
    expect(await coverOf(past.id)).toBeNull();
    expect(
      await prisma.event.count({ where: { seriesId: seriesId!, coverMediaId: { not: null } } }),
    ).toBe(0);
    await relay();
    expect(storage.deleted).toContain(cover);
  });

  it('D016: a community cover staff removed goes from the owner’s other communities too', async () => {
    const owner = await person('Shared Community Cover');
    const cover = await approvedMedia(owner.id, 'community_cover');
    const reported = await community(owner, cover);
    const other = await community(owner, cover);

    await (
      await staffRemove('community', reported.id)
    )();

    expect(await mediaExists(cover)).toBe(false);
    const after = await prisma.community.findUniqueOrThrow({ where: { id: other.id } });
    expect(after.coverMediaId).toBeNull();
    await relay();
    expect(storage.deleted).toContain(cover);
  });

  it('D016: a staff removal waits for the same photo being attached at that moment, then takes it from there too', async () => {
    const host = await person('Attach Race Host');
    const cover = await approvedMedia(host.id, 'event_cover');
    const reported = await event(host.auth, { coverMediaId: cover });
    const other = await event(host.auth);
    const remove = await staffRemove('event', reported.id);

    // The host is putting the photo on their other event: checked, not yet saved.
    const attach = holdOpen(async (tx) => {
      await app.get(MediaService).assertAttachable(tx, host.id, cover, 'event_cover');
      await tx.event.update({ where: { id: other.id }, data: { coverMediaId: cover } });
    });
    await attach.started;
    // `then` sends the request now; supertest waits for it otherwise.
    const removing = remove().then((r) => r);
    await waitForLockWait('%FROM media WHERE id%FOR UPDATE%');
    attach.commit();
    await attach.done;
    await removing;

    expect(await mediaExists(cover)).toBe(false);
    expect(await coverOf(other.id)).toBeNull();
  });

  it('D016: housekeeping purges a photo both its events dropped at the same moment', async () => {
    const host = await person('Both Dropped');
    const shared = await approvedMedia(host.id, 'event_cover');
    const a = await event(host.auth, { coverMediaId: shared });
    const b = await event(host.auth, { coverMediaId: shared });

    // Event a's edit holds the photo while it checks, and sees b still using it.
    const dropA = holdOpen(async (tx) => {
      await tx.$queryRaw`SELECT id FROM media WHERE id = ${shared}::uuid FOR UPDATE`;
      await tx.event.update({ where: { id: a.id }, data: { coverMediaId: null } });
    });
    await dropA.started;
    // Meanwhile b drops it too, and its purge skips the held row.
    await request(server())
      .patch(`/v1/events/${b.id}`)
      .set(host.auth)
      .send({ coverMediaId: null })
      .expect(200);
    dropA.commit();
    await dropA.done;
    expect(await mediaExists(shared)).toBe(true);

    // Uploaded today: left alone, as an upload for a form not yet sent would be.
    await worker.get(Housekeeping).run();
    expect(await mediaExists(shared)).toBe(true);

    // A day on, housekeeping finds nothing shows it and purges it.
    await prisma.$executeRaw`UPDATE media SET created_at = now() - interval '25 hours' WHERE id = ${shared}::uuid`;
    await worker.get(Housekeeping).run();
    expect(await mediaExists(shared)).toBe(false);
    await relay();
    expect(storage.deleted).toContain(shared);
  });

  it('D016: housekeeping keeps an old photo that a past event, a series template or a profile still shows', async () => {
    const host = await person('Old Photos Kept');
    const pastCover = await approvedMedia(host.id, 'event_cover');
    const past = await event(host.auth, { coverMediaId: pastCover });
    await endEvent(past.id);
    // A series whose dates all moved off the cover: the template still copies it.
    const templateCover = await approvedMedia(host.id, 'event_cover');
    const weekly = await event(host.auth, { repeat: 'weekly', coverMediaId: templateCover });
    await relay();
    const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: weekly.id } });
    await prisma.event.updateMany({
      where: { seriesId: seriesId! },
      data: { coverMediaId: null },
    });
    const avatar = await approvedMedia(host.id, 'avatar');
    await request(server())
      .patch('/v1/me/profile')
      .set(host.auth)
      .send({ avatarMediaId: avatar })
      .expect(200);
    const ids = [pastCover, templateCover, avatar];
    await prisma.$executeRaw`UPDATE media SET created_at = now() - interval '3 days' WHERE id = ANY(${ids}::uuid[])`;

    await worker.get(Housekeeping).run();
    for (const id of ids) expect(await mediaExists(id)).toBe(true);
  });

  it('D016: housekeeping sweeps only the kinds of photo it is told to', async () => {
    const p = await person('Kinds Kept');
    const avatar = await approvedMedia(p.id, 'avatar');
    await prisma.$executeRaw`UPDATE media SET created_at = now() - interval '2 days' WHERE id = ${avatar}::uuid`;
    // A kind not marked as swept (a new one such as a recap) stays, used or not.
    UNUSED_PHOTO_SWEEP.avatar = false;
    try {
      await worker.get(Housekeeping).run();
    } finally {
      UNUSED_PHOTO_SWEEP.avatar = true;
    }
    expect(await mediaExists(avatar)).toBe(true);
    await worker.get(Housekeeping).run();
    expect(await mediaExists(avatar)).toBe(false);
  });

  it('D016: a photo housekeeping cannot purge does not stop the other photos or the sweeps after it', async () => {
    const p = await person('Sweep Errors');
    const bad = await approvedMedia(p.id, 'event_cover');
    const good = await approvedMedia(p.id, 'event_cover');
    await prisma.$executeRaw`UPDATE media SET created_at = now() - interval '2 days' WHERE id = ANY(${[bad, good]}::uuid[])`;
    const queue = worker.get(MediaPurgeQueue);
    const real = queue.purgeIfUnused.bind(queue);
    const failing = vi.spyOn(queue, 'purgeIfUnused').mockImplementation(async (tx, id) => {
      if (id === bad) throw new Error('database hiccup');
      return real(tx, id);
    });
    const series = vi.spyOn(worker.get(SeriesMaterializer), 'sweep');
    try {
      await worker.get(Housekeeping).run();
      expect(await mediaExists(bad)).toBe(true);
      expect(await mediaExists(good)).toBe(false);
      expect(series).toHaveBeenCalledTimes(1);

      // A whole sweep that throws: logged, and the ones after it still run.
      const broken = vi.spyOn(queue, 'purgeUnused').mockRejectedValue(new Error('database gone'));
      try {
        await worker.get(Housekeeping).run();
      } finally {
        broken.mockRestore();
      }
      expect(series).toHaveBeenCalledTimes(2);
    } finally {
      failing.mockRestore();
      series.mockRestore();
    }
  });

  it('D016: two staff removals of events sharing a photo at the same moment both go through', async () => {
    const host = await person('Twin Removal Host');
    const cover = await approvedMedia(host.id, 'event_cover');
    const e1 = await event(host.auth, { coverMediaId: cover });
    const e2 = await event(host.auth, { coverMediaId: cover });
    const remove1 = await staffRemove('event', e1.id);
    const remove2 = await staffRemove('event', e2.id);

    // An attach holds the photo, so the first removal locks its event and waits
    // for it; the second waits for the first before locking anything. Before
    // the photo lock (`reserveTakeDown`) each held its own event and needed the
    // other's (the photo's row going clears both covers).
    const attach = holdOpen(async (tx) => {
      await tx.$queryRaw`SELECT id FROM media WHERE id = ${cover}::uuid FOR SHARE`;
    });
    await attach.started;
    const first = remove1().then((r) => r);
    const second = remove2().then((r) => r);
    await waitForLockWait('%FROM media WHERE id%FOR UPDATE%');
    await waitForLockWait('%pg_advisory_xact_lock%media-takedown%');
    attach.commit();
    await attach.done;
    await Promise.all([first, second]);

    expect(await mediaExists(cover)).toBe(false);
    for (const e of [e1, e2]) {
      expect(
        (await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).removedAt,
      ).not.toBeNull();
    }
  });

  it('D016: two staff removals of events sharing a photo never deadlock, so neither runs twice', async () => {
    const host = await person('Twin Removal Order Host');
    const cover = await approvedMedia(host.id, 'event_cover');
    const e1 = await event(host.auth, { coverMediaId: cover });
    const e2 = await event(host.auth, { coverMediaId: cover });
    const remove1 = await staffRemove('event', e1.id);
    const remove2 = await staffRemove('event', e2.id);
    // Each transaction a removal runs; a deadlock shows as a third.
    const runs = vi.spyOn(
      app.get(ModerationService) as unknown as { actTx: () => Promise<void> },
      'actTx',
    );
    try {
      // Both are made to queue on the photo at once, the order the deadlock came from.
      const attach = holdOpen(async (tx) => {
        await tx.$queryRaw`SELECT id FROM media WHERE id = ${cover}::uuid FOR SHARE`;
      });
      await attach.started;
      const first = remove1().then((r) => r);
      await waitForLockWait('%FROM media WHERE id%FOR UPDATE%');
      const second = remove2().then((r) => r);
      await waitForLockWait('%pg_advisory_xact_lock%media-takedown%');
      attach.commit();
      await attach.done;
      await Promise.all([first, second]);
      expect(runs).toHaveBeenCalledTimes(2);
    } finally {
      runs.mockRestore();
    }
    expect(await mediaExists(cover)).toBe(false);
  });

  it('D016: deleting a draft purges its cover', async () => {
    const host = await person('Draft Deleter');
    const cover = await approvedMedia(host.id, 'event_cover');
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send({
        title: `Draft ${randomUUID().slice(0, 8)}`,
        description: 'Coffee and a walk along the Bow.',
        venueId,
        startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
        durationMinutes: 120,
        minSpots: 1,
        maxSpots: 20,
        visibility: 'open',
        locationReveal: 'public',
        tagIds: [tagIds['board-games']],
        repeat: 'none',
        coverMediaId: cover,
      })
      .expect(201);
    await request(server())
      .post(`/v1/events/${draft.id}/cancel`)
      .set(host.auth)
      .send({})
      .expect(404);
    expect(await prisma.event.count({ where: { id: draft.id } })).toBe(0);
    expect(await mediaExists(cover)).toBe(false);
  });

  it('D016: a community edit purges the cover it actually replaced, not one read before another edit', async () => {
    const owner = await person('Community Race');
    const first = await approvedMedia(owner.id, 'community_cover');
    const between = await approvedMedia(owner.id, 'community_cover');
    const last = await approvedMedia(owner.id, 'community_cover');
    const c = await community(owner, first);

    // Another edit, not yet committed, moves the cover from `first` to `between`.
    const earlier = holdOpen(async (tx) => {
      await tx.$queryRaw`SELECT id FROM communities WHERE id = ${c.id}::uuid FOR UPDATE`;
      await tx.community.update({ where: { id: c.id }, data: { coverMediaId: between } });
    });
    await earlier.started;
    const editing = request(server())
      .patch(`/v1/communities/${c.slug}`)
      .set(owner.auth)
      .send({ coverMediaId: last })
      .then((r) => r);
    await waitForLockWait('%communities%');
    earlier.commit();
    await earlier.done;
    expect((await editing).status).toBe(200);

    // This edit replaced `between`, so that is the one it purges.
    expect(await mediaExists(between)).toBe(false);
    expect(await mediaExists(last)).toBe(true);
  });

  it('D016: a profile save takes the profile before the photo, as account deletion does', async () => {
    const p = await person('Lock Order');
    const avatar = await approvedMedia(p.id, 'avatar');

    // Account deletion holds the profile row and is about to delete the person's photos.
    const deletion = holdOpen(async (tx) => {
      await tx.$queryRaw`SELECT user_id FROM profiles WHERE user_id = ${p.id}::uuid FOR UPDATE`;
    });
    await deletion.started;
    const saving = request(server())
      .patch('/v1/me/profile')
      .set(p.auth)
      .send({ avatarMediaId: avatar })
      .then((r) => r);
    await waitForLockWait('%profiles%');
    // The waiting save must not be holding the photo: deletion could never get it.
    const photoFree =
      await prisma.$queryRaw`SELECT id FROM media WHERE id = ${avatar}::uuid FOR UPDATE NOWAIT`
        .then(() => true)
        .catch(() => false);
    deletion.commit();
    await deletion.done;
    expect((await saving).status).toBe(200);
    expect(photoFree).toBe(true);
  });

  // T07 (WRK-4, WRK-5, WRK-15) ---------------------------------------------------

  it('T07: account deletion clears every table that refers to the person, or keeps it on purpose', async () => {
    // Every uuid column that can hold a user id must be classified. A new one
    // that isn't fails here until account deletion handles it.
    const notUserRefs = new Set([
      'id',
      'event_id',
      'tag_id',
      'city_id',
      'home_city_id',
      'venue_id',
      'vendor_id',
      'booking_id',
      'community_id',
      'crew_id',
      'consent_id',
      'report_id',
      'participation_id',
      'series_id',
      'cover_media_id',
      'avatar_media_id',
      'parent_id',
      'met_at_event_id',
      'job_id',
      'payment_id',
      'payment_method_id',
      'payment_account_id',
      'transaction_id',
      'message_id',
      // audit_log_unshipped: an audit row id (ADR 0057).
      'audit_id',
      'media_id',
      'recap_id',
    ]);
    const columns = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'uuid'`;
    const classified = new Set([
      ...ACCOUNT_DELETION_COVERAGE.cleared,
      ...Object.keys(ACCOUNT_DELETION_COVERAGE.retained),
    ]);
    const unclassified = columns
      .filter((c) => !notUserRefs.has(c.column_name))
      .map((c) => `${c.table_name}.${c.column_name}`)
      .filter((c) => !classified.has(c));
    expect(unclassified).toEqual([]);

    // A person who touched every one of those tables.
    const leaver = await person('Leaver');
    const friend = await person('Friend');
    const host = await person('Other Host');
    await befriend(leaver, friend);
    await block(friend, leaver);
    await request(server())
      .post(`/v1/people/${host.username}/mute-invites`)
      .set(leaver.auth)
      .send({})
      .expect((r) => expect(r.ok).toBe(true));
    await prisma.userRole.create({ data: { userId: leaver.id, role: 'moderator' } });
    const series = await event(leaver.auth, { repeat: 'weekly' });
    const inProgress = await event(leaver.auth);
    await join(host, inProgress.id);
    await prisma.event.update({
      where: { id: inProgress.id },
      data: { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() + 3600_000) },
    });
    const theirs = await event(host.auth, { visibility: 'approval' });
    await request(server())
      .post(`/v1/events/${theirs.id}/participation`)
      .set(leaver.auth)
      .send({ note: 'I play every week at the Bridgeland hall.' })
      .expect(200);
    const past = await event(host.auth);
    await join(leaver, past.id);
    await endEvent(past.id);
    await request(server())
      .put(`/v1/events/${past.id}/feedback`)
      .set(leaver.auth)
      .send({ wouldGoAgain: false, note: 'The host was rude to me.' })
      .expect(200);
    await prisma.eventCohost.create({ data: { eventId: theirs.id, userId: leaver.id } });
    await prisma.eventInvite.create({
      data: { eventId: theirs.id, fromUserId: host.id, toUserId: leaver.id },
    });
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Ramsay Readers ${randomUUID().slice(0, 6)}`,
        description: 'A book a month.',
        neighbourhood: 'Ramsay',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'public',
      })
      .expect(201);
    await prisma.communityAnnouncement.create({
      data: { communityId: c.id, authorId: leaver.id, body: 'See you Thursday.' },
    });
    // A venue that muted the person's requests (ADR 0049).
    const vendor = await prisma.vendor.create({
      data: {
        name: 'Bridgeland Community Hall',
        checkMethod: 'phone_callback',
        checkedAt: new Date(),
        checkNote: 'Called the number on the hall website.',
      },
    });
    await prisma.vendorMutedHost.create({ data: { vendorId: vendor.id, userId: leaver.id } });
    await relay();

    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);

    for (const col of ACCOUNT_DELETION_COVERAGE.cleared) {
      const [table, column] = col.split('.');
      const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "${table}" WHERE "${column}" = $1::uuid`,
        leaver.id,
      );
      expect({ col, n: Number(rows[0]?.n) }).toEqual({ col, n: 0 });
    }
    // Kept rows keep nothing the person wrote.
    const parts = await prisma.participation.findMany({
      where: { userId: leaver.id },
      include: { feedback: true },
    });
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every((p) => p.requestNote === null && !p.feedback?.privateNote)).toBe(true);
    // The in-progress event is called off, and the series makes no more events.
    expect((await prisma.event.findUniqueOrThrow({ where: { id: inProgress.id } })).status).toBe(
      'cancelled_by_host',
    );
    expect((await prisma.event.findUniqueOrThrow({ where: { id: series.id } })).seriesId).toBe(
      null,
    );
  });

  it('G006: deleting the owner hands a community other hosts run to the longest-standing active host', async () => {
    const owner = await person('Owner Leaving');
    const suspended = await person('Suspended Host');
    const host = await person('Staying Host');
    const later = await person('Later Host');
    async function community(name: string) {
      const { body } = await request(server())
        .post('/v1/communities')
        .set(owner.auth)
        .send({
          name: `${name} ${randomUUID().slice(0, 6)}`,
          description: 'We meet most weeks in Inglewood.',
          tagIds: [tagIds['board-games']],
          joinPolicy: 'open',
          memberListVisibility: 'public',
        })
        .expect(201);
      return body as { id: string };
    }
    const shared = await community('Inglewood Board Games');
    const alone = await community('Bridgeland Chess');
    const t = Date.now() - 30 * DAY;
    // The suspended host joined first, so they would be picked if they counted.
    await prisma.communityMember.createMany({
      data: [
        { communityId: shared.id, userId: suspended.id, role: 'host', joinedAt: new Date(t) },
        { communityId: shared.id, userId: host.id, role: 'host', joinedAt: new Date(t + DAY) },
        { communityId: shared.id, userId: later.id, role: 'host', joinedAt: new Date(t + 2 * DAY) },
      ],
    });
    await prisma.user.update({ where: { id: suspended.id }, data: { status: 'suspended' } });

    await request(server())
      .post('/v1/me/delete-account')
      .set(owner.auth)
      .send({ confirm: true })
      .expect(204);

    expect((await prisma.community.findUniqueOrThrow({ where: { id: shared.id } })).status).toBe(
      'active',
    );
    expect((await prisma.community.findUniqueOrThrow({ where: { id: alone.id } })).status).toBe(
      'archived',
    );
    const roles = await prisma.communityMember.findMany({
      where: { communityId: shared.id },
      select: { userId: true, role: true },
    });
    expect(new Map(roles.map((r) => [r.userId, r.role]))).toEqual(
      new Map([
        [suspended.id, 'host'],
        [host.id, 'owner'],
        [later.id, 'host'],
      ]),
    );
    const audit = await prisma.auditLogEntry.findMany({
      where: {
        subjectType: 'user',
        subjectId: host.id,
        action: { in: ['community.owner_assigned', 'role.granted'] },
      },
    });
    expect(audit.map((a) => a.action)).toEqual(['community.owner_assigned']);
    expect(audit[0]?.metadata).toMatchObject({ communityId: shared.id });
  });

  it('G011: deleting an account removes the under-18 waitlist entry under its email', async () => {
    const email = `${randomUUID()}@example.com`;
    // The waitlist was joined at 17, written differently; both columns are citext.
    await prisma.ageWaitlistEntry.create({
      data: { email: email.toUpperCase(), policyVersion: 'test' },
    });
    const other = await prisma.ageWaitlistEntry.create({
      data: { email: `${randomUUID()}@example.com`, policyVersion: 'test' },
    });
    const leaver = await person('Waitlisted Once', email);
    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await prisma.ageWaitlistEntry.count({ where: { email } })).toBe(0);
    expect(await prisma.ageWaitlistEntry.count({ where: { id: other.id } })).toBe(1);
  });

  it('T07: a block survives the blocked person deleting their account and signing up again', async () => {
    const email = `${randomUUID()}@example.com`;
    const pest = await person('Pest', email);
    const target = await person('Target');
    await block(target, pest);
    await request(server())
      .post('/v1/me/delete-account')
      .set(pest.auth)
      .send({ confirm: true })
      .expect(204);
    // Same email, new account. (The old row's subject was replaced on deletion,
    // so even the same local-auth subject makes a new user.)
    const again = await person('Pest Again', email.toUpperCase());
    expect(again.id).not.toBe(pest.id);
    await request(server()).get(`/v1/people/${target.username}`).set(again.auth).expect(404);
    expect(await prisma.block.count({ where: { blockerId: target.id, blockedId: again.id } })).toBe(
      1,
    );
  });

  it('T07: messages in flight for a deleted account create no inbox rows', async () => {
    const saver = await person('Saver');
    const leaver = await person('Gone');
    await relay();
    await request(server())
      .post(`/v1/people/${leaver.username}/save`)
      .set(saver.auth)
      .send({})
      .expect(200);
    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);
    await relay();
    expect(await prisma.notification.count({ where: { userId: leaver.id } })).toBe(0);
  });

  // T09 (API-4, API-5; OQ-4 proposed) --------------------------------------------

  it('T09: moderators cannot suspend staff or themselves; admins can suspend moderators', async () => {
    const mod = await person('Mod');
    const mod2 = await person('Mod Two');
    const admin = await person('Admin');
    await prisma.userRole.createMany({
      data: [
        { userId: mod.id, role: 'moderator' },
        { userId: mod2.id, role: 'moderator' },
        { userId: admin.id, role: 'admin' },
      ],
    });
    const suspend = (actor: Person, target: Person) =>
      request(server())
        .post(`/v1/admin/users/${target.id}/suspend`)
        .set(actor.auth)
        .send({ reason: 'Testing staff safety rules.' });
    expect((await suspend(mod, admin)).status).toBe(403);
    expect((await suspend(mod, mod2)).status).toBe(403);
    expect((await suspend(mod, mod)).status).toBe(403);
    expect((await suspend(admin, admin)).status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).status).toBe(
      'active',
    );
    expect((await suspend(admin, mod2)).status).toBe(200);

    // The report path has the same rule.
    const reporter = await person('Reporter');
    const { body: r } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'user', targetId: admin.id, reason: 'other' })
      .expect(201);
    await request(server())
      .post(`/v1/admin/reports/${r.id}/actions`)
      .set(mod.auth)
      .send({ action: 'suspend', reason: 'Trying to lock out an admin.' })
      .expect(403);
  });

  // SOC-APP-18 (ADR 0054) -----------------------------------------------------------

  it('SOC-APP-18: destructive staff actions need a recent sign-in; staff sessions have a cap', async () => {
    const mod = await person('Step-up Mod');
    const target = await person('Step-up Target');
    await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const local = new LocalTokenVerifier(process.env.LOCAL_AUTH_SECRET!);
    const sub = `local-${createHash('sha256').update(mod.email).digest('hex').slice(0, 24)}`;
    const signedInAgo = async (seconds: number) => ({
      authorization: `Bearer ${await local.sign(
        { sub, email: mod.email },
        Math.floor(Date.now() / 1000) - seconds,
      )}`,
    });
    const elevenMinutes = await signedInAgo(11 * 60);
    const thirteenHours = await signedInAgo(13 * 60 * 60);

    const reporter = await person('Step-up Reporter');
    const { body: r } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'user', targetId: target.id, reason: 'spam' })
      .expect(201);
    const act = (auth: Auth, action: string) =>
      request(server())
        .post(`/v1/admin/reports/${r.id}/actions`)
        .set(auth)
        .send({ action, reason: 'Step-up check.' });

    // Eleven minutes after signing in: reading and routine actions work...
    await request(server()).get('/v1/admin/reports').set(elevenMinutes).expect(200);
    expect((await act(elevenMinutes, 'warn')).status).toBe(200);
    // ...suspending, by either route, does not, and nothing changes.
    const refused = await act(elevenMinutes, 'suspend');
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: 'recent_sign_in_required', maxAgeSeconds: 600 });
    await request(server())
      .post(`/v1/admin/users/${target.id}/suspend`)
      .set(elevenMinutes)
      .send({ reason: 'Step-up check.' })
      .expect(403);
    // An action name the API does not know is treated as destructive (fails closed).
    expect((await act(elevenMinutes, 'erase')).body.code).toBe('recent_sign_in_required');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe(
      'active',
    );

    // A sign-in older than the staff cap is refused even for reading.
    expect(
      (await request(server()).get('/v1/admin/reports').set(thirteenHours).expect(403)).body.code,
    ).toBe('recent_sign_in_required');

    // A token with no auth_time at all is refused (fails closed).
    const { SignJWT } = await import('jose');
    const noAuthTime = await new SignJWT({ email: mod.email, token_use: 'id' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer('outpost-local')
      .setAudience('outpost-local')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(process.env.LOCAL_AUTH_SECRET!));
    await request(server())
      .get('/v1/admin/reports')
      .set({ authorization: `Bearer ${noAuthTime}` })
      .expect(403);

    // A non-staff caller with an old sign-in still only learns "forbidden".
    expect(
      (await request(server()).get('/v1/admin/reports').set(reporter.auth).expect(403)).body.code,
    ).toBe('forbidden');

    // Signing in again (a fresh token) lets the suspension through.
    await request(server())
      .post(`/v1/admin/users/${target.id}/suspend`)
      .set(mod.auth)
      .send({ reason: 'Step-up check.' })
      .expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe(
      'suspended',
    );
  });

  it('T09: restore puts back the real status and never revives a deleted account', async () => {
    const admin = await person('Restorer');
    await prisma.userRole.create({ data: { userId: admin.id, role: 'admin' } });
    const restore = (id: string) =>
      request(server())
        .post(`/v1/admin/users/${id}/restore`)
        .set(admin.auth)
        .send({ reason: 'Appeal accepted.' });

    // Suspended before passing the 18+ check: goes back to onboarding, not active.
    const auth = await signIn(`${randomUUID()}@example.com`);
    const me = await request(server()).get('/v1/me').set(auth);
    await prisma.user.update({ where: { id: me.body.id }, data: { status: 'suspended' } });
    expect((await restore(me.body.id)).body).toEqual({ status: 'pending_onboarding' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: me.body.id } })).status).toBe(
      'pending_onboarding',
    );

    // A deleted account stays deleted, through the report path too.
    const gone = await person('Deleted');
    const reporter = await person('Reporter');
    const { body: r } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'user', targetId: gone.id, reason: 'spam' })
      .expect(201);
    await request(server())
      .post('/v1/me/delete-account')
      .set(gone.auth)
      .send({ confirm: true })
      .expect(204);
    await request(server())
      .post(`/v1/admin/reports/${r.id}/actions`)
      .set(admin.auth)
      .send({ action: 'restore', reason: 'Trying to revive a deleted account.' })
      .expect(404);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: gone.id } })).status).toBe(
      'deleted',
    );
  });

  // T10 (API-6, WRK-6 mute part) ---------------------------------------------------

  it('T10: the invite list does not reveal a mute, and a later mute stops delivery', async () => {
    const inviter = await person('Inviter');
    const muter = await person('Muter');
    const late = await person('Late Muter');
    await befriend(inviter, muter);
    await befriend(inviter, late);
    const e = await event(inviter.auth);
    await request(server())
      .post(`/v1/people/${inviter.username}/mute-invites`)
      .set(muter.auth)
      .send({})
      .expect((r) => expect(r.ok).toBe(true));

    const list = await request(server())
      .get(`/v1/events/${e.id}/invitable`)
      .set(inviter.auth)
      .expect(200);
    const state = (p: Person) =>
      list.body.find((x: { person: { username: string } }) => x.person.username === p.username)
        ?.state;
    expect(state(muter)).toBe('can_invite');
    expect(JSON.stringify(list.body)).not.toContain('muted_you');

    await relay();
    await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(inviter.auth)
      .send({ usernames: [muter.username, late.username] })
      .expect(200);
    // The second friend mutes after the invite was queued, before delivery.
    await request(server())
      .post(`/v1/people/${inviter.username}/mute-invites`)
      .set(late.auth)
      .send({})
      .expect((r) => expect(r.ok).toBe(true));
    expect((await inbox(muter.auth)).map((n) => n.kind)).not.toContain('invited');
    expect((await inbox(late.auth)).map((n) => n.kind)).not.toContain('invited');
  });

  // T11 (API-7, API-11, WRK-9) --------------------------------------------------

  it('T11: tag requests are limited per person per hour', async () => {
    const asker = await person('Tag Asker');
    const ask = (p: Person, i: number) =>
      request(server())
        .post('/v1/tag-requests')
        .set(p.auth)
        .send({ label: `Pickleball ${i}`, category: 'activity' });
    for (let i = 0; i < 10; i++) expect((await ask(asker, i)).status).toBe(201);
    expect((await ask(asker, 10)).status).toBe(429);
    // Someone else still has their own allowance.
    expect((await ask(await person('Other Asker'), 0)).status).toBe(201);
  });

  it('T11: reporting the same thing twice keeps one open report', async () => {
    const reporter = await person('Reporter');
    const target = await person('Reported');
    const send = () =>
      request(server())
        .post('/v1/reports')
        .set(reporter.auth)
        .send({ targetType: 'user', targetId: target.id, reason: 'spam' })
        .expect(201);
    const first = await send();
    const second = await send();
    expect(second.body.id).toBe(first.body.id);
    expect(await prisma.report.count({ where: { reporterId: reporter.id } })).toBe(1);
  });

  it('T11: reports sent at the same moment still keep one open report (D032)', async () => {
    const reporter = await person('Burst Reporter');
    const target = await person('Burst Reported');
    const sent = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(server())
          .post('/v1/reports')
          .set(reporter.auth)
          .send({ targetType: 'user', targetId: target.id, reason: 'spam' }),
      ),
    );
    expect(sent.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(new Set(sent.map((r) => r.body.id)).size).toBe(1);
    expect(await prisma.report.count({ where: { reporterId: reporter.id } })).toBe(1);
  });

  it('T11: a person can hold at most ten open upload tickets', async () => {
    const uploader = await person('Uploader');
    const ticket = () =>
      request(server())
        .post('/v1/media')
        .set(uploader.auth)
        .send({ purpose: 'avatar', contentType: 'image/jpeg', byteSize: 1000 });
    for (let i = 0; i < 10; i++) expect((await ticket()).status).toBe(201);
    expect((await ticket()).status).toBe(429);
    expect(await prisma.media.count({ where: { ownerId: uploader.id } })).toBe(10);
  });

  it('T11: saving, unsaving and saving again tells the other person once', async () => {
    const saver = await person('Repeat Saver');
    const saved = await person('Saved Once');
    const save = () =>
      request(server()).post(`/v1/people/${saved.username}/save`).set(saver.auth).send({});
    await save().expect(200);
    await relay();
    await request(server())
      .delete(`/v1/people/${saved.username}/save`)
      .set(saver.auth)
      .expect((r) => expect(r.ok).toBe(true));
    await save().expect(200);
    const told = (await inbox(saved.auth)).filter((n) => n.kind === 'saved_you');
    expect(told).toHaveLength(1);
  });

  it('T11: two invite requests at once cannot pass the daily cap together', async () => {
    const host = await person('Busy Inviter');
    const e = await event(host.auth);
    const friends: Person[] = [];
    for (let i = 0; i < 32; i++) friends.push(await person(`Friend ${i}`));
    await prisma.friendship.createMany({
      data: friends.map((f) =>
        host.id < f.id
          ? { userLowId: host.id, userHighId: f.id }
          : { userLowId: f.id, userHighId: host.id },
      ),
    });
    const send = (group: Person[]) =>
      request(server())
        .post(`/v1/events/${e.id}/invites`)
        .set(host.auth)
        .send({ usernames: group.map((f) => f.username) });
    // 16 + 16 is over the cap of 30; checked one after the other, the second fails.
    const results = await Promise.all([send(friends.slice(0, 16)), send(friends.slice(16))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.eventInvite.count({ where: { fromUserId: host.id } })).toBe(16);
  });

  it('C020: people already invited do not count against the daily cap when invited again', async () => {
    const host = await person('Crew Inviter');
    const e = await event(host.auth);
    const friends: Person[] = [];
    for (let i = 0; i < 28; i++) friends.push(await person(`Climber ${i}`));
    await prisma.friendship.createMany({
      data: friends.map((f) =>
        host.id < f.id
          ? { userLowId: host.id, userHighId: f.id }
          : { userLowId: f.id, userHighId: host.id },
      ),
    });
    const send = (group: Person[]) =>
      request(server())
        .post(`/v1/events/${e.id}/invites`)
        .set(host.auth)
        .send({ usernames: group.map((f) => f.username) });
    await send(friends.slice(0, 25)).expect(200);
    // 5 left today: the 25 already invited and 3 new ones go through, as 3 invites.
    const { body } = await send(friends).expect(200);
    expect(body).toEqual({ sent: 3, skipped: 25, remainingToday: 2 });
    expect(await prisma.eventInvite.count({ where: { fromUserId: host.id } })).toBe(28);
  });

  // T19 (API-12, WRK-16) --------------------------------------------------------

  it('T19: search treats % and _ as plain characters', async () => {
    const host = await person('Wildcard Host');
    const tag = randomUUID().replace(/-/g, '').slice(0, 8);
    const exact = await event(host.auth, { title: `Wild_${tag} night` });
    const other = await event(host.auth, { title: `Wildx${tag} night` });
    const found = await request(server())
      .get('/v1/explore')
      .query({ q: `Wild_${tag}` })
      .set(host.auth)
      .expect(200);
    const ids = found.body.items.map((x: { id: string }) => x.id);
    expect(ids).toContain(exact.id);
    expect(ids).not.toContain(other.id);

    await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Percent ${tag}`,
        description: 'Anything goes.',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'public',
      })
      .expect(201);
    const all = await request(server()).get('/v1/communities').query({ q: '%%%' }).expect(200);
    expect(all.body).toEqual([]);
  });

  it('T19: malformed query strings are a 400, not a 500', async () => {
    const p = await person('Query Tester');
    await request(server()).get('/v1/venues/search?q=hall&q=park').set(p.auth).expect(400);
    await request(server()).get('/v1/communities?q=a&q=b').expect(400);
    await request(server())
      .get('/v1/notifications')
      .query({ before: 'not a date' })
      .set(p.auth)
      .expect(400);
    await prisma.userRole.create({ data: { userId: p.id, role: 'admin' } });
    await request(server())
      .get('/v1/admin/reports')
      .query({ status: 'bogus' })
      .set(p.auth)
      .expect(400);
    await request(server())
      .get('/v1/admin/reports')
      .query({ status: 'open' })
      .set(p.auth)
      .expect(200);
  });

  it('T19: approving a tag whose label has no letters or digits is refused', async () => {
    const asker = await person('Symbol Asker');
    const admin = await person('Tag Admin');
    await prisma.userRole.create({ data: { userId: admin.id, role: 'admin' } });
    const { body: r } = await request(server())
      .post('/v1/tag-requests')
      .set(asker.auth)
      .send({ label: '!!!', category: 'activity' })
      .expect(201);
    await request(server())
      .post(`/v1/admin/tag-requests/${r.id}`)
      .set(admin.auth)
      .send({ approve: true })
      .expect(400);
    expect(await prisma.tag.count({ where: { slug: '' } })).toBe(0);
  });

  it('T19: control characters in a title are stripped', async () => {
    const host = await person('Control Host');
    const e = await event(host.auth, { title: 'Trivia\rnight\u0007 at the hall' });
    const saved = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(saved.title).toBe('Trivia night at the hall');
  });

  it('T19: direction-reversing characters in a title are removed', async () => {
    const host = await person('Bidi Host');
    const e = await event(host.auth, { title: 'Trivia \u202eelgoog.com\u202c night' });
    const saved = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(saved.title).toBe('Trivia elgoog.com night');
  });

  it('T19: a picked place is stored and returned under the id Google gives back', async () => {
    const p = await person('Venue Picker');
    const oldId = `old-${randomUUID()}`;
    places.renamed.set(oldId, `new-${randomUUID()}`);
    const { body } = await request(server())
      .post('/v1/venues')
      .set(p.auth)
      .send({ placeId: oldId })
      .expect(201);
    expect(body.name).toBe('Renamed Hall');
    expect(body.id).toEqual(expect.any(String));
  });

  it('T19: a person keeps at most ten push tokens, newest first', async () => {
    const p = await person('Many Phones');
    for (let i = 0; i < 11; i++) {
      await request(server())
        .post('/v1/me/push-tokens')
        .set(p.auth)
        .send({ token: `ExpoPushToken[device-${i}-${randomUUID()}]`, platform: 'ios' })
        .expect(204);
    }
    const tokens = await prisma.pushToken.findMany({ where: { userId: p.id } });
    expect(tokens).toHaveLength(10);
    expect(tokens.some((t) => t.token.startsWith('ExpoPushToken[device-0-'))).toBe(false);
  });

  // T20 (API-10, API-13, API-14) --------------------------------------------------

  it('T20: usernames are reserved for staff words and fixed once set', async () => {
    const auth = await signIn(`${randomUUID()}@example.com`);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1990-03-03' })
      .expect(200);
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: 'Not Staff', username: 'outpost_support' })
      .expect(400);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const put = (name: string, displayName = 'Renamer') =>
      request(server()).put('/v1/me/profile').set(auth).send({ displayName, username: name });
    await put(username).expect(200);
    // The same username again (a repeated onboarding step) is fine.
    await put(username, 'Renamer Again').expect(200);
    const renamed = await put(`${username}x`);
    expect(renamed.status).toBe(409);
    expect(renamed.body.code).toBe('username_fixed');
  });

  it('T20: friends in a members-only community show only to members', async () => {
    const host = await person('Quiet Group Host');
    const member = await person('Quiet Member');
    const viewer = await person('Friend Outside');
    await befriend(member, viewer);
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Prayer circle ${randomUUID().slice(0, 6)}`,
        description: 'Weekly gathering.',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'members',
      })
      .expect(201);
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(member.auth)
      .send({})
      .expect(200);
    const seen = async (p: Person) =>
      (await request(server()).get(`/v1/communities/${c.slug}`).set(p.auth).expect(200)).body
        .friendsInIt as { username: string }[];
    expect(await seen(viewer)).toEqual([]);
    // Once the friend joins too, they see each other.
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(viewer.auth)
      .send({})
      .expect(200);
    expect((await seen(viewer)).map((f) => f.username)).toContain(member.username);
  });

  it('T20: suspended attendees are neither named nor counted', async () => {
    const host = await person('Count Host');
    const kept = await person('Still Going');
    const gone = await person('Suspended Guest');
    const e = await event(host.auth);
    for (const p of [kept, gone]) expect((await join(p, e.id)).ok).toBe(true);
    const going = async () =>
      (await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(host.auth).expect(200)).body
        .going as { count: number; named: { username: string }[] };
    const before = await going();
    await prisma.user.update({ where: { id: gone.id }, data: { status: 'suspended' } });
    const after = await going();
    expect(after.count).toBe(before.count - 1);
    expect(after.named.map((n) => n.username)).not.toContain(gone.username);
  });

  it('SOC-APP-12: /health/ready answers 200 with the database and needs no sign-in', async () => {
    await request(server()).get('/health/ready').expect(200, { status: 'ok' });
    await request(server()).get('/health').expect(200, { status: 'ok' });
  });

  it('SOC-APP-12: /health/ready answers 503 when the database does not answer', async () => {
    const original = prisma.$queryRaw;
    // Stand-in for a lost connection: the query never settles, so only the timeout ends it.
    (prisma as { $queryRaw: unknown }).$queryRaw = () => new Promise(() => {});
    try {
      await request(server()).get('/health/ready').expect(503);
      // Liveness does not depend on the database (ADR 0055), so the load
      // balancer keeps the task while the database is away.
      await request(server()).get('/health').expect(200, { status: 'ok' });
    } finally {
      (prisma as { $queryRaw: unknown }).$queryRaw = original;
    }
  }, 10_000);
});
