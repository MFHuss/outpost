// Trust and safety fixes from the 2026-12 bug hunt, end to end. Each test names
// its finding and fails without the fix.
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { vi } from 'vitest';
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
const { SeriesMaterializer } = await import('../src/events/series-materializer.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
type Email = import('../src/notifications/email.js').Email;

/** Keeps what the worker would mail, for the tests to read. */
const mailbox: Email[] = [];
const mailTo = (to: string) => mailbox.filter((m) => m.to === to);
/** Addresses whose next email fails once, as a throttled mail service would. */
const bounceOnce = new Set<string>();
const { Dispatcher } = await import('../src/worker/dispatcher.js');
const { PaymentNotices } = await import('../src/payments/notices.js');
const { Notifier } = await import('../src/worker/notifier.js');

const DAY = 86_400_000;
type Auth = Record<string, string>;
type Person = { auth: Auth; username: string; id: string; email: string };

/** Records what the worker asks of the bucket, instead of talking to S3. */
class FakeStorage {
  deleted: string[] = [];
  discarded: string[] = [];
  /** Ids whose public delete fails, as when the bucket is unreachable. */
  failing = new Set<string>();
  async deletePublic(id: string) {
    if (this.failing.has(id)) throw new Error('bucket unreachable');
    this.deleted.push(id);
  }
  /** Recap photos (ADR 0050): the private prefix. */
  async putPrivate() {}
  async deletePrivate(id: string) {
    if (this.failing.has(id)) throw new Error('bucket unreachable');
  }
  async presignRead(id: string) {
    return `https://media.test/recaps/${id}.jpg?X-Amz-Signature=test`;
  }
  async discardUpload(id: string) {
    this.discarded.push(id);
  }
  async putPublic() {}
  async readUpload() {
    return null;
  }
  async uploadedSize() {
    return 1000;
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

  const nextSecond = () => new Promise((r) => setTimeout(r, 1100));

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
      .overrideProvider(EMAIL_SENDER)
      .useValue({
        send: async (m: Email) => {
          if (bounceOnce.delete(m.to)) throw new Error('mail service throttled');
          mailbox.push(m);
        },
      })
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
    // Token times are whole seconds: the sign-in must be a second before the deletion.
    await nextSecond();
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

    // Signing in again straight away starts a new account with the same email.
    const again = await token(leaver.email);
    await request(server()).get('/v1/me').set(again).expect(200);
    expect(await prisma.user.count({ where: { email: leaver.email } })).toBe(1);
  });

  it('B009: a token from before an under-18 refusal does not bring the account back', async () => {
    const email = `${randomUUID()}@example.com`;
    const auth = await token(email);
    await request(server()).get('/v1/me').set(auth).expect(200);
    await nextSecond();
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '2012-03-14' })
      .expect(200, { status: 'not_yet' });
    await request(server()).get('/v1/me').set(auth).expect(401, { code: 'account_deleted' });
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  // B034, B035 (ADR 0056) ----------------------------------------------------------

  it('B034: a removed event is gone for everyone but staff, ended events included', async () => {
    const host = await person('Removed Host');
    const reporter = await person('Removed Reporter');
    const mod = await moderator('Removed Mod');
    const upcoming = await event(host.auth);
    const ended = await event(host.auth);
    await prisma.event.update({
      where: { id: ended.id },
      data: {
        status: 'completed',
        startsAt: new Date(Date.now() - 2 * DAY),
        endsAt: new Date(Date.now() - DAY),
      },
    });
    const page = (slug: string) => request(server()).get(`/v1/events/by-slug/${slug}`);

    for (const e of [upcoming, ended]) {
      await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
      await page(e.slug).expect(404);
      await page(e.slug).set(host.auth).expect(404);
      await request(server()).get(`/v1/events/by-slug/${e.slug}/calendar.ics`).expect(404);
      // Staff still see the evidence.
      const { body } = await page(e.slug).set(mod.auth).expect(200);
      expect(body.title).toBe(e.title);
    }
    const row = (id: string) => prisma.event.findUniqueOrThrow({ where: { id } });
    expect((await row(upcoming.id)).status).toBe('cancelled_by_host');
    expect((await row(ended.id)).status).toBe('completed');
    const { body: past } = await request(server())
      .get('/v1/me/plans?tab=past')
      .set(host.auth)
      .expect(200);
    expect(past.map((e: { id: string }) => e.id)).not.toContain(ended.id);
    const { body: queue } = await request(server())
      .get('/v1/admin/reports?status=actioned')
      .set(mod.auth)
      .expect(200);
    const listed = queue.items ?? queue;
    expect(listed.find((r: { targetId: string }) => r.targetId === ended.id)?.target.status).toBe(
      'removed',
    );
    expect(await prisma.moderationAction.count({ where: { targetId: ended.id } })).toBe(1);

    // A restore shows it again.
    const second = await person('Second Reporter');
    await act(mod, await report(second, 'event', ended.id), 'restore').expect(200);
    await page(ended.slug).expect(200);
  });

  it('B034: a removed event is not named in met-at, the inbox or manage; its people are told plainly', async () => {
    const host = await person('Named Host');
    const guest = await person('Named Guest');
    const reporter = await person('Named Reporter');
    const mod = await moderator('Named Mod');
    const e = await event(host.auth, { visibility: 'approval' });
    await request(server()).post(`/v1/events/${e.id}/participation`).set(guest.auth).send({});
    await prisma.personSave.create({
      data: { saverId: guest.id, savedId: host.id, metAtEventId: e.id },
    });
    await relay();
    const inbox = async (p: Person) =>
      (await request(server()).get('/v1/notifications').set(p.auth).expect(200)).body.items as {
        kind: string;
        payload: Record<string, unknown>;
      }[];
    expect(JSON.stringify(await inbox(host))).toContain(e.title);

    await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
    await relay();

    for (const p of [host, guest]) {
      const rows = await inbox(p);
      expect(JSON.stringify(rows)).not.toContain(e.title);
      expect(JSON.stringify(rows)).not.toContain(e.slug);
      expect(rows.some((r) => r.payload.eventRemoved === true)).toBe(true);
    }
    // The host's own notice says so, without the title.
    const told = await prisma.notification.count({
      where: { userId: host.id, payload: { path: ['eventRemoved'], equals: true } },
    });
    expect(told).toBe(1);
    await request(server()).get(`/v1/events/${e.id}/manage`).set(host.auth).expect(404);
    const { body: people } = await request(server()).get('/v1/me/people').set(guest.auth);
    expect(people.metAt).toEqual([expect.objectContaining({ eventSlug: null, eventTitle: null })]);
    const { body: profile } = await request(server())
      .get(`/v1/people/${host.username}`)
      .set(guest.auth)
      .expect(200);
    expect(profile.relationship.metAt).toBeNull();
  });

  it('C005: staff read a reported invite-only event, removed or not, without becoming a guest', async () => {
    const host = await person('Invite Host');
    const reporter = await person('Invite Reporter');
    const stranger = await person('Invite Stranger');
    const mod = await moderator('Invite Mod');
    const e = await event(host.auth, { visibility: 'invite_link' });
    const unreported = await event(host.auth, { visibility: 'invite_link' });
    await prisma.event.update({
      where: { id: e.id },
      data: {
        chatLink: 'https://chat.whatsapp.com/BridgelandBoardGames',
        chatLinkSetByUserId: host.id,
      },
    });
    const page = (slug: string, who: Person) =>
      request(server()).get(`/v1/events/by-slug/${slug}`).set(who.auth);

    // Without a report, an invite-only event stays closed to staff as to anyone.
    await page(unreported.slug, mod).expect(404);
    await page(e.slug, mod).expect(404);
    const reportId = await report(reporter, 'event', e.id);
    const { body } = await page(e.slug, mod).expect(200);
    expect(body.description).toBe('Board games at the hall in Bridgeland.');
    expect(body.chatLink).toBeNull();
    expect(body.joinNeedsInvite).toBe(true);
    expect(body.attendanceVisibility).toBeNull();
    await page(e.slug, stranger).expect(404);
    await page(unreported.slug, mod).expect(404);
    // Reading is all it gives: no place on the list.
    const join = await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(mod.auth)
      .send({});
    expect(join.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.participation.count({ where: { eventId: e.id, userId: mod.id } })).toBe(0);

    await act(mod, reportId, 'remove_content').expect(200);
    expect((await page(e.slug, mod).expect(200)).body.title).toBe(e.title);
    await page(e.slug, host).expect(404);
    await page(e.slug, stranger).expect(404);
  });

  it('C005: staff holding a place, blocked by the host, read the evidence as if signed out, audited once', async () => {
    const host = await person('Hidden Venue Host');
    const reporter = await person('Hidden Venue Reporter');
    const mod = await moderator('Hidden Venue Mod');
    const e = await event(host.auth, { locationReveal: 'after_approval' });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(mod.auth)
      .send({})
      .expect((r) => expect(r.status).toBeLessThan(300));
    // Straight in the table: the place survives the block, as a paid spot would.
    await prisma.block.create({ data: { blockerId: host.id, blockedId: mod.id } });
    await report(reporter, 'event', e.id);
    const page = () => request(server()).get(`/v1/events/by-slug/${e.slug}`).set(mod.auth);
    for (let i = 0; i < 2; i++) {
      const { body } = await page().expect(200);
      expect(body.place).toBeNull();
      expect(body.attendanceVisibility).toBeNull();
      expect(body.joinNeedsInvite).toBe(true);
    }
    const reads = await prisma.auditLogEntry.findMany({
      where: { action: 'admin.event_evidence_read', subjectId: e.id },
    });
    expect(reads).toEqual([
      expect.objectContaining({ actorId: mod.id, subjectType: 'event', metadata: {} }),
    ]);
  });

  it('C005: staff opening a removed public event is audited; its host, also staff, is not', async () => {
    const host = await person('Public Host');
    const reporter = await person('Public Reporter');
    const mod = await moderator('Public Mod');
    const e = await event(host.auth);
    await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
    await request(server()).get(`/v1/events/by-slug/${e.slug}`).set(mod.auth).expect(200);
    const reads = (subjectId: string) =>
      prisma.auditLogEntry.findMany({
        where: { action: 'admin.event_evidence_read', subjectId },
      });
    expect(await reads(e.id)).toEqual([expect.objectContaining({ actorId: mod.id })]);

    // Straight in the table: a moderator's own event, removed.
    const staffHost = await moderator('Staff Host');
    const own = await event(staffHost.auth);
    await prisma.event.update({ where: { id: own.id }, data: { removedAt: new Date() } });
    await request(server()).get(`/v1/events/by-slug/${own.slug}`).set(staffHost.auth).expect(200);
    expect(await reads(own.id)).toEqual([]);
  });

  it('C010: a cancellation told across a block loses its title when the event is removed', async () => {
    const host = await person('Blocking Host');
    const guest = await person('Blocked Guest');
    const e = await event(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect((r) => expect(r.status).toBeLessThan(300));
    // Straight in the table: the block keeps the guest's place, as a paid spot would.
    await prisma.block.create({ data: { blockerId: host.id, blockedId: guest.id } });
    await prisma.event.update({ where: { id: e.id }, data: { status: 'cancelled_by_host' } });
    await worker.get(Notifier).eventCancelled(e.id);
    const inbox = async () =>
      JSON.stringify(
        (await request(server()).get('/v1/notifications').set(guest.auth).expect(200)).body.items,
      );
    expect(await inbox()).toContain(e.title);
    expect(await inbox()).not.toContain(e.slug);

    await prisma.event.update({ where: { id: e.id }, data: { removedAt: new Date() } });
    expect(await inbox()).not.toContain(e.title);
    expect(await inbox()).toContain('"eventRemoved":true');
  });

  it('B035: removing one date of a series removes every date and ends the series', async () => {
    const host = await person('Series Host');
    const reporter = await person('Series Reporter');
    const mod = await moderator('Series Mod');
    const first = await event(host.auth, { repeat: 'weekly' });
    await relay();
    const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: first.id } });
    const dates = await prisma.event.findMany({
      where: { seriesId: seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(dates.length).toBeGreaterThan(2);
    const second = await person('Series Reporter Two');
    const onOtherDate = await report(second, 'event', dates[2]!.id);

    await act(mod, await report(reporter, 'event', dates[1]!.id), 'remove_content').expect(200);
    // The report on another date of the series was closed with it.
    expect((await prisma.report.findUniqueOrThrow({ where: { id: onOtherDate } })).status).toBe(
      'actioned',
    );
    const notices = () =>
      prisma.outboxMessage.count({
        where: {
          messageType: 'notifications.event_removed',
          aggregateId: { in: dates.map((d) => d.id) },
        },
      });
    expect(await notices()).toBe(1);
    const marked = await prisma.event.findMany({ where: { seriesId: seriesId! } });
    // Remove on that other report again: nothing new to take down, nobody told twice.
    await act(mod, onOtherDate, 'remove_content').expect(200);
    expect(await notices()).toBe(1);
    for (const e of await prisma.event.findMany({ where: { seriesId: seriesId! } })) {
      expect(e.removedAt).toEqual(marked.find((m) => m.id === e.id)!.removedAt);
    }

    const after = await prisma.event.findMany({ where: { seriesId: seriesId! } });
    expect(after).toHaveLength(dates.length);
    for (const e of after) {
      expect(e.removedAt).not.toBeNull();
      expect(e.status).toBe('cancelled_by_host');
    }
    const series = await prisma.eventSeries.findUniqueOrThrow({ where: { id: seriesId! } });
    expect(series.activeUntil).not.toBeNull();
    expect((series.template as { coverMediaId?: string | null }).coverMediaId ?? null).toBeNull();
    await request(server())
      .post(`/v1/series/${seriesId}/resume`)
      .set(host.auth)
      .expect(409, { code: 'series_ended' });
    // The host's series screen lists none of the removed dates.
    const { body: screen } = await request(server())
      .get(`/v1/series/${seriesId}`)
      .set(host.auth)
      .expect(200);
    expect(screen.upcoming).toEqual([]);
    // Even unpaused, the series makes no more dates.
    await prisma.eventSeries.update({ where: { id: seriesId! }, data: { pausedAt: null } });
    expect(await worker.get(SeriesMaterializer).materialize(seriesId!)).toBe(0);
  });

  it('B034: everyone whose place ended hears it, with every date and a plain calendar cancel, even after a quick restore', async () => {
    const host = await person('Notice Host');
    const reporter = await person('Notice Reporter');
    const mod = await moderator('Notice Mod');
    const going = await person('Notice Going');
    const waiting = await person('Notice Waiting');
    const went = await person('Notice Went');
    const first = await event(host.auth, { repeat: 'weekly' });
    await relay();
    const { seriesId } = await prisma.event.findUniqueOrThrow({ where: { id: first.id } });
    const dates = await prisma.event.findMany({
      where: { seriesId: seriesId! },
      orderBy: { startsAt: 'asc' },
    });
    expect(dates.length).toBeGreaterThan(2);
    // The first date is over; one guest went to it.
    await prisma.event.update({
      where: { id: dates[0]!.id },
      data: {
        status: 'completed',
        startsAt: new Date(Date.now() - 2 * DAY),
        endsAt: new Date(Date.now() - 2 * DAY + 7_200_000),
      },
    });
    await prisma.participation.create({
      data: { eventId: dates[0]!.id, userId: went.id, status: 'attended' },
    });
    for (const d of [dates[1]!, dates[2]!]) {
      await request(server())
        .post(`/v1/events/${d.id}/participation`)
        .set(going.auth)
        .send({})
        .expect(200);
    }
    // Waiting for a place: a paid event's cancel moves them off the list before
    // the worker runs, so they must be picked up at removal.
    await prisma.participation.create({
      data: {
        eventId: dates[1]!.id,
        userId: waiting.id,
        status: 'waitlisted',
        waitlistPosition: 1,
      },
    });
    await relay();
    mailbox.length = 0;

    const r = await report(reporter, 'event', dates[1]!.id);
    await act(mod, r, 'remove_content').expect(200);
    // Restored before the worker gets to the notice: the dates stay cancelled.
    const other = await moderator('Notice Mod Two');
    await act(other, r, 'restore').expect(200);
    await relay();

    const [mail, ...more] = mailTo(going.email);
    expect(more).toHaveLength(0);
    expect(mail!.text).not.toContain(first.title);
    const ics = mail!.attachments!.map((a) => String(a.content));
    expect(ics).toHaveLength(2);
    for (const [i, d] of [dates[1]!, dates[2]!].entries()) {
      expect(ics[i]).toContain(`UID:${d.id}@outpost`);
      expect(ics[i]).toContain('METHOD:CANCEL');
      expect(ics[i]).not.toContain(first.title);
      expect(ics[i]).not.toContain('LOCATION');
    }
    expect(mailTo(went.email)[0]!.text).toContain('already taken place');
    expect(mailTo(went.email)[0]!.attachments ?? []).toHaveLength(0);
    expect(
      await prisma.notification.count({
        where: { userId: waiting.id, payload: { path: ['eventRemoved'], equals: true } },
      }),
    ).toBe(1);
    expect(mailTo(host.email)).toHaveLength(1);
  });

  it('B034: a removal notice handled twice, one person failing the first time, tells everyone once', async () => {
    const host = await person('Retry Host');
    const first = await person('Retry Guest One');
    const second = await person('Retry Guest Two');
    const starts = new Date(Date.now() + 5 * DAY);
    const date = (eventId: string, i: number) => ({
      eventId,
      startsAt: new Date(starts.getTime() + i * 7 * DAY).toISOString(),
      endsAt: new Date(starts.getTime() + i * 7 * DAY + 7_200_000).toISOString(),
      calendar: true,
    });
    const envelope = {
      id: uuidv7(),
      type: 'notifications.event_removed' as const,
      aggregateType: 'event',
      aggregateId: randomUUID(),
      payload: {
        eventId: randomUUID(),
        timezone: 'America/Edmonton',
        startsAt: starts.toISOString(),
        hosts: [host.id],
        guests: [
          // Two dates for one person still make one notice.
          {
            userId: first.id,
            upcoming: [date(randomUUID(), 0), date(randomUUID(), 1)],
            lastPast: null,
          },
          { userId: second.id, upcoming: [date(randomUUID(), 0)], lastPast: null },
        ],
      },
      createdAt: new Date().toISOString(),
    };
    mailbox.length = 0;
    bounceOnce.add(first.email);
    const dispatcher = worker.get(Dispatcher);
    await expect(dispatcher.dispatch(envelope)).rejects.toThrow('throttled');
    // The person after the failing one was still told on the first try.
    expect(mailTo(second.email)).toHaveLength(1);
    await dispatcher.dispatch(envelope);
    for (const p of [host, first, second]) {
      expect(mailTo(p.email)).toHaveLength(1);
      expect(
        await prisma.notification.count({
          where: { userId: p.id, payload: { path: ['eventRemoved'], equals: true } },
        }),
      ).toBe(1);
    }
    expect(mailTo(first.email)[0]!.attachments).toHaveLength(2);
  });

  it('B034: payment notices about a removed event carry no title and link to plans', async () => {
    const host = await person('Paid Removed Host');
    const guest = await person('Paid Removed Guest');
    const reporter = await person('Paid Removed Reporter');
    const mod = await moderator('Paid Removed Mod');
    const e = await event(host.auth);
    const part = await prisma.participation.create({
      data: { eventId: e.id, userId: guest.id, status: 'waitlisted', waitlistPosition: 1 },
    });
    const notices = worker.get(PaymentNotices);
    // Sent before the removal, with no slug (it links to plans): hidden afterwards.
    await notices.send(part.id, 'waitlist_offer_expired');
    await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
    mailbox.length = 0;
    // Sent after it, for the host and the guest.
    await notices.send(part.id, 'waitlist_event_cancelled');
    await notices.send(part.id, 'capture_failed_host');
    for (const p of [guest, host]) {
      const { body } = await request(server()).get('/v1/notifications').set(p.auth).expect(200);
      expect(JSON.stringify(body)).not.toContain(e.title);
      expect(JSON.stringify(body)).not.toContain(e.slug);
      expect(JSON.stringify(body)).not.toContain(e.id);
    }
    for (const m of [...mailTo(guest.email), ...mailTo(host.email)]) {
      expect(m.text).not.toContain(`/e/${e.slug}`);
      expect(m.text).toContain('/plans');
    }
    expect(mailTo(host.email)).toHaveLength(1);
  });

  // B083 ---------------------------------------------------------------------------

  it('B083: a moderator cannot act on a report about themselves or their own content', async () => {
    const mo = await moderator('Mo Reported');
    const other = await moderator('Other Mod');
    const reporter = await person('Mo Reporter');
    const own = await event(mo.auth);
    const aboutMo = await report(reporter, 'user', mo.id);
    const aboutEvent = await report(reporter, 'event', own.id);
    for (const r of [aboutMo, aboutEvent]) {
      for (const action of ['dismiss', 'restore', 'remove_content', 'warn', 'suspend']) {
        await act(mo, r, action).expect(403, { code: 'cannot_act_on_own_report' });
      }
    }
    expect((await prisma.report.findUniqueOrThrow({ where: { id: aboutMo } })).status).toBe('open');
    await act(other, aboutMo, 'dismiss').expect(200);
  });

  it('B083: a co-host or community host who moderates cannot dismiss or restore reports about it', async () => {
    const host = await person('Cohost Owner');
    const cohost = await moderator('Cohost Mod');
    const communityHost = await moderator('Community Host Mod');
    const other = await moderator('Neutral Mod');
    const reporter = await person('Cohost Reporter');
    const e = await event(host.auth);
    await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    const community = await prisma.community.create({
      data: {
        slug: `trust-${randomUUID().slice(0, 8)}`,
        name: 'Bridgeland Board Gamers',
        cityId: (await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } })).id,
        createdById: host.id,
      },
    });
    await prisma.communityMember.create({
      data: { communityId: community.id, userId: communityHost.id, role: 'host' },
    });
    const aboutEvent = await report(reporter, 'event', e.id);
    const aboutCommunity = await report(reporter, 'community', community.id);
    for (const action of ['dismiss', 'restore']) {
      await act(cohost, aboutEvent, action).expect(403, { code: 'cannot_act_on_own_report' });
      await act(communityHost, aboutCommunity, action).expect(403, {
        code: 'cannot_act_on_own_report',
      });
    }
    // Taking it down is allowed: when they are the only staff, abuse can still go.
    await act(communityHost, aboutCommunity, 'warn').expect(200);
    await act(communityHost, aboutCommunity, 'remove_content').expect(200);
    expect((await prisma.community.findUniqueOrThrow({ where: { id: community.id } })).status).toBe(
      'suspended',
    );
    await act(cohost, aboutEvent, 'remove_content').expect(200);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).removedAt,
    ).not.toBeNull();
    // Undoing it is for someone else.
    await act(communityHost, aboutCommunity, 'restore').expect(403);
    await act(other, aboutCommunity, 'restore').expect(200);
  });

  // B095, B135 --------------------------------------------------------------------

  it('B095: two completes of one upload queue one moderation check', async () => {
    const owner = await person('Double Complete');
    const { body } = await request(server())
      .post('/v1/media')
      .set(owner.auth)
      .send({ purpose: 'avatar', contentType: 'image/jpeg', byteSize: 1000 })
      .expect(201);
    const complete = () =>
      request(server()).post(`/v1/media/${body.mediaId}/complete`).set(owner.auth);
    const results = await Promise.all([complete(), complete()]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(
      await prisma.outboxMessage.count({
        where: { aggregateId: body.mediaId, messageType: 'platform.media_moderate' },
      }),
    ).toBe(1);
  });

  it('B135: housekeeping deletes the public copy of a rejected photo it sweeps', async () => {
    const owner = await person('Swept Photo');
    const id = uuidv7();
    await prisma.media.create({
      data: {
        id,
        ownerId: owner.id,
        purpose: 'avatar',
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${id}`,
        moderationStatus: 'rejected',
      },
    });
    await prisma.$executeRaw`UPDATE media SET updated_at = now() - interval '31 days' WHERE id = ${id}::uuid`;
    await worker.get(Housekeeping).run();
    expect(await prisma.media.count({ where: { id } })).toBe(0);
    expect(storage.deleted).toContain(id);
    expect(storage.discarded).toContain(id);
  });

  it('B135: housekeeping keeps a rejected photo whose public copy it could not delete', async () => {
    const owner = await person('Stuck Photo');
    const id = uuidv7();
    await prisma.media.create({
      data: {
        id,
        ownerId: owner.id,
        purpose: 'avatar',
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${id}`,
        moderationStatus: 'rejected',
      },
    });
    await prisma.$executeRaw`UPDATE media SET updated_at = now() - interval '31 days' WHERE id = ${id}::uuid`;
    storage.failing.add(id);
    await worker.get(Housekeeping).run();
    expect(await prisma.media.count({ where: { id } })).toBe(1);
    // The next run, with the bucket back, finishes the job.
    storage.failing.delete(id);
    await worker.get(Housekeeping).run();
    expect(await prisma.media.count({ where: { id } })).toBe(0);
    expect(storage.deleted).toContain(id);
  });

  it('B135: rows that keep failing do not hold back the photos after them', async () => {
    const owner = await person('Paged Photos');
    // A full page (500) of old rows whose files cannot be deleted, then one more.
    const stuck = Array.from({ length: 500 }, () => uuidv7());
    const later = uuidv7();
    await prisma.media.createMany({
      data: [...stuck, later].map((id) => ({
        id,
        ownerId: owner.id,
        purpose: 'avatar' as const,
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${id}`,
        moderationStatus: 'rejected' as const,
      })),
    });
    await prisma.$executeRaw`UPDATE media SET updated_at = now() - interval '31 days' WHERE owner_id = ${owner.id}::uuid`;
    for (const id of stuck) storage.failing.add(id);
    try {
      await worker.get(Housekeeping).run();
    } finally {
      for (const id of stuck) storage.failing.delete(id);
    }
    expect(await prisma.media.count({ where: { id: later } })).toBe(0);
    expect(await prisma.media.count({ where: { id: { in: stuck } } })).toBe(500);
    await prisma.media.deleteMany({ where: { id: { in: stuck } } });
  });

  // B109 ---------------------------------------------------------------------------

  it("B109: deleting an account removes other people's inbox rows that name the person", async () => {
    const sam = await person('Sam Leaving');
    const lee = await person('Lee Staying');
    const priya = await person('Priya Host');
    const e = await event(priya.auth, { visibility: 'approval' });
    await request(server())
      .post(`/v1/people/${lee.username}/save`)
      .set(sam.auth)
      .send({})
      .expect(200);
    await request(server()).post(`/v1/events/${e.id}/participation`).set(sam.auth).send({});
    await relay();
    const naming = (p: Person) =>
      prisma.notification.count({
        where: { userId: p.id, payload: { path: ['personUsername'], equals: sam.username } },
      });
    expect(await naming(lee)).toBe(1);
    expect(await naming(priya)).toBe(1);

    await request(server())
      .post('/v1/me/delete-account')
      .set(sam.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await naming(lee)).toBe(0);
    expect(await naming(priya)).toBe(0);
  });

  it('B109: the rows go even after the person changed their username', async () => {
    const sam = await person('Sam Renamed');
    const lee = await person('Lee Saved');
    await request(server())
      .post(`/v1/people/${lee.username}/save`)
      .set(sam.auth)
      .send({})
      .expect(200);
    await relay();
    const rows = () => prisma.notification.count({ where: { userId: lee.id, kind: 'saved_you' } });
    expect(await rows()).toBe(1);
    const { body: inbox } = await request(server()).get('/v1/notifications').set(lee.auth);
    // The stored id is not sent to the app.
    expect(JSON.stringify(inbox)).not.toContain(sam.id);

    // Straight in the table: the app limits how soon a new account may rename.
    await prisma.profile.update({
      where: { userId: sam.id },
      data: { username: `r${randomUUID().replace(/-/g, '').slice(0, 12)}` },
    });
    await request(server())
      .post('/v1/me/delete-account')
      .set(sam.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await rows()).toBe(0);
  });

  it('B109: deleting an account leaves rows about someone who used the username before', async () => {
    const alex = await person('Alex Before');
    const lee = await person('Lee Watching');
    await request(server())
      .post(`/v1/people/${lee.username}/save`)
      .set(alex.auth)
      .send({})
      .expect(200);
    await relay();
    const aboutAlex = () =>
      prisma.notification.count({ where: { userId: lee.id, kind: 'saved_you' } });
    expect(await aboutAlex()).toBe(1);
    // Alex moves on to a new username; Bo takes the old one, then leaves.
    const old = alex.username;
    await prisma.profile.update({
      where: { userId: alex.id },
      data: { username: `n${randomUUID().replace(/-/g, '').slice(0, 12)}` },
    });
    const bo = await person('Bo Later');
    await prisma.profile.update({ where: { userId: bo.id }, data: { username: old } });
    await request(server())
      .post('/v1/me/delete-account')
      .set(bo.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await aboutAlex()).toBe(1);
  });

  // B111 ---------------------------------------------------------------------------

  it('B111: a lookup by email audits who was found, not the address', async () => {
    const mod = await moderator('Lookup Mod');
    const found = await person('Looked Up');
    await request(server())
      .get('/v1/admin/users')
      .query({ q: found.email })
      .set(mod.auth)
      .expect(200);
    const entry = await prisma.auditLogEntry.findFirstOrThrow({
      where: { action: 'admin.user_lookup', actorId: mod.id },
      orderBy: { at: 'desc' },
    });
    expect(JSON.stringify(entry.metadata)).not.toContain(found.email);
    expect(entry.metadata).toMatchObject({ kind: 'email', matched: [found.id] });
  });

  it('B111: a lookup with an address after a leading @ is audited as an email', async () => {
    const mod = await moderator('Lookup Mod Two');
    const q = `@${randomUUID()}@mail.com`;
    await request(server()).get('/v1/admin/users').query({ q }).set(mod.auth).expect(200);
    const entry = await prisma.auditLogEntry.findFirstOrThrow({
      where: { action: 'admin.user_lookup', actorId: mod.id },
      orderBy: { at: 'desc' },
    });
    expect(JSON.stringify(entry.metadata)).not.toContain(q.slice(1));
    expect(entry.metadata).toMatchObject({ kind: 'email' });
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

  // Moderation follow-ups from the 2026-12-16 reviews -------------------------------

  it('a removal and a host cancel are given limits that grow with the places released', async () => {
    const host = await person('Limits Host');
    const guest = await person('Limits Guest');
    const reporter = await person('Limits Reporter');
    const mod = await moderator('Limits Mod');
    const e = await event(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    const other = await event(host.auth);
    const spy = vi.spyOn(prisma, '$transaction');
    try {
      await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
      const removal = spy.mock.calls.find((c) => typeof c[1] === 'object' && c[1] !== null);
      // Prisma's own 5 seconds would never fit a big series.
      expect((removal![1] as { timeout: number }).timeout).toBeGreaterThan(5_000);
      spy.mockClear();
      await request(server())
        .post(`/v1/events/${other.id}/cancel`)
        .set(host.auth)
        .send({})
        .expect(200);
      const cancel = spy.mock.calls.find((c) => typeof c[1] === 'object' && c[1] !== null);
      expect((cancel![1] as { timeout: number }).timeout).toBeGreaterThan(5_000);
    } finally {
      spy.mockRestore();
    }
  });

  it('a removal tells guests of a date the host had already cancelled the truth, not that it took place', async () => {
    const host = await person('Cancelled Host');
    const guest = await person('Cancelled Guest');
    const reporter = await person('Cancelled Reporter');
    const mod = await moderator('Cancelled Mod');
    const e = await event(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    await relay();
    await request(server()).post(`/v1/events/${e.id}/cancel`).set(host.auth).send({}).expect(200);
    await relay();
    mailbox.length = 0;
    await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
    await relay();
    const text = mailTo(guest.email)
      .map((m) => m.text)
      .join('\n');
    expect(text).toContain('already been cancelled');
    expect(text).not.toContain('already taken place');
  });

  it('notices queued before a removal and sent after it do not name the event or add it to a calendar', async () => {
    const host = await person('Late Host');
    const guest = await person('Late Guest');
    const reporter = await person('Late Reporter');
    const mod = await moderator('Late Mod');
    const e = await event(host.auth);
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    // The "You're in" message is still in the queue when the removal lands.
    mailbox.length = 0;
    await act(mod, await report(reporter, 'event', e.id), 'remove_content').expect(200);
    await relay();
    const mails = mailTo(guest.email);
    expect(mails.length).toBeGreaterThan(0);
    for (const m of mails) {
      expect(m.text).not.toContain(e.title);
      for (const a of m.attachments ?? [])
        expect(String(a.content)).not.toContain('METHOD:PUBLISH');
    }
    expect(
      await prisma.notification.count({
        where: { userId: guest.id, payload: { path: ['eventRemoved'], equals: true } },
      }),
    ).toBe(1);
  });

  it('the handled list shows the newest resolved reports first, and a handled report is acted on once', async () => {
    const host = await person('Handled Host');
    const reporter = await person('Handled Reporter');
    const mod = await moderator('Handled Mod');
    const second = await moderator('Handled Mod Two');
    // A hundred old handled reports would have filled the list before.
    await prisma.report.createMany({
      data: Array.from({ length: 100 }, () => ({
        reporterId: reporter.id,
        targetType: 'user' as const,
        targetId: host.id,
        // Same priority as the new report, filed earlier: the old order fills the list with them.
        reason: 'hate' as const,
        priority: 0,
        status: 'actioned' as const,
        createdAt: new Date('2020-01-01'),
        resolvedAt: new Date('2020-01-02'),
      })),
    });
    const e = await event(host.auth);
    const r = await report(reporter, 'event', e.id);
    await act(mod, r, 'remove_content').expect(200);
    const list = await request(server())
      .get('/v1/admin/reports?status=actioned')
      .set(mod.auth)
      .expect(200);
    expect(list.body.map((x: { id: string }) => x.id)).toContain(r);

    await act(second, r, 'remove_content').expect(409, { code: 'report_already_handled' });
    await act(second, r, 'dismiss').expect(409, { code: 'report_already_handled' });
    await act(second, r, 'warn').expect(409, { code: 'report_already_handled' });
    // Undoing a mistaken removal still works on a handled report, and after it
    // every action is open again.
    await act(second, r, 'restore').expect(200);
    await act(second, r, 'remove_content').expect(200);
  });

  it('a handled report takes a stricter action, not the same or a milder one', async () => {
    const host = await person('Ladder Host');
    const reporter = await person('Ladder Reporter');
    const other = await person('Ladder Reporter Two');
    const mod = await moderator('Ladder Mod');
    const second = await moderator('Ladder Mod Two');
    // Warn, then remove, on the same report.
    const a = await event(host.auth);
    const warned = await report(reporter, 'event', a.id);
    await act(mod, warned, 'warn').expect(200);
    await act(mod, warned, 'warn').expect(409, { code: 'report_already_handled' });
    await act(second, warned, 'remove_content').expect(200);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: a.id } })).removedAt,
    ).not.toBeNull();
    // Dismissed by mistake, then removed.
    const b = await event(host.auth);
    const dismissed = await report(reporter, 'event', b.id);
    await act(mod, dismissed, 'dismiss').expect(200);
    await act(mod, dismissed, 'dismiss').expect(409, { code: 'report_already_handled' });
    await act(mod, dismissed, 'remove_content').expect(200);
    // A new report after a warning can be warned again.
    const c = await event(host.auth);
    await act(mod, await report(reporter, 'event', c.id), 'warn').expect(200);
    await act(mod, await report(other, 'event', c.id), 'warn').expect(200);
  });

  it('after a suspend the content can still be removed; restoring it says the person stays suspended (E007, E019)', async () => {
    const host = await person('Ladder Suspended Host');
    const reporter = await person('Ladder Suspend Reporter');
    const mod = await moderator('Ladder Suspend Mod');
    const e = await event(host.auth);
    const r = await report(reporter, 'event', e.id);
    await act(mod, r, 'suspend').expect(200);
    // The suspension leaves the event readable: Remove is still open, once.
    await act(mod, r, 'remove_content').expect(200);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).removedAt,
    ).not.toBeNull();
    await act(mod, r, 'remove_content').expect(409, { code: 'report_already_handled' });
    await act(mod, r, 'suspend').expect(409, { code: 'report_already_handled' });

    // Restore brings back the event only. The person stays suspended, and the log
    // names them on both entries.
    await act(mod, r, 'restore').expect(200);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).removedAt).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: host.id } })).status).toBe(
      'suspended',
    );
    const log = await prisma.auditLogEntry.findMany({
      where: { subjectType: 'event', subjectId: e.id, action: { startsWith: 'moderation.' } },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
    });
    expect(log.map((l) => [l.action, l.metadata])).toEqual([
      ['moderation.suspend', expect.objectContaining({ suspendedUserId: host.id })],
      ['moderation.remove_content', expect.anything()],
      ['moderation.restore', expect.objectContaining({ stillSuspendedUserId: host.id })],
    ]);
  });

  it('a suspension cancels the plans, and guests read only that they were cancelled', async () => {
    const host = await person('Quiet Suspended Host');
    const cohost = await person('Quiet Cohost');
    const guest = await person('Quiet Guest');
    const mod = await moderator('Quiet Mod');
    const e = await event(host.auth);
    await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    await relay();
    await act(mod, await report(guest, 'event', e.id), 'suspend').expect(200);
    await relay();
    const mail = mailTo(guest.email).at(-1)!;
    expect(mail.subject).toBe(`Cancelled: ${e.title}`);
    expect(mail.text.split('\n')[0]).toBe(`${e.title} was cancelled.`);
    expect(mail.text).not.toMatch(/\bhost\b|no longer|available/i);
    for (const p of [guest, cohost]) {
      const { body } = await request(server())
        .get(`/v1/events/by-slug/${e.slug}`)
        .set(p.auth)
        .expect(200);
      expect(body).toMatchObject({ status: 'cancelled_by_host', cancelReason: null });
    }
  });

  it('two moderators removing at once: one works, the other is refused, one notice goes out', async () => {
    const host = await person('Race Host');
    const reporter = await person('Race Reporter');
    const one = await moderator('Race Mod One');
    const two = await moderator('Race Mod Two');
    const e = await event(host.auth);
    const r = await report(reporter, 'event', e.id);
    const results = await Promise.all([
      act(one, r, 'remove_content'),
      act(two, r, 'remove_content'),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(
      await prisma.outboxMessage.count({
        where: { messageType: 'notifications.event_removed', aggregateId: e.id },
      }),
    ).toBe(1);
  });
});
