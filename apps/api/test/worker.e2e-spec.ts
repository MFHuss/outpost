// Worker correctness fixes from the security review (docs/security/review-2026-12.md,
// T15). Each test names its finding and fails without the fix.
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

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay, MAX_ATTEMPTS } = await import('../src/worker/outbox-relay.js');
const { Dispatcher, MessageInProgress } = await import('../src/worker/dispatcher.js');
const { Housekeeping } = await import('../src/worker/housekeeping.js');
const { IDENTITY_ADMIN } = await import('../src/worker/identity-admin.js');
const { MEDIA_STORAGE } = await import('../src/media/storage.js');
const { IMAGE_MODERATOR } = await import('../src/media/moderation.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { JobRunner, JobPoller } = await import('../src/worker/jobs-runtime.js');
const { Notifier, fanOutPartId } = await import('../src/worker/notifier.js');
const { NewerWorkerNeeded } = await import('../src/worker/newer-worker.js');
const { withMessage } = await import('../src/worker/message-context.js');
const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { VendorsWorker } = await import('../src/vendors/vendors-worker.js');
const { PaymentNotices } = await import('../src/payments/notices.js');
const { PAYMENT_NOTICES } = await import('../src/outbox/messages.js');
import type { ImageModerator, ImageToCheck } from '../src/media/moderation.js';
import type { Envelope, OutboxMessages, OutboxMessageType } from '../src/outbox/messages.js';

const DAY = 86_400_000;
type Auth = Record<string, string>;
type Person = { auth: Auth; username: string; id: string; sub: string; email: string };

/** Records what the worker asks of Cognito. Local usernames are the sub. */
class RecordingIdentityAdmin {
  deleted: string[] = [];
  async subOf(username: string) {
    return username;
  }
  async deleteUser(username: string) {
    this.deleted.push(username);
  }
}

/** The media bucket in memory. */
class FakeBucket {
  uploads = new Map<string, Uint8Array>();
  published = new Map<string, Uint8Array>();
  async readUpload(id: string) {
    const bytes = this.uploads.get(id);
    return bytes ? { bytes } : null;
  }
  async putPublic(id: string, _mime: string, bytes: Uint8Array) {
    this.published.set(id, bytes);
  }
  async discardUpload(id: string) {
    this.uploads.delete(id);
  }
  async deletePublic(id: string) {
    this.published.delete(id);
  }
  /** Recap photos (ADR 0050) live under the private prefix. */
  private = new Map<string, Uint8Array>();
  async putPrivate(id: string, _mime: string, bytes: Uint8Array) {
    this.private.set(id, bytes);
  }
  async deletePrivate(id: string) {
    this.private.delete(id);
  }
  async presignRead(id: string) {
    return `https://media.test/recaps/${id}.jpg?X-Amz-Signature=test`;
  }
}

/** Remembers the pushes the notifier asked for, instead of calling Expo. */
class RecordingPush {
  sent: { userId: string; message: { title: string; body: string; path: string } }[] = [];
  /** A user id in here throws on its next push. */
  failOnce = new Set<string>();
  async send(userId: string, message: { title: string; body: string; path: string }) {
    if (this.failOnce.delete(userId)) throw new Error('push service unavailable');
    this.sent.push({ userId, message });
  }
}

/** Remembers the emails sent; an address in `failOnce` throws on its next send. */
class RecordingEmail {
  sent: { to: string; subject: string; text: string; attachments: number }[] = [];
  failOnce = new Set<string>();
  async send(email: {
    to: string;
    subject: string;
    text?: string;
    html?: string;
    attachments?: unknown[];
  }) {
    if (this.failOnce.delete(email.to)) throw new Error('email service unavailable');
    this.sent.push({
      to: email.to,
      subject: email.subject,
      text: `${email.text ?? ''}\n${email.html ?? ''}`,
      attachments: email.attachments?.length ?? 0,
    });
  }
  to(address: string) {
    return this.sent.filter((e) => e.to === address);
  }
}

/** Approves everything and remembers the bytes it was shown, in order. */
class RecordingModerator implements ImageModerator {
  checked: Uint8Array[] = [];
  async check(image: ImageToCheck) {
    this.checked.push(image.bytes);
    return { approved: true, labels: [] };
  }
}

describe('Worker correctness (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule;
  let prisma: InstanceType<typeof PrismaService>;
  let dispatcher: InstanceType<typeof Dispatcher>;
  let venueId: string;
  let tagId: string;
  const identity = new RecordingIdentityAdmin();
  const bucket = new FakeBucket();
  const moderator = new RecordingModerator();
  const pushes = new RecordingPush();
  const emails = new RecordingEmail();
  const server = () => app.getHttpServer();

  async function relay() {
    const r = worker.get(OutboxRelay);
    for (let i = 0; i < 20 && (await r.relayBatch()) > 0; i++);
  }

  let signIns = 0;
  async function person(name: string): Promise<Person> {
    signIns += 1;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', `198.18.${Math.floor(signIns / 250)}.${signIns % 250}`)
      .send({ email: `${randomUUID()}@example.com` })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1990-03-03' })
      .expect(200);
    const username = `w${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username })
      .expect(200);
    const me = await request(server()).get('/v1/me').set(auth);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: me.body.id } });
    return { auth, username, id: user.id, sub: user.cognitoSub, email: user.email };
  }

  async function event(host: Auth, overrides: Record<string, unknown> = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host)
      .send({
        title: `Worker check ${randomUUID().slice(0, 8)}`,
        description: 'Coffee and a walk along the Bow.',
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
    return body as { id: string; slug: string };
  }

  function envelope<T extends OutboxMessageType>(
    type: T,
    payload: OutboxMessages[T],
    id = uuidv7(),
  ): Envelope<T> {
    return {
      id,
      type,
      aggregateType: 'test',
      aggregateId: randomUUID(),
      payload,
      createdAt: new Date().toISOString(),
    };
  }

  const notices = (userId: string, kind: string) =>
    prisma.notification.count({ where: { userId, kind } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(IDENTITY_ADMIN)
      .useValue(identity)
      .overrideProvider(MEDIA_STORAGE)
      .useValue(bucket)
      .overrideProvider(IMAGE_MODERATOR)
      .useValue(moderator)
      .overrideProvider(PUSH_SENDER)
      .useValue(pushes)
      .overrideProvider(EMAIL_SENDER)
      .useValue(emails)
      .compile();
    await worker.init();
    prisma = app.get(PrismaService);
    dispatcher = worker.get(Dispatcher);
    const tag = await prisma.tag.findFirstOrThrow({ where: { slug: 'board-games' } });
    tagId = tag.id;
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Worker Test Hall', '4 Test Rd NE', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.06, 51.05), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  // WRK-3: atomic claim ------------------------------------------------------------

  it('WRK-3: the same message delivered twice at once is handled once', async () => {
    const p = await person('Warned Once');
    const e = envelope('notifications.warning', { userId: p.id });
    const results = await Promise.allSettled([dispatcher.dispatch(e), dispatcher.dispatch(e)]);
    expect(await notices(p.id, 'warning')).toBe(1);
    // The loser either saw it done or was told to come back later.
    for (const r of results) {
      if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(MessageInProgress);
    }
    // A later redelivery is skipped quietly.
    await dispatcher.dispatch(e);
    expect(await notices(p.id, 'warning')).toBe(1);
  });

  it('WRK-3: a claim left by a worker that died is taken over; a fresh one is not', async () => {
    const p = await person('Claim Check');
    const stale = envelope('notifications.warning', { userId: p.id });
    await prisma.processedMessage.create({
      data: {
        id: stale.id,
        type: stale.type,
        done: false,
        processedAt: new Date(Date.now() - 20 * 60_000),
      },
    });
    await dispatcher.dispatch(stale);
    expect(await notices(p.id, 'warning')).toBe(1);
    const row = await prisma.processedMessage.findUniqueOrThrow({ where: { id: stale.id } });
    expect(row.done).toBe(true);

    const busy = envelope('notifications.warning', { userId: p.id });
    await prisma.processedMessage.create({ data: { id: busy.id, type: busy.type, done: false } });
    await expect(dispatcher.dispatch(busy)).rejects.toBeInstanceOf(MessageInProgress);
  });

  it('WRK-3: handling a message again after a failure tells nobody twice', async () => {
    const host = await person('Cancelling Host');
    const a = await person('Guest A');
    const b = await person('Guest B');
    const ev = await event(host.auth);
    for (const g of [a, b]) {
      await request(server())
        .post(`/v1/events/${ev.id}/participation`)
        .set(g.auth)
        .send({})
        .expect(200);
    }
    await relay();
    const cancelled = envelope('notifications.event_cancelled', { eventId: ev.id });
    await prisma.event.update({ where: { id: ev.id }, data: { status: 'cancelled_by_host' } });
    await dispatcher.dispatch(cancelled);
    // As if the first run failed after telling both guests and released its claim.
    await prisma.processedMessage.delete({ where: { id: cancelled.id } });
    await dispatcher.dispatch(cancelled);
    expect(await notices(a.id, 'event_cancelled')).toBe(1);
    expect(await notices(b.id, 'event_cancelled')).toBe(1);
  });

  async function join(ev: { id: string }, who: Person) {
    await request(server())
      .post(`/v1/events/${ev.id}/participation`)
      .set(who.auth)
      .send({})
      .expect(200);
  }

  const pushesTo = (userId: string) => pushes.sent.filter((s) => s.userId === userId).length;

  /**
   * A spot with a payment on it, which a block leaves in place, and a block
   * row written directly: the block endpoint ends free spots, and this is
   * about what the worker sends to someone whose spot survived it.
   */
  async function paidSpotAcrossBlock(
    ev: { id: string },
    guest: Person,
    host: Person,
    hostBlocks: boolean,
  ) {
    await join(ev, guest);
    await prisma.participation.update({
      where: { eventId_userId: { eventId: ev.id, userId: guest.id } },
      data: { paymentState: 'held' },
    });
    await relay();
    await prisma.block.create({
      data: hostBlocks
        ? { blockerId: host.id, blockedId: guest.id }
        : { blockerId: guest.id, blockedId: host.id },
    });
  }

  it('B001: a guest the host blocked is sent nothing about the event, nor its place', async () => {
    const host = await person('Blocking Host');
    const guest = await person('Blocked Guest');
    const other = await person('Other Guest');
    const ev = await event(host.auth);
    await join(ev, other);
    await paidSpotAcrossBlock(ev, guest, host, true);
    const before = { pushes: pushesTo(guest.id), emails: emails.to(guest.email).length };

    await dispatcher.dispatch(
      envelope('notifications.event_changed', { eventId: ev.id, changed: ['venue'] }),
    );
    await dispatcher.dispatch(envelope('notifications.reminder', { eventId: ev.id, when: '24h' }));
    const invite = await prisma.eventInvite.create({
      data: { eventId: ev.id, fromUserId: other.id, toUserId: guest.id },
    });
    await dispatcher.dispatch(envelope('notifications.invited', { inviteId: invite.id }));

    for (const kind of ['event_changed', 'reminder', 'invited']) {
      expect(await notices(guest.id, kind)).toBe(0);
    }
    expect(pushesTo(guest.id)).toBe(before.pushes);
    expect(emails.to(guest.email)).toHaveLength(before.emails);
    // Everyone else still hears, with the place.
    expect(await notices(other.id, 'reminder')).toBe(1);
    expect(emails.to(other.email).at(-1)!.text).toContain('4 Test Rd NE');
  });

  it.each([
    ['the host blocked', true],
    ['who blocked the host', false],
  ])(
    'B001: a paid guest %s still hears of a cancellation, without the place or a link',
    async (_name, hostBlocks) => {
      const host = await person('Cancelling Host');
      const guest = await person('Paid Guest');
      const ev = await event(host.auth);
      await paidSpotAcrossBlock(ev, guest, host, hostBlocks);
      const before = { pushes: pushesTo(guest.id), emails: emails.to(guest.email).length };

      await prisma.event.update({ where: { id: ev.id }, data: { status: 'cancelled_by_host' } });
      await dispatcher.dispatch(envelope('notifications.event_cancelled', { eventId: ev.id }));

      const rows = await prisma.notification.findMany({
        where: { userId: guest.id, kind: 'event_cancelled' },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.payload).not.toHaveProperty('eventSlug');
      const pushed = pushes.sent.filter((s) => s.userId === guest.id).slice(before.pushes);
      expect(pushed).toHaveLength(1);
      expect(pushed[0]!.message.path).not.toContain(ev.slug);
      const mail = emails.to(guest.email).slice(before.emails);
      expect(mail).toHaveLength(1);
      expect(mail[0]!.text).not.toContain('4 Test Rd NE');
      expect(mail[0]!.text).not.toContain('Worker Test Hall');
      expect(mail[0]!.text).not.toContain(`/e/${ev.slug}`);
      expect(mail[0]!.attachments).toBe(0);

      // Changes and reminders across the block stay silent.
      await prisma.event.update({ where: { id: ev.id }, data: { status: 'open' } });
      await dispatcher.dispatch(
        envelope('notifications.event_changed', { eventId: ev.id, changed: ['time'] }),
      );
      await dispatcher.dispatch(envelope('notifications.reminder', { eventId: ev.id, when: '2h' }));
      expect(await notices(guest.id, 'event_changed')).toBe(0);
      expect(await notices(guest.id, 'reminder')).toBe(0);
      expect(emails.to(guest.email).slice(before.emails)).toHaveLength(1);
    },
  );

  it('a reminder delivered after the event started sends nothing', async () => {
    const host = await person('Late Host');
    const guest = await person('Late Guest');
    const ev = await event(host.auth);
    await join(ev, guest);
    await relay();
    await prisma.event.update({
      where: { id: ev.id },
      data: { startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3600_000) },
    });
    await dispatcher.dispatch(envelope('notifications.reminder', { eventId: ev.id, when: '2h' }));
    expect(await notices(guest.id, 'reminder')).toBe(0);
  });

  it('B066: inviting a friend who has a block with the host makes no invite and counts it skipped', async () => {
    const hana = await person('Hana Host');
    const ben = await person('Ben Friend');
    const cleo = await person('Cleo Guest');
    const ev = await event(hana.auth);
    await join(ev, cleo);
    for (const [a, b] of [
      [cleo, ben],
      [ben, cleo],
    ] as const) {
      await request(server())
        .post(`/v1/people/${b.username}/save`)
        .set(a.auth)
        .send({})
        .expect((r) => expect(r.status).toBeLessThan(300));
    }
    await prisma.block.create({ data: { blockerId: hana.id, blockedId: ben.id } });
    const { body } = await request(server())
      .post(`/v1/events/${ev.id}/invites`)
      .set(cleo.auth)
      .send({ usernames: [ben.username] })
      .expect((r) => expect(r.status).toBeLessThan(300));
    expect(body).toMatchObject({ sent: 0, skipped: 1 });
    expect(await prisma.eventInvite.count({ where: { eventId: ev.id, toUserId: ben.id } })).toBe(0);
  });

  async function inviteLinkInvite(status: 'sent' | 'dismissed' = 'sent') {
    const host = await person('Link Host');
    const guest = await person('Link Guest');
    const ev = await event(host.auth, { visibility: 'invite_link' });
    const invite = await prisma.eventInvite.create({
      data: { eventId: ev.id, fromUserId: host.id, toUserId: guest.id, status },
    });
    return { host, guest, ev, invite };
  }

  it('an invite to an invite-link event arrives once, by inbox, push and email', async () => {
    const { guest, invite } = await inviteLinkInvite();
    const before = { pushes: pushesTo(guest.id), emails: emails.to(guest.email).length };
    const msg = envelope('notifications.invited', { inviteId: invite.id });
    await dispatcher.dispatch(msg);
    // Handled again, as after a failure that released the claim: nothing repeats.
    await prisma.processedMessage.delete({ where: { id: msg.id } });
    await dispatcher.dispatch(msg);
    expect(await notices(guest.id, 'invited')).toBe(1);
    expect(pushesTo(guest.id) - before.pushes).toBe(1);
    expect(emails.to(guest.email).length - before.emails).toBe(1);
  });

  it('a dismissed invite to an invite-link event sends nothing', async () => {
    const { guest, invite } = await inviteLinkInvite('dismissed');
    await dispatcher.dispatch(envelope('notifications.invited', { inviteId: invite.id }));
    expect(await notices(guest.id, 'invited')).toBe(0);
    expect(pushesTo(guest.id)).toBe(0);
    expect(emails.to(guest.email)).toHaveLength(0);
  });

  it('an invite whose sender was suspended since sends nothing', async () => {
    const { host, guest, invite } = await inviteLinkInvite();
    await prisma.user.update({ where: { id: host.id }, data: { status: 'suspended' } });
    await dispatcher.dispatch(envelope('notifications.invited', { inviteId: invite.id }));
    expect(await notices(guest.id, 'invited')).toBe(0);
    expect(pushesTo(guest.id)).toBe(0);
    expect(emails.to(guest.email)).toHaveLength(0);
  });

  it('B066: an invite from a mutual friend to the event of someone who blocked you sends nothing', async () => {
    const hana = await person('Hana');
    const ben = await person('Ben');
    const cleo = await person('Cleo');
    const ev = await event(hana.auth);
    await join(ev, cleo);
    await relay();
    await request(server())
      .post(`/v1/people/${ben.username}/block`)
      .set(hana.auth)
      .expect((r) => expect(r.status).toBeLessThan(300));
    const invite = await prisma.eventInvite.create({
      data: { eventId: ev.id, fromUserId: cleo.id, toUserId: ben.id },
    });
    await dispatcher.dispatch(envelope('notifications.invited', { inviteId: invite.id }));
    expect(await notices(ben.id, 'invited')).toBe(0);
    expect(pushesTo(ben.id)).toBe(0);
    expect(emails.to(ben.email)).toHaveLength(0);
  });

  it('B031: a reminder job queues its notice with the job, so a failed send is retried', async () => {
    const host = await person('Reminder Host');
    const ev = await event(host.auth);
    const job = await prisma.scheduledJob.findFirstOrThrow({
      where: { eventId: ev.id, kind: 'reminder_24h' },
    });
    expect(await worker.get(JobRunner).run(job.id, job.runAt)).toBe('done');
    const queued = await prisma.outboxMessage.findMany({
      where: { messageType: 'notifications.reminder', aggregateId: ev.id },
    });
    expect(queued.map((m) => m.payload)).toEqual([{ eventId: ev.id, when: '24h' }]);
  });

  it('G010: a save from a profile, with no shared event, does not say they met', async () => {
    const sam = await person('Sam Saver');
    const alex = await person('Alex Saved');
    await request(server())
      .post(`/v1/people/${alex.username}/save`)
      .set(sam.auth)
      .send({})
      .expect((r) => expect(r.status).toBeLessThan(300));
    await relay();
    const mail = emails.to(alex.email).at(-1);
    expect(mail?.text).toContain('Sam Saver');
    expect(mail?.text).not.toMatch(/meeting you|met you/i);
  });

  it('G004: a paid event’s reminder waits for a go/no-go due at the same time, then goes once decided', async () => {
    const host = await person('Go No-Go Host');
    const ev = await event(host.auth);
    const job = await prisma.scheduledJob.findFirstOrThrow({
      where: { eventId: ev.id, kind: 'reminder_24h' },
    });
    // A paid event whose host picked 24 hours for go/no-go: due with the reminder.
    await prisma.event.update({
      where: { id: ev.id },
      data: { allInPriceCents: 2500, goNoGoAt: job.runAt },
    });
    const runner = worker.get(JobRunner);
    const queued = () =>
      prisma.outboxMessage.count({
        where: { messageType: 'notifications.reminder', aggregateId: ev.id },
      });

    // Undecided, and later still undecided: it waits, with no attempt counted.
    expect(await runner.run(job.id, job.runAt)).toBe('skipped');
    const waiting = await prisma.scheduledJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(waiting.status).toBe('scheduled');
    expect(waiting.attempts).toBe(job.attempts);
    expect(waiting.runAt.getTime()).toBeGreaterThan(job.runAt.getTime());
    const late = new Date(job.runAt.getTime() + 30 * 60_000);
    expect(await runner.run(job.id, late)).toBe('skipped');
    expect(await queued()).toBe(0);

    // Decided: the reminder goes.
    await prisma.event.update({ where: { id: ev.id }, data: { status: 'confirmed' } });
    const again = await prisma.scheduledJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(await runner.run(job.id, again.runAt)).toBe('done');
    expect(await queued()).toBe(1);
  });

  it('G004: a day-before reminder that waited until close to the start is dropped', async () => {
    const host = await person('Late Decision Host');
    const ev = await event(host.auth);
    const job = await prisma.scheduledJob.findFirstOrThrow({
      where: { eventId: ev.id, kind: 'reminder_24h' },
    });
    const { startsAt } = await prisma.event.update({
      where: { id: ev.id },
      data: { allInPriceCents: 2500, goNoGoAt: job.runAt },
    });
    const runner = worker.get(JobRunner);
    expect(await runner.run(job.id, job.runAt)).toBe('skipped');
    // The decision came an hour before the start (a provider outage).
    await prisma.event.update({ where: { id: ev.id }, data: { status: 'confirmed' } });
    const at = new Date(startsAt.getTime() - 3600_000);
    await prisma.scheduledJob.update({ where: { id: job.id }, data: { runAt: at } });
    expect(await runner.run(job.id, at)).toBe('done');
    expect(
      await prisma.outboxMessage.count({
        where: { messageType: 'notifications.reminder', aggregateId: ev.id },
      }),
    ).toBe(0);
  });

  it('B080: one failed email reaches everyone else, and the retry sends only what is missing', async () => {
    const host = await person('Fan-out Host');
    const guests = [await person('First'), await person('Second'), await person('Third')];
    const ev = await event(host.auth);
    for (const g of guests) await join(ev, g);
    await relay();
    const before = guests.map((g) => pushesTo(g.id));
    const sentBefore = guests.map((g) => emails.to(g.email).length);
    emails.failOnce.add(guests[1]!.email);

    const reminder = envelope('notifications.reminder', { eventId: ev.id, when: '2h' });
    await expect(dispatcher.dispatch(reminder)).rejects.toThrow('email service unavailable');
    // The person after the failure was reached anyway.
    const sentAfterFirst = guests.map((g) => emails.to(g.email).length);
    expect(sentAfterFirst).toEqual([sentBefore[0]! + 1, sentBefore[1], sentBefore[2]! + 1]);

    await dispatcher.dispatch(reminder);
    for (const [i, g] of guests.entries()) {
      expect(await notices(g.id, 'reminder')).toBe(1);
      expect(pushesTo(g.id) - before[i]!).toBe(1);
    }
    const sentAfterRetry = guests.map((g) => emails.to(g.email).length);
    expect(sentAfterRetry).toEqual([sentAfterFirst[0], sentAfterFirst[1]! + 1, sentAfterFirst[2]]);
  });

  it('B134: a retry after the email failed sends it, and the other friend is still told', async () => {
    const saver = await person('Saver');
    const saved = await person('Saved');
    emails.failOnce.add(saved.email);
    const msg = envelope('notifications.person_saved', {
      saverId: saver.id,
      savedId: saved.id,
      friends: true,
    });
    await expect(dispatcher.dispatch(msg)).rejects.toThrow('email service unavailable');
    expect(await notices(saver.id, 'new_friend')).toBe(1);

    await dispatcher.dispatch(msg);
    expect(await notices(saved.id, 'new_friend')).toBe(1);
    expect(await notices(saver.id, 'new_friend')).toBe(1);
    expect(emails.to(saved.email)).toHaveLength(1);
  });

  it('WRK-3: an approval that was since cancelled sends nothing', async () => {
    const host = await person('Approving Host');
    const guest = await person('Changed Mind');
    const ev = await event(host.auth, { visibility: 'approval' });
    await request(server())
      .post(`/v1/events/${ev.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    const p = await prisma.participation.findFirstOrThrow({
      where: { eventId: ev.id, userId: guest.id },
    });
    await prisma.participation.update({ where: { id: p.id }, data: { status: 'cancelled' } });
    await dispatcher.dispatch(
      envelope('notifications.participation_decided', { participationId: p.id, approved: true }),
    );
    expect(await notices(guest.id, 'request_approved')).toBe(0);
  });

  // WRK-11: vanished rows ------------------------------------------------------------

  it('WRK-11: a message about a row that is gone is a no-op, not a retry', async () => {
    await expect(
      dispatcher.dispatch(
        envelope('notifications.participation_joined', { participationId: uuidv7() }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      dispatcher.dispatch(
        envelope('notifications.event_changed', { eventId: uuidv7(), changed: [] }),
      ),
    ).resolves.toBeUndefined();
  });

  // WRK-7: identity deletion checks the database ------------------------------------

  it('WRK-7: a message cannot delete the sign-in of a live account', async () => {
    const victim = await person('Still Here');
    identity.deleted = [];
    // Names the live account itself.
    await dispatcher.dispatch(
      envelope('identity.user_deleted', { userId: victim.id, cognitoUsername: victim.sub }),
    );
    // Pairs a genuinely deleted account with the victim's username.
    const leaver = await person('Really Leaving');
    await request(server())
      .post('/v1/me/delete-account')
      .set(leaver.auth)
      .send({ confirm: true })
      .expect(204);
    await dispatcher.dispatch(
      envelope('identity.user_deleted', { userId: leaver.id, cognitoUsername: victim.sub }),
    );
    await dispatcher.dispatch(
      envelope('identity.user_rejected_underage', {
        userId: uuidv7(),
        cognitoUsername: victim.sub,
      }),
    );
    expect(identity.deleted).toEqual([]);

    // The real deletion message still goes through (other queued rows may too).
    await relay();
    expect(identity.deleted).toContain(leaver.sub);
    expect(identity.deleted).not.toContain(victim.sub);
  });

  it('WRK-7: an under-18 sign-up is removed from the identity provider', async () => {
    identity.deleted = [];
    signIns += 1;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', `198.19.0.${signIns % 250}`)
      .send({ email: `${randomUUID()}@example.com` })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    const me = await request(server()).get('/v1/me').set(auth).expect(200);
    const sub = (await prisma.user.findUniqueOrThrow({ where: { id: me.body.id } })).cognitoSub;
    const young = new Date(Date.now() - 15 * 365 * DAY).toISOString().slice(0, 10);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: young })
      .expect(200);
    await relay();
    expect(identity.deleted).toContain(sub);
  });

  // WRK-14: failed outbox rows -------------------------------------------------------

  it('WRK-14: outbox rows that gave up are purged after 30 days', async () => {
    const make = (daysAgo: number) =>
      prisma.outboxMessage.create({
        data: {
          messageType: 'notifications.warning',
          aggregateType: 'user',
          aggregateId: randomUUID(),
          payload: { userId: randomUUID() },
          attempts: MAX_ATTEMPTS,
          createdAt: new Date(Date.now() - daysAgo * DAY),
        },
      });
    const old = await make(31);
    const recent = await make(2);
    await worker.get(Housekeeping).run();
    expect(await prisma.outboxMessage.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.outboxMessage.findUnique({ where: { id: recent.id } })).not.toBeNull();
    await prisma.outboxMessage.delete({ where: { id: recent.id } });
  });

  // WRK-8: media pipeline ------------------------------------------------------------

  /** A JPEG's structure with an EXIF block that has a location in it. */
  function jpegWithExif() {
    const seg = (marker: number, body: string) => {
      const b = [...Buffer.from(body, 'latin1')];
      return [0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 0xff, ...b];
    };
    return new Uint8Array([
      0xff,
      0xd8,
      ...seg(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0'),
      ...seg(0xe1, 'Exif\0\0GPSLatitude 51.0447'),
      ...seg(0xda, '\x01\x01\0\0\x3f\0'),
      0x12,
      0x34,
      0xff,
      0xd9,
    ]);
  }

  async function pendingMedia(
    ownerId: string,
    mime: 'image/jpeg' | 'image/png',
    bytes: Uint8Array,
  ) {
    const id = uuidv7();
    await prisma.media.create({
      data: {
        id,
        ownerId,
        purpose: 'avatar',
        mime,
        byteSize: bytes.length,
        s3Key: `uploads/${id}`,
        moderationStatus: 'pending',
      },
    });
    bucket.uploads.set(id, bytes);
    return id;
  }

  it('WRK-8: a photo is published without its EXIF, as the exact bytes that were checked', async () => {
    const owner = await person('Photo Owner');
    const id = await pendingMedia(owner.id, 'image/jpeg', jpegWithExif());
    moderator.checked = [];
    await dispatcher.dispatch(envelope('platform.media_moderate', { mediaId: id }));
    const media = await prisma.media.findUniqueOrThrow({ where: { id } });
    expect(media.moderationStatus).toBe('approved');
    const published = bucket.published.get(id)!;
    expect(Buffer.from(published).toString('latin1')).not.toContain('GPSLatitude');
    expect(published[0]).toBe(0xff);
    expect(moderator.checked).toEqual([published]);
    expect(bucket.uploads.has(id)).toBe(false);
  });

  it('WRK-8: a file that is not what it claims to be is rejected and never published', async () => {
    const owner = await person('Wrong Type');
    const fake = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    const id = await pendingMedia(owner.id, 'image/jpeg', fake);
    moderator.checked = [];
    await dispatcher.dispatch(envelope('platform.media_moderate', { mediaId: id }));
    expect((await prisma.media.findUniqueOrThrow({ where: { id } })).moderationStatus).toBe(
      'rejected',
    );
    expect(bucket.published.has(id)).toBe(false);
    expect(moderator.checked).toEqual([]);
  });

  // MOB-7: lock screen text --------------------------------------------------------------

  const PUSH_KINDS = [
    'join_request',
    'request_approved',
    'request_declined',
    'joined',
    'event_cancelled',
    'event_changed',
    'reminder',
    'invited',
    'community_event',
    'after_event',
  ] as const;

  /** Runs one push kind for an event and returns what the recipient was sent. */
  async function pushFor(kind: (typeof PUSH_KINDS)[number], sensitive: boolean) {
    const notifier = worker.get(Notifier);
    const hostName = `Hostess${randomUUID().slice(0, 6)}`;
    const guestName = `Guestling${randomUUID().slice(0, 6)}`;
    const host = await person(hostName);
    const guest = await person(guestName);
    const title = `Lantern Night ${randomUUID().slice(0, 6)}`;
    const approval = ['join_request', 'request_approved', 'request_declined'].includes(kind);
    const ev = await event(host.auth, { title, visibility: approval ? 'approval' : 'open' });
    if (sensitive) {
      const tag = await prisma.tag.findFirstOrThrow({ where: { isSensitive: true } });
      await prisma.eventTag.create({ data: { eventId: ev.id, tagId: tag.id } });
    }
    const join = async () => {
      await request(server())
        .post(`/v1/events/${ev.id}/participation`)
        .set(guest.auth)
        .send({})
        .expect(200);
      return prisma.participation.findFirstOrThrow({
        where: { eventId: ev.id, userId: guest.id },
      });
    };
    let to = guest.id;
    switch (kind) {
      case 'join_request': {
        const p = await join();
        to = host.id;
        await notifier.participationRequested(p.id);
        break;
      }
      case 'request_approved': {
        const p = await join();
        await prisma.participation.update({ where: { id: p.id }, data: { status: 'going' } });
        await notifier.participationDecided(p.id, true);
        break;
      }
      case 'request_declined': {
        const p = await join();
        await prisma.participation.update({ where: { id: p.id }, data: { status: 'declined' } });
        await notifier.participationDecided(p.id, false);
        break;
      }
      case 'joined':
        await notifier.participationJoined((await join()).id);
        break;
      case 'event_cancelled':
        await join();
        await prisma.event.update({ where: { id: ev.id }, data: { status: 'cancelled_by_host' } });
        await notifier.eventCancelled(ev.id);
        break;
      case 'event_changed':
        await join();
        await notifier.eventChanged(ev.id);
        break;
      case 'reminder':
        await join();
        await notifier.reminder(ev.id, '24h');
        break;
      case 'invited': {
        const invite = await prisma.eventInvite.create({
          data: { eventId: ev.id, fromUserId: host.id, toUserId: guest.id },
        });
        await notifier.invited(invite.id);
        break;
      }
      case 'community_event': {
        const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
        const slug = `lanterns-${randomUUID().slice(0, 8)}`;
        const community = await prisma.community.create({
          data: { slug, name: 'Lantern Club', cityId: city.id, createdById: host.id },
        });
        await prisma.communityMember.create({
          data: { communityId: community.id, userId: guest.id },
        });
        await prisma.event.update({ where: { id: ev.id }, data: { communityId: community.id } });
        await notifier.communityEvent(ev.id);
        break;
      }
      case 'after_event': {
        const p = await join();
        await prisma.participation.update({ where: { id: p.id }, data: { status: 'attended' } });
        await notifier.afterEvent(ev.id);
        break;
      }
    }
    const mine = pushes.sent.filter((s) => s.userId === to).map((s) => s.message);
    return { mine, path: `/e/${ev.slug}`, title, hostName, guestName, to, kindId: ev.id };
  }

  it.each(['cancelled_by_host', 'not_happening', 'removed', 'ended'] as const)(
    'E004: a late join, approval, change, request or invite notice is dropped for an event now %s',
    async (state) => {
      const notifier = worker.get(Notifier);
      const tag = () => randomUUID().slice(0, 6);
      const host = await person(`Hostess${tag()}`);
      const guest = await person(`Guestling${tag()}`);
      const asker = await person(`Asker${tag()}`);
      const invitee = await person(`Invitee${tag()}`);
      const ev = await event(host.auth, { visibility: 'approval' });
      const ask = async (who: { auth: Record<string, string>; id: string }) => {
        await request(server())
          .post(`/v1/events/${ev.id}/participation`)
          .set(who.auth)
          .send({})
          .expect(200);
        return prisma.participation.findFirstOrThrow({
          where: { eventId: ev.id, userId: who.id },
        });
      };
      const going = await ask(guest);
      await prisma.participation.update({ where: { id: going.id }, data: { status: 'going' } });
      const asked = await ask(asker);
      const invite = await prisma.eventInvite.create({
        data: { eventId: ev.id, fromUserId: host.id, toUserId: invitee.id },
      });
      const past = Date.now() - 3 * 3600_000;
      await prisma.event.update({
        where: { id: ev.id },
        data:
          state === 'removed'
            ? { removedAt: new Date() }
            : state === 'ended'
              ? { startsAt: new Date(past), endsAt: new Date(past + 2 * 3600_000) }
              : { status: state, cancelledAt: new Date() },
      });
      const people = [host, guest, invitee];
      const before = people.map((p) => [pushesTo(p.id), emails.to(p.email).length]);
      // The messages queued before the change, handled after it (a retry, a slow relay).
      await notifier.participationJoined(going.id);
      await notifier.participationDecided(going.id, true);
      await notifier.eventChanged(ev.id);
      await notifier.participationRequested(asked.id);
      await notifier.invited(invite.id);
      expect(people.map((p) => [pushesTo(p.id), emails.to(p.email).length])).toEqual(before);
      expect(
        await prisma.notification.count({
          where: {
            userId: { in: people.map((p) => p.id) },
            payload: { path: ['eventId'], equals: ev.id },
          },
        }),
      ).toBe(0);
    },
  );

  it.each(PUSH_KINDS)(
    'MOB-7: a %s push about an event with a sensitive tag has generic text and the event path',
    async (kind) => {
      const r = await pushFor(kind, true);
      expect(r.mine).toHaveLength(1);
      const [m] = r.mine;
      expect(m!.path).toBe(r.path);
      expect(m!.title).toBe('Outpost');
      const text = `${m!.title} ${m!.body}`;
      for (const secret of [r.title, r.hostName, r.guestName]) expect(text).not.toContain(secret);
      // The inbox row keeps its detail.
      const inboxKind = kind === 'joined' ? null : kind;
      if (inboxKind) {
        const row = await prisma.notification.findFirstOrThrow({
          where: { userId: r.to, kind: inboxKind },
          orderBy: { createdAt: 'desc' },
        });
        expect(JSON.stringify(row.payload)).toContain(r.title);
      }
    },
  );

  it.each(PUSH_KINDS)(
    'MOB-7: a %s push about an event without a sensitive tag keeps its full text',
    async (kind) => {
      const r = await pushFor(kind, false);
      expect(r.mine).toHaveLength(1);
      const [m] = r.mine;
      expect(m!.path).toBe(r.path);
      expect(m!.title).not.toBe('Outpost');
      expect(m!.body).not.toBe('You have an update about an event.');
    },
  );

  /** Runs one paid-event notice and returns what its recipient was sent as a push. */
  async function paymentPushFor(notice: (typeof PAYMENT_NOTICES)[number], sensitive: boolean) {
    const hostName = `Hostess${randomUUID().slice(0, 6)}`;
    const guestName = `Guestling${randomUUID().slice(0, 6)}`;
    const host = await person(hostName);
    const guest = await person(guestName);
    const title = `Lantern Night ${randomUUID().slice(0, 6)}`;
    const ev = await event(host.auth, { title });
    if (sensitive) {
      const tag = await prisma.tag.findFirstOrThrow({ where: { isSensitive: true } });
      await prisma.eventTag.create({ data: { eventId: ev.id, tagId: tag.id } });
    }
    await request(server())
      .post(`/v1/events/${ev.id}/participation`)
      .set(guest.auth)
      .send({})
      .expect(200);
    const p = await prisma.participation.findFirstOrThrow({
      where: { eventId: ev.id, userId: guest.id },
    });
    await worker.get(PaymentNotices).send(p.id, notice);
    const toHost = notice === 'capture_failed_host' || notice === 'capture_failed_host_after';
    const to = toHost ? host.id : guest.id;
    const mine = pushes.sent.filter((s) => s.userId === to).map((s) => s.message);
    return {
      mine,
      path: toHost ? `/e/${ev.slug}/manage` : `/e/${ev.slug}`,
      title,
      hostName,
      guestName,
    };
  }

  it.each(PAYMENT_NOTICES)(
    'MOB-7: a paid-event %s push about an event with a sensitive tag has generic text and the event path',
    async (notice) => {
      const r = await paymentPushFor(notice, true);
      expect(r.mine).toHaveLength(1);
      const [m] = r.mine;
      expect(m!.path).toBe(r.path);
      expect(m!.title).toBe('Outpost');
      const text = `${m!.title} ${m!.body}`;
      for (const secret of [r.title, r.hostName, r.guestName]) expect(text).not.toContain(secret);
    },
  );

  it.each(PAYMENT_NOTICES)(
    'MOB-7: a paid-event %s push about an event without a sensitive tag keeps its full text',
    async (notice) => {
      const r = await paymentPushFor(notice, false);
      expect(r.mine).toHaveLength(1);
      const [m] = r.mine;
      expect(m!.path).toBe(r.path);
      expect(m!.title).not.toBe('Outpost');
    },
  );

  it('WRK-8: WebP is no longer accepted for upload', async () => {
    const p = await person('WebP Uploader');
    await request(server())
      .post('/v1/media')
      .set(p.auth)
      .send({ purpose: 'avatar', contentType: 'image/webp', byteSize: 1000 })
      .expect(400);
  });

  it('WRK-8: a photo stuck in moderation for a day is rejected', async () => {
    const owner = await person('Stuck Photo');
    const id = await pendingMedia(owner.id, 'image/jpeg', jpegWithExif());
    await prisma.$executeRaw`UPDATE media SET updated_at = now() - interval '2 days' WHERE id = ${id}::uuid`;
    await worker.get(Housekeeping).run();
    expect((await prisma.media.findUniqueOrThrow({ where: { id } })).moderationStatus).toBe(
      'rejected',
    );
  });

  // F005: during a rolling deploy an older worker is handed a job of a kind a
  // newer build added. It must leave the job for a newer worker, not mark it done.
  it.each(['pay_added_later', 'vendor_added_later', 'added_later'])(
    'F005: a %s job is left scheduled for a newer worker',
    async (kind) => {
      // Long overdue, so the catch-up pass below can be pointed at it alone.
      const runAt = new Date('2001-02-03T04:05:06Z');
      const job = await prisma.scheduledJob.create({
        data: { kind, scheduleName: `${kind}-${randomUUID()}`, runAt },
      });
      await expect(worker.get(JobRunner).run(job.id)).rejects.toBeInstanceOf(NewerWorkerNeeded);
      const stillScheduled = async () =>
        (await prisma.scheduledJob.findUniqueOrThrow({ where: { id: job.id } })).status;
      expect(await stillScheduled()).toBe('scheduled');
      expect(await prisma.outboxMessage.count({ where: { aggregateId: job.id } })).toBe(0);
      expect(await worker.get(JobPoller).pollOnce(new Date(runAt.getTime() + 1000))).toBe(0);
      expect(await stillScheduled()).toBe('scheduled');
      await prisma.scheduledJob.delete({ where: { id: job.id } });
    },
  );

  it('F005: a payment or venue job handed on by a newer worker is left for one', async () => {
    const runAt = new Date(Date.now() - 1000);
    const pay = await prisma.scheduledJob.create({
      data: { kind: 'pay_added_later', scheduleName: `p-${randomUUID()}`, runAt, status: 'done' },
    });
    const venue = await prisma.scheduledJob.create({
      data: {
        kind: 'vendor_added_later',
        scheduleName: `v-${randomUUID()}`,
        runAt,
        status: 'done',
      },
    });
    await expect(worker.get(PaymentsWorker).jobDue(pay.id)).rejects.toBeInstanceOf(
      NewerWorkerNeeded,
    );
    await expect(worker.get(VendorsWorker).jobDue(venue.id)).rejects.toBeInstanceOf(
      NewerWorkerNeeded,
    );
    await prisma.scheduledJob.deleteMany({ where: { id: { in: [pay.id, venue.id] } } });
  });

  // F006: a large community's fan-out goes a page per message, so other notices
  // take turns with it. Each member hears once, even when a part runs again.
  async function bigClub() {
    const host = await person('Big Club Host');
    const members: Person[] = [];
    for (let i = 0; i < 5; i++) members.push(await person(`Big Club Member ${i}`));
    // In the order the pages take them.
    members.sort((a, b) => (a.id < b.id ? -1 : 1));
    const ev = await event(host.auth);
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    const community = await prisma.community.create({
      data: {
        slug: `ramsay-walkers-${randomUUID().slice(0, 8)}`,
        name: 'Ramsay Walkers',
        cityId: city.id,
        createdById: host.id,
      },
    });
    await prisma.communityMember.createMany({
      data: [host, ...members].map((m) => ({ communityId: community.id, userId: m.id })),
    });
    await prisma.event.update({ where: { id: ev.id }, data: { communityId: community.id } });
    const told = async () => {
      let n = 0;
      for (const m of members) n += await notices(m.id, 'community_event');
      return n;
    };
    const parts = () =>
      prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.community_event_part', aggregateId: ev.id },
        orderBy: { createdAt: 'asc' },
      });
    const first = envelope('notifications.community_event', { eventId: ev.id });
    /** Handles every part queued, each delivered twice; returns how many there were. */
    const runParts = async () => {
      const handled = new Set<string>();
      let expectedId = fanOutPartId(first.id, first.id);
      for (let i = 0; i < 10; i++) {
        const next = (await parts()).find((p) => !handled.has(p.id));
        if (!next) break;
        handled.add(next.id);
        const payload = next.payload as OutboxMessages['notifications.community_event_part'];
        // Keyed on where the part before it starts.
        expect(next.id).toBe(expectedId);
        expectedId = fanOutPartId(first.id, payload.after);
        const e = envelope('notifications.community_event_part', payload, next.id);
        await dispatcher.dispatch(e);
        // The same part delivered twice is handled once.
        await dispatcher.dispatch(e);
      }
      return handled.size;
    };
    return { host, members, community, ev, told, parts, first, runParts };
  }

  it('F006: a community event reaches its members a page per message, each once', async () => {
    const { host, members, ev, told, parts, first, runParts } = await bigClub();
    const notifier = worker.get(Notifier);
    notifier.communityEventPage = 2;
    try {
      await dispatcher.dispatch(first);
      expect(await told()).toBe(2);
      expect(await parts()).toHaveLength(1);
      // The first message handled again (a crash before it was marked done):
      // nobody hears twice, and there is still one next part.
      await withMessage(first.id, () => notifier.communityEvent(ev.id));
      expect(await told()).toBe(2);
      expect(await parts()).toHaveLength(1);
      // Five members, two a page: three messages, two of them parts.
      expect(await runParts()).toBe(2);
      for (const m of members) expect(await notices(m.id, 'community_event')).toBe(1);
      expect(await notices(host.id, 'community_event')).toBe(0);
    } finally {
      notifier.communityEventPage = 200;
    }
  });

  // F006 review: a page retried after a failed send, with a member gone from the
  // community in between, must not start a second chain of parts or skip anyone.
  it('F006: a page retried after someone left keeps one chain of parts', async () => {
    const { members, community, told, parts, first, runParts } = await bigClub();
    const notifier = worker.get(Notifier);
    notifier.communityEventPage = 2;
    const [a, b] = members as [Person, Person];
    const pushesTo = (p: Person) => pushes.sent.filter((s) => s.userId === p.id).length;
    try {
      pushes.failOnce.add(b.id);
      await expect(dispatcher.dispatch(first)).rejects.toThrow('push service unavailable');
      expect(await parts()).toHaveLength(1);
      await prisma.communityMember.delete({
        where: { communityId_userId: { communityId: community.id, userId: a.id } },
      });
      // The queue retries the message: the page ends where it did, at b.
      await dispatcher.dispatch(first);
      expect(await parts()).toHaveLength(1);
      expect(pushesTo(b)).toBe(1);
      expect(await runParts()).toBe(2);
      expect(await parts()).toHaveLength(2);
      // a heard before leaving; nobody twice, nobody skipped.
      expect(await told()).toBe(5);
      for (const m of members) expect(await notices(m.id, 'community_event')).toBe(1);
      for (const m of members) expect(pushesTo(m)).toBe(1);
    } finally {
      notifier.communityEventPage = 200;
      pushes.failOnce.clear();
    }
  });

  it('F006: a new recap photo reaches the people who were there a page per message, each once', async () => {
    const host = await person('Recap Host');
    const guests: Person[] = [];
    for (let i = 0; i < 4; i++) guests.push(await person(`Recap Guest ${i}`));
    const ev = await event(host.auth);
    await prisma.participation.createMany({
      data: guests.map((g) => ({ eventId: ev.id, userId: g.id, status: 'attended' as const })),
    });
    const ends = Date.now() - 60_000;
    await prisma.event.update({
      where: { id: ev.id },
      data: {
        status: 'completed',
        startsAt: new Date(ends - 2 * 3600_000),
        endsAt: new Date(ends),
      },
    });
    const uploader = guests[0]!;
    const mediaId = uuidv7();
    await prisma.media.create({
      data: {
        id: mediaId,
        ownerId: uploader.id,
        purpose: 'recap',
        mime: 'image/jpeg',
        byteSize: 1000,
        s3Key: `uploads/${mediaId}`,
        moderationStatus: 'approved',
      },
    });
    const recap = await prisma.recap.create({
      data: { eventId: ev.id, uploaderId: uploader.id, mediaId },
    });
    // The host and three guests hear about it; the uploader doesn't.
    const hears = [host, ...guests.slice(1)];
    const told = async () => {
      let n = 0;
      for (const p of hears) n += await notices(p.id, 'recap_photos');
      return n;
    };
    const parts = () =>
      prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.recap_posted_part', aggregateId: recap.id },
      });
    const first = envelope('notifications.recap_posted', { recapId: recap.id });
    const notifier = worker.get(Notifier);
    notifier.recapPostedPage = 3;
    try {
      await dispatcher.dispatch(first);
      expect(await told()).toBe(3);
      // Handled again before it was marked done: the same one next part.
      await withMessage(first.id, () => notifier.recapPosted(recap.id));
      expect(await told()).toBe(3);
      const [next, ...more] = await parts();
      expect(more).toEqual([]);
      const payload = next!.payload as OutboxMessages['notifications.recap_posted_part'];
      expect(payload).toMatchObject({ recapId: recap.id, origin: first.id });
      const e = envelope('notifications.recap_posted_part', payload, next!.id);
      await dispatcher.dispatch(e);
      await dispatcher.dispatch(e);
      for (const p of hears) expect(await notices(p.id, 'recap_photos')).toBe(1);
      expect(await notices(uploader.id, 'recap_photos')).toBe(0);
      expect(await parts()).toHaveLength(1);
    } finally {
      notifier.recapPostedPage = 200;
    }
  });
});
