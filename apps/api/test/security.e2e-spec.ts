// Security review fixes (docs/security/review-2026-12.md), end to end. Each test
// names its ticket and fails without the fix.
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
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
process.env.TRUST_PROXY_HOPS = '1';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { MEDIA_STORAGE } = await import('../src/media/storage.js');
const { ACCOUNT_DELETION_COVERAGE } = await import('../src/identity/account.js');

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
  async publish() {}
  async uploadedSize() {
    return null;
  }
  async presignUpload() {
    return 'http://example.invalid/upload';
  }
}

describe('Security review fixes (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagIds: Record<string, string>;
  const storage = new FakeStorage();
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

  async function signIn(email: string) {
    const { body } = await request(server()).post('/local-auth/token').send({ email }).expect(200);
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

  async function approvedMedia(ownerId: string, purpose: 'avatar' | 'event_cover') {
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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
});
