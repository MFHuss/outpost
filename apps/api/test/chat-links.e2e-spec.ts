// The after-event chat link (ADR 0047; messaging-platform-integrations.md, phase 1
// spec, sections 2 and 7). One case per row of the visibility rule, and the places
// the link must never appear.
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { vi } from 'vitest';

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
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { SecurityEvents } = await import('../src/common/logging.js');

const DAY = 24 * 3600_000;
const LINK = 'https://chat.whatsapp.com/Fk3Lq9ZpX2r8Bq1mN0aBcD';
/** The invite code alone, so a link rewritten or encoded somewhere is still caught. */
const CODE = 'Fk3Lq9ZpX2r8Bq1mN0aBcD';

type Auth = { authorization: string };
interface Person {
  auth: Auth;
  email: string;
  username: string;
  id: string;
}
type ParticipationStatus =
  'requested' | 'going' | 'waitlisted' | 'declined' | 'cancelled' | 'attended' | 'no_show';

describe('event chat link (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagId: string;
  const sent: { to: string; text: string; html: string }[] = [];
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
      .send({ dateOfBirth: '1990-03-14' })
      .expect(200);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server()).put('/v1/me/profile').set(auth).send({ displayName: name, username });
    const { id } = await prisma.user.findFirstOrThrow({ where: { email } });
    return { auth, email, username, id };
  }

  async function hosted(host: Person, overrides: Record<string, unknown> = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send({
        title: 'Trivia night at the Ship',
        description: 'Teams of four. Wings after.',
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
    const { body: e } = await request(server())
      .post(`/v1/events/${draft.id}/publish`)
      .set(host.auth)
      .expect(200);
    return e as { id: string; slug: string; chatLink: string | null };
  }

  const setLink = (who: Person, eventId: string, chatLink: unknown) =>
    request(server()).put(`/v1/events/${eventId}/chat-link`).set(who.auth).send({ chatLink });

  const detail = (slug: string, who?: Person) => {
    const req = request(server()).get(`/v1/events/by-slug/${slug}`);
    return who ? req.set(who.auth) : req;
  };

  const linkFor = async (slug: string, who?: Person) =>
    (await detail(slug, who).expect(200)).body.chatLink as string | null;

  /** A participation row in a given state, as the join and attendance flows leave it. */
  async function placed(
    eventId: string,
    who: Person,
    status: ParticipationStatus,
    paymentState: 'captured' | 'released' | null = null,
  ) {
    await prisma.participation.create({
      data: { eventId, userId: who.id, status, paymentState, committedAt: new Date() },
    });
  }

  /** Moves an event into the past, as if it had happened. */
  async function endEvent(eventId: string, status: 'confirmed' | 'completed' = 'completed') {
    await prisma.event.update({
      where: { id: eventId },
      data: {
        status,
        startsAt: new Date(Date.now() - 3 * 3600_000),
        endsAt: new Date(Date.now() - 60_000),
      },
    });
  }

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
    tagId = tags.find((t: { slug: string }) => t.slug === 'soccer')?.id;
    if (!tagId) throw new Error('Run the seed first: pnpm --filter @outpost/api db:seed');
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'The Ship and Anchor', '534 17 Ave SW', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.0719, 51.0375), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('lets the host and a co-host set it, refuses everyone else and unknown hosts', async () => {
    const host = await person('Maya');
    const cohost = await person('Raj');
    const guest = await person('Gus');
    const e = await hosted(host);
    expect(e.chatLink).toBeNull();

    const set = await setLink(host, e.id, ` ${LINK} `).expect(200);
    expect(set.body.chatLink).toBe(LINK);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).chatLink).toBe(LINK);

    await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    expect(await linkFor(e.slug, cohost)).toBe(LINK);
    await setLink(cohost, e.id, 'https://discord.gg/bowriver').expect(200);

    // A guest who is going can't set it, and the PATCH route checks the host too.
    await placed(e.id, guest, 'going');
    expect((await setLink(guest, e.id, LINK).expect(403)).body.code).toBe('not_event_host');
    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(guest.auth)
      .send({ chatLink: LINK })
      .expect(403);

    for (const bad of [
      'http://chat.whatsapp.com/abc',
      'javascript:alert(1)',
      'https://chat.whatsapp.com.evil.example/abc',
      'https://example.com/group',
    ]) {
      const r = await setLink(host, e.id, bad).expect(400);
      expect(JSON.stringify(r.body)).toContain('errors.event.chatLink');
    }
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).chatLink).toBe(
      'https://discord.gg/bowriver',
    );

    // Also accepted on create and edit, with the same check.
    const viaCreate = await hosted(host, { chatLink: LINK });
    expect(viaCreate.chatLink).toBe(LINK);
    await request(server())
      .patch(`/v1/events/${viaCreate.id}`)
      .set(host.auth)
      .send({ chatLink: 'https://example.com/x' })
      .expect(400);
    const cleared = await request(server())
      .patch(`/v1/events/${viaCreate.id}`)
      .set(host.auth)
      .send({ chatLink: '' })
      .expect(200);
    expect(cleared.body.chatLink).toBeNull();
  });

  it('shows it after a free event only to people who attended', async () => {
    const host = await person('Maya');
    const e = await hosted(host, { chatLink: LINK });
    const cases: [string, ParticipationStatus, 'captured' | 'released' | null, boolean][] = [
      ['attended', 'attended', null, true],
      // A free event: a payment state means nothing; the paid rule has its own test.
      ['paid spot captured', 'going', 'captured', false],
      ['going but never marked attended', 'going', null, false],
      ['paid spot released', 'cancelled', 'released', false],
      ['interested (requested)', 'requested', null, false],
      ['waitlisted', 'waitlisted', null, false],
      ['declined', 'declined', null, false],
      ['cancelled', 'cancelled', null, false],
      ['no_show', 'no_show', null, false],
      ['no_show with a captured payment', 'no_show', 'captured', false],
    ];
    const people: Record<string, Person> = {};
    for (const [label, status, payment] of cases) {
      people[label] = await person(label);
      await placed(e.id, people[label]!, status, payment);
    }
    const stranger = await person('Sam');

    // Before the event: nobody but the hosts.
    expect(await linkFor(e.slug, people.attended)).toBeNull();
    expect(await linkFor(e.slug, people['paid spot captured'])).toBeNull();
    expect(await linkFor(e.slug, host)).toBe(LINK);

    // Over by the clock, before the status job has run: counts as ended.
    await endEvent(e.id, 'confirmed');
    expect(await linkFor(e.slug, people.attended)).toBe(LINK);

    await endEvent(e.id, 'completed');
    for (const [label, , , sees] of cases) {
      expect([label, await linkFor(e.slug, people[label])]).toEqual([label, sees ? LINK : null]);
    }
    expect(await linkFor(e.slug, stranger)).toBeNull();
    expect(await linkFor(e.slug)).toBeNull();
    expect(await linkFor(e.slug, host)).toBe(LINK);

    // The field is there for everyone, as null, never an empty string or a hint.
    const anon = (await detail(e.slug).expect(200)).body;
    expect(anon).toHaveProperty('chatLink', null);
    expect(JSON.stringify(anon)).not.toContain(CODE);
    expect(JSON.stringify(anon)).not.toContain('whatsapp');
  });

  it('hides it from people blocked either way with the host (the event is a 404)', async () => {
    const host = await person('Maya');
    const blockedByHost = await person('Bo');
    const blockedTheHost = await person('Cy');
    const e = await hosted(host, { chatLink: LINK });
    await placed(e.id, blockedByHost, 'attended');
    await placed(e.id, blockedTheHost, 'attended');
    await endEvent(e.id);
    expect(await linkFor(e.slug, blockedByHost)).toBe(LINK);

    await request(server())
      .post(`/v1/people/${blockedByHost.username}/block`)
      .set(host.auth)
      .send({});
    await request(server())
      .post(`/v1/people/${host.username}/block`)
      .set(blockedTheHost.auth)
      .send({});
    for (const who of [blockedByHost, blockedTheHost]) {
      const r = await detail(e.slug, who).expect(404);
      expect(JSON.stringify(r.body)).not.toContain(CODE);
    }
  });

  it('hides it from a suspended account', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await hosted(host, { chatLink: LINK });
    await placed(e.id, guest, 'attended');
    await endEvent(e.id);
    expect(await linkFor(e.slug, guest)).toBe(LINK);

    await prisma.user.update({ where: { id: guest.id }, data: { status: 'suspended' } });
    // The event page is optional-auth: a suspended token reads as signed out.
    expect(await linkFor(e.slug, guest)).toBeNull();
    // Signed-in routes refuse the account outright (the auth guard; keep it that way).
    await request(server()).get('/v1/me/plans?tab=past').set(guest.auth).expect(403);
  });

  it('hides it on a cancelled event, and clearing it hides it at once', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    const e = await hosted(host, { chatLink: LINK });
    await placed(e.id, guest, 'attended');
    await endEvent(e.id);
    expect(await linkFor(e.slug, guest)).toBe(LINK);

    // The host can change and clear it after the event.
    await setLink(host, e.id, 'https://t.me/+AbCdEf123').expect(200);
    expect(await linkFor(e.slug, guest)).toBe('https://t.me/+AbCdEf123');
    await setLink(host, e.id, null).expect(200);
    expect(await linkFor(e.slug, guest)).toBeNull();
    await setLink(host, e.id, LINK).expect(200);
    await setLink(host, e.id, '').expect(200);
    expect(await linkFor(e.slug, guest)).toBeNull();

    // A cancelled event never shows it, even if a row still had one.
    await prisma.event.update({
      where: { id: e.id },
      data: { status: 'cancelled_by_host', chatLink: LINK },
    });
    expect(await linkFor(e.slug, guest)).toBeNull();
    // And a link can't be attached to it.
    await setLink(host, e.id, LINK).expect(409);
  });

  it('never puts it in Explore, plans, calendar files, emails or notifications', async () => {
    const host = await person('Maya');
    const guest = await person('Gus');
    // A title of its own, so Explore's first page has it whatever else the database holds.
    const title = `Chat probe ${randomUUID().slice(0, 8)}`;
    const e = await hosted(host, { chatLink: LINK, title });
    await request(server())
      .post(`/v1/events/${e.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);

    const explore = await request(server())
      .get('/v1/explore')
      .query({ q: title })
      .set(guest.auth)
      .expect(200);
    expect(explore.body.items.map((x: { id: string }) => x.id)).toContain(e.id);
    expect(JSON.stringify(explore.body)).not.toContain(CODE);
    const anonExplore = await request(server()).get('/v1/explore').query({ q: title }).expect(200);
    expect(JSON.stringify(anonExplore.body)).not.toContain(CODE);

    // A time change and a cancellation both email and notify the guest.
    await request(server())
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ startsAt: new Date(Date.now() + 4 * DAY).toISOString() })
      .expect(200);
    await request(server()).post(`/v1/events/${e.id}/cancel`).set(host.auth).send({}).expect(200);
    await relay();
    const mine = sent.filter((m) => m.to === guest.email);
    expect(mine.length).toBeGreaterThan(0);
    for (const m of sent) expect(`${m.text}${m.html}`).not.toContain(CODE);
    const rows = await prisma.notification.findMany({
      where: { userId: { in: [guest.id, host.id] } },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(CODE);
    const outbox = await prisma.$queryRaw<{ payload: unknown }[]>`
      SELECT payload FROM outbox_messages WHERE payload::text LIKE ${`%${CODE}%`}`;
    expect(outbox).toHaveLength(0);
    // Cancelling dropped it from the row too.
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).chatLink).toBeNull();

    // An attendee of a past event: not in their plans or the calendar file.
    const past = await hosted(host, { chatLink: LINK });
    await placed(past.id, guest, 'attended');
    await endEvent(past.id);
    expect(await linkFor(past.slug, guest)).toBe(LINK);
    const plans = await request(server()).get('/v1/me/plans?tab=past').set(guest.auth).expect(200);
    expect(JSON.stringify(plans.body)).not.toContain(CODE);
    const ics = await request(server())
      .get(`/v1/events/by-slug/${past.slug}/calendar.ics`)
      .set(guest.auth)
      .expect(200);
    expect(ics.text).not.toContain(CODE);
  });

  it('purges it when a moderator removes the event and when the host deletes their account', async () => {
    const mod = await person('Mod');
    await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const reporter = await person('Rae');
    const host = await person('Maya');

    // A past event: removal clears the link even though nothing is cancelled.
    const removed = await hosted(host, { chatLink: LINK });
    await endEvent(removed.id);
    const { body: report } = await request(server())
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: removed.id, reason: 'spam' })
      .expect(201);
    // The moderator can see the reported link in the queue (review of #52, item 4).
    const queue = (await request(server()).get('/v1/admin/reports').set(mod.auth).expect(200)).body;
    const items = (Array.isArray(queue) ? queue : queue.items) as {
      id: string;
      target: { chatLink?: string | null };
    }[];
    expect(items.find((i) => i.id === report.id)?.target.chatLink).toBe(LINK);
    await request(server()).get('/v1/admin/reports').set(reporter.auth).expect(403);
    await request(server())
      .post(`/v1/admin/reports/${report.id}/actions`)
      .set(mod.auth)
      .send({ action: 'remove_content', reason: 'Phishing link in the chat field.' })
      .expect(200);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: removed.id } })).chatLink,
    ).toBeNull();

    const other = await person('Odin');
    const upcoming = await hosted(other, { chatLink: LINK });
    const done = await hosted(other, { chatLink: LINK });
    await endEvent(done.id);
    await request(server())
      .post('/v1/me/delete-account')
      .set(other.auth)
      .send({ confirm: true })
      .expect(204);
    const rows = await prisma.event.findMany({ where: { id: { in: [upcoming.id, done.id] } } });
    expect(rows.map((r) => r.chatLink)).toEqual([null, null]);
  });

  // Review of #52 (blocking): a suspended host's link must not reach anyone.
  it('hides and clears it when the host is suspended before, during or after the event', async () => {
    const mod = await person('Mod');
    await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const suspend = (who: Person) =>
      request(server())
        .post(`/v1/admin/users/${who.id}/suspend`)
        .set(mod.auth)
        .send({ reason: 'Repeated reports.' })
        .expect(200);

    // After: the event is over and the guest attended.
    const hostAfter = await person('Ana');
    const guestAfter = await person('Gus');
    const past = await hosted(hostAfter, { chatLink: LINK });
    await placed(past.id, guestAfter, 'attended');
    await endEvent(past.id);
    expect(await linkFor(past.slug, guestAfter)).toBe(LINK);
    // Even before the purge runs, a host who is not active hides it.
    await prisma.user.update({ where: { id: hostAfter.id }, data: { status: 'suspended' } });
    expect(await linkFor(past.slug, guestAfter)).toBeNull();
    await prisma.user.update({ where: { id: hostAfter.id }, data: { status: 'active' } });
    await suspend(hostAfter);
    expect(await linkFor(past.slug, guestAfter)).toBeNull();
    expect((await prisma.event.findUniqueOrThrow({ where: { id: past.id } })).chatLink).toBeNull();
    // Lifting the suspension brings nothing back.
    await prisma.user.update({ where: { id: hostAfter.id }, data: { status: 'active' } });
    expect(await linkFor(past.slug, guestAfter)).toBeNull();

    // During: the event has started (not cancelled by the suspension), then it ends and
    // the completion job would mark the guest attended.
    const hostDuring = await person('Bea');
    const guestDuring = await person('Cal');
    const running = await hosted(hostDuring, { chatLink: LINK });
    await placed(running.id, guestDuring, 'going');
    await prisma.event.update({
      where: { id: running.id },
      data: { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() + 3600_000) },
    });
    await suspend(hostDuring);
    const afterRun = await prisma.event.findUniqueOrThrow({ where: { id: running.id } });
    expect(afterRun.chatLink).toBeNull();
    await prisma.participation.updateMany({
      where: { eventId: running.id },
      data: { status: 'attended' },
    });
    await endEvent(running.id);
    expect(await linkFor(running.slug, guestDuring)).toBeNull();

    // Before: an upcoming event is cancelled and its link cleared.
    const hostBefore = await person('Dev');
    const upcoming = await hosted(hostBefore, { chatLink: LINK });
    await suspend(hostBefore);
    const row = await prisma.event.findUniqueOrThrow({ where: { id: upcoming.id } });
    expect(row).toMatchObject({ status: 'cancelled_by_host', chatLink: null });
  });

  // Second review of #52 (blocking): a co-host's link points into the co-host's group.
  describe("a co-host's link", () => {
    let mod: Person;
    const suspend = (who: Person) =>
      request(server())
        .post(`/v1/admin/users/${who.id}/suspend`)
        .set(mod.auth)
        .send({ reason: 'Repeated reports.' })
        .expect(200);
    const row = (id: string) => prisma.event.findUniqueOrThrow({ where: { id } });

    /** Host A's event, co-hosted by B, with B's own group link on it. */
    async function cohosted(overrides: Record<string, unknown> = {}) {
      const host = await person('Ana');
      const cohost = await person('Ben');
      const e = await hosted(host, overrides);
      await prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
      await setLink(cohost, e.id, LINK).expect(200);
      return { host, cohost, e };
    }

    beforeAll(async () => {
      mod = await person('Mod');
      await prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    });

    it('records who set it, on the PUT route, create and edit', async () => {
      const { host, cohost, e } = await cohosted();
      expect(await row(e.id)).toMatchObject({ chatLink: LINK, chatLinkSetByUserId: cohost.id });
      const viaCreate = await hosted(host, { chatLink: LINK });
      expect((await row(viaCreate.id)).chatLinkSetByUserId).toBe(host.id);
      const viaEdit = await hosted(host);
      await request(server())
        .patch(`/v1/events/${viaEdit.id}`)
        .set(host.auth)
        .send({ chatLink: LINK })
        .expect(200);
      expect((await row(viaEdit.id)).chatLinkSetByUserId).toBe(host.id);
      // Cleared with the link.
      await request(server())
        .patch(`/v1/events/${viaEdit.id}`)
        .set(host.auth)
        .send({ chatLink: '' })
        .expect(200);
      expect(await row(viaEdit.id)).toMatchObject({ chatLink: null, chatLinkSetByUserId: null });
      await setLink(host, viaCreate.id, null).expect(200);
      expect(await row(viaCreate.id)).toMatchObject({ chatLink: null, chatLinkSetByUserId: null });
    });

    it('is cleared and hidden when the co-host is suspended after the event', async () => {
      const { host, cohost, e } = await cohosted();
      const guest = await person('Gus');
      await placed(e.id, guest, 'attended');
      await endEvent(e.id);
      expect(await linkFor(e.slug, guest)).toBe(LINK);
      // Hidden as soon as the co-host's account is not active, before any purge.
      await prisma.user.update({ where: { id: cohost.id }, data: { status: 'suspended' } });
      expect(await linkFor(e.slug, guest)).toBeNull();
      expect(await linkFor(e.slug, host)).toBe(LINK);
      await prisma.user.update({ where: { id: cohost.id }, data: { status: 'active' } });

      await suspend(cohost);
      expect(await row(e.id)).toMatchObject({
        status: 'completed',
        chatLink: null,
        chatLinkSetByUserId: null,
      });
      await prisma.user.update({ where: { id: cohost.id }, data: { status: 'active' } });
      expect(await linkFor(e.slug, guest)).toBeNull();
    });

    it('is cleared when the co-host is suspended during or before the event', async () => {
      const during = await cohosted();
      const guest = await person('Cal');
      await placed(during.e.id, guest, 'going');
      await prisma.event.update({
        where: { id: during.e.id },
        data: {
          startsAt: new Date(Date.now() - 3600_000),
          endsAt: new Date(Date.now() + 3600_000),
        },
      });
      await suspend(during.cohost);
      expect(await row(during.e.id)).toMatchObject({ chatLink: null, chatLinkSetByUserId: null });
      await prisma.participation.updateMany({
        where: { eventId: during.e.id },
        data: { status: 'attended' },
      });
      await endEvent(during.e.id);
      expect(await linkFor(during.e.slug, guest)).toBeNull();

      // Before: the host's event goes ahead (the co-host is not its host); the link goes.
      const before = await cohosted();
      await suspend(before.cohost);
      expect(await row(before.e.id)).toMatchObject({
        status: 'open',
        chatLink: null,
        chatLinkSetByUserId: null,
      });
    });

    it('is cleared when the co-host deletes their account', async () => {
      const { host, cohost, e } = await cohosted();
      const guest = await person('Gus');
      await placed(e.id, guest, 'attended');
      await endEvent(e.id);
      await request(server())
        .post('/v1/me/delete-account')
        .set(cohost.auth)
        .send({ confirm: true })
        .expect(204);
      expect(await row(e.id)).toMatchObject({ chatLink: null, chatLinkSetByUserId: null });
      expect(await linkFor(e.slug, guest)).toBeNull();
      expect(await linkFor(e.slug, host)).toBeNull();
    });

    it('is hidden from an attendee blocked by, or blocking, the co-host who set it', async () => {
      const { host, cohost, e } = await cohosted();
      const blockedByCohost = await person('Bo');
      const blockedTheCohost = await person('Cy');
      const other = await person('Di');
      for (const who of [blockedByCohost, blockedTheCohost, other])
        await placed(e.id, who, 'attended');
      await endEvent(e.id);
      expect(await linkFor(e.slug, blockedByCohost)).toBe(LINK);
      await request(server())
        .post(`/v1/people/${blockedByCohost.username}/block`)
        .set(cohost.auth)
        .send({})
        .expect((r) => expect(r.status).toBeLessThan(300));
      await request(server())
        .post(`/v1/people/${cohost.username}/block`)
        .set(blockedTheCohost.auth)
        .send({})
        .expect((r) => expect(r.status).toBeLessThan(300));
      // No block with the host, so the event itself is still there for them.
      for (const who of [blockedByCohost, blockedTheCohost]) {
        const r = await detail(e.slug, who).expect(200);
        expect(r.body.chatLink).toBeNull();
        expect(JSON.stringify(r.body)).not.toContain(CODE);
      }
      expect(await linkFor(e.slug, other)).toBe(LINK);
      expect(await linkFor(e.slug, host)).toBe(LINK);
    });

    it('is hidden from attendees once the co-host is no longer a co-host', async () => {
      const { host, cohost, e } = await cohosted();
      const guest = await person('Gus');
      await placed(e.id, guest, 'attended');
      await endEvent(e.id);
      expect(await linkFor(e.slug, guest)).toBe(LINK);
      await prisma.eventCohost.deleteMany({ where: { eventId: e.id, userId: cohost.id } });
      expect(await linkFor(e.slug, guest)).toBeNull();
      // The host still sees it, to replace or clear it.
      expect(await linkFor(e.slug, host)).toBe(LINK);
    });

    it('belongs to the host once the host replaces it', async () => {
      const { host, cohost, e } = await cohosted();
      const guest = await person('Gus');
      await placed(e.id, guest, 'attended');
      // Sending the same link again is not a replacement: it stays the co-host's.
      await setLink(host, e.id, LINK).expect(200);
      expect((await row(e.id)).chatLinkSetByUserId).toBe(cohost.id);
      const hostLink = 'https://chat.whatsapp.com/HostGroup12345';
      await setLink(host, e.id, hostLink).expect(200);
      expect(await row(e.id)).toMatchObject({ chatLink: hostLink, chatLinkSetByUserId: host.id });
      await endEvent(e.id);
      await suspend(cohost);
      expect((await row(e.id)).chatLink).toBe(hostLink);
      expect(await linkFor(e.slug, guest)).toBe(hostLink);
    });

    it('keeps hosted and co-hosted links of other people when one co-host is suspended', async () => {
      const { host, e } = await cohosted();
      const other = await hosted(host, { chatLink: LINK });
      const second = await person('Eve');
      await prisma.eventCohost.create({ data: { eventId: e.id, userId: second.id } });
      await suspend(second);
      expect((await row(e.id)).chatLink).toBe(LINK);
      expect((await row(other.id)).chatLink).toBe(LINK);
    });
  });

  // OQ-22: what WhatsApp hands out is accepted, stored without the query string.
  it('stores a pasted WhatsApp link without its query string', async () => {
    const host = await person('Maya');
    const e = await hosted(host);
    const r = await setLink(host, e.id, `${LINK}?mode=ac_t`).expect(200);
    expect(r.body.chatLink).toBe(LINK);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).chatLink).toBe(LINK);
    const bad = await setLink(host, e.id, 'https://discord.gg/bowriver?event=1').expect(400);
    expect(JSON.stringify(bad.body)).toContain('errors.event.chatLinkQuery');
  });

  it('on a paid event, needs the payment captured as well as attended', async () => {
    const host = await person('Maya');
    const e = await hosted(host, { chatLink: LINK });
    // Priced in the database: the paid flow itself is covered by the payments suites.
    await prisma.event.update({
      where: { id: e.id },
      data: { priceCents: 2000, allInPriceCents: 2200, goNoGoAt: new Date() },
    });
    const cases: [string, ParticipationStatus, 'captured' | 'released' | null, boolean][] = [
      ['attended, captured', 'attended', 'captured', true],
      ['attended, capture failed', 'attended', 'released', false],
      ['attended, no payment', 'attended', null, false],
      ['going, captured', 'going', 'captured', true],
    ];
    const people: Record<string, Person> = {};
    for (const [label, status, payment] of cases) {
      people[label] = await person(label);
      await placed(e.id, people[label]!, status, payment);
    }
    await endEvent(e.id);
    for (const [label, , , sees] of cases) {
      expect([label, await linkFor(e.slug, people[label])]).toEqual([label, sees ? LINK : null]);
    }
  });

  it('refuses an empty body and writes an audit event without the link', async () => {
    const host = await person('Maya');
    const e = await hosted(host, { chatLink: LINK });
    const events = app.get(SecurityEvents);
    const emit = vi.spyOn(events, 'emit');
    await request(server()).put(`/v1/events/${e.id}/chat-link`).set(host.auth).send({}).expect(400);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).chatLink).toBe(LINK);

    await setLink(host, e.id, 'https://t.me/+AbCdEf123').expect(200);
    await setLink(host, e.id, null).expect(200);
    const calls = emit.mock.calls.filter(([name]) => name === 'event.chat_link_changed');
    expect(calls.map(([, f]) => f)).toEqual([
      { userId: host.id, eventId: e.id, change: 'changed', linkType: 'telegram', linkHost: 't.me' },
      { userId: host.id, eventId: e.id, change: 'cleared', linkType: 'telegram', linkHost: 't.me' },
    ]);
    expect(JSON.stringify(emit.mock.calls)).not.toContain('AbCdEf123');
    emit.mockRestore();
  });

  it('shows a community host the stored link that members no longer see, and keeps it', async () => {
    const owner = await person('Olu');
    const member = await person('Mo');
    const { body: c } = await request(server())
      .post('/v1/communities')
      .set(owner.auth)
      .send({
        name: `Bow River Run Club ${randomUUID().slice(0, 6)}`,
        description: "Sunday 10K at Prince's Island.",
        tagIds: [tagId],
        joinPolicy: 'open',
        memberListVisibility: 'public',
      })
      .expect(201);
    await request(server()).post(`/v1/communities/${c.slug}/membership`).set(member.auth).send({});
    // Saved before the registry check existed.
    await prisma.community.update({
      where: { id: c.id },
      data: { chatLink: 'https://example.com/our-group' },
    });
    const get = (who: Person) =>
      request(server()).get(`/v1/communities/${c.slug}`).set(who.auth).expect(200);
    expect((await get(member)).body).toMatchObject({ chatLink: null, chatLinkHidden: false });
    expect((await get(owner)).body).toMatchObject({
      chatLink: 'https://example.com/our-group',
      chatLinkHidden: true,
    });
    // An unrelated save keeps it.
    await request(server())
      .patch(`/v1/communities/${c.slug}`)
      .set(owner.auth)
      .send({ description: 'Sunday 10K, all paces.' })
      .expect(200);
    expect((await prisma.community.findUniqueOrThrow({ where: { id: c.id } })).chatLink).toBe(
      'https://example.com/our-group',
    );
  });
});
