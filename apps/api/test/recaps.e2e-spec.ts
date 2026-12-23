// Event recap photos (ADR 0050; spec section 3.9). Who sees and adds photos, names,
// blocks, take-downs, moderation, accounts and the worker's private copy.
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { backendPid, waitUntilBlockedBy } from './support/locks.js';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.EMAIL_FROM = '';
process.env.MEDIA_MODERATION = 'none';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { MediaModeration } = await import('../src/media/moderation.js');
const { MEDIA_STORAGE } = await import('../src/media/storage.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { Housekeeping } = await import('../src/worker/housekeeping.js');
const { UNUSED_PHOTO_SWEEP } = await import('../src/media/purge.js');
const { Notifier } = await import('../src/worker/notifier.js');
const { RecapsService } = await import('../src/recaps/recaps.service.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { ModerationService } = await import('../src/moderation/moderation.service.js');
const { TAKEDOWN_COVER_PRIORITY } = await import('../src/moderation/report-filing.js');

const DAY = 86_400_000;
type Auth = { authorization: string };
interface Person {
  auth: Auth;
  id: string;
  username: string;
}

/** The media bucket in memory, with the private prefix apart from the public one. */
class FakeBucket {
  uploads = new Map<string, Uint8Array>();
  published = new Map<string, Uint8Array>();
  private = new Map<string, Uint8Array>();
  async readUpload(id: string) {
    const bytes = this.uploads.get(id);
    return bytes ? { bytes, versionId: 'v1' } : null;
  }
  async putPublic(id: string, _mime: string, bytes: Uint8Array) {
    this.published.set(id, bytes);
  }
  async putPrivate(id: string, _mime: string, bytes: Uint8Array) {
    this.private.set(id, bytes);
  }
  async discardUpload(id: string) {
    this.uploads.delete(id);
  }
  async deletePublic(id: string) {
    this.published.delete(id);
  }
  async deletePrivate(id: string) {
    this.private.delete(id);
  }
  async presignRead(id: string) {
    return `https://media.test/recaps/${id}.jpg?X-Amz-Signature=test`;
  }
}

/** A tiny JPEG with an EXIF block carrying a GPS tag, then a 1x1 frame. */
function jpegWithGps(): Uint8Array {
  const exif = [0xff, 0xe1, 0x00, 0x0e, ...Buffer.from('Exif\0\0GPS51N', 'latin1')];
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9];
  return new Uint8Array([0xff, 0xd8, ...exif, ...sof, ...sos]);
}

describe('event recaps (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagId: string;
  const bucket = new FakeBucket();
  const server = () => app.getHttpServer();

  let signIns = 0;
  async function person(name: string): Promise<Person> {
    signIns += 1;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', `198.19.${Math.floor(signIns / 250)}.${signIns % 250}`)
      .send({ email: `${randomUUID()}@example.com` })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    const me = await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1991-06-21' })
      .expect(200);
    const username = `r${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username })
      .expect(200);
    return { auth, id: me.body.id, username };
  }

  /** A published event, then moved into the past as if it happened. */
  async function pastEvent(host: Person, over: Record<string, unknown> = {}, endedDaysAgo = 0) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send({
        title: 'Bow River cleanup',
        description: 'Gloves and bags provided. Coffee after at Inglewood.',
        venueId,
        startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
        durationMinutes: 120,
        minSpots: 1,
        maxSpots: 30,
        visibility: 'open',
        locationReveal: 'public',
        tagIds: [tagId],
        repeat: 'none',
        ...over,
      })
      .expect(201);
    await request(server()).post(`/v1/events/${draft.id}/publish`).set(host.auth).expect(200);
    const ends = Date.now() - endedDaysAgo * DAY - 60_000;
    await prisma.event.update({
      where: { id: draft.id },
      data: {
        status: 'completed',
        startsAt: new Date(ends - 2 * 3600_000),
        endsAt: new Date(ends),
      },
    });
    return draft as { id: string; slug: string };
  }

  async function went(
    eventId: string,
    who: Person,
    opts: {
      status?: 'attended' | 'going';
      paymentState?: 'captured' | 'held';
      quiet?: boolean;
    } = {},
  ) {
    await prisma.participation.create({
      data: {
        eventId,
        userId: who.id,
        status: opts.status ?? 'attended',
        paymentState: opts.paymentState ?? null,
        committedAt: new Date(),
        attendanceVisibility: opts.quiet ? 'quiet' : 'public',
      },
    });
  }

  /** An uploaded recap photo row, as a finished upload leaves it. */
  async function upload(who: Person, status: 'approved' | 'pending' = 'approved') {
    const id = uuidv7();
    await prisma.media.create({
      data: {
        id,
        ownerId: who.id,
        purpose: 'recap',
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${id}`,
        moderationStatus: status,
      },
    });
    return id;
  }

  const add = (who: Person, eventId: string, mediaId: string, audience?: string) =>
    request(server())
      .post(`/v1/events/${eventId}/recaps`)
      .set(who.auth)
      .send({ mediaId, audience });

  async function posted(who: Person, eventId: string) {
    const r = await add(who, eventId, await upload(who)).expect(201);
    return r.body as { id: string };
  }

  const gallery = (who: Person, eventId: string) =>
    request(server()).get(`/v1/events/${eventId}/recaps`).set(who.auth);

  const ids = async (who: Person, eventId: string) =>
    ((await gallery(who, eventId).expect(200)).body.items as { id: string }[]).map((i) => i.id);

  async function relay() {
    const r = worker.get(OutboxRelay);
    for (let i = 0; i < 20 && (await r.relayBatch()) > 0; i++);
  }

  async function staff() {
    const s = await person('Staff');
    await prisma.userRole.create({ data: { userId: s.id, role: 'moderator' } });
    return s;
  }

  const openReport = (recapId: string) =>
    prisma.report.findFirstOrThrow({
      where: { targetType: 'recap', targetId: recapId, status: 'open' },
    });

  const act = (who: Person, reportId: string, body: Record<string, unknown>) =>
    request(server())
      .post(`/v1/admin/reports/${reportId}/actions`)
      .set(who.auth)
      .send({ reason: 'Checked against the guidelines', ...body });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(bucket)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(bucket)
      .overrideProvider(PUSH_SENDER)
      .useValue({ send: async () => {} })
      .overrideProvider(EMAIL_SENDER)
      .useValue({ send: async () => {} })
      .compile();
    await worker.init();
    prisma = app.get(PrismaService);
    tagId = (await prisma.tag.findFirstOrThrow({ where: { slug: 'board-games' } })).id;
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Inglewood Community Hall', '1740 24 Ave SE', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.02, 51.03), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('checks a photo in the worker, stores it privately without its metadata, and tells people', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const outsider = await person('Olu');
    const e = await pastEvent(host);
    await went(e.id, guest);
    const mediaId = await upload(guest, 'pending');
    bucket.uploads.set(mediaId, jpegWithGps());
    const created = await add(guest, e.id, mediaId).expect(201);
    expect(created.body.state).toBe('checking');
    expect(created.body.url).toBeNull();
    // Only the uploader sees a photo still being checked.
    expect(await ids(host, e.id)).not.toContain(created.body.id);

    await worker.get(MediaModeration).moderate(mediaId);
    expect(bucket.published.has(mediaId)).toBe(false);
    const stored = bucket.private.get(mediaId)!;
    expect(Buffer.from(stored).includes(Buffer.from('GPS51N'))).toBe(false);
    const media = await prisma.media.findUniqueOrThrow({ where: { id: mediaId } });
    expect([media.width, media.height]).toEqual([1, 1]);
    // No public address anywhere: the media route gives no URL for a recap photo.
    const m = await request(server()).get(`/v1/media/${mediaId}`).set(guest.auth).expect(200);
    expect(m.body.url).toBeNull();

    const seen = (await gallery(host, e.id).expect(200)).body.items[0];
    expect(seen.state).toBe('visible');
    expect(seen.url).toContain('X-Amz-Signature');
    expect(seen.url).not.toContain('/public/');

    await relay();
    expect(
      await prisma.notification.count({ where: { userId: host.id, kind: 'recap_photos' } }),
    ).toBe(1);
    expect(
      await prisma.notification.count({ where: { userId: guest.id, kind: 'recap_photos' } }),
    ).toBe(0);
    expect(
      await prisma.notification.count({ where: { userId: outsider.id, kind: 'recap_photos' } }),
    ).toBe(0);
    // At most one a day per event and person.
    await posted(guest, e.id);
    await relay();
    expect(
      await prisma.notification.count({ where: { userId: host.id, kind: 'recap_photos' } }),
    ).toBe(1);
  });

  it('lets only the hosts and people who were there in', async () => {
    const host = await person('Maya');
    const cohost = await person('Raj');
    const guest = await person('Gus');
    const outsider = await person('Olu');
    const blocked = await person('Bea');
    const goingOnly = await person('Gil');
    const e = await pastEvent(host);
    await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    await went(e.id, guest);
    await went(e.id, blocked);
    await went(e.id, goingOnly, { status: 'going' });
    await prisma.block.create({ data: { blockerId: host.id, blockedId: blocked.id } });

    await gallery(host, e.id).expect(200);
    await gallery(cohost, e.id).expect(200);
    await gallery(guest, e.id).expect(200);
    expect((await gallery(outsider, e.id).expect(403)).body.code).toBe('not_at_event');
    expect((await gallery(goingOnly, e.id).expect(403)).body.code).toBe('not_at_event');
    expect((await gallery(blocked, e.id).expect(404)).body.code).toBe('event_not_found');
    await request(server()).get(`/v1/events/${e.id}/recaps`).expect(401);
    expect((await add(outsider, e.id, await upload(outsider)).expect(403)).body.code).toBe(
      'not_at_event',
    );

    // A paid event: only a captured payment counts (OQ-21).
    const paid = await pastEvent(host);
    await prisma.event.update({
      where: { id: paid.id },
      data: { allInPriceCents: 2500, priceCents: 2300, goNoGoAt: new Date(Date.now() - 2 * DAY) },
    });
    const held = await person('Hal');
    const payer = await person('Pia');
    await went(paid.id, held, { status: 'going', paymentState: 'held' });
    await went(paid.id, payer, { status: 'attended', paymentState: 'captured' });
    await gallery(held, paid.id).expect(403);
    await gallery(payer, paid.id).expect(200);

    // Removed by staff (ADR 0056): gone for everyone on these routes.
    await prisma.event.update({ where: { id: e.id }, data: { removedAt: new Date() } });
    await gallery(host, e.id).expect(404);

    // The event page says what this viewer can do.
    const page = await request(server()).get(`/v1/events/by-slug/${paid.slug}`).set(payer.auth);
    expect(page.body.photos).toMatchObject({
      canSee: true,
      canAdd: true,
      allowed: null,
      available: true,
    });
    const hostPage = await request(server()).get(`/v1/events/by-slug/${paid.slug}`).set(host.auth);
    expect(hostPage.body.photos.allowed).toBe(true);
  });

  it('hides names against the uploader’s choice, and photos across blocks', async () => {
    const host = await person('Maya');
    const quiet = await person('Quinn');
    const friendsOnly = await person('Fern');
    const guest = await person('Gus');
    const blocker = await person('Bo');
    const e = await pastEvent(host);
    await went(e.id, quiet, { quiet: true });
    await went(e.id, guest);
    await went(e.id, blocker);
    await prisma.participation.create({
      data: {
        eventId: e.id,
        userId: friendsOnly.id,
        status: 'attended',
        attendanceVisibility: 'friends',
      },
    });
    const q = await posted(quiet, e.id);
    const f = await posted(friendsOnly, e.id);
    const b = await posted(blocker, e.id);
    await prisma.block.create({ data: { blockerId: blocker.id, blockedId: guest.id } });

    const forGuest = (await gallery(guest, e.id).expect(200)).body;
    const raw = JSON.stringify(forGuest);
    expect(raw).not.toContain(quiet.username);
    expect(raw).not.toContain(friendsOnly.username);
    expect(forGuest.items.map((i: { id: string }) => i.id)).not.toContain(b.id);
    expect(forGuest.items.find((i: { id: string }) => i.id === q.id).uploader).toBeNull();

    const forHost = (await gallery(host, e.id).expect(200)).body.items as {
      id: string;
      uploader: { username: string } | null;
    }[];
    expect(forHost.find((i) => i.id === q.id)!.uploader!.username).toBe(quiet.username);
    expect(forHost.find((i) => i.id === f.id)!.uploader!.username).toBe(friendsOnly.username);
    // The host sees a blocked uploader's photo without the name.
    await prisma.block.create({ data: { blockerId: host.id, blockedId: blocker.id } });
    const after = (await gallery(host, e.id).expect(200)).body.items as typeof forHost;
    expect(after.find((i) => i.id === b.id)!.uploader).toBeNull();
    // A blocked uploader can still delete their own photo.
    await request(server()).delete(`/v1/recaps/${b.id}`).set(blocker.auth).expect(204);
    expect(await prisma.recap.findUnique({ where: { id: b.id } })).toBeNull();
    expect((await gallery(quiet, e.id).expect(200)).body.viewerIsQuiet).toBe(true);
  });

  // E003 (block with the uploader) and G002 (block with the host).
  it('lets someone who was there take a photo down or report it across a block, and shows them nothing', async () => {
    const host = await person('Hana');
    const cohost = await person('Raj');
    const uploader = await person('Una');
    const e = await pastEvent(host);
    await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    await went(e.id, uploader);
    const take = (id: string, who: Person) =>
      request(server()).post(`/v1/recaps/${id}/take-me-out`).set(who.auth);
    const report = (id: string, who: Person) =>
      request(server())
        .post('/v1/reports')
        .set(who.auth)
        .send({ targetType: 'recap', targetId: id, reason: 'photo_consent' });
    const block = (a: Person, b: Person) =>
      prisma.block.create({ data: { blockerId: a.id, blockedId: b.id } });

    // Each way round, with the uploader and with the host.
    const pairs: ['uploader' | 'host', 'by' | 'of'][] = [
      ['uploader', 'by'],
      ['uploader', 'of'],
      ['host', 'by'],
      ['host', 'of'],
    ];
    for (const [other, way] of pairs) {
      const guest = await person('Gus');
      await went(e.id, guest);
      const them = other === 'host' ? host : uploader;
      await (way === 'by' ? block(guest, them) : block(them, guest));
      const first = await posted(uploader, e.id);
      const second = await posted(uploader, e.id);

      const seen = await gallery(guest, e.id);
      if (other === 'host') expect(seen.status).toBe(404);
      else expect(seen.body.items).toEqual([]);

      const taken = await take(first.id, guest).expect(200);
      expect(taken.body).toEqual({ result: 'removed' });
      const row = await prisma.recap.findUniqueOrThrow({ where: { id: first.id } });
      expect(row.removedReason).toBe('person_in_photo');
      // A report hides the photo, and its answer says nothing about it.
      const reported = await report(second.id, guest).expect(201);
      expect(JSON.stringify(reported.body)).not.toContain(uploader.id);
      expect(JSON.stringify(reported.body)).not.toContain(uploader.username);
      expect((await openReport(second.id)).reporterId).toBe(guest.id);
      const held = await prisma.recap.findUniqueOrThrow({ where: { id: second.id } });
      expect(held.heldAt).not.toBeNull();
      // Nothing else opened up, and no notice went to them about photos they can't see.
      expect((await gallery(guest, e.id)).status).toBe(seen.status);
      await relay();
      expect(
        await prisma.notification.count({ where: { userId: guest.id, kind: 'recap_photos' } }),
      ).toBe(0);
    }

    // A co-host across a block with the host takes it down as a host, audited.
    await block(cohost, host);
    const third = await posted(host, e.id);
    expect((await take(third.id, cohost).expect(200)).body.result).toBe('removed');
    const byCohost = await prisma.recap.findUniqueOrThrow({ where: { id: third.id } });
    expect(byCohost.removedReason).toBe('host');
    expect(byCohost.removedByUserId).toBe(cohost.id);
  });

  it('answers people who were not there across a block as if the photo did not exist', async () => {
    const host = await person('Hana');
    const uploader = await person('Una');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(host.auth)
      .send({
        name: `Bow River Run Club ${randomUUID().slice(0, 6)}`,
        description: "Sunday 10K at Prince's Island.",
        tagIds: [tagId],
        joinPolicy: 'open',
        memberListVisibility: 'public',
      })
      .expect(201);
    const e = await pastEvent(host);
    await prisma.event.update({ where: { id: e.id }, data: { communityId: c.id } });
    await went(e.id, uploader);
    const photo = (await add(uploader, e.id, await upload(uploader), 'community').expect(201))
      .body as { id: string };
    await prisma.recap.update({
      where: { id: photo.id },
      data: { createdAt: new Date(Date.now() - 3 * DAY) },
    });

    const answers = async (who: Person, id: string) => {
      const t = await request(server()).post(`/v1/recaps/${id}/take-me-out`).set(who.auth);
      const r = await request(server())
        .post('/v1/reports')
        .set(who.auth)
        .send({ targetType: 'recap', targetId: id, reason: 'photo_consent' });
      return [t.status, t.body.code, r.status, r.body.code];
    };
    const refused = [404, 'recap_not_found', 404, 'report_target_not_found'];

    // A member nobody blocked does see it, so the refusals below come from the block.
    const unblocked = await person('Lin');
    await prisma.communityMember.create({
      data: { communityId: c.id, userId: unblocked.id, status: 'active' },
    });
    const shared = await request(server())
      .get(`/v1/communities/${c.slug}/recaps`)
      .set(unblocked.auth)
      .expect(200);
    expect(shared.body.items.map((i: { id: string }) => i.id)).toEqual([photo.id]);

    for (const them of [host, uploader]) {
      const outsider = await person('Olu');
      const goingOnly = await person('Gil');
      await went(e.id, goingOnly, { status: 'going' });
      const member = await person('Mei');
      await prisma.communityMember.create({
        data: { communityId: c.id, userId: member.id, status: 'active' },
      });
      for (const who of [outsider, goingOnly, member]) {
        await prisma.block.create({ data: { blockerId: them.id, blockedId: who.id } });
        expect(await answers(who, photo.id)).toEqual(refused);
        expect(await answers(who, randomUUID())).toEqual(refused);
      }
    }

    // Someone who was there, on an event staff removed: gone as for everyone.
    const guest = await person('Gus');
    await went(e.id, guest);
    await prisma.block.create({ data: { blockerId: host.id, blockedId: guest.id } });
    await prisma.event.update({ where: { id: e.id }, data: { removedAt: new Date() } });
    expect(await answers(guest, photo.id)).toEqual(refused);
    expect(
      (await prisma.recap.findUniqueOrThrow({ where: { id: photo.id } })).removedAt,
    ).toBeNull();
  });

  it('holds the limits, also under two posts at once', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, guest);
    for (let i = 0; i < 9; i++) await posted(guest, e.id);
    const [a, b] = await Promise.all([
      add(guest, e.id, await upload(guest)),
      add(guest, e.id, await upload(guest)),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a.body.code, b.body.code]).toContain('recap_cap_reached');
    expect((await gallery(guest, e.id).expect(200)).body).toMatchObject({
      canAdd: false,
      remaining: 0,
    });
    // The same upload again returns the photo already added.
    const mediaId = await upload(host);
    const first = await add(host, e.id, mediaId).expect(201);
    expect((await add(host, e.id, mediaId).expect(201)).body.id).toBe(first.body.id);

    // Day 13 open, day 15 closed.
    const late = await pastEvent(host, {}, 15);
    const lateOk = await pastEvent(host, {}, 13);
    await went(late.id, guest);
    await went(lateOk.id, guest);
    expect((await add(guest, late.id, await upload(guest)).expect(409)).body.code).toBe(
      'recap_window_closed',
    );
    await add(guest, lateOk.id, await upload(guest)).expect(201);

    // Not over yet; all ages; community sharing not allowed here.
    const soon = await pastEvent(host);
    await prisma.event.update({
      where: { id: soon.id },
      data: { status: 'open', endsAt: new Date(Date.now() + DAY) },
    });
    expect((await add(host, soon.id, await upload(host)).expect(409)).body.code).toBe(
      'event_not_over',
    );
    const kids = await pastEvent(host);
    await prisma.event.update({ where: { id: kids.id }, data: { ageCategory: 'all_ages' } });
    expect((await add(host, kids.id, await upload(host)).expect(409)).body.code).toBe('photos_off');
    const sw = await request(server())
      .put(`/v1/events/${kids.id}/photos`)
      .set(host.auth)
      .send({ allowed: true })
      .expect(409);
    expect(sw.body.code).toBe('photos_not_available');
    expect(
      (await add(host, lateOk.id, await upload(host), 'community').expect(409)).body.code,
    ).toBe('audience_not_allowed');
    // The host switch: off hides the gallery, on brings it back.
    await request(server())
      .put(`/v1/events/${e.id}/photos`)
      .set(guest.auth)
      .send({ allowed: false })
      .expect(403);
    const off = await request(server())
      .put(`/v1/events/${e.id}/photos`)
      .set(host.auth)
      .send({ allowed: false })
      .expect(200);
    expect(off.body.photos).toMatchObject({ allowed: false, canSee: false });
    expect((await gallery(guest, e.id).expect(200)).body.open).toBe(false);
  });

  it('takes a photo down for a person in it, without naming them', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    await went(e.id, subject);
    // Ten from the uploader (their cap) and one from the host: eleven to ask about.
    const photos: { id: string }[] = [];
    for (let i = 0; i < 10; i++) photos.push(await posted(uploader, e.id));
    photos.push(await posted(host, e.id));
    const take = (id: string, who = subject) =>
      request(server()).post(`/v1/recaps/${id}/take-me-out`).set(who.auth);
    expect((await take(photos[0]!.id, uploader).expect(400)).body.code).toBe('own_photo');
    for (let i = 0; i < 10; i++) {
      expect((await take(photos[i]!.id).expect(200)).body.result).toBe('removed');
    }
    expect((await take(photos[0]!.id).expect(200)).body.result).toBe('removed');
    expect((await take(photos[10]!.id).expect(200)).body.result).toBe('held');
    expect((await openReport(photos[10]!.id)).reason).toBe('photo_consent');

    await relay();
    const mine = await request(server()).get('/v1/me/recaps').set(uploader.auth).expect(200);
    const text =
      JSON.stringify(mine.body) +
      JSON.stringify((await request(server()).get('/v1/notifications').set(uploader.auth)).body);
    expect(text).not.toContain(subject.id);
    expect(text).not.toContain(subject.username);
    expect(mine.body.items.find((i: { id: string }) => i.id === photos[0]!.id).removedReason).toBe(
      'person_in_photo',
    );
    expect(
      await prisma.notification.count({ where: { userId: uploader.id, kind: 'recap_removed' } }),
    ).toBe(10);
    // Removed photos stay in the person's own count.
    expect((await gallery(uploader, e.id).expect(200)).body.remaining).toBe(0);
  });

  it('counts instant take-downs under parallel requests, files one cover report, and caps the rest', async () => {
    const host = await person('Maya');
    const a = await person('Ana');
    const b = await person('Ben');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    for (const p of [a, b, subject]) await went(e.id, p);
    const photos: string[] = [];
    for (let i = 0; i < 10; i++) photos.push((await posted(a, e.id)).id);
    for (let i = 0; i < 10; i++) photos.push((await posted(b, e.id)).id);
    const extra = (await posted(host, e.id)).id;
    const take = (id: string) =>
      request(server()).post(`/v1/recaps/${id}/take-me-out`).set(subject.auth);

    // Twenty at once: only ten come down at once, the rest wait for a moderator.
    // Straight to the service, so the requests overlap as they would on several
    // API tasks.
    const me = await prisma.user.findUniqueOrThrow({ where: { id: subject.id } });
    const svc = app.get(RecapsService);
    const results = (await Promise.all(photos.map((id) => svc.takeMeOut(me, id)))).map(
      (r) => r.result,
    );
    expect(results.filter((r) => r === 'removed')).toHaveLength(10);
    expect(results.filter((r) => r === 'held')).toHaveLength(10);
    const removed = photos.filter((_, i) => results[i] === 'removed');
    const held = photos.find((_, i) => results[i] === 'held')!;

    // One low-priority report covers all ten, so staff can review and undo them.
    const covers = await prisma.report.findMany({
      where: { reporterId: subject.id, priority: { gt: 2 } },
      include: { coverPhotos: true },
    });
    expect(covers).toHaveLength(1);
    const cover = covers[0]!;
    expect(cover.status).toBe('open');
    expect(cover.coverPhotos.map((t) => t.recapId).sort()).toEqual([...removed].sort());
    const mod = await staff();
    // The queue shows 100, most urgent first: clear other tests' open reports so
    // this low-priority one is in view.
    await prisma.report.updateMany({
      where: { status: 'open', reporterId: { not: subject.id } },
      data: { status: 'dismissed' },
    });
    const queue = await request(server()).get('/v1/admin/reports').set(mod.auth).expect(200);
    const item = queue.body.find((r: { id: string }) => r.id === cover.id);
    expect(item.takenDown.map((t: { recapId: string }) => t.recapId).sort()).toEqual(
      [...removed].sort(),
    );
    const other = removed.find((id) => id !== cover.targetId)!;
    await request(server()).get(`/v1/admin/recaps/${other}/photo`).set(mod.auth).expect(200);
    expect(
      (await act(mod, cover.id, { action: 'restore', recapId: other }).expect(409)).body.code,
    ).toBe('confirm_abuse_required');
    await act(mod, cover.id, { action: 'restore', recapId: extra, confirmAbuse: true }).expect(400);
    await act(mod, cover.id, { action: 'restore', recapId: other, confirmAbuse: true }).expect(200);
    expect(await ids(host, e.id)).toContain(other);
    // The cover report stays open for the other photos it lists.
    expect((await prisma.report.findUniqueOrThrow({ where: { id: cover.id } })).status).toBe(
      'open',
    );
    // Staff close it with an action on the report itself, without `recapId`.
    await act(mod, cover.id, { action: 'dismiss' }).expect(200);
    expect((await prisma.report.findUniqueOrThrow({ where: { id: cover.id } })).status).toBe(
      'dismissed',
    );

    // Requests that need a moderator are capped per day (ten); a plain report still works.
    const refused = await take(extra).expect(409);
    expect(refused.body.code).toBe('takedown_cap_reached');
    expect(await prisma.recapTakedown.count({ where: { recapId: extra } })).toBe(0);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: extra } })).heldAt).toBeNull();
    await request(server())
      .post('/v1/reports')
      .set(subject.auth)
      .send({ targetType: 'recap', targetId: extra, reason: 'photo_consent' })
      .expect(201);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: extra } })).heldAt).not.toBeNull();

    // A repeat answers what the person was told, not where the photo stands now.
    await act(mod, (await openReport(held)).id, { action: 'dismiss' }).expect(200);
    expect((await take(held).expect(200)).body.result).toBe('held');
  });

  it('counts a take-down still in flight before deciding the next one', async () => {
    const host = await person('Maya');
    const a = await person('Ana');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    for (const p of [a, subject]) await went(e.id, p);
    const photos: string[] = [];
    for (let i = 0; i < 10; i++) photos.push((await posted(a, e.id)).id);
    const last = (await posted(host, e.id)).id;
    for (const id of photos.slice(0, 9)) {
      await prisma.recapTakedown.create({
        data: { recapId: id, userId: subject.id, result: 'removed' },
      });
    }
    const me = await prisma.user.findUniqueOrThrow({ where: { id: subject.id } });
    let next: Promise<{ result: string }> | undefined;
    // The tenth request, still running: it holds the person's lock and its row
    // isn't committed yet. The eleventh must wait for it, then count it.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`recap-takedown:${subject.id}`}, 0))`;
        await tx.recapTakedown.create({
          data: { recapId: photos[9]!, userId: subject.id, result: 'removed' },
        });
        next = app.get(RecapsService).takeMeOut(me, last);
        await new Promise((r) => setTimeout(r, 500));
      },
      { timeout: 20_000 },
    );
    expect((await next!).result).toBe('held');
  });

  it('lets staff restore each photo a deleted account took down, with the report open until each is dealt with', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    await went(e.id, subject);
    const photos: string[] = [];
    for (let i = 0; i < 4; i++) photos.push((await posted(uploader, e.id)).id);
    for (const id of photos) {
      const r = await request(server())
        .post(`/v1/recaps/${id}/take-me-out`)
        .set(subject.auth)
        .expect(200);
      expect(r.body.result).toBe('removed');
    }
    const cover = await prisma.report.findFirstOrThrow({
      where: { reporterId: subject.id, priority: TAKEDOWN_COVER_PRIORITY },
    });
    await request(server())
      .post('/v1/me/delete-account')
      .set(subject.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await prisma.recapTakedown.count({ where: { userId: subject.id } })).toBe(0);

    const mod = await staff();
    await prisma.report.updateMany({
      where: { status: 'open', id: { not: cover.id } },
      data: { status: 'dismissed' },
    });
    type Item = { id: string; takenDown: { recapId: string; handledAt: string | null }[] };
    const inQueue = async () =>
      (
        (await request(server()).get('/v1/admin/reports').set(mod.auth).expect(200)).body as Item[]
      ).find((r) => r.id === cover.id);
    expect((await inQueue())!.takenDown.map((t) => t.recapId).sort()).toEqual([...photos].sort());
    // The report's own photo first: the report stays in the open queue for the rest.
    const order = [cover.targetId, ...photos.filter((id) => id !== cover.targetId)];
    for (const [i, id] of order.entries()) {
      await request(server()).get(`/v1/admin/recaps/${id}/photo`).set(mod.auth).expect(200);
      await act(mod, cover.id, { action: 'restore', recapId: id, confirmAbuse: true }).expect(200);
      const item = await inQueue();
      if (i < order.length - 1) {
        expect(item!.takenDown.find((t) => t.recapId === id)!.handledAt).not.toBeNull();
        expect(item!.takenDown.filter((t) => t.handledAt === null)).toHaveLength(
          order.length - 1 - i,
        );
      } else {
        expect(item).toBeUndefined();
      }
    }
    expect((await prisma.report.findUniqueOrThrow({ where: { id: cover.id } })).status).toBe(
      'actioned',
    );
    const shown = await ids(host, e.id);
    for (const id of photos) expect(shown).toContain(id);

    // Nothing about who asked reaches the host or the uploader.
    await relay();
    let text = JSON.stringify(
      (await request(server()).get('/v1/me/recaps').set(uploader.auth).expect(200)).body,
    );
    for (const who of [host, uploader]) {
      text += JSON.stringify((await gallery(who, e.id).expect(200)).body);
      text += JSON.stringify(
        (await request(server()).get('/v1/notifications').set(who.auth).expect(200)).body,
      );
    }
    expect(text).not.toContain(subject.id);
    expect(text).not.toContain(subject.username);
  });

  it('lets a take-down in flight finish before the account goes, and refuses one that waited', async () => {
    const host = await person('Maya');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    await went(e.id, subject);
    const first = (await posted(host, e.id)).id;
    const second = (await posted(host, e.id)).id;
    const me = await prisma.user.findUniqueOrThrow({ where: { id: subject.id } });
    let deletion: Promise<number> | undefined;
    // A take-down still running: it holds the person's lock and its row isn't
    // committed yet. The deletion must wait for it, then delete its row too.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`recap-takedown:${subject.id}`}, 0))`;
        await tx.recapTakedown.create({
          data: { recapId: first, userId: subject.id, result: 'removed' },
        });
        deletion = request(server())
          .post('/v1/me/delete-account')
          .set(subject.auth)
          .send({ confirm: true })
          .then((r) => r.status);
        await new Promise((r) => setTimeout(r, 500));
      },
      { timeout: 20_000 },
    );
    expect(await deletion!).toBe(204);
    expect(await prisma.recapTakedown.count({ where: { userId: subject.id } })).toBe(0);
    // One that started before the deletion and waited for its lock leaves nothing.
    await expect(app.get(RecapsService).takeMeOut(me, second)).rejects.toHaveProperty(
      'response.code',
      'account_deleted',
    );
    expect(await prisma.recapTakedown.count({ where: { userId: subject.id } })).toBe(0);
  });

  it('holds the daily report cap under parallel reports, so they hide no more photos than it allows', async () => {
    const host = await person('Maya');
    const reporter = await person('Rae');
    const a = await person('Ana');
    const b = await person('Ben');
    const e = await pastEvent(host);
    for (const p of [reporter, a, b]) await went(e.id, p);
    const photos: string[] = [];
    for (const p of [a, b]) for (let i = 0; i < 4; i++) photos.push((await posted(p, e.id)).id);
    // Sixteen today already: of eight sent at once, four fit under the 20.
    await prisma.report.createMany({
      data: Array.from({ length: 16 }, () => ({
        reporterId: reporter.id,
        targetType: 'user' as const,
        targetId: randomUUID(),
        reason: 'spam' as const,
        priority: 2,
      })),
    });
    const me = await prisma.user.findUniqueOrThrow({ where: { id: reporter.id } });
    const svc = app.get(ModerationService);
    const results = await Promise.allSettled(
      photos.map((id) =>
        svc.report(me, { targetType: 'recap', targetId: id, reason: 'photo_consent' }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(4);
    expect(await prisma.recap.count({ where: { id: { in: photos }, heldAt: { not: null } } })).toBe(
      4,
    );
  });

  it('opens a new cover report when the open one closes while a take-down joins it', async () => {
    const host = await person('Maya');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    await went(e.id, subject);
    const first = (await posted(host, e.id)).id;
    const second = (await posted(host, e.id)).id;
    const me = await prisma.user.findUniqueOrThrow({ where: { id: subject.id } });
    const svc = app.get(RecapsService);
    expect((await svc.takeMeOut(me, first)).result).toBe('removed');
    const cover = await prisma.report.findFirstOrThrow({
      where: { reporterId: subject.id, priority: TAKEDOWN_COVER_PRIORITY },
    });
    let next: Promise<{ result: string }> | undefined;
    // A moderator handling the report's last photo, not committed yet: the
    // report row locked as moderation locks it, and its status changed.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM reports WHERE id = ${cover.id}::uuid FOR NO KEY UPDATE`;
        await tx.report.update({ where: { id: cover.id }, data: { status: 'actioned' } });
        next = svc.takeMeOut(me, second);
        await new Promise((r) => setTimeout(r, 500));
      },
      { timeout: 20_000 },
    );
    expect((await next!).result).toBe('removed');
    const link = await prisma.recapReportPhoto.findFirstOrThrow({ where: { recapId: second } });
    expect(link.reportId).not.toBe(cover.id);
    expect((await prisma.report.findUniqueOrThrow({ where: { id: link.reportId } })).status).toBe(
      'open',
    );
    expect(await prisma.recapReportPhoto.count({ where: { reportId: cover.id } })).toBe(1);
  });

  it('files one open report when a take-down and a plain report on the photo overlap', async () => {
    const host = await person('Maya');
    const subject = await person('Sam');
    const e = await pastEvent(host);
    await went(e.id, subject);
    const photo = (await posted(host, e.id)).id;
    // A photo a moderator kept: a take-down only files a report on it.
    await prisma.recap.update({ where: { id: photo }, data: { reviewedAt: new Date() } });
    const me = await prisma.user.findUniqueOrThrow({ where: { id: subject.id } });
    let next: Promise<{ result: string }> | undefined;
    // A plain report from the same person, still being filed: it holds their
    // report lock and its row isn't committed yet.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`reports:${subject.id}`}, 0))`;
        await tx.report.create({
          data: {
            reporterId: subject.id,
            targetType: 'recap',
            targetId: photo,
            reason: 'photo_consent',
            priority: 0,
          },
        });
        next = app.get(RecapsService).takeMeOut(me, photo);
        await new Promise((r) => setTimeout(r, 500));
      },
      { timeout: 20_000 },
    );
    expect((await next!).result).toBe('reported');
    expect(
      await prisma.report.count({
        where: { reporterId: subject.id, targetId: photo, status: 'open' },
      }),
    ).toBe(1);
  });

  const deletePhoto = (who: Person, id: string) =>
    request(server()).delete(`/v1/recaps/${id}`).set(who.auth).expect(204);
  const recapGone = async (id: string) => (await prisma.recap.count({ where: { id } })) === 0;
  /** Puts the photo's file in private storage, as the worker's check leaves it. */
  async function stored(recapId: string) {
    const { mediaId } = await prisma.recap.findUniqueOrThrow({ where: { id: recapId } });
    bucket.private.set(mediaId, new Uint8Array([1]));
    return mediaId;
  }
  /** Whether the file is still there once the worker has run the queued purges. */
  async function fileKept(mediaId: string) {
    await relay();
    return bucket.private.has(mediaId);
  }

  it('counts an uploader’s deletion after a take-down: never restored, files gone when the report closes', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const subject = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    await went(e.id, subject);
    const p = (await posted(uploader, e.id)).id;
    const file = await stored(p);
    await request(server()).post(`/v1/recaps/${p}/take-me-out`).set(subject.auth).expect(200);
    const cover = await prisma.report.findFirstOrThrow({
      where: { reporterId: subject.id, priority: TAKEDOWN_COVER_PRIORITY },
    });
    // The person who asked leaves; the cover report stays for staff.
    await request(server())
      .post('/v1/me/delete-account')
      .set(subject.auth)
      .send({ confirm: true })
      .expect(204);

    await deletePhoto(uploader, p);
    const row = await prisma.recap.findUniqueOrThrow({ where: { id: p } });
    expect(row.uploaderDeletedAt).not.toBeNull();
    // The take-down's reason stays, so it still counts against her 10 while kept.
    expect(row.removedReason).toBe('person_in_photo');
    expect((await gallery(uploader, e.id).expect(200)).body.remaining).toBe(9);
    const mine = (await request(server()).get('/v1/me/recaps').set(uploader.auth).expect(200)).body
      .items as { id: string; removedReason: string; url: string | null }[];
    expect(mine.find((i) => i.id === p)).toMatchObject({ removedReason: 'uploader', url: null });
    // Kept for staff while the report waits on it.
    expect(await fileKept(file)).toBe(true);

    const mod = await staff();
    await act(mod, cover.id, { action: 'restore', recapId: p, confirmAbuse: true })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('recap_not_restorable'));
    expect(await ids(host, e.id)).not.toContain(p);
    // The report closes with staff's next action on it: the file goes then. The
    // row stays, still counted, with no image for staff either.
    await act(mod, cover.id, { action: 'dismiss', recapId: p }).expect(200);
    expect((await prisma.report.findUniqueOrThrow({ where: { id: cover.id } })).status).not.toBe(
      'open',
    );
    expect(await fileKept(file)).toBe(false);
    expect(await recapGone(p)).toBe(false);
    expect((await gallery(uploader, e.id).expect(200)).body.remaining).toBe(9);
    await request(server()).get(`/v1/admin/recaps/${p}/photo`).set(mod.auth).expect(404);
  });

  it('purges an uploader’s deleted photo once no open report waits on it, whichever photo closes the report', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const subject = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    await went(e.id, subject);
    const [p, q, s] = [
      (await posted(uploader, e.id)).id,
      (await posted(uploader, e.id)).id,
      (await posted(uploader, e.id)).id,
    ];
    for (const id of [p, q, s]) {
      await request(server()).post(`/v1/recaps/${id}/take-me-out`).set(subject.auth).expect(200);
    }
    const cover = await prisma.report.findFirstOrThrow({
      where: { reporterId: subject.id, priority: TAKEDOWN_COVER_PRIORITY },
    });
    expect(cover.targetId).toBe(p);
    const mod = await staff();
    await act(mod, cover.id, { action: 'restore', recapId: p, confirmAbuse: true }).expect(200);

    const [qFile, sFile] = [await stored(q), await stored(s)];
    // Staff are done with P (restored, so up again); the report stays open for Q
    // and S only. Her deletion of P goes through at once, row and all.
    await deletePhoto(uploader, p);
    expect(await recapGone(p)).toBe(true);
    // Q still waits on staff: kept until it doesn't.
    await deletePhoto(uploader, q);
    expect(await fileKept(qFile)).toBe(true);
    // Staff close the report with an action on another photo: Q's file goes with
    // it. Its row stays: others took it down, so it still counts.
    await act(mod, cover.id, { action: 'dismiss' }).expect(200);
    expect((await prisma.report.findUniqueOrThrow({ where: { id: cover.id } })).status).toBe(
      'dismissed',
    );
    expect(await fileKept(qFile)).toBe(false);
    expect(await recapGone(q)).toBe(false);
    expect((await gallery(uploader, e.id).expect(200)).body.remaining).toBe(8);
    // S was never deleted by her: it stays down, file kept.
    expect(await fileKept(sFile)).toBe(true);
  });

  it('deletes the files of a photo a host removed when its uploader deletes it, still counted', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    const p = (await posted(uploader, e.id)).id;
    const file = await stored(p);
    await deletePhoto(host, p);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: p } })).removedReason).toBe('host');
    await deletePhoto(uploader, p);
    expect(await fileKept(file)).toBe(false);
    const row = await prisma.recap.findUniqueOrThrow({ where: { id: p } });
    expect(row.uploaderDeletedAt).not.toBe(null);
    expect(row.filesPurgedAt).not.toBe(null);
    expect((await gallery(uploader, e.id).expect(200)).body.remaining).toBe(9);

    // Nothing left to delete: not offered, and a repeat is a quiet success that
    // queues no second purge.
    const mine = await request(server()).get('/v1/me/recaps').set(uploader.auth).expect(200);
    expect(mine.headers['cache-control']).toBe('private, no-store');
    expect(
      (mine.body.items as { id: string; canRemove: boolean }[]).find((i) => i.id === p),
    ).toMatchObject({ canRemove: false });
    const purges = () =>
      prisma.outboxMessage.count({
        where: { messageType: 'platform.media_purge', aggregateId: row.mediaId },
      });
    const before = await purges();
    await deletePhoto(uploader, p);
    expect(await purges()).toBe(before);
    const again = await prisma.recap.findUniqueOrThrow({ where: { id: p } });
    expect(again.uploaderDeletedAt).toEqual(row.uploaderDeletedAt);
    expect(again.updatedAt).toEqual(row.updatedAt);
  });

  it('purges in housekeeping a deleted photo whose purge was skipped, once, and keeps one a report still needs', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const gus = await person('Gus');
    const ines = await person('Ines');
    const e = await pastEvent(host);
    for (const who of [uploader, gus, ines]) await went(e.id, who);
    const [p, q, r] = [
      (await posted(uploader, e.id)).id,
      (await posted(uploader, e.id)).id,
      (await posted(uploader, e.id)).id,
    ];
    // P and Q taken down by two people (one cover report each); R reported.
    await request(server()).post(`/v1/recaps/${p}/take-me-out`).set(gus.auth).expect(200);
    await request(server()).post(`/v1/recaps/${q}/take-me-out`).set(ines.auth).expect(200);
    await request(server())
      .post('/v1/reports')
      .set(gus.auth)
      .send({ targetType: 'recap', targetId: r, reason: 'safety' })
      .expect(201);
    const [pFile, qFile] = [await stored(p), await stored(q)];
    const rMedia = (await prisma.recap.findUniqueOrThrow({ where: { id: r } })).mediaId;
    for (const id of [p, q, r]) await deletePhoto(uploader, id);
    const gallery1 = await gallery(uploader, e.id).expect(200);
    expect(gallery1.headers['cache-control']).toBe('private, no-store');
    expect((gallery1.body.items as { canRemove: boolean }[]).every((i) => !i.canRemove)).toBe(true);

    // Gus's reports close while another request holds P's and R's rows, so the
    // moderation purge skips them (`purgeDeleted`, SKIP LOCKED): only the status
    // changes. Ines's report still waits on Q.
    await prisma.report.updateMany({
      where: { reporterId: gus.id, status: { in: ['open', 'in_review'] } },
      data: { status: 'actioned', resolvedAt: new Date() },
    });
    expect(await fileKept(pFile)).toBe(true);

    await worker.get(Housekeeping).run();
    // P: others took it down, so its row stays, counted, and only its files go.
    expect(await fileKept(pFile)).toBe(false);
    const pRow = await prisma.recap.findUniqueOrThrow({ where: { id: p } });
    expect(pRow.filesPurgedAt).not.toBeNull();
    // R: her own deletion, row and photo gone.
    expect(await recapGone(r)).toBe(true);
    expect(await prisma.media.count({ where: { id: rMedia } })).toBe(0);
    // Q: a report still needs it.
    expect(await fileKept(qFile)).toBe(true);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: q } })).filesPurgedAt).toBeNull();

    // A second run queues nothing more for P.
    const purges = () =>
      prisma.outboxMessage.count({
        where: { messageType: 'platform.media_purge', aggregateId: pRow.mediaId },
      });
    const before = await purges();
    await worker.get(Housekeeping).run();
    expect(await purges()).toBe(before);
  });

  it('locks the reports on a photo in id order when its uploader deletes it, so a moderator never deadlocks with her', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const gus = await person('Gus');
    const ines = await person('Ines');
    const e = await pastEvent(host);
    for (const who of [uploader, gus, ines]) await went(e.id, who);
    const p = (await posted(uploader, e.id)).id;
    // Two open reports on P, the one with the higher id stored first, so a scan
    // without an order meets it first.
    const [lo, hi] = [uuidv7(), uuidv7()];
    for (const [id, reporter] of [
      [hi, gus],
      [lo, ines],
    ] as const) {
      await prisma.report.create({
        data: {
          id,
          reporterId: reporter.id,
          targetType: 'recap',
          targetId: p,
          reason: 'safety',
          priority: 1,
        },
      });
    }
    // A moderator's transaction holds the lower one (as `markHandled` would) and
    // then wants the higher one, while her deletion locks both FOR SHARE.
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    const moderator = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM reports WHERE id = ${lo}::uuid FOR NO KEY UPDATE`;
        held();
        await new Promise((resolve) => setTimeout(resolve, 500));
        await tx.$queryRaw`SELECT id FROM reports WHERE id = ${hi}::uuid FOR NO KEY UPDATE`;
      },
      { timeout: 15_000 },
    );
    await holding;
    const deletion = request(server()).delete(`/v1/recaps/${p}`).set(uploader.auth);
    const [mod, del] = await Promise.allSettled([moderator, deletion]);
    expect(mod.status).toBe('fulfilled');
    expect(del.status === 'fulfilled' && del.value.status).toBe(204);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: p } })).uploaderDeletedAt).not.toBe(
      null,
    );
  });

  it('keeps a removed recap photo older than a day through housekeeping, whatever the sweep list says', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    const p = await posted(uploader, e.id);
    const { mediaId } = await prisma.recap.update({
      where: { id: p.id },
      data: { removedAt: new Date(), removedReason: 'host', removedByUserId: host.id },
    });
    await prisma.$executeRaw`UPDATE media SET created_at = now() - interval '2 days', updated_at = now() - interval '2 days' WHERE id = ${mediaId}::uuid`;
    // Not swept as a kind; and if it were, PHOTO_USES counts the removed recap.
    for (const swept of [false, true]) {
      UNUSED_PHOTO_SWEEP.recap = swept;
      try {
        await worker.get(Housekeeping).run();
      } finally {
        UNUSED_PHOTO_SWEEP.recap = false;
      }
      expect(await prisma.media.count({ where: { id: mediaId } })).toBe(1);
      expect(await prisma.recap.count({ where: { id: p.id } })).toBe(1);
    }
  });

  it('audits a host who asks to be taken out, and tells the uploader a host removed it', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, guest);
    const photo = await posted(guest, e.id);
    const r = await request(server())
      .post(`/v1/recaps/${photo.id}/take-me-out`)
      .set(host.auth)
      .expect(200);
    expect(r.body.result).toBe('removed');
    const row = await prisma.recap.findUniqueOrThrow({ where: { id: photo.id } });
    expect(row.removedReason).toBe('host');
    expect(row.removedByUserId).toBe(host.id);
    expect(
      await prisma.auditLogEntry.count({
        where: { actorId: host.id, action: 'recap.removed_by_host', subjectId: photo.id },
      }),
    ).toBe(1);
    await relay();
    const notice = await prisma.notification.findFirstOrThrow({
      where: { userId: guest.id, kind: 'recap_removed' },
    });
    expect((notice.payload as { reason: string }).reason).toBe('host');
  });

  it('refuses one upload added to two events at once with a clear answer', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e1 = await pastEvent(host);
    const e2 = await pastEvent(host);
    await went(e1.id, guest);
    await went(e2.id, guest);
    const mediaId = await upload(guest);
    const [x, y] = await Promise.all([add(guest, e1.id, mediaId), add(guest, e2.id, mediaId)]);
    expect([x.status, y.status].sort()).toEqual([201, 400]);
    expect([x.body.code, y.body.code]).toContain('media_not_attachable');
  });

  it('sends one new-photo notice a day even when two arrive at once', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, guest);
    const ps: string[] = [];
    for (let i = 0; i < 6; i++) ps.push((await posted(guest, e.id)).id);
    // Run by hand, side by side, as several workers would.
    await prisma.outboxMessage.deleteMany({
      where: { messageType: 'notifications.recap_posted', aggregateId: { in: ps } },
    });
    const n = worker.get(Notifier);
    await Promise.all(ps.map((id) => n.recapPosted(id)));
    expect(
      await prisma.notification.count({ where: { userId: host.id, kind: 'recap_photos' } }),
    ).toBe(1);
  });

  it('never deletes an upload attached while housekeeping runs', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, guest);
    const mediaId = await upload(guest);
    await prisma.media.update({
      where: { id: mediaId },
      data: { createdAt: new Date(Date.now() - 2 * DAY) },
    });
    let sweep: Promise<void> | undefined;
    await prisma.$transaction(
      async (tx) => {
        // The attach holds the media row, as POST /v1/events/:id/recaps does.
        await tx.$queryRaw`SELECT id FROM media WHERE id = ${mediaId}::uuid FOR UPDATE`;
        const holder = await backendPid(tx);
        sweep = worker.get(Housekeeping).run();
        // Attach only once the sweep really waits on the photo's row (E026).
        await waitUntilBlockedBy(prisma, holder);
        await tx.recap.create({ data: { eventId: e.id, uploaderId: guest.id, mediaId } });
      },
      { timeout: 30_000 },
    );
    await sweep;
    expect(await prisma.media.count({ where: { id: mediaId } })).toBe(1);
    expect(await prisma.recap.count({ where: { mediaId } })).toBe(1);
  });

  it('sweeps an unused recap upload without waiting on storage, and its file still goes', async () => {
    const guest = await person('Gus');
    const mediaId = await upload(guest);
    bucket.private.set(mediaId, new Uint8Array([1]));
    await prisma.media.update({
      where: { id: mediaId },
      data: { createdAt: new Date(Date.now() - 2 * DAY) },
    });
    // A sweep that called storage under the row's lock would hold the lock (and an
    // uploader deleting a photo) until storage answered. Storage here only notes
    // what it is asked for, so the test needs no timer: housekeeping must not ask
    // for this file at all. Other leftovers in the shared database may be asked for.
    const deletePrivate = bucket.deletePrivate;
    const asked: string[] = [];
    bucket.deletePrivate = async (id: string) => {
      asked.push(id);
    };
    try {
      await worker.get(Housekeeping).run();
    } finally {
      bucket.deletePrivate = deletePrivate;
    }
    expect(asked).not.toContain(mediaId);
    expect(await prisma.media.count({ where: { id: mediaId } })).toBe(0);
    // The file goes in the worker, from the purge queued with the row's deletion.
    await relay();
    expect(bucket.private.has(mediaId)).toBe(false);
    // The whole hourly run over a shared database: a ceiling for a slow machine,
    // not part of what is checked.
  }, 60_000);

  it('refuses a photo with too many pixels, and lets a 50-megapixel one through', async () => {
    const guest = await person('Gus');
    const jpeg = (w: number, h: number) =>
      new Uint8Array([
        0xff,
        0xd8,
        0xff,
        0xc0,
        0x00,
        0x0b,
        0x08,
        h >> 8,
        h & 0xff,
        w >> 8,
        w & 0xff,
        0x01,
        0x01,
        0x11,
        0x00,
        0xff,
        0xda,
        0x00,
        0x08,
        0x01,
        0x01,
        0x00,
        0x00,
        0x3f,
        0x00,
        0x00,
        0xff,
        0xd9,
      ]);
    const big = await upload(guest, 'pending');
    bucket.uploads.set(big, jpeg(12_000, 9_000));
    await worker.get(MediaModeration).moderate(big);
    const refused = await request(server()).get(`/v1/media/${big}`).set(guest.auth).expect(200);
    expect(refused.body.status).toBe('rejected');
    expect(refused.body.rejection).toBe('too_many_pixels');
    const ok = await upload(guest, 'pending');
    bucket.uploads.set(ok, jpeg(8_160, 6_144));
    await worker.get(MediaModeration).moderate(ok);
    const passed = await request(server()).get(`/v1/media/${ok}`).set(guest.auth).expect(200);
    expect(passed.body.status).toBe('approved');
    expect(passed.body.rejection).toBeNull();
  });

  it('applies every moderation rule to a photo', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const guest = await person('Gus');
    const mod = await staff();
    const e = await pastEvent(host);
    await went(e.id, uploader);
    await went(e.id, guest);
    const p = await posted(uploader, e.id);
    const report = (who: Person, reason: string, targetId = p.id) =>
      request(server())
        .post('/v1/reports')
        .set(who.auth)
        .send({ targetType: 'recap', targetId, reason });

    // Only someone who can see it; not your own; photo_consent only for photos and events.
    expect((await report(uploader, 'safety').expect(400)).body.code).toBe('own_photo');
    expect((await report(await person('Olu'), 'safety').expect(404)).body.code).toBe(
      'report_target_not_found',
    );
    await request(server())
      .post('/v1/reports')
      .set(guest.auth)
      .send({ targetType: 'user', targetId: uploader.id, reason: 'photo_consent' })
      .expect(400);

    // A safety report hides it, from the hosts too; dismissing brings it back reviewed.
    await report(guest, 'safety').expect(201);
    expect(await ids(host, e.id)).not.toContain(p.id);
    expect((await gallery(uploader, e.id).expect(200)).body.items[0].state).toBe('held');
    const staffView = await request(server())
      .get(`/v1/admin/recaps/${p.id}/photo`)
      .set(mod.auth)
      .expect(200);
    expect(staffView.body.url).toContain('X-Amz-Signature');
    // A signed link: never kept by a browser or proxy.
    expect(staffView.headers['cache-control']).toBe('private, no-store');
    expect(
      await prisma.auditLogEntry.count({
        where: { action: 'admin.recap_viewed', subjectId: p.id },
      }),
    ).toBe(1);
    await act(mod, (await openReport(p.id)).id, { action: 'dismiss' }).expect(200);
    expect(await ids(host, e.id)).toContain(p.id);
    // No second automatic hold after a review; take-down only reports it now.
    await report(host, 'safety').expect(201);
    expect(await ids(guest, e.id)).toContain(p.id);
    const r = await request(server())
      .post(`/v1/recaps/${p.id}/take-me-out`)
      .set(guest.auth)
      .expect(200);
    expect(r.body.result).toBe('reported');

    // Warn on a held photo also removes it.
    const p2 = await posted(uploader, e.id);
    await report(guest, 'photo_consent', p2.id).expect(201);
    await act(mod, (await openReport(p2.id)).id, { action: 'warn' }).expect(200);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: p2.id } })).removedReason).toBe(
      'moderator',
    );

    // Restoring a take-down needs confirmAbuse.
    const p3 = await posted(uploader, e.id);
    await request(server()).post(`/v1/recaps/${p3.id}/take-me-out`).set(guest.auth).expect(200);
    await report(host, 'other', p3.id).expect(404); // removed: nobody but the uploader sees it
    const rep = await prisma.report.create({
      data: {
        reporterId: host.id,
        targetType: 'recap',
        targetId: p3.id,
        reason: 'other',
        priority: 2,
      },
    });
    expect((await act(mod, rep.id, { action: 'restore' }).expect(409)).body.code).toBe(
      'confirm_abuse_required',
    );
    await act(mod, rep.id, { action: 'restore', confirmAbuse: true }).expect(200);
    expect(await ids(guest, e.id)).toContain(p3.id);

    // The uploader deletes while a report is open: kept, then purged when it closes.
    const p4 = await posted(uploader, e.id);
    await report(guest, 'spam', p4.id).expect(201);
    await request(server()).delete(`/v1/recaps/${p4.id}`).set(uploader.auth).expect(204);
    expect((await prisma.recap.findUniqueOrThrow({ where: { id: p4.id } })).removedReason).toBe(
      'uploader',
    );
    const rep4 = await openReport(p4.id);
    expect((await act(mod, rep4.id, { action: 'restore' }).expect(409)).body.code).toBe(
      'recap_not_restorable',
    );
    await act(mod, rep4.id, { action: 'dismiss' }).expect(200);
    expect(await prisma.recap.findUnique({ where: { id: p4.id } })).toBeNull();

    // Removing the event blocks photos for good: no adding, no host switch, not after restore.
    const er = await prisma.report.create({
      data: {
        reporterId: guest.id,
        targetType: 'event',
        targetId: e.id,
        reason: 'other',
        priority: 2,
      },
    });
    await act(mod, er.id, { action: 'remove_content' }).expect(200);
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: e.id } });
    expect(ev.photosBlockedAt).not.toBeNull();
    expect(await prisma.recap.count({ where: { eventId: e.id, removedAt: null } })).toBe(0);
    await act(mod, er.id, { action: 'restore' }).expect(200);
    expect((await add(guest, e.id, await upload(guest)).expect(409)).body.code).toBe('photos_off');
    const sw = await request(server())
      .put(`/v1/events/${e.id}/photos`)
      .set(host.auth)
      .send({ allowed: true });
    expect(sw.body.code).toBe('photos_blocked');
  });

  it('hides a suspended uploader’s photos until restored, and deletes a deleted one’s', async () => {
    const host = await person('Maya');
    const uploader = await person('Una');
    const guest = await person('Gus');
    const e = await pastEvent(host);
    await went(e.id, uploader);
    await went(e.id, guest);
    const p = await posted(uploader, e.id);
    const removedByGuest = await posted(host, e.id);
    await request(server())
      .post(`/v1/recaps/${removedByGuest.id}/take-me-out`)
      .set(guest.auth)
      .expect(200);

    await prisma.user.update({ where: { id: uploader.id }, data: { status: 'suspended' } });
    expect(await ids(guest, e.id)).not.toContain(p.id);
    await prisma.user.update({ where: { id: uploader.id }, data: { status: 'active' } });
    expect(await ids(guest, e.id)).toContain(p.id);

    const mediaId = (await prisma.recap.findUniqueOrThrow({ where: { id: p.id } })).mediaId;
    await request(server())
      .post('/v1/me/delete-account')
      .set(uploader.auth)
      .send({ confirm: true })
      .expect(204);
    await request(server())
      .post('/v1/me/delete-account')
      .set(guest.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await prisma.recap.count({ where: { uploaderId: uploader.id } })).toBe(0);
    expect(await prisma.media.findUnique({ where: { id: mediaId } })).toBeNull();
    expect(await prisma.recapTakedown.count({ where: { userId: guest.id } })).toBe(0);
    // A photo they had taken down stays down.
    expect(
      (await prisma.recap.findUniqueOrThrow({ where: { id: removedByGuest.id } })).removedAt,
    ).not.toBeNull();
  });
});
