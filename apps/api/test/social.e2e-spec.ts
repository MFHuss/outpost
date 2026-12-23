// M4 and the safety set, end to end: friends, privacy, blocks, invites,
// communities, Home, private interests, reports and moderation, account deletion.
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { vi } from 'vitest';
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
const { JobRunner } = await import('../src/worker/jobs-runtime.js');
const { Notifier } = await import('../src/worker/notifier.js');
const { emailHash } = await import('../src/identity/email-hash.js');
const { ParticipationService } = await import('../src/events/participation.service.js');
const { startOfLocalDay } = await import('@outpost/validation');

const DAY = 86_400_000;
type Auth = Record<string, string>;
const friendRow = (a: string, b: string) =>
  a < b ? { userLowId: a, userHighId: b } : { userLowId: b, userHighId: a };

describe('M4 social and safety (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagIds: Record<string, string>;
  const server = () => app.getHttpServer();

  async function relay() {
    const r = await worker.resolve(OutboxRelay);
    for (let i = 0; i < 10 && (await r.relayBatch()) > 0; i++);
  }

  async function inbox(auth: Auth) {
    await relay();
    return (await request(server()).get('/v1/notifications').set(auth)).body.items as {
      kind: string;
      payload: Record<string, string>;
    }[];
  }

  // Each sign-in from its own address, as in the other e2e files: this file signs
  // in more people a minute than one address may (120).
  let signIns = 0;
  async function person(name: string) {
    const email = `${randomUUID()}@example.com`;
    signIns += 1;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', `198.53.${Math.floor(signIns / 250)}.${signIns % 250}`)
      .send({ email })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1990-03-03' });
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
        title: 'Board games night',
        description: 'Catan and friends.',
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
    return body as { id: string; slug: string };
  }

  async function befriend(
    a: { auth: Auth; username: string },
    b: { auth: Auth; username: string },
  ) {
    await request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200);
    const res = await request(server())
      .post(`/v1/people/${a.username}/save`)
      .set(b.auth)
      .send({})
      .expect(200);
    expect(res.body).toEqual({ saved: true, friends: true });
  }

  /**
   * Runs this event's due jobs, oldest first, and only those: polling the whole
   * table would first run every job other files (and the first CI pass) left in
   * the shared database, so the time taken grew with it (E024). A job can queue
   * another, so it goes round until none is left.
   */
  async function runDueJobs(
    runner: { run(jobId: string, now: Date): Promise<unknown> },
    now: Date,
    eventId: string,
  ) {
    for (let i = 0; i < 10; i++) {
      const due = await prisma.scheduledJob.findMany({
        where: { eventId, status: 'scheduled', runAt: { lte: now } },
        orderBy: { runAt: 'asc' },
        select: { id: true },
      });
      if (!due.length) break;
      for (const { id } of due) await runner.run(id, now);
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
    const { body: tags } = await request(server()).get('/v1/tags').expect(200);
    tagIds = Object.fromEntries(tags.map((t: { slug: string; id: string }) => [t.slug, t.id]));
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Social Test Hall', '2 Test Rd NE', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.06, 51.05), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('makes friends from two saves, and only friends see friends-only plans', async () => {
    const maya = await person('Maya');
    const sam = await person('Sam');
    const stranger = await person('Lee');
    const host = await person('Host');

    await request(server())
      .post(`/v1/people/${sam.username}/save`)
      .set(maya.auth)
      .send({})
      .expect(200, {
        saved: true,
        friends: false,
      });
    expect((await inbox(sam.auth))[0]).toMatchObject({
      kind: 'saved_you',
      payload: { personName: 'Maya' },
    });
    await befriend(sam, maya);
    expect((await inbox(maya.auth)).map((n) => n.kind)).toContain('new_friend');

    const e = await event(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(sam.auth)
      .send({})
      .expect(200);

    const asFriend = await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(maya.auth);
    expect(asFriend.body.friendsGoing.map((p: { username: string }) => p.username)).toEqual([
      sam.username,
    ]);
    expect(asFriend.body.going.named.map((p: { username: string }) => p.username)).toContain(
      sam.username,
    );
    const asStranger = await request(server())
      .get(`/v1/events/by-slug/${e.slug}`)
      .set(stranger.auth);
    expect(asStranger.body.going).toMatchObject({ count: 1, named: [] });

    const profile = await request(server())
      .get(`/v1/people/${sam.username}`)
      .set(maya.auth)
      .expect(200);
    expect(profile.body.relationship.friends).toBe(true);
    expect(profile.body.plans.map((p: { id: string }) => p.id)).toContain(e.id);
    const strangerView = await request(server())
      .get(`/v1/people/${sam.username}`)
      .set(stranger.auth);
    expect(strangerView.body.plans).toEqual([]);

    // Going quietly hides it from friends too.
    await request(server())
      .patch(`/v1/events/${e.id}/participation`)
      .set(sam.auth)
      .send({ attendanceVisibility: 'quiet' })
      .expect(200);
    const quiet = await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(maya.auth);
    expect(quiet.body.friendsGoing).toEqual([]);
    expect(quiet.body.going).toMatchObject({ count: 1, named: [] });

    const home = await request(server()).get('/v1/home').set(maya.auth).expect(200);
    expect(home.body.newHere).toBe(false);
  });

  it('two people saving each other at once become friends', async () => {
    for (let round = 0; round < 4; round++) {
      const a = await person('Ana');
      const b = await person('Ben');
      await Promise.all([
        request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200),
        request(server()).post(`/v1/people/${a.username}/save`).set(b.auth).send({}).expect(200),
      ]);
      expect(await prisma.friendship.count({ where: friendRow(a.id, b.id) })).toBe(1);
    }
    // A pair that was missed before the fix heals on the next save.
    const a = await person('Ana');
    const b = await person('Ben');
    await prisma.personSave.createMany({
      data: [
        { saverId: a.id, savedId: b.id },
        { saverId: b.id, savedId: a.id },
      ],
    });
    await request(server())
      .post(`/v1/people/${b.username}/save`)
      .set(a.auth)
      .send({})
      .expect(200, { saved: true, friends: true });
  });

  it('quiet categories make faith events quiet by default', async () => {
    const amina = await person('Amina');
    const host = await person('Host');
    await request(server())
      .patch('/v1/me/privacy')
      .set(amina.auth)
      .send({ quietByTagCategory: { faith: true } })
      .expect(200);
    const e = await event(host.auth, { tagIds: [tagIds.muslim] });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(amina.auth)
      .send({})
      .expect(200);
    const detail = await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(amina.auth);
    expect(detail.body.attendanceVisibility).toBe('quiet');
  });

  it('turning a quiet category on makes events already joined quiet at once, and only then', async () => {
    const amina = await person('Amina');
    const host = await person('Host');
    const faith = await event(host.auth, { tagIds: [tagIds.muslim] });
    const other = await event(host.auth);
    for (const e of [faith, other]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(amina.auth)
        .send({})
        .expect(200);
    }
    const shown = async (e: { slug: string }) =>
      (await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(amina.auth)).body
        .attendanceVisibility;
    expect(await shown(faith)).not.toBe('quiet');
    await request(server())
      .patch('/v1/me/privacy')
      .set(amina.auth)
      .send({ quietByTagCategory: { faith: true } })
      .expect(200);
    expect(await shown(faith)).toBe('quiet');
    expect(await shown(other)).not.toBe('quiet');

    // A choice to be seen made after that survives the host's next save.
    await request(server())
      .patch(`/v1/events/${faith.id}/participation`)
      .set(amina.auth)
      .send({ attendanceVisibility: 'friends' })
      .expect(200);
    await request(server())
      .patch(`/v1/events/${faith.id}`)
      .set(host.auth)
      .send({ description: 'Doors at 6.', tagIds: [tagIds.muslim] })
      .expect(200);
    expect(await shown(faith)).toBe('friends');
    // Turning it off changes nothing already set.
    await request(server())
      .patch('/v1/me/privacy')
      .set(amina.auth)
      .send({ quietByTagCategory: { faith: false } })
      .expect(200);
    expect(await shown(faith)).toBe('friends');
  });

  it('turning on a second quiet category keeps the first one on', async () => {
    // Both apps send only the switch that changed.
    const amina = await person('Amina');
    const host = await person('Host');
    for (const body of [
      { quietByTagCategory: { faith: true } },
      { quietByTagCategory: { identity: true } },
      { defaultAttendanceVisibility: 'public' },
    ]) {
      await request(server()).patch('/v1/me/privacy').set(amina.auth).send(body).expect(200);
    }
    const privacy = await request(server()).get('/v1/me/privacy').set(amina.auth).expect(200);
    expect(privacy.body).toEqual({
      defaultAttendanceVisibility: 'public',
      quietByTagCategory: { faith: true, identity: true },
    });
    const e = await event(host.auth, { tagIds: [tagIds.muslim] });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(amina.auth)
      .send({})
      .expect(200);
    const detail = await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(amina.auth);
    expect(detail.body.attendanceVisibility).toBe('quiet');

    await request(server())
      .patch('/v1/me/privacy')
      .set(amina.auth)
      .send({ quietByTagCategory: { faith: false } })
      .expect(200, {
        defaultAttendanceVisibility: 'public',
        quietByTagCategory: { faith: false, identity: true },
      });
  });

  it('a join made while a quiet category is being turned on waits for it and goes quiet', async () => {
    const amina = await person('Amina');
    const host = await person('Host');
    const e = await event(host.auth, { tagIds: [tagIds.muslim] });
    await request(server()).get('/v1/me/privacy').set(amina.auth).expect(200);
    let join: Promise<unknown> = Promise.resolve();
    // The privacy save, held open after it has made her places quiet (none yet):
    // a join that read the old setting and committed now would stay seen.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          UPDATE user_settings SET quiet_by_tag_category = '{"faith": true}'::jsonb
          WHERE user_id = ${amina.id}::uuid`;
        const holder = await backendPid(tx);
        join = request(server())
          .post(`/v1/events/${e.id}/participation`)
          .set(amina.auth)
          .send({})
          .expect(200)
          .then((r) => r);
        // Commit only once the join really waits on her settings row.
        await waitUntilBlockedBy(prisma, holder);
      },
      { timeout: 30_000 },
    );
    await join;
    const detail = await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(amina.auth);
    expect(detail.body.attendanceVisibility).toBe('quiet');
  });

  it('the first reads of the settings row, made together, all succeed', async () => {
    // The first load of /you/settings asks from two places at once; each used to try to create
    // the same row, and the loser got a 500 (unique violation on user_settings_pkey).
    for (let round = 0; round < 3; round++) {
      const fresh = await person('Fresh');
      const reads = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          request(server())
            .get(i % 2 === 0 ? '/v1/me/privacy' : '/v1/me/settings')
            .set(fresh.auth),
        ),
      );
      expect(reads.map((r) => r.status)).toEqual(Array(8).fill(200));
      expect(reads[0]?.body).toMatchObject({ defaultAttendanceVisibility: 'friends' });
    }
  });

  it('blocking ends the friendship and hides each from the other', async () => {
    const a = await person('Ana');
    const b = await person('Ben');
    await befriend(a, b);
    await request(server()).post(`/v1/people/${b.username}/block`).set(a.auth).expect(200);
    const people = await request(server()).get('/v1/me/people').set(a.auth);
    expect(people.body.friends).toEqual([]);
    expect(people.body.blocked.map((p: { username: string }) => p.username)).toEqual([b.username]);
    await request(server()).get(`/v1/people/${a.username}`).set(b.auth).expect(404);
    await request(server()).post(`/v1/people/${a.username}/save`).set(b.auth).send({}).expect(404);
  });

  it('while a block stands, neither inbox has rows about the other person, nor counts them', async () => {
    const a = await person('Ana Inbox');
    const b = await person('Ben Inbox');
    const c = await person('Cam Inbox');
    await befriend(a, b);
    await befriend(c, b);
    const [plan, other, shared] = [await event(a.auth), await event(a.auth), await event(a.auth)];
    // Co-hosting outlives a block too, and the page still opens.
    await prisma.eventCohost.create({ data: { eventId: shared.id, userId: b.id } });
    await relay();
    // Ben holds a paid spot at one of Ana's plans, which a block leaves in place.
    await prisma.participation.create({
      data: { eventId: plan.id, userId: b.id, status: 'going', paymentState: 'held' },
    });
    // A second apart, so the order is the one written here.
    let at = Date.now();
    const row = (userId: string, kind: string, payload: Record<string, string | number>) =>
      prisma.notification.create({
        data: { userId, kind, payload, createdAt: new Date((at += 1000)) },
      });
    const about = (e: { id: string; slug: string }) => ({
      eventId: e.id,
      eventSlug: e.slug,
      eventTitle: 'Board games night',
    });
    const names = (p: { id: string; username: string }, personName: string) => ({
      personId: p.id,
      personUsername: p.username,
      personName,
    });
    await row(b.id, 'reminder', { ...about(plan), when: '24h' });
    await row(b.id, 'payment_refunded', about(other));
    await row(b.id, 'community_event', about(other));
    await row(b.id, 'host_happening', { ...about(shared), peopleIn: 6 });
    await row(b.id, 'invited', { ...about(plan), ...names(a, 'Ana Inbox') });
    await row(a.id, 'join_request', { ...about(other), ...names(b, 'Ben Inbox') });
    await row(a.id, 'payment_host_shortfall', { ...about(plan), ...names(b, 'Ben Inbox') });

    const unread = async (auth: Auth) =>
      (await request(server()).get('/v1/notifications/unread-count').set(auth).expect(200)).body
        .count as number;
    const before = { a: await inbox(a.auth), b: await inbox(b.auth) };
    expect(before.a.map((n) => n.kind)).toContain('new_friend');
    expect(before.a.find((n) => n.kind === 'payment_host_shortfall')!.payload.personName).toBe(
      'Ben Inbox',
    );

    await request(server()).post(`/v1/people/${b.username}/block`).set(a.auth).expect(200);
    const mine = await inbox(a.auth);
    const theirs = await inbox(b.auth);
    // What is about money stays, without the name; so do Ben's own plan and other friend.
    expect(mine.map((n) => n.kind)).toEqual(['payment_host_shortfall']);
    expect(theirs.map((n) => n.kind)).toEqual([
      'host_happening',
      'payment_refunded',
      'reminder',
      'new_friend',
      'saved_you',
    ]);
    for (const shown of ['Ben Inbox', b.username]) {
      expect(JSON.stringify(mine)).not.toContain(shown);
    }
    for (const shown of ['Ana Inbox', a.username, a.id]) {
      expect(JSON.stringify(theirs)).not.toContain(shown);
    }
    // The plan's page is a 404 for him now, so his rows link nowhere.
    expect(theirs[0]!.payload.eventSlug).toBe(shared.slug);
    for (const n of theirs.slice(1, 3)) expect(n.payload).not.toHaveProperty('eventSlug');
    expect(await unread(a.auth)).toBe(1);
    expect(await unread(b.auth)).toBe(5);

    // Marking all read leaves the hidden ones as they were; lifting the block shows them again.
    await request(server()).post('/v1/notifications/read').set(a.auth).send({}).expect(204);
    expect(await unread(a.auth)).toBe(0);
    await request(server()).delete(`/v1/people/${b.username}/block`).set(a.auth).expect(200);
    expect((await inbox(a.auth)).map((n) => n.kind)).toEqual(before.a.map((n) => n.kind));
    expect(await unread(a.auth)).toBe(before.a.length - 1);
  });

  it('the inbox reads the same whether the other person blocked you or was suspended (D002)', async () => {
    const me = await person('Mia Inbox');
    const other = await person('Olu Inbox');
    const [plan, asked, gone] = [
      await event(other.auth),
      await event(other.auth),
      await event(other.auth),
    ];
    const mine = await event(me.auth);
    await befriend(me, other);
    await relay();
    for (const [e, status, paymentState] of [
      [plan, 'going', 'held'],
      [asked, 'requested', null],
    ] as const) {
      await prisma.participation.create({
        data: { eventId: e.id, userId: me.id, status, paymentState },
      });
    }
    const about = (e: { id: string; slug: string }) => ({
      eventId: e.id,
      eventSlug: e.slug,
      eventTitle: 'Board games night',
    });
    const names = { personId: other.id, personUsername: other.username, personName: 'Olu Inbox' };
    // A second apart, so the order is the one written here.
    let at = Date.now();
    for (const [kind, payload] of [
      ['join_request', { ...about(mine), ...names }],
      ['community_request', { ...names, communitySlug: 'bow', communityName: 'Bow Walkers' }],
      ['payment_host_shortfall', { ...about(mine), ...names }],
      ['invited', { ...about(gone), ...names }],
      ['community_event', about(gone)],
      ['payment_refunded', about(gone)],
      ['reminder', { ...about(plan), when: '24h' }],
      ['event_cancelled', about(asked)],
    ] as const) {
      at += 1000;
      await prisma.notification.create({
        data: { userId: me.id, kind, payload, createdAt: new Date(at) },
      });
    }
    const answers = async () => {
      const get = async (path: string) =>
        (await request(server()).get(path).set(me.auth).expect(200)).body;
      return {
        page: await get('/v1/notifications'),
        unread: await get('/v1/notifications/unread-count'),
      };
    };
    const open = await answers();
    expect(open.page.items).toHaveLength(9);

    // The same rows, first across their block, then with their account suspended.
    const block = { blockerId: other.id, blockedId: me.id };
    await prisma.block.create({ data: block });
    const blocked = await answers();
    await prisma.block.deleteMany({ where: block });
    await prisma.user.update({ where: { id: other.id }, data: { status: 'suspended' } });
    const suspended = await answers();
    // Their plans' pages are a 404 only across a block, so only then is the link gone.
    const theirs = new Set([plan.slug, asked.slug, gone.slug]);
    const withoutLinks = (a: typeof blocked) => ({
      ...a,
      page: {
        ...a.page,
        items: a.page.items.map((n: { payload: { eventSlug?: string } }) => {
          const { eventSlug, ...payload } = n.payload;
          return { ...n, payload: theirs.has(eventSlug ?? '') ? payload : n.payload };
        }),
      },
    });
    expect(withoutLinks(suspended)).toEqual(blocked);
    expect(
      suspended.page.items
        .slice(0, 3)
        .map((n: { payload: { eventSlug?: string } }) => n.payload.eventSlug),
    ).toEqual([asked.slug, plan.slug, gone.slug]);

    // Requests keep the name, so the host can block back; the rest is money and own plans.
    const items = blocked.page.items as { kind: string; payload: Record<string, string> }[];
    expect(items.map((n) => n.kind)).toEqual([
      'event_cancelled',
      'reminder',
      'payment_refunded',
      'payment_host_shortfall',
      'community_request',
      'join_request',
    ]);
    expect(blocked.unread).toEqual({ count: 6 });
    expect(items.map((n) => n.payload.personName ?? null)).toEqual([
      null,
      null,
      null,
      null,
      'Olu Inbox',
      'Olu Inbox',
    ]);
    expect(items.map((n) => n.payload.eventSlug ?? null)).toEqual([
      null,
      null,
      null,
      mine.slug,
      null,
      mine.slug,
    ]);

    // Once the viewer blocks them too, the requests go, and both cases are a block.
    await request(server()).post(`/v1/people/${other.username}/block`).set(me.auth).expect(200);
    const mineToo = await answers();
    expect(JSON.stringify(mineToo)).not.toContain('Olu Inbox');
    await prisma.user.update({ where: { id: other.id }, data: { status: 'active' } });
    await prisma.block.create({ data: block });
    expect(await answers()).toEqual(mineToo);
  });

  it('a row links to its plan while the page opens: always but across a block with the host', async () => {
    const me = await person('Gia Guest');
    const usual = await person('Hal Host');
    const other = await person('Hoa Host');
    const plans = async (host: typeof usual) => {
      const [still, left, off] = [
        await event(host.auth),
        await event(host.auth),
        await event(host.auth),
      ];
      await prisma.event.update({ where: { id: off.id }, data: { status: 'cancelled_by_host' } });
      for (const [e, status, paymentState] of [
        [still, 'going', null],
        [left, 'cancelled', 'refunded'],
        [off, 'going', null],
      ] as const) {
        await prisma.participation.create({
          data: { eventId: e.id, userId: me.id, status, paymentState },
        });
      }
      return { still, left, off };
    };
    const [usualPlans, otherPlans] = [await plans(usual), await plans(other)];
    await relay();
    await prisma.notification.deleteMany({ where: { userId: me.id } });
    let at = Date.now();
    for (const { still, left, off } of [usualPlans, otherPlans]) {
      for (const [e, kind] of [
        [still, 'reminder'],
        [left, 'payment_refunded'],
        [left, 'event_changed'],
        [off, 'event_cancelled'],
      ] as const) {
        at += 1000;
        await prisma.notification.create({
          data: {
            userId: me.id,
            kind,
            payload: { eventId: e.id, eventSlug: e.slug, eventTitle: 'Board games night' },
            createdAt: new Date(at),
          },
        });
      }
    }
    /** The rows of one host's plans, newest first, and what their pages answer. */
    const rows = async (of: typeof usualPlans, from: number) => {
      const { body } = await request(server()).get('/v1/notifications').set(me.auth).expect(200);
      const pages = [];
      for (const { slug } of [of.off, of.left, of.still]) {
        pages.push((await request(server()).get(`/v1/events/by-slug/${slug}`).set(me.auth)).status);
      }
      const names = new Map(Object.entries(of).map(([name, e]) => [e.slug, name]));
      return {
        pages,
        rows: body.items
          .slice(from, from + 4)
          .map((n: { kind: string; payload: { eventSlug?: string } }) => ({
            kind: n.kind,
            payload: { ...n.payload, eventSlug: names.get(n.payload.eventSlug ?? '') },
          })),
      };
    };
    const ordinary = await rows(usualPlans, 4);
    expect(ordinary.pages).toEqual([200, 200, 200]);
    expect(
      ordinary.rows.map((n: { payload: { eventSlug?: string } }) => n.payload.eventSlug),
    ).toEqual(['off', 'left', 'left', 'still']);

    // The cancelled plan included: nothing in its row tells why.
    for (const status of ['suspended', 'deleted'] as const) {
      await prisma.user.update({ where: { id: other.id }, data: { status } });
      expect(await rows(otherPlans, 0), status).toEqual(ordinary);
    }
    await prisma.user.update({ where: { id: other.id }, data: { status: 'active' } });

    for (const [blockerId, blockedId] of [
      [other.id, me.id],
      [me.id, other.id],
    ] as const) {
      await prisma.block.create({ data: { blockerId, blockedId } });
      const across = await rows(otherPlans, 0);
      expect(across.pages).toEqual([404, 404, 404]);
      expect(across.rows.map((n: { kind: string }) => n.kind)).toEqual(
        ordinary.rows.map((n: { kind: string }) => n.kind),
      );
      expect(JSON.stringify(across.rows)).not.toContain('eventSlug');
      await prisma.block.deleteMany({ where: { blockerId, blockedId } });
    }
  });

  it('blocking back works, and says nothing that tells a block, a suspension or an unknown name apart (D002)', async () => {
    const b = await person('Bea Viewer');
    const blocker = await person('Abe Blocker');
    const suspended = await person('Sue Suspended');
    const unknown = `nobody${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    await request(server()).post(`/v1/people/${b.username}/block`).set(blocker.auth).expect(200);
    await prisma.user.update({ where: { id: suspended.id }, data: { status: 'suspended' } });

    const answers = async (username: string) => {
      const call = async (method: 'get' | 'post' | 'delete', path: string) => {
        const r = await request(server())[method](path).set(b.auth);
        return [r.status, r.body];
      };
      return [
        await call('get', `/v1/people/${username}`),
        await call('post', `/v1/people/${username}/block`),
        await call('post', `/v1/people/${username}/mute-invites`),
        await call('delete', `/v1/people/${username}/mute-invites`),
        await call('delete', `/v1/people/${username}/block`),
        await call('post', `/v1/people/${username}/block`),
        await call('get', `/v1/people/${username}`),
      ];
    };
    const forBlocker = await answers(blocker.username);
    expect(await answers(suspended.username)).toEqual(forBlocker);
    expect(await answers(unknown)).toEqual(forBlocker);
    expect(forBlocker[1]).toEqual([200, { value: true }]);
    expect(forBlocker[6]![0]).toBe(404);

    // Both blocks are stored, and listed the same way: no name, photo or username.
    expect(await prisma.block.count({ where: { blockerId: b.id } })).toBe(2);
    const people = (await request(server()).get('/v1/me/people').set(b.auth).expect(200)).body;
    expect(people.blocked).toEqual([]);
    expect([...people.blockedUnavailable].sort()).toEqual([blocker.id, suspended.id].sort());
    for (const shown of [blocker.username, suspended.username, 'Abe Blocker', 'Sue Suspended']) {
      expect(JSON.stringify(people)).not.toContain(shown);
    }
    // A lifting their block leaves B's in place, still listed the same way.
    await request(server()).delete(`/v1/people/${b.username}/block`).set(blocker.auth).expect(200);
    const later = (await request(server()).get('/v1/me/people').set(b.auth)).body;
    expect(later.blocked.map((p: { username: string }) => p.username)).toEqual([blocker.username]);
    // Unblocking from a nameless entry works by id; an id B never blocked changes nothing.
    await request(server()).delete(`/v1/me/blocks/${suspended.id}`).set(b.auth).expect(200);
    await request(server()).delete(`/v1/me/blocks/${randomUUID()}`).set(b.auth).expect(200);
    expect(await prisma.block.count({ where: { blockerId: b.id } })).toBe(1);
  });

  it('unblocking someone who came back lifts the block carried over from their old account (D025)', async () => {
    const a = await person('Ari');
    const b = await person('Bo');
    await request(server()).post(`/v1/people/${b.username}/block`).set(a.auth).expect(200);
    // As if B's earlier account was blocked and deleted (account.ts writes this row).
    await prisma.blockTombstone.create({
      data: { blockerId: a.id, blockedEmailHash: emailHash(b.email) },
    });
    await request(server()).delete(`/v1/people/${b.username}/block`).set(a.auth).expect(200);
    expect(await prisma.blockTombstone.count({ where: { blockerId: a.id } })).toBe(0);
  });

  it("a block ends a free spot at the other's upcoming event, in either direction", async () => {
    const host = await person('Hana');
    const guest = await person('Gus');
    const harasser = await person('Hal');
    const other = await person('Olu');
    const e = await event(host.auth);
    for (const p of [guest, harasser, other]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    const before = (await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).committedCount;
    // The guest blocks the host; the host blocks a guest.
    await request(server()).post(`/v1/people/${host.username}/block`).set(guest.auth).expect(200);
    await request(server())
      .post(`/v1/people/${harasser.username}/block`)
      .set(host.auth)
      .expect(200);
    const rows = await prisma.participation.findMany({ where: { eventId: e.id } });
    const status = Object.fromEntries(rows.map((r) => [r.userId, r.status]));
    expect(status).toEqual({
      [guest.id]: 'cancelled',
      [harasser.id]: 'cancelled',
      [other.id]: 'going',
    });
    const counted = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(counted.committedCount).toBe(before - 2);

    // E012, with the same people (this file is near the sign-in limit): a block
    // ends a place on the other's paid waitlist, and an open offer passes on.
    await request(server()).delete(`/v1/people/${host.username}/block`).set(guest.auth).expect(200);
    const paid = await event(host.auth, { maxSpots: 1 });
    // A paid event with its one spot offered to Olu, and Gus next in line.
    await prisma.event.update({ where: { id: paid.id }, data: { priceCents: 2500 } });
    await prisma.participation.create({
      data: {
        eventId: paid.id,
        userId: other.id,
        status: 'waitlisted',
        waitlistPosition: 1,
        offerExpiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    await prisma.participation.create({
      data: { eventId: paid.id, userId: guest.id, status: 'waitlisted', waitlistPosition: 2 },
    });
    await request(server()).post(`/v1/people/${other.username}/block`).set(host.auth).expect(200);
    const waiting = await prisma.participation.findMany({ where: { eventId: paid.id } });
    const byUser = Object.fromEntries(waiting.map((r) => [r.userId, r]));
    expect(byUser[other.id]).toMatchObject({ status: 'cancelled', offerExpiresAt: null });
    expect(byUser[guest.id]).toMatchObject({ status: 'waitlisted' });
    expect(byUser[guest.id]!.offerExpiresAt).not.toBeNull();
    // Olu is told nothing, as when he leaves the list himself.
    expect((await inbox(other.auth)).filter((n) => n.kind.startsWith('waitlist'))).toEqual([]);

    // The review's race, on another paid event: Gus takes the offer after the
    // block picked his place and before it ends it. The paid spot stays.
    const e2 = await event(host.auth, { maxSpots: 1 });
    await prisma.event.update({ where: { id: e2.id }, data: { priceCents: 2500 } });
    const row = await prisma.participation.create({
      data: {
        eventId: e2.id,
        userId: guest.id,
        status: 'waitlisted',
        waitlistPosition: 1,
        offerExpiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    const participation = app.get(ParticipationService);
    const leave = participation.leave.bind(participation);
    const spy = vi.spyOn(participation, 'leave').mockImplementation(async (...args) => {
      if (args[1] !== e2.id) return leave(...args);
      await prisma.participation.update({
        where: { id: row.id },
        data: {
          status: 'going',
          paymentState: 'hold_pending',
          waitlistPosition: null,
          offerExpiresAt: null,
        },
      });
      return leave(...args);
    });
    let calls = 0;
    try {
      await request(server()).post(`/v1/people/${guest.username}/block`).set(host.auth).expect(200);
      calls = spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
    // His place on the other paid event, and this one.
    expect(calls).toBe(2);
    expect(await prisma.participation.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'going',
      paymentState: 'hold_pending',
    });
  });

  it("a friend's profile leaves out plans hosted by someone in a block with the viewer", async () => {
    const hana = await person('Hana');
    const ben = await person('Ben');
    const cleo = await person('Cleo');
    await befriend(ben, cleo);
    const e = await event(hana.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(cleo.auth)
      .send({})
      .expect(200);
    const plans = async (viewer: { auth: Auth }) =>
      (
        await request(server()).get(`/v1/people/${cleo.username}`).set(viewer.auth).expect(200)
      ).body.plans.map((p: { id: string }) => p.id);
    expect(await plans(ben)).toContain(e.id);

    // Either direction hides it.
    await request(server()).post(`/v1/people/${ben.username}/block`).set(hana.auth).expect(200);
    expect(await plans(ben)).not.toContain(e.id);
    await request(server()).delete(`/v1/people/${ben.username}/block`).set(hana.auth).expect(200);
    await request(server()).post(`/v1/people/${hana.username}/block`).set(ben.auth).expect(200);
    expect(await plans(ben)).not.toContain(e.id);
    expect(await plans(cleo)).toContain(e.id);
  });

  it('lets friends invite friends, records who invited whom, and caps the day', async () => {
    const host = await person('Host');
    const maya = await person('Maya');
    const jo = await person('Jo');
    const notFriend = await person('Kim');
    await befriend(maya, jo);
    const e = await event(host.auth);

    // Not going yet: can't invite.
    await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(maya.auth)
      .send({ usernames: [jo.username] })
      .expect(403);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(maya.auth)
      .send({})
      .expect(200);

    const list = await request(server())
      .get(`/v1/events/${e.id}/invitable`)
      .set(maya.auth)
      .expect(200);
    expect(list.body).toEqual([expect.objectContaining({ state: 'can_invite' })]);
    const sent = await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(maya.auth)
      .send({ usernames: [jo.username, notFriend.username] })
      .expect(200);
    expect(sent.body).toMatchObject({ sent: 1, skipped: 1 });
    expect((await inbox(jo.auth))[0]).toMatchObject({
      kind: 'invited',
      payload: { personName: 'Maya' },
    });

    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(jo.auth)
      .send({})
      .expect(200);
    const manage = await request(server()).get(`/v1/events/${e.id}/manage`).set(host.auth);
    const joRow = manage.body.attendees.find(
      (a: { person: { username: string } }) => a.person.username === jo.username,
    );
    expect(joRow.invitedBy.username).toBe(maya.username);

    // Host turns guest invites off.
    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ guestsCanInvite: false })
      .expect(200);
    await request(server()).get(`/v1/events/${e.id}/invitable`).set(maya.auth).expect(403);

    // E022, with the same people (this file is near the sign-in limit): an invite
    // a block dismissed can be sent again once the two are friends again.
    await dismissedInviteSentAgain(host, maya, jo);
  });

  async function dismissedInviteSentAgain(
    host: { auth: Auth },
    ana: { auth: Auth; username: string; id: string },
    ben: { auth: Auth; username: string; id: string },
  ) {
    const e = await event(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(ana.auth)
      .send({})
      .expect(200);
    const invite = () =>
      request(server())
        .post(`/v1/events/${e.id}/invites`)
        .set(ana.auth)
        .send({ usernames: [ben.username] })
        .expect(200);
    const row = () =>
      prisma.eventInvite.findFirstOrThrow({
        where: { eventId: e.id, fromUserId: ana.id, toUserId: ben.id },
      });
    expect((await invite()).body).toMatchObject({ sent: 1, skipped: 0 });

    await request(server()).post(`/v1/people/${ana.username}/block`).set(ben.auth).expect(200);
    expect((await row()).status).toBe('dismissed');
    // While the block stands the answer is a plain skip, as before.
    expect((await invite()).body).toMatchObject({ sent: 0, skipped: 1 });
    expect((await row()).status).toBe('dismissed');

    await request(server()).delete(`/v1/people/${ana.username}/block`).set(ben.auth).expect(200);
    await befriend(ana, ben);
    const list = await request(server())
      .get(`/v1/events/${e.id}/invitable`)
      .set(ana.auth)
      .expect(200);
    expect(list.body).toEqual([expect.objectContaining({ state: 'can_invite' })]);
    const invited = async () => (await inbox(ben.auth)).filter((n) => n.kind === 'invited').length;
    const before = await invited();
    expect((await invite()).body).toMatchObject({ sent: 1, skipped: 0 });
    expect((await row()).status).toBe('sent');
    expect(await invited()).toBe(before + 1);
    // Sent once is enough: asking again skips it.
    expect((await invite()).body).toMatchObject({ sent: 0, skipped: 1 });

    // With F004: on a second event Ben goes quietly, Ana invites him (counted, no notice), and a
    // block dismisses it. Invited again later: counted, shown as invited, no notice.
    const e2 = await event(host.auth);
    for (const p of [ana, ben]) {
      await request(server())
        .post(`/v1/events/${e2.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server())
      .patch(`/v1/events/${e2.id}/participation`)
      .set(ben.auth)
      .send({ attendanceVisibility: 'quiet' })
      .expect(200);
    const invite2 = () =>
      request(server())
        .post(`/v1/events/${e2.id}/invites`)
        .set(ana.auth)
        .send({ usernames: [ben.username] })
        .expect(200);
    const row2 = () =>
      prisma.eventInvite.findFirstOrThrow({
        where: { eventId: e2.id, fromUserId: ana.id, toUserId: ben.id },
      });
    expect((await invite2()).body).toMatchObject({ sent: 1, skipped: 0 });
    await request(server()).post(`/v1/people/${ana.username}/block`).set(ben.auth).expect(200);
    expect((await row2()).status).toBe('dismissed');
    await request(server()).delete(`/v1/people/${ana.username}/block`).set(ben.auth).expect(200);
    await befriend(ana, ben);
    const quietBefore = await invited();
    expect((await invite2()).body).toMatchObject({ sent: 1, skipped: 0 });
    expect((await row2()).status).toBe('sent');
    const list2 = await request(server()).get(`/v1/events/${e2.id}/invitable`).set(ana.auth);
    expect(list2.body).toEqual([expect.objectContaining({ state: 'invited' })]);
    // Already on the list: no notice.
    expect(await invited()).toBe(quietBefore);
  }

  it('runs a community: follow, request, private follow, announcements, events to members', async () => {
    const owner = await person('Owner');
    const fan = await person('Fan');
    const shy = await person('Shy');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Bridgeland Board Gamers',
        description: 'Weekly games at the hall.',
        neighbourhood: 'Bridgeland',
        tagIds: [tagIds['board-games']],
        joinPolicy: 'open',
        memberListVisibility: 'members',
        chatLink: 'https://chat.whatsapp.com/example',
      })
      .expect(201);
    expect(c.viewer.role).toBe('owner');

    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(fan.auth)
      .send({})
      .expect(200, {
        role: 'member',
        privateFollow: false,
      });
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(shy.auth)
      .send({ privateFollow: true })
      .expect(200);

    const members = await request(server())
      .get(`/v1/communities/${c.slug}/members`)
      .set(fan.auth)
      .expect(200);
    expect(members.body.count).toBe(3);
    expect(
      members.body.members.map((m: { person: { username: string } }) => m.person.username),
    ).not.toContain(shy.username);
    const anon = await request(server()).get(`/v1/communities/${c.slug}`).expect(200);
    expect(anon.body.chatLink).toBeNull();
    const asMember = await request(server()).get(`/v1/communities/${c.slug}`).set(fan.auth);
    expect(asMember.body.chatLink).toBe('https://chat.whatsapp.com/example');

    await request(server())
      .post(`/v1/communities/${c.slug}/announcements`)
      .set(fan.auth)
      .send({ body: 'hi' })
      .expect(403);
    await request(server())
      .post(`/v1/communities/${c.slug}/announcements`)
      .set(owner.auth)
      .send({ body: 'Moving to the big room on Thursdays.' })
      .expect(201);

    const e = await event(owner.auth, { communityId: c.id, title: 'Catan Thursday' });
    expect((await inbox(fan.auth))[0]).toMatchObject({
      kind: 'community_event',
      payload: { communitySlug: c.slug },
    });
    const home = await request(server()).get('/v1/home').set(fan.auth);
    expect(home.body.events.map((x: { id: string }) => x.id)).toContain(e.id);
    expect(home.body.announcements[0].body).toBe('Moving to the big room on Thursdays.');

    // Someone who isn't a host can't post under the community.
    await request(server())
      .post('/v1/events')
      .set(fan.auth)
      .send({
        title: 'Not mine',
        description: '',
        venueId,
        startsAt: new Date(Date.now() + 2 * DAY).toISOString(),
        durationMinutes: 60,
        minSpots: 1,
        maxSpots: 5,
        visibility: 'open',
        locationReveal: 'public',
        tagIds: [],
        repeat: 'none',
        communityId: c.id,
      })
      .expect(403);
  });

  it('community pages: quiet regulars, blocked authors, and a co-host saving an edit', async () => {
    const owner = await person('Owner');
    const cohost = await person('Cohost');
    const yusuf = await person('Yusuf');
    const ria = await person('Ria');
    const pat = await person('Pat');
    const cover = uuidv7();
    await prisma.media.create({
      data: {
        id: cover,
        ownerId: owner.id,
        purpose: 'community_cover',
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${cover}`,
        moderationStatus: 'approved',
      },
    });
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Inglewood Faith and Food',
        description: 'Shared meals after Friday prayers.',
        tagIds: [tagIds.muslim],
        joinPolicy: 'open',
        memberListVisibility: 'public',
        coverMediaId: cover,
      })
      .expect(201);
    for (const p of [cohost, yusuf, ria, pat]) {
      await request(server())
        .post(`/v1/communities/${c.slug}/membership`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server())
      .patch(`/v1/communities/${c.slug}/members/${cohost.username}`)
      .set(owner.auth)
      .send({ role: 'host' })
      .expect(200);

    // A co-host can save an edit that keeps the owner's cover.
    await request(server())
      .patch(`/v1/communities/${c.slug}`)
      .set(cohost.auth)
      .send({ description: 'Shared meals after Friday prayers, all welcome.', coverMediaId: cover })
      .expect(200);

    // Three attended events: Yusuf went quietly each time, so he is never named.
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const e = await event(owner.auth, { communityId: c.id, title: `Friday supper ${i}` });
      ids.push(e.id);
      for (const p of [yusuf, ria]) {
        await request(server())
          .post(`/v1/events/${e.id}/participation`)
          .set(p.auth)
          .send({})
          .expect(200);
      }
    }
    await prisma.participation.updateMany({
      where: { eventId: { in: ids }, userId: { in: [yusuf.id, ria.id] } },
      data: { status: 'attended' },
    });
    await prisma.participation.updateMany({
      where: { eventId: { in: ids }, userId: yusuf.id },
      data: { attendanceVisibility: 'quiet' },
    });
    const anon = await request(server()).get(`/v1/communities/${c.slug}`).expect(200);
    const regulars = anon.body.regulars.map((p: { username: string }) => p.username);
    expect(regulars).toContain(ria.username);
    expect(regulars).not.toContain(yusuf.username);

    // A block hides the author's posts on the community page and on Home.
    await request(server())
      .post(`/v1/communities/${c.slug}/announcements`)
      .set(cohost.auth)
      .send({ body: 'Supper moves to the Inglewood hall this week.' })
      .expect(201);
    const announced = async (viewer: { auth: Auth }) => [
      ...(await request(server()).get(`/v1/communities/${c.slug}`).set(viewer.auth)).body
        .announcements,
      ...(await request(server()).get('/v1/home').set(viewer.auth)).body.announcements,
    ];
    expect(await announced(pat)).toHaveLength(2);
    await request(server()).post(`/v1/people/${cohost.username}/block`).set(pat.auth).expect(200);
    expect(await announced(pat)).toEqual([]);
    expect(await announced(ria)).toHaveLength(2);
  });

  it('handles request-only communities', async () => {
    const owner = await person('Owner');
    const asker = await person('Asker');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Closed Book Club',
        description: '',
        tagIds: [],
        joinPolicy: 'request',
        memberListVisibility: 'hidden',
      })
      .expect(201);
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(asker.auth)
      .send({})
      .expect(200, {
        role: 'pending',
        privateFollow: false,
      });
    expect((await inbox(owner.auth))[0]).toMatchObject({ kind: 'community_request' });
    await request(server())
      .post(`/v1/communities/${c.slug}/requests/${asker.username}/approve`)
      .set(owner.auth)
      .expect(200);
    expect((await inbox(asker.auth))[0]).toMatchObject({ kind: 'community_approved' });
    const hidden = await request(server()).get(`/v1/communities/${c.slug}/members`).set(asker.auth);
    expect(hidden.body).toMatchObject({ visible: false, members: [] });
  });

  it('a declined community request holds for 30 days, and a host can still let them in (D006, D019)', async () => {
    const owner = await person('Owner');
    const asker = await person('Asker');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Bowness Paddlers',
        description: '',
        tagIds: [],
        joinPolicy: 'request',
        memberListVisibility: 'members',
      })
      .expect(201);
    const ask = () =>
      request(server()).post(`/v1/communities/${c.slug}/membership`).set(asker.auth).send({});
    await ask().expect(200);
    await request(server())
      .post(`/v1/communities/${c.slug}/requests/${asker.username}/decline`)
      .set(owner.auth)
      .expect(200);

    // Asking again at once is refused, and the page says until when.
    const again = await ask().expect(409);
    expect(again.body.code).toBe('community_request_declined');
    const page = await request(server()).get(`/v1/communities/${c.slug}`).set(asker.auth);
    expect(page.body.viewer.role).toBe('none');
    const from = new Date(page.body.viewer.askAgainFrom).getTime();
    expect(from).toBeGreaterThan(Date.now() + 29 * DAY);
    // Withdrawing has nothing to withdraw, so it doesn't reset the decline.
    await request(server()).delete(`/v1/communities/${c.slug}/membership`).set(asker.auth);
    await ask().expect(409);

    // The host still sees the declined person and can let them in.
    const list = await request(server()).get(`/v1/communities/${c.slug}/members`).set(owner.auth);
    expect(list.body.declined.map((p: { username: string }) => p.username)).toEqual([
      asker.username,
    ]);
    await request(server())
      .post(`/v1/communities/${c.slug}/requests/${asker.username}/approve`)
      .set(owner.auth)
      .expect(200);
    const after = await request(server()).get(`/v1/communities/${c.slug}`).set(asker.auth);
    expect(after.body.viewer).toEqual({ role: 'member', privateFollow: false });

    // After the 30 days, asking again works.
    const late = await person('Late Asker');
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(late.auth)
      .send({})
      .expect(200);
    await request(server())
      .post(`/v1/communities/${c.slug}/requests/${late.username}/decline`)
      .set(owner.auth)
      .expect(200);
    await prisma.communityMember.updateMany({
      where: { userId: late.id },
      data: { joinedAt: new Date(Date.now() - 31 * DAY) },
    });
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(late.auth)
      .send({})
      .expect(200, { role: 'pending', privateFollow: false });
  });

  it('a declined request: the date shown holds all day, and no letting in across a block or after the wait (D006 review)', async () => {
    const owner = await person('Owner');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Ramsay Runners',
        description: '',
        tagIds: [],
        joinPolicy: 'request',
        memberListVisibility: 'members',
      })
      .expect(201);
    const row = await prisma.community.findUniqueOrThrow({ where: { slug: c.slug } });
    const { timezone } = await prisma.city.findUniqueOrThrow({ where: { id: row.cityId } });
    const declined = async (name: string, joinedAt?: Date) => {
      const p = await person(name);
      await request(server())
        .post(`/v1/communities/${c.slug}/membership`)
        .set(p.auth)
        .send({})
        .expect(200);
      await request(server())
        .post(`/v1/communities/${c.slug}/requests/${p.username}/decline`)
        .set(owner.auth)
        .expect(200);
      if (joinedAt) {
        await prisma.communityMember.updateMany({ where: { userId: p.id }, data: { joinedAt } });
      }
      return p;
    };
    const approve = (p: { username: string }) =>
      request(server())
        .post(`/v1/communities/${c.slug}/requests/${p.username}/approve`)
        .set(owner.auth);

    // Declined late on the day 30 days ago: asking again works from midnight today.
    const lateLastMonth = new Date(startOfLocalDay(new Date(), timezone, -29).getTime() - 60_000);
    const today = await declined('Today Asker', lateLastMonth);
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(today.auth)
      .send({})
      .expect(200, { role: 'pending', privateFollow: false });

    // After the wait, a host no longer lets them in from the old decline.
    const old = await declined('Old Asker', new Date(Date.now() - 40 * DAY));
    expect((await approve(old).expect(409)).body.code).toBe('request_already_decided');

    // Across a block made since, either way, the person isn't listed or let in.
    const blocked = await declined('Blocked Asker');
    const blocker = await declined('Blocking Asker');
    await request(server()).post(`/v1/people/${blocked.username}/block`).set(owner.auth);
    await request(server()).post(`/v1/people/${owner.username}/block`).set(blocker.auth);
    const list = await request(server()).get(`/v1/communities/${c.slug}/members`).set(owner.auth);
    expect(list.body.declined).toEqual([]);
    await approve(blocked).expect(404);
    await approve(blocker).expect(404);
    expect(
      await prisma.communityMember.count({
        where: { communityId: row.id, userId: { in: [blocked.id, blocker.id] }, status: 'active' },
      }),
    ).toBe(0);
  });

  it.each(['pending', 'declined'] as const)(
    'a %s request: a block either way, a suspended or closed account and no request all answer alike (D002 review)',
    async (state) => {
      const owner = await person('Owner');
      const { body: c } = await request(server())
        .post('/v1/communities')
        .set(owner.auth)
        .send({
          name: 'Sunnyside Climbers',
          description: '',
          tagIds: [],
          joinPolicy: 'request',
          memberListVisibility: 'members',
        })
        .expect(201);
      const asked = async (name: string) => {
        const p = await person(name);
        await request(server())
          .post(`/v1/communities/${c.slug}/membership`)
          .set(p.auth)
          .send({})
          .expect(200);
        if (state === 'declined') {
          await request(server())
            .post(`/v1/communities/${c.slug}/requests/${p.username}/decline`)
            .set(owner.auth)
            .expect(200);
        }
        return p;
      };
      const blocker = await asked('Blocking Asker');
      const blocked = await asked('Blocked Asker');
      const suspended = await asked('Suspended Asker');
      const closed = await asked('Closed Asker');
      const never = await person('Never Asked');
      await request(server()).post(`/v1/people/${owner.username}/block`).set(blocker.auth);
      await request(server()).post(`/v1/people/${blocked.username}/block`).set(owner.auth);
      await prisma.user.update({ where: { id: suspended.id }, data: { status: 'suspended' } });
      await request(server())
        .post('/v1/me/delete-account')
        .set(closed.auth)
        .send({ confirm: true })
        .expect(204);

      const answer = async (username: string, action: 'approve' | 'decline') => {
        const res = await request(server())
          .post(`/v1/communities/${c.slug}/requests/${username}/${action}`)
          .set(owner.auth);
        return { status: res.status, body: res.body };
      };
      for (const action of ['approve', 'decline'] as const) {
        const none = await answer(never.username, action);
        expect(none.status).toBe(404);
        for (const p of [blocker, blocked, suspended, closed]) {
          expect(await answer(p.username, action)).toEqual(none);
        }
        expect(await answer('nobody-has-this-name', action)).toEqual(none);
      }

      // The host's lists and the request count leave out the same people.
      const list = await request(server()).get(`/v1/communities/${c.slug}/members`).set(owner.auth);
      expect(list.body.pending).toEqual([]);
      expect(list.body.declined).toEqual([]);
      const page = await request(server()).get(`/v1/communities/${c.slug}`).set(owner.auth);
      expect(page.body.pendingRequests).toBe(0);
      const row = await prisma.community.findUniqueOrThrow({ where: { slug: c.slug } });
      expect(
        await prisma.communityMember.count({
          where: { communityId: row.id, status: 'active', userId: { not: owner.id } },
        }),
      ).toBe(0);
    },
  );

  it('answers a host about a private follower like a stranger or an unknown name (F001)', async () => {
    const owner = await person('Owner');
    const shy = await person('Shy');
    const stranger = await person('Stranger');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Forest Lawn Prayer Circle',
        description: '',
        tagIds: [],
        joinPolicy: 'open',
        memberListVisibility: 'hidden',
      })
      .expect(201);
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(shy.auth)
      .send({ privateFollow: true })
      .expect(200);

    const calls = [
      (u: string) => request(server()).post(`/v1/communities/${c.slug}/requests/${u}/approve`),
      (u: string) => request(server()).post(`/v1/communities/${c.slug}/requests/${u}/decline`),
      (u: string) =>
        request(server()).patch(`/v1/communities/${c.slug}/members/${u}`).send({ role: 'member' }),
      (u: string) =>
        request(server()).patch(`/v1/communities/${c.slug}/members/${u}`).send({ role: 'host' }),
      (u: string) => request(server()).delete(`/v1/communities/${c.slug}/members/${u}`),
    ];
    for (const call of calls) {
      const answer = async (u: string) => {
        const res = await call(u).set(owner.auth);
        return { status: res.status, body: res.body };
      };
      const none = await answer(stranger.username);
      expect(none).toEqual({ status: 404, body: { code: 'not_a_member' } });
      expect(await answer(shy.username)).toEqual(none);
      expect(await answer('nobody-has-this-name')).toEqual(none);
    }
    // Still a private follower, never a host on the public page.
    const page = await request(server()).get(`/v1/communities/${c.slug}`).expect(200);
    expect(page.body.hosts.map((h: { username: string }) => h.username)).not.toContain(
      shy.username,
    );
    expect(
      (await request(server()).get(`/v1/communities/${c.slug}`).set(shy.auth)).body.viewer,
    ).toEqual({ role: 'member', privateFollow: true });

    // Once they turn private follow off, the owner can make them a host.
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(shy.auth)
      .send({ privateFollow: false })
      .expect(200);
    await request(server())
      .patch(`/v1/communities/${c.slug}/members/${shy.username}`)
      .set(owner.auth)
      .send({ role: 'host' })
      .expect(200);
  });

  it('a removed community has no related communities (F010)', async () => {
    const owner = await person('Owner');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Ramsay Runners',
        description: '',
        tagIds: [],
        joinPolicy: 'open',
        memberListVisibility: 'members',
      })
      .expect(201);
    await request(server()).get(`/v1/communities/${c.slug}/related`).expect(200);
    await prisma.community.update({ where: { slug: c.slug }, data: { status: 'suspended' } });
    await request(server())
      .get(`/v1/communities/${c.slug}/related`)
      .expect(404, { code: 'community_not_found' });
  });

  it('refuses social writes until there is a profile, and tells about a saver once (F002)', async () => {
    const target = await person('Target');
    const owner = await person('Owner');
    const host = await person('Host');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Sunnyside Sketchers',
        description: '',
        tagIds: [],
        joinPolicy: 'open',
        memberListVisibility: 'members',
      })
      .expect(201);
    const e = await event(host.auth);

    // Past the age check, but no profile yet.
    const email = `${randomUUID()}@example.com`;
    const { body } = await request(server()).post('/local-auth/token').send({ email }).expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1990-03-03' });
    const refused = { code: 'onboarding_required' };
    await request(server())
      .post(`/v1/people/${target.username}/save`)
      .set(auth)
      .send({})
      .expect(403, refused);
    await request(server())
      .post(`/v1/communities/${c.slug}/membership`)
      .set(auth)
      .send({})
      .expect(403, refused);
    await request(server())
      .post('/v1/communities')
      .set(auth)
      .send({
        name: 'Nameless Club',
        description: '',
        tagIds: [],
        joinPolicy: 'open',
        memberListVisibility: 'members',
      })
      .expect(403, refused);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(auth)
      .send({})
      .expect(403, refused);
    expect(await prisma.personSave.count({ where: { savedId: target.id } })).toBe(0);

    // A notice about someone with no username still goes out once per pair.
    const me = await request(server()).get('/v1/me').set(auth).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: me.body.id } })).status).toBe(
      'active',
    );
    const notifier = worker.get(Notifier);
    await notifier.personSaved(me.body.id, target.id, false);
    await notifier.personSaved(me.body.id, target.id, false);
    expect(
      await prisma.notification.count({ where: { userId: target.id, kind: 'saved_you' } }),
    ).toBe(1);
  });

  it('an invite to a friend going quietly reads like any other invite (F004)', async () => {
    const host = await person('Host');
    const maya = await person('Maya');
    const quiet = await person('Quiet');
    const away = await person('Away');
    await befriend(maya, quiet);
    await befriend(maya, away);
    const e = await event(host.auth, { guestsCanInvite: true });
    for (const p of [maya, quiet]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server())
      .patch(`/v1/events/${e.id}/participation`)
      .set(quiet.auth)
      .send({ attendanceVisibility: 'quiet' })
      .expect(200);
    const list = await request(server()).get(`/v1/events/${e.id}/invitable`).set(maya.auth);
    const state = (u: string) =>
      list.body.find((f: { person: { username: string } }) => f.person.username === u)?.state;
    expect(state(quiet.username)).toBe('can_invite');

    const toQuiet = await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(maya.auth)
      .send({ usernames: [quiet.username] })
      .expect(200);
    const toAway = await request(server())
      .post(`/v1/events/${e.id}/invites`)
      .set(maya.auth)
      .send({ usernames: [away.username] })
      .expect(200);
    expect(toQuiet.body).toMatchObject({ sent: 1, skipped: 0 });
    expect(toAway.body).toMatchObject({ sent: 1, skipped: 0 });
    // Nothing to tell someone already going.
    expect((await inbox(quiet.auth)).map((n) => n.kind)).not.toContain('invited');
    const after = await request(server()).get(`/v1/events/${e.id}/invitable`).set(maya.auth);
    expect(
      after.body.find((f: { person: { username: string } }) => f.person.username === quiet.username)
        .state,
    ).toBe('invited');
  });

  it("a suspended person's event request can't be approved or seen (F009)", async () => {
    const host = await person('Host');
    const asker = await person('Asker');
    const e = await event(host.auth, { visibility: 'approval' });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(asker.auth)
      .send({})
      .expect(200);
    const p = await prisma.participation.findFirstOrThrow({
      where: { eventId: e.id, userId: asker.id },
    });
    await prisma.user.update({ where: { id: asker.id }, data: { status: 'suspended' } });
    await request(server())
      .post(`/v1/events/${e.id}/requests/${p.id}/approve`)
      .set(host.auth)
      .expect(404, { code: 'request_not_found' });
    const manage = await request(server()).get(`/v1/events/${e.id}/manage`).set(host.auth);
    expect(manage.body.requests).toEqual([]);
    expect(manage.body.event.pendingRequests).toBe(0);
    expect((await prisma.participation.findUniqueOrThrow({ where: { id: p.id } })).status).toBe(
      'requested',
    );
  });

  it('asking, withdrawing and asking again tells the host once a day (D006, D013)', async () => {
    const owner = await person('Owner');
    const asker = await person('Asker');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: 'Inglewood Sketchers',
        description: '',
        tagIds: [],
        joinPolicy: 'request',
        memberListVisibility: 'members',
      })
      .expect(201);
    const e = await event(owner.auth, { visibility: 'approval' });
    for (let i = 0; i < 3; i++) {
      await request(server())
        .post(`/v1/communities/${c.slug}/membership`)
        .set(asker.auth)
        .send({})
        .expect(200);
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(asker.auth)
        .send({ note: 'Can I come?' })
        .expect(200);
      await relay();
      await request(server()).delete(`/v1/communities/${c.slug}/membership`).set(asker.auth);
      await request(server()).delete(`/v1/events/${e.id}/participation`).set(asker.auth);
    }
    const kinds = (await inbox(owner.auth)).map((n) => n.kind);
    expect(kinds.filter((k) => k === 'community_request')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'join_request')).toHaveLength(1);
  });

  it('keeps private interests encrypted and deletes them when consent is withdrawn', async () => {
    const p = await person('Private');
    await request(server())
      .put('/v1/me/private-interests')
      .set(p.auth)
      .send({ tagIds: [tagIds['board-games']], consent: true })
      .expect(400); // not a sensitive tag
    await request(server())
      .put('/v1/me/private-interests')
      .set(p.auth)
      .send({ tagIds: [tagIds.nigerian, tagIds['held-in-yoruba']], consent: true })
      .expect(200);
    const rows = await prisma.userSensitiveInterest.findMany({ where: { userId: p.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !r.tagCiphertext.includes(tagIds.nigerian!))).toBe(true);
    const read = await request(server()).get('/v1/me/private-interests').set(p.auth).expect(200);
    expect(read.body.tagIds.sort()).toEqual([tagIds.nigerian, tagIds['held-in-yoruba']].sort());
    expect(
      await prisma.auditLogEntry.count({
        where: { subjectId: p.id, action: 'sensitive_interests.read' },
      }),
    ).toBeGreaterThan(0);

    await request(server()).delete('/v1/me/private-interests').set(p.auth).expect(204);
    expect(await prisma.userSensitiveInterest.count({ where: { userId: p.id } })).toBe(0);
  });

  it('after an event: marks attendance, prompts, saves people met, takes feedback', async () => {
    const host = await person('Host');
    const a = await person('Ari');
    const b = await person('Bo');
    const e = await event(host.auth);
    for (const p of [a, b]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    const row = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    // The event ends: run due jobs as if it's an hour later.
    const runner = await worker.resolve(JobRunner);
    await relay();
    await runDueJobs(runner, new Date(row.endsAt.getTime() + 3600_000), e.id);
    await prisma.event.update({
      where: { id: e.id },
      data: {
        endsAt: new Date(Date.now() - 60_000),
        startsAt: new Date(Date.now() - 3 * 3600_000),
      },
    });

    expect(await prisma.participation.count({ where: { eventId: e.id, status: 'attended' } })).toBe(
      2,
    );
    expect((await inbox(a.auth)).map((n) => n.kind)).toContain('after_event');

    const people = await request(server()).get(`/v1/events/${e.id}/people`).set(a.auth).expect(200);
    expect(
      people.body.people.map((x: { person: { username: string } }) => x.person.username).sort(),
    ).toEqual([b.username, host.username].sort());
    await request(server())
      .post(`/v1/people/${b.username}/save`)
      .set(a.auth)
      .send({ metAtEventId: e.id })
      .expect(200);
    const mine = await request(server()).get('/v1/me/people').set(a.auth);
    expect(mine.body.metAt[0]).toMatchObject({ eventSlug: e.slug });
    await request(server())
      .put(`/v1/events/${e.id}/feedback`)
      .set(a.auth)
      .send({ wouldGoAgain: true })
      .expect(200);
  });

  it('saving someone as met says nothing about who is going, or who went quietly', async () => {
    const host = await person('Host');
    const a = await person('Ari');
    const quiet = await person('Quinn');
    const loud = await person('Lou');
    const absent = await person('Abe');
    const e = await event(host.auth);
    for (const p of [a, quiet, loud]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server())
      .patch(`/v1/events/${e.id}/participation`)
      .set(quiet.auth)
      .send({ attendanceVisibility: 'quiet' })
      .expect(200);
    const save = (from: { auth: Auth }, to: { username: string }) =>
      request(server())
        .post(`/v1/people/${to.username}/save`)
        .set(from.auth)
        .send({ metAtEventId: e.id });

    // Before the end, going or not gets the same answer.
    for (const to of [loud, quiet, absent]) {
      expect((await save(a, to)).body).toMatchObject({ code: 'not_at_same_event' });
    }
    await prisma.event.update({
      where: { id: e.id },
      data: {
        endsAt: new Date(Date.now() - 60_000),
        startsAt: new Date(Date.now() - 3 * 3600_000),
      },
    });
    // After it, someone who went quietly is "not there" to other guests, as on the list.
    expect((await save(a, quiet)).body).toMatchObject({ code: 'not_at_same_event' });
    expect((await save(a, absent)).body).toMatchObject({ code: 'not_at_same_event' });
    await save(a, loud).expect(200);
    // The host saw everyone at the door.
    await save(host, quiet).expect(200);
  });

  it('a called-off event lists nobody to its guests and takes no feedback', async () => {
    const host = await person('Host');
    const a = await person('Ari');
    const b = await person('Bo');
    const e = await event(host.auth);
    for (const p of [a, b]) {
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    await request(server()).post(`/v1/events/${e.id}/cancel`).set(host.auth).send({}).expect(200);
    await prisma.event.update({
      where: { id: e.id },
      data: {
        endsAt: new Date(Date.now() - 60_000),
        startsAt: new Date(Date.now() - 3 * 3600_000),
      },
    });
    const people = await request(server()).get(`/v1/events/${e.id}/people`).set(a.auth).expect(200);
    expect(people.body).toMatchObject({ ended: false, people: [] });
    await request(server())
      .post(`/v1/people/${b.username}/save`)
      .set(a.auth)
      .send({ metAtEventId: e.id })
      .expect(400);
    await request(server())
      .put(`/v1/events/${e.id}/feedback`)
      .set(a.auth)
      .send({ wouldGoAgain: true })
      .expect(409);
  });

  it('files reports, puts hate and safety first, and lets a moderator act', async () => {
    const reporter = await person('Reporter');
    const bad = await person('Bad');
    const mod = await person('Mod');
    const e = await event(bad.auth, { title: 'Sketchy meetup' });

    await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: e.id, reason: 'spam' })
      .expect(201);
    const { body: r2 } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'user', targetId: bad.id, reason: 'safety', details: 'Asked for money.' })
      .expect(201);

    await request(server()).get('/v1/admin/reports').set(mod.auth).expect(403);
    await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const queue = await request(server()).get('/v1/admin/reports').set(mod.auth).expect(200);
    const ours = queue.body.filter((q: { targetId: string }) =>
      [e.id, bad.id].includes(q.targetId),
    );
    expect(ours[0]).toMatchObject({ reason: 'safety', priority: 0 });

    await request(server())
      .post(`/v1/admin/reports/${r2.id}/actions`)
      .set(mod.auth)
      .send({ action: 'suspend', reason: 'Fraud attempt confirmed by two reports.' })
      .expect(200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: bad.id } });
    expect(after.status).toBe('suspended');
    const cancelled = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(cancelled.status).toBe('cancelled_by_host');
    await request(server()).get('/v1/me').set(bad.auth).expect(403);
    expect(await prisma.moderationAction.count({ where: { targetId: bad.id } })).toBe(1);
  });

  it('deletes an account: purges personal data, keeps history anonymous', async () => {
    const leaver = await person('Leaver');
    const friend = await person('Friend');
    const host = await person('Host');
    await befriend(leaver, friend);
    const hosted = await event(leaver.auth, { title: 'My last event' });
    const joined = await event(host.auth);
    await request(server())
      .post(`/v1/events/${hosted.id}/participation`)
      .set(friend.auth)
      .send({})
      .expect(200);
    await request(server())
      .post(`/v1/events/${joined.id}/participation`)
      .set(leaver.auth)
      .send({})
      .expect(200);

    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: leaver.id } });
    expect(u).toMatchObject({ status: 'deleted', dateOfBirth: null });
    expect(u.email).not.toBe(leaver.email);
    expect(await prisma.profile.count({ where: { userId: leaver.id } })).toBe(0);
    expect(
      await prisma.friendship.count({
        where: { OR: [{ userLowId: leaver.id }, { userHighId: leaver.id }] },
      }),
    ).toBe(0);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: hosted.id } })).status).toBe(
      'cancelled_by_host',
    );
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: joined.id } })).committedCount,
    ).toBe(0);
    expect((await inbox(friend.auth)).map((n) => n.kind)).toContain('event_cancelled');
  });

  it('shows popular events by recent commits', async () => {
    const host = await person('Host');
    const e = await event(host.auth, { title: 'Very popular pickleball' });
    for (let i = 0; i < 3; i++) {
      const p = await person(`P${i}`);
      await request(server())
        .post(`/v1/events/${e.id}/participation`)
        .set(p.auth)
        .send({})
        .expect(200);
    }
    // The database is shared with other files (and a second pass), so make this event
    // the strict leader whatever they left behind: top it up directly in the database
    // to one more commit than the busiest other upcoming event.
    const rivals = await prisma.participation.groupBy({
      by: ['eventId'],
      where: {
        eventId: { not: e.id },
        status: { in: ['going', 'attended'] },
        committedAt: { gte: new Date(Date.now() - 7 * DAY) },
        event: {
          status: { in: ['open', 'confirmed'] },
          visibility: { in: ['open', 'approval'] },
          startsAt: { gte: new Date() },
        },
      },
      _count: { _all: true },
      orderBy: { _count: { eventId: 'desc' } },
      take: 1,
    });
    const target = (rivals[0]?._count._all ?? 0) + 1;
    const extra = Math.max(0, target - 3);
    const tag = randomUUID();
    await prisma.user.createMany({
      data: Array.from({ length: extra }, (_, i) => ({
        cognitoSub: `popular-${tag}-${i}`,
        email: `popular-${tag}-${i}@example.com`,
        status: 'active' as const,
      })),
    });
    const fillers = await prisma.user.findMany({
      where: { cognitoSub: { startsWith: `popular-${tag}-` } },
      select: { id: true },
    });
    await prisma.participation.createMany({
      data: fillers.map((u) => ({
        eventId: e.id,
        userId: u.id,
        status: 'going' as const,
        committedAt: new Date(),
      })),
    });
    const popular = await request(server()).get('/v1/explore/popular').expect(200);
    const ids = popular.body.map((x: { id: string }) => x.id);
    expect(ids[0]).toBe(e.id);
  });

  it('popular leaves out blocked hosts before it takes the top 8', async () => {
    // Titles carry this run's id: the database keeps what earlier passes left.
    const run = randomUUID().slice(0, 8);
    const blockedHost = await person('Blocked Popular Host');
    const otherHost = await person('Other Popular Host');
    const viewer = await person('Popular Viewer');
    const filler = await person('Popular Filler');
    const fine = await event(otherHost.auth, { title: `Quiet but fine ${run}` });
    // Eight events from the blocked host, each with more commits than any other.
    const top = await prisma.participation.groupBy({
      by: ['eventId'],
      where: {
        status: { in: ['going', 'attended'] },
        committedAt: { gte: new Date(Date.now() - 7 * DAY) },
      },
      _count: { _all: true },
      orderBy: { _count: { eventId: 'desc' } },
      take: 1,
    });
    const commits = (top[0]?._count._all ?? 0) + 1;
    const tag = randomUUID();
    await prisma.user.createMany({
      data: Array.from({ length: commits }, (_, i) => ({
        cognitoSub: `popular-${tag}-${i}`,
        email: `popular-${tag}-${i}@example.com`,
        status: 'active' as const,
      })),
    });
    const fillers = await prisma.user.findMany({
      where: { cognitoSub: { startsWith: `popular-${tag}-` } },
      select: { id: true },
    });
    const crowd = (eventId: string) =>
      prisma.participation.createMany({
        data: fillers.map((u) => ({
          eventId,
          userId: u.id,
          status: 'going' as const,
          committedAt: new Date(),
        })),
      });
    // The fine event leads everything else, but each of the blocked host's eight has
    // one more commit, so without the filter they take the whole top 8.
    await crowd(fine.id);
    for (let i = 0; i < 8; i++) {
      const id = (await event(blockedHost.auth, { title: `Blocked host popular ${run} ${i}` })).id;
      await crowd(id);
      await prisma.participation.create({
        data: { eventId: id, userId: filler.id, status: 'going', committedAt: new Date() },
      });
    }
    await request(server())
      .post(`/v1/people/${blockedHost.username}/block`)
      .set(viewer.auth)
      .expect(200);
    const popular = await request(server()).get('/v1/explore/popular').set(viewer.auth).expect(200);
    const titles = popular.body.map((x: { title: string }) => x.title);
    expect(
      titles.some((t: string) => t.includes(run) && t.startsWith('Blocked host popular')),
    ).toBe(false);
    expect(titles).toContain(`Quiet but fine ${run}`);
  });

  // ADR 0062: a new person's Home offers up to three plans from Explore.
  describe('Home picks for a new person', () => {
    type Pick = { reason: string; event: { id: string } };
    const homeOf = async (p: { auth: Auth }) =>
      (await request(server()).get('/v1/home').set(p.auth).expect(200)).body as {
        newHere: boolean;
        yours: { id: string }[];
        picks: Pick[];
      };
    const join = (e: { id: string }, p: { auth: Auth }) =>
      request(server()).post(`/v1/events/${e.id}/participation`).set(p.auth).send({}).expect(200);
    const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();
    /** A tag of this test's own, so nothing else in the shared database matches it. */
    const ownTag = async () => {
      const slug = `picks-${randomUUID().slice(0, 8)}`;
      const tag = await prisma.tag.create({
        data: { slug, category: 'activity', labelI18n: { en: slug } },
      });
      return tag.id;
    };
    const newPerson = async (tagId: string) => {
      const p = await person('New Person');
      await prisma.userInterest.create({ data: { userId: p.id, tagId } });
      return p;
    };

    it('offers only plans anyone can join this week, from "For you" first', async () => {
      const tag = await ownTag();
      const viewer = await newPerson(tag);
      const host = await person('Pick Host');
      const blockedHost = await person('Blocked Pick Host');
      const tagIds = [tag];
      // The ones that must not show come first, so they would fill the list.
      const no = [
        await event(host.auth, { tagIds, startsAt: inDays(1), visibility: 'approval' }),
        await event(host.auth, { tagIds, startsAt: inDays(1), visibility: 'invite_link' }),
        await event(blockedHost.auth, { tagIds, startsAt: inDays(1) }),
      ];
      const full = await event(host.auth, { tagIds, startsAt: inDays(1), maxSpots: 1 });
      await join(full, await person('Filler'));
      const off = await event(host.auth, { tagIds, startsAt: inDays(1) });
      await request(server())
        .post(`/v1/events/${off.id}/cancel`)
        .set(host.auth)
        .send({})
        .expect(200);
      const left = await event(host.auth, { tagIds, startsAt: inDays(1) });
      await join(left, viewer);
      await request(server())
        .delete(`/v1/events/${left.id}/participation`)
        .set(viewer.auth)
        .expect((r) => expect(r.status).toBeLessThan(300));
      const later = await event(host.auth, { tagIds, startsAt: inDays(8) });
      const good = [
        await event(host.auth, { tagIds, startsAt: inDays(2) }),
        await event(host.auth, { tagIds, startsAt: inDays(3) }),
      ];
      await request(server())
        .post(`/v1/people/${blockedHost.username}/block`)
        .set(viewer.auth)
        .expect(200);

      const home = await homeOf(viewer);
      expect(home).toMatchObject({ newHere: true, yours: [] });
      expect(home.picks.length).toBeLessThanOrEqual(3);
      expect(home.picks.filter((p) => p.reason === 'for_you').map((p) => p.event.id)).toEqual(
        good.map((e) => e.id),
      );
      const ids = home.picks.map((p) => p.event.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const e of [...no, full, off, left, later]) expect(ids).not.toContain(e.id);

      // A third match fills it, and the list stops at three.
      await event(host.auth, { tagIds, startsAt: inDays(4) });
      await event(host.auth, { tagIds, startsAt: inDays(5) });
      const more = (await homeOf(viewer)).picks;
      expect(more).toHaveLength(3);
      expect(more.every((p) => p.reason === 'for_you')).toBe(true);
    });

    it('falls back to what is popular for someone with no interests', async () => {
      const viewer = await person('No Interests');
      const e = await event((await person('Popular Pick Host')).auth, { maxSpots: 500 });
      const top = await prisma.participation.groupBy({
        by: ['eventId'],
        where: {
          status: { in: ['going', 'attended'] },
          committedAt: { gte: new Date(Date.now() - 7 * DAY) },
        },
        _count: { _all: true },
        orderBy: { _count: { eventId: 'desc' } },
        take: 1,
      });
      const tag = randomUUID();
      await prisma.user.createMany({
        data: Array.from({ length: (top[0]?._count._all ?? 0) + 1 }, (_, i) => ({
          cognitoSub: `popular-${tag}-${i}`,
          email: `popular-${tag}-${i}@example.com`,
          status: 'active' as const,
        })),
      });
      const crowd = await prisma.user.findMany({
        where: { cognitoSub: { startsWith: `popular-${tag}-` } },
        select: { id: true },
      });
      await prisma.participation.createMany({
        data: crowd.map((u) => ({
          eventId: e.id,
          userId: u.id,
          status: 'going' as const,
          committedAt: new Date(),
        })),
      });
      const { picks } = await homeOf(viewer);
      expect(picks[0]).toMatchObject({ reason: 'popular', event: { id: e.id } });
      expect(picks.every((p) => p.reason === 'popular')).toBe(true);
    });

    it('stops at the first friend, community, spot, request, waitlist place or hosted plan', async () => {
      const tag = await ownTag();
      const host = await person('Pick Host');
      const offered = await event(host.auth, { tagIds: [tag], startsAt: inDays(2) });
      const asks = await event(host.auth, { visibility: 'approval' });
      const c = (
        await request(server())
          .post('/v1/communities')
          .set(host.auth)
          .send({
            name: `Picks Club ${randomUUID().slice(0, 6)}`,
            description: 'Board games on Tuesdays.',
            joinPolicy: 'open',
            memberListVisibility: 'members',
            tagIds: [],
          })
          .expect(201)
      ).body as { slug: string };

      const starts: [string, (p: Awaited<ReturnType<typeof newPerson>>) => Promise<unknown>][] = [
        ['a friend', async (p) => befriend(p, await person('Friend'))],
        [
          'a community',
          (p) =>
            request(server())
              .post(`/v1/communities/${c.slug}/membership`)
              .set(p.auth)
              .send({})
              .expect(200),
        ],
        ['a spot', (p) => join(offered, p)],
        ['a request', (p) => join(asks, p)],
        [
          'a waitlist place',
          (p) =>
            prisma.participation.create({
              data: { eventId: offered.id, userId: p.id, status: 'waitlisted' },
            }),
        ],
        ['a hosted plan', (p) => event(p.auth, { startsAt: inDays(20) })],
      ];
      for (const [name, start] of starts) {
        const p = await newPerson(tag);
        expect((await homeOf(p)).picks[0], name).toMatchObject({ event: { id: offered.id } });
        await start(p);
        expect((await homeOf(p)).picks, name).toEqual([]);
      }
      // Further off than `yours` reaches: Home would be empty, so the picks stay.
      const far = await newPerson(tag);
      await event(far.auth, { startsAt: inDays(45) });
      const home = await homeOf(far);
      expect(home.yours).toEqual([]);
      expect(home.picks[0]).toMatchObject({ event: { id: offered.id } });
    });
  });

  it('Home returns every plan of the next 30 days, not the first five', async () => {
    const host = await person('Busy Host');
    const viewer = await person('Busy Person');
    const mine: string[] = [];
    for (let day = 1; day <= 7; day++) {
      const e = await event(host.auth, {
        startsAt: new Date(Date.now() + day * DAY).toISOString(),
      });
      mine.push(e.id);
      await prisma.participation.create({
        data: {
          eventId: e.id,
          userId: viewer.id,
          // A place on the waitlist is one of their plans too, as on Plans (B088).
          status: day === 7 ? 'waitlisted' : 'going',
        },
      });
    }
    const far = await event(host.auth, {
      startsAt: new Date(Date.now() + 40 * DAY).toISOString(),
    });
    await request(server())
      .post(`/v1/events/${far.id}/participation`)
      .set(viewer.auth)
      .send({})
      .expect(200);
    const { body: home } = await request(server()).get('/v1/home').set(viewer.auth).expect(200);
    expect(home.yours.map((e: { id: string }) => e.id)).toEqual(mine);
    expect(home.picks).toEqual([]);
  });
});
