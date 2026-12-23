// Venue booking requests, PR1 (ADR 0049): the host asks, the worker emails the
// venue a signed link, the venue answers without an account, and the booking
// follows the event. The worker's email sender is replaced by a recorder, so every
// assertion about what a venue was told reads the emails themselves.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { v7 as uuidv7 } from 'uuid';
import { vi } from 'vitest';
import { wallTimeIn } from '@outpost/validation';
import type { Email } from '../src/notifications/email.js';
import type { PushSender } from '../src/notifications/push.js';
import type { Person } from './support/payments-harness.js';

// Every log line the API and the worker write in this file, at info and as JSON,
// so the last test can check that no token or venue address reached them. Set
// before the harness loads the app modules, which read the level at import time.
process.env.LOG_LEVEL = 'info';
process.env.NODE_ENV = 'production';
const logLines: string[] = [];
const isLogLine = (fd: unknown, data: unknown) =>
  fd === 1 &&
  (typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8', 0, 12) : '')
    .trimStart()
    .startsWith('{"level"');
const byteLength = (data: string | Buffer) =>
  typeof data === 'string' ? Buffer.byteLength(data) : data.length;
type WriteSync = (fd: number, data: string | Buffer, ...rest: unknown[]) => number;
type Write = (fd: number, data: string | Buffer, ...rest: unknown[]) => void;
const realWriteSync = fs.writeSync as unknown as WriteSync;
const realWrite = fs.write as unknown as Write;
(fs as unknown as { writeSync: WriteSync }).writeSync = (fd, data, ...rest) => {
  if (!isLogLine(fd, data)) return realWriteSync(fd, data, ...rest);
  logLines.push(String(data));
  return byteLength(data);
};
(fs as unknown as { write: Write }).write = (fd, data, ...rest) => {
  if (!isLogLine(fd, data)) return realWrite(fd, data, ...rest);
  logLines.push(String(data));
  const done = rest.at(-1) as (err: null, n: number) => void;
  process.nextTick(() => done(null, byteLength(data)));
};

const { DAY, PaymentsHarness } = await import('./support/payments-harness.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { ENV } = await import('../src/config/env.js');
const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { VendorBookings } = await import('../src/vendors/vendor-bookings.js');
const { VendorsWorker } = await import('../src/vendors/vendors-worker.js');
const { VendorSweeper } = await import('../src/vendors/vendor-sweeper.js');
const { withMessage } = await import('../src/worker/message-context.js');
const { emailHash } = await import('../src/identity/email-hash.js');

type Sent = { to: string; subject: string; text: string; html: string };
const TOKEN = /\/venue\/answer\/([A-Za-z0-9_-]{43})/;
const TOKENS = /\/venue\/answer\/([A-Za-z0-9_-]{43})/g;
const GUEST = 'Gwendolyn Okafor';

describe('venue booking requests (e2e)', () => {
  const h = new PaymentsHarness();
  const sent: Sent[] = [];
  /** Every venue address used here, for the last test. */
  const contacts: string[] = [];
  /** Sends to these addresses fail, the way SES rejects a message. */
  const failFor = new Set<string>();
  /** Sends to these addresses fail this many more times, then work. */
  const failTimes = new Map<string, number>();
  /** Runs once while the next email to that address is being sent. */
  const duringSend = new Map<string, () => Promise<void>>();
  let staff: Person;
  let cityId: string;

  beforeAll(async () => {
    await h.start();
    const emails = h.worker.get(EMAIL_SENDER);
    emails.send = async (e: Email) => {
      if (failFor.has(e.to)) throw new Error(`Message rejected: ${e.to}`);
      const left = failTimes.get(e.to) ?? 0;
      if (left > 0) {
        failTimes.set(e.to, left - 1);
        throw new Error(`Message rejected: ${e.to}`);
      }
      const during = duringSend.get(e.to);
      if (during) {
        duringSend.delete(e.to);
        await during();
      }
      sent.push(e as unknown as Sent);
    };
    staff = await h.person('Staff');
    await h.prisma.userRole.createMany({
      data: [
        { userId: staff.id, role: 'admin' },
        { userId: staff.id, role: 'moderator' },
      ],
    });
    cityId = (await h.prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } })).id;
  });
  afterAll(() => h.stop());

  const { api } = h;
  const relay = () => h.relay();
  const emailOf = async (p: Person) =>
    (await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } })).email;
  const to = (address: string) => sent.filter((e) => e.to === address);
  const tokenIn = (e: Sent | undefined) => {
    const m = e && TOKEN.exec(e.text);
    if (!m) throw new Error(`No venue link in ${e?.subject}`);
    return m[1]!;
  };

  /** A public venue with a staff-checked contact. Each test gets its own, so no limit carries over. */
  async function place(name = "Vern's Hall", contact = `vern-${randomUUID()}@venue.example`) {
    const venueId = uuidv7();
    contacts.push(contact);
    await h.prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, ${name}, '1101 5 St SW', ${cityId}::uuid,
              ST_SetSRID(ST_MakePoint(-114.0719, 51.0418), 4326)::geography, ${`test:${venueId}`})`;
    const { body } = await api()
      .post('/v1/admin/vendors')
      .set(staff.auth)
      .send({
        name,
        venueIds: [venueId],
        contactEmail: contact,
        checkMethod: 'phone_callback',
        checkNote: 'Called the number on their website and asked for the bookings address.',
      })
      .expect(201);
    return { venueId, vendorId: body.id as string, contact };
  }

  async function freeEvent(host: Person, venueId: string, overrides: Record<string, unknown> = {}) {
    const { body: draft } = await api()
      .post('/v1/events')
      .set(host.auth)
      .send({
        title: 'Board games and chili',
        description: 'Bring a game or learn a new one.',
        venueId,
        startsAt: new Date(Date.now() + 3 * DAY).toISOString(),
        durationMinutes: 150,
        minSpots: 4,
        maxSpots: 12,
        visibility: 'open',
        locationReveal: 'public',
        tagIds: [h.tagIds['board-games'] ?? h.tagIds.soccer],
        repeat: 'none',
        ...overrides,
      })
      .expect(201);
    const { body } = await api().post(`/v1/events/${draft.id}/publish`).set(host.auth).expect(200);
    return body as { id: string; slug: string; seriesId: string | null };
  }

  const ask = (host: Person, eventId: string, body: Record<string, unknown> = {}) =>
    api()
      .post(`/v1/events/${eventId}/venue-booking`)
      .set(host.auth)
      .send({ shareEmail: false, ...body });
  const link = (path: 'view' | 'answer' | 'withdraw' | 'flag', body: Record<string, unknown>) =>
    api().post(`/v1/venue-links/${path}`).send(body);
  const bookingOf = (eventId: string) =>
    h.prisma.vendorBooking.findFirstOrThrow({ where: { eventId }, orderBy: { createdAt: 'desc' } });

  /** Asks and delivers; returns the token from the request email. */
  async function asked(host: Person, eventId: string, contact: string, body = {}) {
    await ask(host, eventId, body).expect(201);
    const before = to(contact).length;
    await relay();
    const mails = to(contact);
    expect(mails.length).toBe(before + 1);
    return tokenIn(mails.at(-1));
  }

  /** A re-ask waits 10 minutes; move it and its job into the past, then run the job. */
  async function sendReask(bookingId: string) {
    const past = new Date(Date.now() - 60_000);
    await h.prisma.vendorBooking.update({ where: { id: bookingId }, data: { askAt: past } });
    await h.prisma.scheduledJob.update({
      where: { scheduleName: `vendor_send_request-${bookingId}` },
      data: { runAt: past },
    });
    await h.runJob('vendor_send_request', bookingId);
  }

  /** The rename wait (15 minutes) is over: runs the job if one is waiting. */
  async function renameDue(bookingId: string) {
    const scheduleName = `vendor_rename-${bookingId}`;
    const job = await h.prisma.scheduledJob.findUnique({ where: { scheduleName } });
    if (job?.status !== 'scheduled') return;
    await h.prisma.scheduledJob.update({
      where: { scheduleName },
      data: { runAt: new Date(Date.now() - 60_000) },
    });
    await h.runJob('vendor_rename', bookingId);
    await relay();
  }

  it('asks; opening the link changes nothing; yes confirms; nothing leaks a guest or the host address', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const hostEmail = await emailOf(host);
    const guest = await h.person(GUEST);
    const e = await freeEvent(host, v.venueId);
    await h.join(guest, e.id).expect(200);

    const preview = await api()
      .post(`/v1/events/${e.id}/venue-booking/preview`)
      .set(host.auth)
      .send({ note: 'We can bring our own games.', shareEmail: false })
      .expect(200);
    expect(preview.body.subject).toMatch(/^Can you host 5 to 13 people on /);
    expect(await h.prisma.vendorBooking.count({ where: { eventId: e.id } })).toBe(0);

    const created = await ask(host, e.id, { note: 'We can bring our own games.' }).expect(201);
    expect(created.body).toMatchObject({ status: 'requested', partyMin: 5, partyMax: 13 });
    await relay();
    const [request] = to(v.contact);
    expect(request!.subject).toMatch(/^Can you host 5 to 13 people on /);
    const token = tokenIn(request);

    const responses: unknown[] = [];
    const before = await bookingOf(e.id);
    const view = await link('view', { token }).expect(200);
    responses.push(view.body);
    expect(view.body).toMatchObject({ state: 'open', venueName: "Vern's Hall" });
    expect(view.body.request).toMatchObject({ hostEmail: null, peopleSoFar: 2, partyMax: 13 });
    expect(await bookingOf(e.id)).toEqual(before);

    const yes = await link('answer', { token, answer: 'yes' }).expect(200);
    responses.push(yes.body);
    expect(yes.body.state).toBe('accepted');
    const b = await bookingOf(e.id);
    expect(b).toMatchObject({ status: 'confirmed', answeredVia: 'link' });
    // The same answer again is harmless; the opposite one is refused.
    responses.push((await link('answer', { token, answer: 'yes' }).expect(200)).body);
    const no = await link('answer', { token, answer: 'no' }).expect(409);
    expect(no.body.code).toBe('already_answered');

    await relay();
    const receipts = to(v.contact).slice(1);
    expect(receipts.map((m) => m.subject)).toEqual([expect.stringMatching(/^You said yes for /)]);
    expect(to(hostEmail).some((m) => m.text.includes("Vern's Hall said yes"))).toBe(true);
    const detail = await api().get(`/v1/events/by-slug/${e.slug}`).set(guest.auth).expect(200);
    expect(detail.body.venueConfirmed).toBe(true);

    // No venue email and no link response names a guest or holds the host's address.
    for (const blob of [...to(v.contact), ...responses].map((x) => JSON.stringify(x))) {
      expect(blob).not.toContain('Gwendolyn');
      expect(blob.toLowerCase()).not.toContain(hostEmail.toLowerCase());
    }
    // Only the hash of a token is stored.
    const stored = await h.prisma.vendorBookingLink.findMany({ where: { bookingId: b.id } });
    expect(stored.every((l) => l.tokenHash !== token && l.tokenHash.length === 64)).toBe(true);
    const outbox = await h.prisma.outboxMessage.findMany({
      where: { aggregateId: b.id },
      select: { payload: true },
    });
    expect(JSON.stringify(outbox)).not.toContain(token);
  });

  it('shares the host address only when the host chose to', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact, { shareEmail: true });
    expect(to(v.contact).at(-1)!.text).toContain(await emailOf(host));
    expect((await link('view', { token }).expect(200)).body.request.hostEmail).toBe(
      await emailOf(host),
    );
  });

  it('no declines and tells the host; the venue can withdraw a yes and the event stays up', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const hostEmail = await emailOf(host);
    const declined = await freeEvent(host, v.venueId);
    const t1 = await asked(host, declined.id, v.contact);
    await link('answer', { token: t1, answer: 'no', reason: 'fully_booked' }).expect(200);
    expect(await bookingOf(declined.id)).toMatchObject({
      status: 'declined',
      declineReason: 'fully_booked',
    });
    expect((await link('answer', { token: t1, answer: 'yes' }).expect(409)).body.code).toBe(
      'already_answered',
    );
    await relay();
    expect(to(v.contact).at(-1)!.subject).toMatch(/^You said no for /);
    expect(to(hostEmail).some((m) => m.text.includes("Vern's Hall can't host"))).toBe(true);

    const kept = await freeEvent(host, v.venueId);
    const t2 = await asked(host, kept.id, v.contact);
    await link('answer', { token: t2, answer: 'yes' }).expect(200);
    await relay();
    const receipt = to(v.contact).at(-1)!;
    expect(receipt.subject).toMatch(/^You said yes for /);
    const withdrawToken = tokenIn(receipt);
    // An answer link can't withdraw, and a withdraw link can't answer.
    await link('withdraw', { token: t2 }).expect(404);
    await link('answer', { token: withdrawToken, answer: 'no' }).expect(404);
    const w = await link('withdraw', { token: withdrawToken, note: 'Pipe burst.' }).expect(200);
    expect(w.body.state).toBe('withdrawn');
    expect(await bookingOf(kept.id)).toMatchObject({ status: 'cancelled_by_venue' });
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: kept.id } })).status).toBe(
      'open',
    );
    await relay();
    expect(to(v.contact).at(-1)!.subject).toMatch(/^You've withdrawn for /);
    expect(to(hostEmail).some((m) => m.text.includes('can no longer host'))).toBe(true);
  });

  it('the host withdraws: the venue is told without the title, and the link is closed', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await api().delete(`/v1/events/${e.id}/venue-booking`).set(host.auth).expect(204);
    await api().delete(`/v1/events/${e.id}/venue-booking`).set(host.auth).expect(404);
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'host_withdrew',
    });
    await relay();
    const notice = to(v.contact).at(-1)!;
    expect(notice.subject).toMatch(/^Cancelled: the group on /);
    expect(notice.text).not.toContain('Board games');
    expect((await link('view', { token }).expect(200)).body).toMatchObject({
      state: 'closed',
      request: null,
    });
    expect((await link('answer', { token, answer: 'yes' }).expect(409)).body.code).toBe(
      'request_closed',
    );
  });

  it('refuses an altered, expired or superseded link', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);

    const altered = (token[0] === 'A' ? 'B' : 'A') + token.slice(1);
    expect((await link('view', { token: altered }).expect(404)).body.code).toBe('link_not_valid');
    const garbage = await link('view', { token: 'not-a-token' });
    expect([400, 404]).toContain(garbage.status);

    // Superseded: a time change asks again as revision 2.
    const later = new Date(Date.now() + 4 * DAY).toISOString();
    await api().patch(`/v1/events/${e.id}`).set(host.auth).send({ startsAt: later }).expect(200);
    const b = await bookingOf(e.id);
    expect(b).toMatchObject({ status: 'requested', revision: 2, sentAt: null });
    expect((await link('view', { token }).expect(200)).body).toMatchObject({
      state: 'changed',
      request: null,
    });
    expect((await link('answer', { token, answer: 'yes' }).expect(409)).body.code).toBe(
      'request_changed',
    );
    await sendReask(b.id);
    const fresh = to(v.contact).at(-1)!;
    expect(fresh.subject).toMatch(/^Changed: can you host /);
    const t2 = tokenIn(fresh);

    // Expired: past its deadline the link shows that and refuses an answer.
    const past = new Date(Date.now() - 60_000);
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { respondBy: past } });
    await h.prisma.vendorBookingLink.updateMany({
      where: { bookingId: b.id, revision: 2 },
      data: { expiresAt: past },
    });
    expect((await link('view', { token: t2 }).expect(200)).body.state).toBe('expired');
    expect((await link('answer', { token: t2, answer: 'yes' }).expect(409)).body.code).toBe(
      'answer_too_late',
    );
    // The expiry job ends it and tells the host.
    await h.prisma.scheduledJob.update({
      where: { scheduleName: `vendor_request_expire-${b.id}` },
      data: { runAt: past },
    });
    await h.runJob('vendor_request_expire', b.id);
    expect(await bookingOf(e.id)).toMatchObject({ status: 'expired', endedReason: 'no_answer' });
    expect(to(await emailOf(host)).some((m) => m.text.includes("didn't answer in time"))).toBe(
      true,
    );
  });

  it('two answers at once: one wins, and one receipt goes out', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    const [a, b] = await Promise.all([
      link('answer', { token, answer: 'yes' }),
      link('answer', { token, answer: 'no' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const final = await bookingOf(e.id);
    expect(['confirmed', 'declined']).toContain(final.status);
    await relay();
    expect(to(v.contact).filter((m) => m.subject.startsWith('You said')).length).toBe(1);
  });

  it('the host cancelling while the venue answers leaves no active booking', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    const [cancel, answer] = await Promise.all([
      api().post(`/v1/events/${e.id}/cancel`).set(host.auth).send({}),
      link('answer', { token, answer: 'yes' }),
    ]);
    expect(cancel.status).toBe(200);
    expect([200, 409]).toContain(answer.status);
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'host_cancelled',
    });
  });

  it('edits after a yes: rename, smaller and bigger group, new date, new venue contact', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const t1 = await asked(host, e.id, v.contact);
    await link('answer', { token: t1, answer: 'yes' }).expect(200);
    await relay();
    const patch = (body: Record<string, unknown>) =>
      api().patch(`/v1/events/${e.id}`).set(host.auth).send(body).expect(200);

    await patch({ title: 'Board games and chili night' });
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'confirmed',
      eventTitle: 'Board games and chili night',
    });
    await relay();
    await renameDue((await bookingOf(e.id)).id);
    expect(to(v.contact).at(-1)!.subject).toMatch(/^New name for the event on /);

    await patch({ maxSpots: 10 });
    expect(await bookingOf(e.id)).toMatchObject({ status: 'confirmed', revision: 1, partyMax: 13 });

    // A bigger group asks again; a date change inside the 10 minutes joins it.
    await patch({ maxSpots: 16 });
    await patch({ startsAt: new Date(Date.now() + 4 * DAY).toISOString() });
    const b = await bookingOf(e.id);
    expect(b).toMatchObject({ status: 'requested', revision: 2, partyMax: 17, answeredAt: null });
    expect(b.askAt.getTime()).toBeGreaterThan(Date.now() + 5 * 60_000);
    const count = to(v.contact).length;
    await sendReask(b.id);
    expect(to(v.contact).length).toBe(count + 1);
    const t2 = tokenIn(to(v.contact).at(-1));
    expect((await link('view', { token: t1 }).expect(200)).body.state).toBe('changed');

    // Staff change the contact: a new revision to the new address only.
    const moved = `bookings-${randomUUID()}@venue.example`;
    contacts.push(moved);
    const optOutsBefore = await h.prisma.vendorEmailOptOut.count();
    await api()
      .patch(`/v1/admin/vendors/${v.vendorId}`)
      .set(staff.auth)
      .send({
        contactEmail: moved,
        checkMethod: 'in_person',
        checkNote: 'Asked at the front desk.',
      })
      .expect(200);
    const b3 = await bookingOf(e.id);
    expect(b3).toMatchObject({ status: 'requested', revision: 3 });
    // The old address is told its link stopped working, not that the host changed something.
    expect((await link('view', { token: t2 }).expect(200)).body).toMatchObject({
      state: 'moved',
      request: null,
    });
    await sendReask(b3.id);
    expect(to(moved).length).toBe(1);
    expect(to(moved)[0]!.subject).toMatch(/^Changed: can you host /);
    // A flag from an email sent to the old address changes nothing at the new one;
    // "stop emails" opts out exactly the old address.
    await link('flag', { token: t2, kind: 'stop_emails' }).expect(200);
    await link('flag', { token: t2, kind: 'not_us' }).expect(200);
    expect(await bookingOf(e.id)).toMatchObject({ status: 'requested', revision: 3 });
    expect(await h.prisma.vendorEmailOptOut.count()).toBe(optOutsBefore + 1);
    const optedOut = (hash: string) =>
      h.prisma.vendorEmailOptOut.count({ where: { emailHash: hash } });
    expect(await optedOut(emailHash(v.contact))).toBe(1);
    expect(await optedOut(emailHash(moved))).toBe(0);
    expect((await h.prisma.vendor.findUniqueOrThrow({ where: { id: v.vendorId } })).status).toBe(
      'active',
    );
    const audit = await h.prisma.auditLogEntry.findMany({ where: { subjectId: v.vendorId } });
    expect(audit.map((a) => a.action)).toContain('vendor.contact_changed');
    expect(JSON.stringify(audit)).not.toContain(moved);
  });

  it('paid: yes holds; go confirms with the live count; no-go cancels', async () => {
    const v = await place();
    const goes = await h.host('Priya');
    const event = await h.paidEvent(goes, 4 * DAY, { venueId: v.venueId, minSpots: 1 });
    const token = await asked(goes, event.id, v.contact);
    const { body: shown } = await link('view', { token }).expect(200);
    expect(shown.request.paid).toBe(true);
    // The page can say when the event decides; a free event has no such time.
    const fresh = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    expect(shown.request.goNoGoAt).toBe(fresh.goNoGoAt!.toISOString());
    await link('answer', { token, answer: 'yes' }).expect(200);
    expect(await bookingOf(event.id)).toMatchObject({ status: 'held' });
    const p = await h.player(GUEST);
    await h.join(p, event.id).expect(200);
    const payments = await h.worker.resolve(PaymentsWorker);
    expect(await payments.goNoGo(event.id)).toBe('confirmed');
    expect(await bookingOf(event.id)).toMatchObject({ status: 'confirmed' });
    await relay();
    const go = to(v.contact).at(-1)!;
    expect(go.subject).toMatch(/^It's happening: /);
    expect(go.text).toContain('2 people are in so far');
    expect(go.text).not.toContain('Gwendolyn');

    const w = await place('The Ship and Anchor');
    const stays = await h.host('Raj');
    const quiet = await h.paidEvent(stays, 4 * DAY, { venueId: w.venueId, minSpots: 3 });
    const t2 = await asked(stays, quiet.id, w.contact);
    await link('answer', { token: t2, answer: 'yes' }).expect(200);
    expect(await payments.goNoGo(quiet.id)).toBe('not_happening');
    expect(await bookingOf(quiet.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'not_happening',
    });
    await relay();
    const cancelled = to(w.contact).at(-1)!;
    expect(cancelled.subject).toMatch(/^Cancelled: the group on /);
    expect(cancelled.text).not.toContain('futsal');
  });

  it('a no-go decided after the start ends the held booking quietly', async () => {
    const v = await place('The Ship and Anchor');
    const host = await h.host('Raj');
    const event = await h.paidEvent(host, 4 * DAY, { venueId: v.venueId, minSpots: 3 });
    const token = await asked(host, event.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    const startsAt = new Date(Date.now() - 3600_000);
    const endsAt = new Date(Date.now() + 3600_000);
    await h.prisma.event.update({ where: { id: event.id }, data: { startsAt, endsAt } });
    const b = await bookingOf(event.id);
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { startsAt, endsAt } });
    const before = to(v.contact).length;
    const payments = await h.worker.resolve(PaymentsWorker);
    expect(await payments.goNoGo(event.id)).toBe('not_happening');
    expect(await bookingOf(event.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'not_happening',
    });
    await relay();
    expect(to(v.contact).length).toBe(before);
  });

  it('staff removing one date of a series ends the request on every date and clears titles', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const first = await freeEvent(host, v.venueId, { repeat: 'weekly' });
    await relay();
    const dates = await h.prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
      take: 2,
    });
    expect(dates.length).toBe(2);
    for (const d of dates) await asked(host, d.id, v.contact, { note: 'Back room please.' });

    const reporter = await h.person('Reporter');
    const { body: report } = await api()
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: dates[1]!.id, reason: 'spam' })
      .expect(201);
    await api()
      .post(`/v1/admin/reports/${report.id}/actions`)
      .set(staff.auth)
      .send({ action: 'remove_content', reason: 'Spam series.' })
      .expect(200);
    for (const d of dates) {
      expect(await bookingOf(d.id)).toMatchObject({
        status: 'cancelled',
        endedReason: 'removed_by_staff',
        eventTitle: '',
        hostNote: null,
      });
    }
    await relay();
    const notices = to(v.contact).filter((m) => m.subject.startsWith('Cancelled:'));
    expect(notices.length).toBe(2);
    expect(notices.every((m) => !m.text.includes('Board games'))).toBe(true);
  });

  it('a series edit while the venue answers on its dates: both finish, nothing is lost', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const first = await freeEvent(host, v.venueId, { repeat: 'weekly' });
    await relay();
    const dates = await h.prisma.event.findMany({
      where: { seriesId: first.seriesId!, startsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
      take: 2,
    });
    expect(dates.length).toBe(2);
    const tokens: string[] = [];
    for (const d of dates) tokens.push(await asked(host, d.id, v.contact));

    // The series edit locks every date, then the bookings; each answer locks its
    // date, then its booking. Run them together a few times.
    const titles = ['Board games at the hall', 'Board games and chili night'];
    for (const [i, title] of titles.entries()) {
      const calls = [
        api().patch(`/v1/series/${first.seriesId}`).set(host.auth).send({ title }),
        ...(i === 0
          ? tokens.map((token) => link('answer', { token, answer: 'yes' }))
          : tokens.map((token) => link('view', { token }))),
      ];
      const results = await Promise.all(calls);
      expect(results.map((r) => r.status)).toEqual(results.map(() => 200));
    }
    for (const d of dates) {
      expect(await bookingOf(d.id)).toMatchObject({
        status: 'confirmed',
        eventTitle: 'Board games and chili night',
      });
    }
    await relay();
  });

  it('C013: a series time change a date keeps its old time for asks its venue nothing about time', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const first = await freeEvent(host, v.venueId, { repeat: 'weekly' });
    await relay();
    const dates = await h.prisma.event.findMany({
      where: { seriesId: first.seriesId!, startsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
      take: 2,
    });
    const tokens: string[] = [];
    for (const d of dates) tokens.push(await asked(host, d.id, v.contact));
    for (const token of tokens) await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    // The first date starts in about 20 minutes, its booking agreed for that time. From
    // 23:40 to 23:50 both times move to before midnight, so they stay on one local day.
    const tz = dates[0]!.timezone;
    let soon = new Date(Math.floor((Date.now() + 20 * 60_000) / 60_000) * 60_000);
    let back = 10;
    const w = wallTimeIn(soon, tz);
    if (w.hour * 60 + w.minute < back) {
      soon = new Date(soon.getTime() - 10 * 60_000);
      back = 5;
    }
    const length = dates[0]!.endsAt.getTime() - dates[0]!.startsAt.getTime();
    const times = { startsAt: soon, endsAt: new Date(soon.getTime() + length) };
    await h.prisma.event.update({ where: { id: dates[0]!.id }, data: times });
    await h.prisma.vendorBooking.updateMany({ where: { eventId: dates[0]!.id }, data: times });
    const kept = await bookingOf(dates[0]!.id);
    const moved = await bookingOf(dates[1]!.id);
    const target = wallTimeIn(new Date(soon.getTime() - back * 60_000), tz);
    const startTime = `${String(target.hour).padStart(2, '0')}:${String(target.minute).padStart(2, '0')}`;

    const { body } = await api()
      .patch(`/v1/series/${first.seriesId}`)
      .set(host.auth)
      .send({ startTime })
      .expect(200);
    expect(body.startTimeKept).toEqual([dates[0]!.id]);
    // The date that kept its time: its venue booking stands as agreed.
    expect(await bookingOf(dates[0]!.id)).toMatchObject({
      status: kept.status,
      revision: kept.revision,
      startsAt: soon,
    });
    // A date that moved is asked again about its new time.
    const after = await bookingOf(dates[1]!.id);
    expect(after.startsAt).not.toEqual(moved.startsAt);
  });

  it('removing a series later leaves a date that already happened as booked', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const first = await freeEvent(host, v.venueId, { repeat: 'weekly' });
    await relay();
    const [past, next] = await h.prisma.event.findMany({
      where: { seriesId: first.seriesId! },
      orderBy: { startsAt: 'asc' },
      take: 2,
    });
    for (const d of [past!, next!]) {
      const token = await asked(host, d.id, v.contact, { note: 'Back room please.' });
      await link('answer', { token, answer: 'yes' }).expect(200);
      await relay();
    }
    // The first date happened.
    await h.prisma.event.update({
      where: { id: past!.id },
      data: {
        status: 'completed',
        startsAt: new Date(Date.now() - 3 * DAY),
        endsAt: new Date(Date.now() - 3 * DAY + 2 * 3600_000),
      },
    });
    const before = to(v.contact).length;

    const reporter = await h.person('Reporter');
    const { body: report } = await api()
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: next!.id, reason: 'spam' })
      .expect(201);
    await api()
      .post(`/v1/admin/reports/${report.id}/actions`)
      .set(staff.auth)
      .send({ action: 'remove_content', reason: 'Spam series.' })
      .expect(200);
    expect(await bookingOf(past!.id)).toMatchObject({
      status: 'confirmed',
      endedReason: null,
      eventTitle: '',
      hostNote: null,
    });
    expect(await bookingOf(next!.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'removed_by_staff',
    });
    await relay();
    // Only the date still to come is called off.
    expect(
      to(v.contact)
        .slice(before)
        .map((m) => m.subject),
    ).toEqual([expect.stringMatching(/^Cancelled: the group on /)]);

    // A host notice about a removed event names no title (ADR 0056).
    const hostEmail = await emailOf(host);
    const hostBefore = to(hostEmail).length;
    const vendors = await h.worker.resolve(VendorsWorker);
    const removedId = (await bookingOf(next!.id)).id;
    await withMessage(randomUUID(), () => vendors.hostNotice(removedId, 'closed_by_staff'));
    const notice = to(hostEmail).slice(hostBefore);
    expect(notice.length).toBe(1);
    expect(notice[0]!.subject + notice[0]!.text).not.toContain('Board games');
    // And no link to the manage page, which shows nothing for a removed event.
    expect(notice[0]!.text).not.toContain('/manage');
    expect(notice[0]!.html).not.toContain('/manage');
  });

  it('a suspended host and a deleted account end their requests', async () => {
    const v = await place();
    const suspended = await h.person('Priya');
    const e1 = await freeEvent(suspended, v.venueId);
    const cohost = await h.person('Lena');
    await h.prisma.eventCohost.create({ data: { eventId: e1.id, userId: cohost.id } });
    await asked(suspended, e1.id, v.contact, { note: 'Back room please.' });
    await api()
      .post(`/v1/admin/users/${suspended.id}/suspend`)
      .set(staff.auth)
      .send({ reason: 'Spam events.' })
      .expect(200);
    expect(await bookingOf(e1.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'host_suspended',
      eventTitle: '',
      hostNote: null,
    });
    // The co-host sees that it ended, not that staff suspended the host (F012).
    const manage = await api().get(`/v1/events/${e1.id}/manage`).set(cohost.auth).expect(200);
    expect(manage.body.venueBooking.latest).toMatchObject({
      status: 'cancelled',
      endedReason: null,
    });
    expect(JSON.stringify(manage.body)).not.toContain('suspended');
    await relay();

    const leaver = await h.person('Raj');
    const e2 = await freeEvent(leaver, v.venueId);
    await asked(leaver, e2.id, v.contact, { note: 'Back room please.' });
    await api().post('/v1/me/delete-account').set(leaver.auth).send({ confirm: true }).expect(204);
    expect(await bookingOf(e2.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'account_deleted',
      hostNote: null,
    });
    await relay();
    const notices = to(v.contact).filter((m) => m.subject.startsWith('Cancelled:'));
    expect(notices.length).toBe(2);
    expect(notices.every((m) => !m.text.includes('Board games'))).toBe(true);
  });

  it('"not us" pauses that vendor and closes its open requests; another vendor at the address is untouched', async () => {
    const contact = `hello-${randomUUID()}@venue.example`;
    const v = await place("Vern's Hall", contact);
    // A second vendor that staff gave the same address.
    const w = await place('Vern’s Hall Annex', contact.toUpperCase());
    const hosts = [await h.person('Priya'), await h.person('Raj'), await h.person('Mei')];
    const events = [
      await freeEvent(hosts[0]!, v.venueId),
      await freeEvent(hosts[1]!, v.venueId),
      await freeEvent(hosts[2]!, w.venueId),
    ];
    const tokens: string[] = [];
    for (let i = 0; i < 3; i++) {
      await ask(hosts[i]!, events[i]!.id).expect(201);
      await relay();
      tokens.push(tokenIn(sent.filter((m) => m.to.toLowerCase() === contact).at(-1)));
    }
    await link('flag', { token: tokens[0], kind: 'not_us' }).expect(200);
    for (const e of events.slice(0, 2)) {
      expect(await bookingOf(e.id)).toMatchObject({
        status: 'cancelled',
        endedReason: 'wrong_contact',
      });
    }
    expect(await bookingOf(events[2]!.id)).toMatchObject({ status: 'requested' });
    const vendorStatus = async (id: string) =>
      (await h.prisma.vendor.findUniqueOrThrow({ where: { id } })).status;
    expect(await vendorStatus(v.vendorId)).toBe('paused');
    expect(await vendorStatus(w.vendorId)).toBe('active');
    // Nothing is opted out: staff check the contact.
    expect(
      await h.prisma.vendorEmailOptOut.count({ where: { emailHash: emailHash(contact) } }),
    ).toBe(0);
    const before = sent.filter((m) => m.to.toLowerCase() === contact).length;
    await relay();
    expect(sent.filter((m) => m.to.toLowerCase() === contact).length).toBe(before);
    for (const p of hosts.slice(0, 2)) {
      expect(to(await emailOf(p)).some((m) => m.text.includes('was closed'))).toBe(true);
    }
    expect(to(await emailOf(hosts[2]!)).some((m) => m.text.includes('was closed'))).toBe(false);
    // The staff email.
    expect(
      await h.prisma.outboxMessage.count({
        where: {
          messageType: 'notifications.venue_flagged',
          aggregateId: (await bookingOf(events[0]!.id)).id,
        },
      }),
    ).toBe(1);
  });

  it('the link page shows a link-like title as "an event" and no details once the event is over', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId, { title: 'Confirm at verify-outpost.com' });
    const token = await asked(host, e.id, v.contact);
    expect(to(v.contact).at(-1)!.text).not.toContain('verify-outpost');
    const { body: open } = await link('view', { token }).expect(200);
    expect(open.request.title).not.toContain('verify-outpost');
    expect(open.request.goNoGoAt).toBeNull();
    expect(open.ended).toBeNull();
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    // The event is over.
    const b = await bookingOf(e.id);
    await h.prisma.vendorBooking.update({
      where: { id: b.id },
      data: {
        startsAt: new Date(Date.now() - 4 * 3600_000),
        endsAt: new Date(Date.now() - 3600_000),
      },
    });
    const { body: after } = await link('view', { token }).expect(200);
    expect(after.request).toBeNull();
  });

  it("the venue's page tells its no apart from its flag; the host sees both as a no", async () => {
    const v = await place();
    const host = await h.person('Priya');
    const [e1, e2] = [await freeEvent(host, v.venueId), await freeEvent(host, v.venueId)];
    const t1 = await asked(host, e1!.id, v.contact);
    const t2 = await asked(host, e2!.id, v.contact);
    await link('answer', { token: t1, answer: 'no' }).expect(200);
    await link('flag', { token: t2, kind: 'bad_request' }).expect(200);
    await relay();
    const { body: no } = await link('view', { token: t1 }).expect(200);
    const { body: flag } = await link('view', { token: t2 }).expect(200);
    expect([no.state, no.ended]).toEqual(['declined', 'said_no']);
    expect([flag.state, flag.ended]).toEqual(['declined', 'flagged']);
    for (const e of [e1!, e2!]) {
      const { body } = await api().get(`/v1/events/${e.id}/manage`).set(host.auth).expect(200);
      expect(body.venueBooking.latest).toMatchObject({ status: 'declined', endedReason: null });
    }
  });

  it('a contact change does not re-ask for a muted host or to a co-host address', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const cohost = await h.person('Raj');
    const [e1, e2] = [await freeEvent(host, v.venueId), await freeEvent(host, v.venueId)];
    const t1 = await asked(host, e1!.id, v.contact);
    await asked(host, e2!.id, v.contact);
    // The venue reports one request: the host is muted for this vendor.
    await link('flag', { token: t1, kind: 'bad_request' }).expect(200);
    await relay();
    expect(await bookingOf(e2!.id)).toMatchObject({ status: 'requested' });

    const other = await h.person('Mei');
    const e3 = await freeEvent(other, v.venueId);
    await asked(other, e3.id, v.contact);
    await h.prisma.eventCohost.create({ data: { eventId: e3.id, userId: cohost.id } });
    await relay();
    const before = sent.length;

    // Staff set the contact to the co-host's own address.
    const cohostEmail = await emailOf(cohost);
    contacts.push(cohostEmail);
    await api()
      .patch(`/v1/admin/vendors/${v.vendorId}`)
      .set(staff.auth)
      .send({ contactEmail: cohostEmail, checkMethod: 'in_person', checkNote: 'Front desk.' })
      .expect(200);
    for (const e of [e2!, e3]) {
      expect(await bookingOf(e.id)).toMatchObject({
        status: 'cancelled',
        endedReason: 'wrong_contact',
      });
    }
    await relay();
    expect(
      sent.slice(before).filter((m) => m.to === cohostEmail && /host/i.test(m.subject)),
    ).toEqual([]);
  });

  it('E008 E009 E020: a booking whose event has started stands, and nobody is told it ended', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const hostEmail = await emailOf(host);
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    // The group is there now.
    const startsAt = new Date(Date.now() - 3600_000);
    const endsAt = new Date(Date.now() + 3600_000);
    await h.prisma.event.update({ where: { id: e.id }, data: { startsAt, endsAt } });
    const b = await bookingOf(e.id);
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { startsAt, endsAt } });
    const venueBefore = to(v.contact).length;

    // The host can't withdraw it.
    const withdrawn = await api().delete(`/v1/events/${e.id}/venue-booking`).set(host.auth);
    expect([withdrawn.status, withdrawn.body.code]).toEqual([409, 'event_started']);
    // "Not us" from the old email still pauses the vendor, but the booking stands.
    await link('flag', { token, kind: 'not_us' }).expect(200);
    expect((await h.prisma.vendor.findUniqueOrThrow({ where: { id: v.vendorId } })).status).toBe(
      'paused',
    );
    // The address that said "not us" no longer sees the host's details, though the event runs.
    expect((await link('view', { token }).expect(200)).body.request).toBeNull();
    // Staff can move its venue away and suspend the vendor without closing it.
    const admin = (body: Record<string, unknown>) =>
      api().patch(`/v1/admin/vendors/${v.vendorId}`).set(staff.auth).send(body).expect(200);
    await admin({ venueIds: [] });
    await admin({ status: 'suspended' });
    expect(await bookingOf(e.id)).toMatchObject({ status: 'confirmed', endedReason: null });
    await relay();
    expect(to(v.contact).length).toBe(venueBefore);
    expect(to(hostEmail).some((m) => m.text.includes('was closed'))).toBe(false);
  });

  it('E010: an edit that asks again respects a muted host and a paused vendor', async () => {
    const v = await place();
    const w = await place('Vern’s Hall Annex');
    const priya = await h.person('Priya');
    const raj = await h.person('Raj');
    const agreed = async (host: Person, venueId: string, contact: string) => {
      const e = await freeEvent(host, venueId);
      const token = await asked(host, e.id, contact);
      await link('answer', { token, answer: 'yes' }).expect(200);
      await relay();
      return { e, token };
    };
    const muted = [
      await agreed(priya, v.venueId, v.contact),
      await agreed(priya, v.venueId, v.contact),
    ];
    const paused = [
      await agreed(raj, w.venueId, w.contact),
      await agreed(raj, w.venueId, w.contact),
    ];
    await relay();
    // V mutes Priya through one date; "not us" pauses W through one of Raj's.
    await link('flag', { token: muted[0]!.token, kind: 'bad_request' }).expect(200);
    await link('flag', { token: paused[0]!.token, kind: 'not_us' }).expect(200);
    await relay();
    const venueBefore = [to(v.contact).length, to(w.contact).length];
    for (const [host, kept] of [
      [priya, muted[1]!],
      [raj, paused[1]!],
    ] as const) {
      expect(await bookingOf(kept.e.id)).toMatchObject({ status: 'confirmed' });
      await api()
        .patch(`/v1/events/${kept.e.id}`)
        .set(host.auth)
        .send({ startsAt: new Date(Date.now() + 4 * DAY).toISOString() })
        .expect(200);
      // Not asked again, and ended without a reason that isn't true.
      expect(await bookingOf(kept.e.id)).toMatchObject({
        status: 'cancelled',
        endedReason: 'not_asked',
      });
      // The venue's old link doesn't point to a newer email that doesn't exist.
      expect((await link('view', { token: kept.token }).expect(200)).body.state).toBe('closed');
    }
    await relay();
    // The active venue that agreed hears the group isn't coming, with no reason; the
    // paused vendor's address gets nothing. Each host gets the neutral line.
    expect(
      to(v.contact)
        .slice(venueBefore[0])
        .map((m) => m.subject),
    ).toEqual([expect.stringMatching(/^Cancelled: the group on /)]);
    expect(to(v.contact).at(-1)!.text).not.toMatch(/muted|there wasn't time/i);
    expect(to(w.contact).length).toBe(venueBefore[1]);
    for (const host of [priya, raj]) {
      const notice = to(await emailOf(host)).filter((m) => m.text.includes("can't go ahead"));
      expect(notice.length).toBe(1);
      expect(notice[0]!.text).not.toMatch(/contact|muted|there wasn't time/i);
    }
  });

  it('E010: a request queued before the host was muted is not sent', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const [e1, e2] = [await freeEvent(host, v.venueId), await freeEvent(host, v.venueId)];
    const t1 = await asked(host, e1.id, v.contact);
    // The second ask is queued; the venue mutes the host before it goes out.
    await ask(host, e2.id).expect(201);
    await link('flag', { token: t1, kind: 'bad_request' }).expect(200);
    const before = to(v.contact).length;
    await relay();
    expect(to(v.contact).length).toBe(before);
    expect(await bookingOf(e2.id)).toMatchObject({ status: 'cancelled', endedReason: 'not_asked' });
  });

  it('a running event moved a little later the same evening keeps its booking, which the host can still withdraw', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    // Started 10 minutes ago.
    const startsAt = new Date(Date.now() - 10 * 60_000);
    const endsAt = new Date(Date.now() + 3 * 3600_000);
    await h.prisma.event.update({ where: { id: e.id }, data: { startsAt, endsAt } });
    const b = await bookingOf(e.id);
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { startsAt, endsAt } });
    const venueBefore = to(v.contact).length;
    await api()
      .patch(`/v1/events/${e.id}`)
      .set(host.auth)
      .send({ startsAt: new Date(Date.now() + 20 * 60_000).toISOString() })
      .expect(200);
    expect(await bookingOf(e.id)).toMatchObject({ status: 'confirmed', endedReason: null });
    // The event hasn't started at its new time, so the host can still withdraw.
    await api().delete(`/v1/events/${e.id}/venue-booking`).set(host.auth).expect(204);
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'host_withdrew',
    });
    await relay();
    expect(
      to(v.contact)
        .slice(venueBefore)
        .map((m) => m.subject),
    ).toEqual([expect.stringMatching(/^Cancelled: the group on /)]);
  });

  it('a paused vendor is not sent a new name', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const [e1, e2] = [await freeEvent(host, v.venueId), await freeEvent(host, v.venueId)];
    const t1 = await asked(host, e1.id, v.contact);
    const t2 = await asked(host, e2.id, v.contact);
    for (const token of [t1, t2]) await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    await link('flag', { token: t1, kind: 'not_us' }).expect(200);
    await relay();
    const before = to(v.contact).length;
    await api()
      .patch(`/v1/events/${e2.id}`)
      .set(host.auth)
      .send({ title: 'Board games and chili night' })
      .expect(200);
    await renameDue((await bookingOf(e2.id)).id);
    expect(to(v.contact).length).toBe(before);
  });

  it('a started event moved to a later date frees its booking: change place, ask another venue', async () => {
    const v = await place();
    const other = await place('Kensington Legion');
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    // The event is running.
    const startsAt = new Date(Date.now() - 3600_000);
    const endsAt = new Date(Date.now() + 3600_000);
    await h.prisma.event.update({ where: { id: e.id }, data: { startsAt, endsAt } });
    const b = await bookingOf(e.id);
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { startsAt, endsAt } });
    const venueBefore = to(v.contact).length;
    const patch = (body: Record<string, unknown>) =>
      api().patch(`/v1/events/${e.id}`).set(host.auth).send(body).expect(200);

    await patch({ startsAt: new Date(Date.now() + 3 * DAY).toISOString() });
    expect(await bookingOf(e.id)).toMatchObject({ status: 'cancelled', endedReason: 'date_moved' });
    const { body: page } = await api().get(`/v1/events/${e.id}/manage`).set(host.auth).expect(200);
    expect(page.venueBooking.latest).toMatchObject({
      status: 'cancelled',
      endedReason: 'date_moved',
    });
    await api().delete(`/v1/events/${e.id}/venue-booking`).set(host.auth).expect(404);
    await patch({ venueId: other.venueId });
    await asked(host, e.id, other.contact);
    expect(await bookingOf(e.id)).toMatchObject({ status: 'requested', venueId: other.venueId });
    await relay();
    // The first venue is sent nothing about the date it already had.
    expect(to(v.contact).length).toBe(venueBefore);
    expect((await link('view', { token }).expect(200)).body).toMatchObject({
      state: 'closed',
      ended: null,
    });
  });

  it('E011: after a contact change the old address sees no details and is offered nothing', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const answerToken = await asked(host, e.id, v.contact, {
      shareEmail: true,
      note: 'Back room please.',
    });
    await link('answer', { token: answerToken, answer: 'yes' }).expect(200);
    await relay();
    const withdrawToken = tokenIn(to(v.contact).at(-1));
    expect((await link('view', { token: withdrawToken }).expect(200)).body).toMatchObject({
      state: 'withdrawable',
      canWithdraw: true,
    });
    const moved = `bookings-${randomUUID()}@venue.example`;
    contacts.push(moved);
    await api()
      .patch(`/v1/admin/vendors/${v.vendorId}`)
      .set(staff.auth)
      .send({ contactEmail: moved, checkMethod: 'in_person', checkNote: 'Front desk.' })
      .expect(200);
    for (const token of [withdrawToken, answerToken]) {
      const { body } = await link('view', { token }).expect(200);
      expect(body).toMatchObject({ state: 'moved', canWithdraw: false, request: null });
      expect(JSON.stringify(body)).not.toContain(await emailOf(host));
    }
    expect(await bookingOf(e.id)).toMatchObject({ status: 'confirmed' });
  });

  it('renames: a run of edits makes one email with the latest name, and at most three a day', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const cohost = await h.person('Raj');
    const e = await freeEvent(host, v.venueId);
    await h.prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    const b = await bookingOf(e.id);
    const renames = () => to(v.contact).filter((m) => m.subject.startsWith('New name for'));
    const rename = async (who: Person, title: string) => {
      await api().patch(`/v1/events/${e.id}`).set(who.auth).send({ title }).expect(200);
      await relay();
    };

    // Host and co-host flip between two names: nothing goes out until the wait ends.
    for (let i = 0; i < 10; i++) {
      await rename(i % 2 ? cohost : host, i % 2 ? 'Board games and chili' : 'Chili cook-off');
    }
    expect(renames()).toEqual([]);
    // It ended on the name the venue already has: nothing to say.
    await renameDue(b.id);
    expect(renames()).toEqual([]);

    await rename(host, 'Board games at the hall');
    await rename(cohost, 'Chili cook-off and games');
    await renameDue(b.id);
    expect(renames().length).toBe(1);
    expect(renames()[0]!.text).toContain('Chili cook-off and games');

    // The job, handled again under the same message, sends nothing new.
    const vendors = await h.worker.resolve(VendorsWorker);
    await rename(host, 'Sunday board games');
    const messageId = randomUUID();
    for (let i = 0; i < 2; i++) {
      await withMessage(messageId, () =>
        vendors.sendNotice({ bookingId: b.id, revision: b.revision }, 'renamed'),
      );
    }
    expect(renames().length).toBe(2);

    // Three a day at most, however many names follow.
    for (const title of ['Games night', 'Chili and games', 'Board games, again']) {
      await rename(host, title);
      await renameDue(b.id);
    }
    expect(renames().length).toBe(3);
    // The page still shows the current name.
    const { body } = await link('view', { token }).expect(200);
    expect(body.request.title).toBe('Board games, again');
  });

  it('a series rename sends one email for its dates at the venue, with a cancel link for each', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const first = await freeEvent(host, v.venueId, { repeat: 'weekly' });
    await relay();
    const dates = await h.prisma.event.findMany({
      where: { seriesId: first.seriesId!, startsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
      take: 2,
    });
    for (const d of dates) {
      const token = await asked(host, d.id, v.contact);
      await link('answer', { token, answer: 'yes' }).expect(200);
      await relay();
    }
    const renames = () => to(v.contact).filter((m) => m.subject.startsWith('New name for'));
    const renameSeries = async (title: string) => {
      await api().patch(`/v1/series/${first.seriesId}`).set(host.auth).send({ title }).expect(200);
      await relay();
      for (const d of dates) await renameDue((await bookingOf(d.id)).id);
    };

    await renameSeries('Board games at the hall');
    expect(renames().length).toBe(1);
    const mail = renames()[0]!;
    expect(mail.subject).toContain(', ');
    expect(
      [...mail.text.matchAll(/\/venue\/answer\/[A-Za-z0-9_-]{43}/g)].length,
    ).toBeGreaterThanOrEqual(2);
    for (const d of dates) {
      expect((await bookingOf(d.id)).eventTitle).toBe('Board games at the hall');
    }
    // Capped per vendor and series as well.
    for (const title of ['Games night', 'Chili and games', 'Board games, again']) {
      await renameSeries(title);
    }
    expect(renames().length).toBe(3);
  });

  describe('rename follow-ups', () => {
    const renames = (v: { contact: string }) =>
      to(v.contact).filter((m) => m.subject.startsWith('New name for'));
    const rename = async (host: Person, eventId: string, title: string) => {
      await api().patch(`/v1/events/${eventId}`).set(host.auth).send({ title }).expect(200);
      await relay();
    };
    async function yes(host: Person, v: { venueId: string; contact: string }, o = {}) {
      const e = await freeEvent(host, v.venueId, o);
      const token = await asked(host, e.id, v.contact);
      await link('answer', { token, answer: 'yes' }).expect(200);
      await relay();
      return { e, b: await bookingOf(e.id), token };
    }
    const jobOf = (bookingId: string) =>
      h.prisma.scheduledJob.findUnique({ where: { scheduleName: `vendor_rename-${bookingId}` } });

    it('sends nothing once the date has started or staff removed the event', async () => {
      const v = await place();
      const host = await h.person('Priya');
      const started = await yes(host, v, {
        startsAt: new Date(Date.now() + 2 * DAY).toISOString(),
      });
      const removed = await yes(host, v, {
        startsAt: new Date(Date.now() + 4 * DAY).toISOString(),
      });
      await rename(host, started.e.id, 'Chili cook-off');
      await rename(host, removed.e.id, 'Chili cook-off');
      expect((await jobOf(started.b.id))?.status).toBe('scheduled');
      // The date starts, and staff then remove the other event: its title is blanked.
      const past = new Date(Date.now() - 3600_000);
      await h.prisma.vendorBooking.update({
        where: { id: started.b.id },
        data: { startsAt: past },
      });
      await h.prisma.vendorBooking.update({
        where: { id: removed.b.id },
        data: { eventTitle: '' },
      });
      await h.prisma.event.update({ where: { id: removed.e.id }, data: { removedAt: new Date() } });
      await renameDue(started.b.id);
      await renameDue(removed.b.id);
      expect(renames(v)).toEqual([]);
    });

    it('when capped, runs again once the window frees, with one waiting job and the final name', async () => {
      const v = await place();
      const host = await h.person('Priya');
      const { e, b } = await yes(host, v);
      for (const title of ['Games night', 'Chili and games', 'Board games, again']) {
        await rename(host, e.id, title);
        await renameDue(b.id);
      }
      expect(renames(v).length).toBe(3);
      await rename(host, e.id, 'Final name');
      await renameDue(b.id);
      expect(renames(v).length).toBe(3);
      const waiting = await jobOf(b.id);
      expect(waiting?.status).toBe('scheduled');
      expect(waiting!.runAt.getTime()).toBeGreaterThan(Date.now() + 20 * 3600_000);
      // One more edit rides on the waiting job.
      await rename(host, e.id, 'Final name, really');
      expect((await jobOf(b.id))?.runAt.getTime()).toBe(waiting!.runAt.getTime());
      // A day later.
      const old = new Date(Date.now() - 25 * 3600_000);
      await h.prisma.vendorEmail.updateMany({
        where: { bookingId: b.id, kind: { startsWith: 'rn:' } },
        data: { sentAt: old },
      });
      await renameDue(b.id);
      expect(renames(v).length).toBe(4);
      expect(renames(v).at(-1)!.text).toContain('Final name, really');
    });

    it('a rename before the answer reaches the venue once after a yes, or not at all if a reminder carried it', async () => {
      const v = await place();
      const host = await h.person('Priya');
      const vendors = await h.worker.resolve(VendorsWorker);
      // No reminder: the receipt has no name, so the new name follows.
      const a = await freeEvent(host, v.venueId);
      const tokenA = await asked(host, a.id, v.contact);
      await rename(host, a.id, 'Chili cook-off');
      await link('answer', { token: tokenA, answer: 'yes' }).expect(200);
      await relay();
      const bA = await bookingOf(a.id);
      await renameDue(bA.id);
      await renameDue(bA.id);
      expect(renames(v).length).toBe(1);
      expect(renames(v)[0]!.text).toContain('Chili cook-off');
      // A reminder in between already says the new name.
      const c = await freeEvent(host, v.venueId, {
        startsAt: new Date(Date.now() + 4 * DAY).toISOString(),
      });
      const tokenC = await asked(host, c.id, v.contact);
      const bC = await bookingOf(c.id);
      await rename(host, c.id, 'Sunday board games');
      await vendors.sendNotice({ bookingId: bC.id, revision: bC.revision }, 'reminder');
      expect(to(v.contact).at(-1)!.text).toContain('Sunday board games');
      await link('answer', { token: tokenC, answer: 'yes' }).expect(200);
      await relay();
      await renameDue(bC.id);
      expect(renames(v).length).toBe(1);
    });

    it('is capped per host and venue across their events', async () => {
      const v = await place();
      const host = await h.person('Priya');
      const one = await yes(host, v, { startsAt: new Date(Date.now() + 2 * DAY).toISOString() });
      const two = await yes(host, v, { startsAt: new Date(Date.now() + 4 * DAY).toISOString() });
      const at = (mins: number) => new Date(Date.now() - mins * 60_000);
      // Five rename emails to this venue in the day: three about one date, two about the other.
      await h.prisma.vendorEmail.createMany({
        data: [
          ...[10, 20, 30].map((m) => ({
            bookingId: one.b.id,
            revision: one.b.revision,
            kind: `rn:seed${m}:x`,
            sentAt: at(m),
          })),
          ...[40, 50].map((m) => ({
            bookingId: two.b.id,
            revision: two.b.revision,
            kind: `rn:seed${m}:x`,
            sentAt: at(m),
          })),
        ],
      });
      await rename(host, two.e.id, 'Chili cook-off');
      await renameDue(two.b.id);
      expect(renames(v)).toEqual([]);
      expect((await jobOf(two.b.id))?.status).toBe('scheduled');
    });

    it('an edit that commits while the rename job is being picked up is not missed', async () => {
      const v = await place();
      const host = await h.person('Priya');
      const { e, b } = await yes(host, v);
      await rename(host, e.id, 'Chili cook-off');
      const name = `vendor_rename-${b.id}`;
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let locked!: () => void;
      const isLocked = new Promise<void>((r) => (locked = r));
      // The runner has the job row locked and is about to mark it done.
      const runner = h.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM scheduled_jobs WHERE schedule_name = ${name} FOR UPDATE`;
          locked();
          await held;
          await tx.scheduledJob.update({ where: { scheduleName: name }, data: { status: 'done' } });
        },
        { timeout: 20_000 },
      );
      await isLocked;
      const edit = api()
        .patch(`/v1/events/${e.id}`)
        .set(host.auth)
        .send({ title: 'Board games at the hall' })
        .then((r) => r);
      await new Promise((r) => setTimeout(r, 1500));
      release();
      await runner;
      expect((await edit).status).toBe(200);
      await relay();
      expect((await jobOf(b.id))?.status).toBe('scheduled');
    });
  });

  it('times and head counts edited back and forth: edits in the wait make one email, and revisions run out', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    const before = to(v.contact).length;
    const start = new Date(
      (await h.prisma.event.findUniqueOrThrow({ where: { id: e.id } })).startsAt,
    );
    const later = new Date(start.getTime() + 3600_000);
    const patch = (body: Record<string, unknown>) =>
      api().patch(`/v1/events/${e.id}`).set(host.auth).send(body);
    const flip = async (i: number) => {
      await patch({ startsAt: (i % 2 ? start : later).toISOString() }).expect(200);
      await patch({ maxSpots: i % 2 ? 12 : 16 });
      await relay();
    };

    // Six flips inside one wait: one email.
    for (let i = 0; i < 6; i++) await flip(i);
    const b = await bookingOf(e.id);
    await sendReask(b.id);
    expect(to(v.contact).length - before).toBe(1);

    // Keep going, letting each wait end: the revisions run out and it ends.
    for (let i = 0; i < 10; i++) {
      await flip(i);
      const now = await bookingOf(e.id);
      const job = await h.prisma.scheduledJob.findUnique({
        where: { scheduleName: `vendor_send_request-${now.id}` },
      });
      if (job?.status === 'scheduled') await sendReask(now.id);
      await relay();
    }
    expect((await bookingOf(e.id)).endedReason).toBe('changed_too_late');
    // At most one email per revision, plus the closing one.
    expect(to(v.contact).length - before).toBeLessThanOrEqual(5);
  });

  it('the same flag from the same link tells staff once', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    for (let i = 0; i < 3; i++) {
      await link('flag', { token, kind: 'bad_request' }).expect(200);
    }
    const b = await bookingOf(e.id);
    const flags = () =>
      h.prisma.outboxMessage.count({
        where: { messageType: 'notifications.venue_flagged', aggregateId: b.id },
      });
    expect(await flags()).toBe(1);
    // Another choice from the same link is its own report.
    await link('flag', { token, kind: 'not_us' }).expect(200);
    await link('flag', { token, kind: 'not_us' }).expect(200);
    expect(await flags()).toBe(2);
    await relay();
  });

  it('a muted host and an opted-out address get the same neutral refusal; stop_emails works on an expired link', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e1 = await freeEvent(host, v.venueId);
    const t1 = await asked(host, e1.id, v.contact);
    const mailsBefore = to(v.contact).length;
    await link('flag', { token: t1, kind: 'bad_request' }).expect(200);
    expect(await bookingOf(e1.id)).toMatchObject({ status: 'declined' });
    // Nobody pressed no, so no "You said no" receipt goes out.
    await relay();
    expect(to(v.contact).length).toBe(mailsBefore);
    const e2 = await freeEvent(host, v.venueId);
    const muted = await ask(host, e2.id).expect(409);
    expect(muted.body.code).toBe('venue_not_available');

    // Another host's request, then "stop emails" from an expired link.
    const w = await place('The Ship and Anchor');
    const other = await h.person('Raj');
    const e3 = await freeEvent(other, w.venueId);
    const t3 = await asked(other, e3.id, w.contact);
    const e4 = await freeEvent(host, w.venueId);
    await ask(host, e4.id).expect(201);
    await relay();
    const t4 = tokenIn(to(w.contact).at(-1));
    await h.prisma.vendorBookingLink.updateMany({
      where: { booking: { eventId: e3.id } },
      data: { expiresAt: new Date(Date.now() - 60_000), revokedAt: new Date() },
    });
    await link('flag', { token: t3, kind: 'stop_emails' }).expect(200);
    expect(await bookingOf(e3.id)).toMatchObject({ status: 'declined' });
    expect(await bookingOf(e4.id)).toMatchObject({ status: 'declined' });
    // The request nobody opened says why it closed, not "you told us something was wrong".
    const { body: unopened } = await link('view', { token: t4 }).expect(200);
    expect([unopened.state, unopened.ended]).toEqual(['declined', 'emails_stopped']);
    // The host sees a plain no, as before.
    const { body: hostView } = await api()
      .get(`/v1/events/${e4.id}/manage`)
      .set(host.auth)
      .expect(200);
    expect(hostView.venueBooking.latest).toMatchObject({ status: 'declined', endedReason: null });
    const e5 = await freeEvent(other, w.venueId);
    const optedOut = await ask(other, e5.id).expect(409);
    expect(optedOut.body).toEqual(muted.body);
    const count = to(w.contact).length;
    await relay();
    expect(to(w.contact).length).toBe(count);
  });

  it('limits each link to 10 calls a minute', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    for (let i = 0; i < 10; i++) await link('view', { token }).expect(200);
    await link('view', { token }).expect(429);
    // Another link is counted on its own.
    const other = await freeEvent(host, v.venueId);
    await link('view', { token: await asked(host, other.id, v.contact) }).expect(200);
  });

  it('with VENUE_REQUESTS off nothing new is sent, and an existing request still closes', async () => {
    const env = h.app.get(ENV);
    const v = await place();
    const host = await h.person('Priya');
    const existing = await freeEvent(host, v.venueId);
    await asked(host, existing.id, v.contact);
    const fresh = await freeEvent(host, v.venueId);
    env.VENUE_REQUESTS = 'off';
    try {
      expect((await ask(host, fresh.id).expect(503)).body.code).toBe('venue_requests_off');
      await api()
        .post(`/v1/events/${fresh.id}/venue-booking/preview`)
        .set(host.auth)
        .send({ shareEmail: false })
        .expect(503);
      const manage = await api().get(`/v1/events/${fresh.id}/manage`).set(host.auth).expect(200);
      expect(manage.body.venueBooking).toMatchObject({
        canAsk: false,
        cannotAskReason: 'venue_requests_off',
      });
      // A co-host gets the same reason and still sees the request (the browser
      // suite's stack gives this answer per event, e2e/stack-venues.mjs).
      const cohost = await h.person('Raj');
      await h.prisma.eventCohost.create({ data: { eventId: existing.id, userId: cohost.id } });
      const seen = await api().get(`/v1/events/${existing.id}/manage`).set(cohost.auth).expect(200);
      expect(seen.body.venueBooking).toMatchObject({
        canAsk: false,
        cannotAskReason: 'venue_requests_off',
        latest: { status: 'requested' },
      });
      await api().post(`/v1/events/${existing.id}/cancel`).set(host.auth).send({}).expect(200);
      await relay();
      const mails = to(v.contact);
      expect(mails.length).toBe(2);
      expect(mails[1]!.subject).toMatch(/^Cancelled: /);
      expect(await h.prisma.vendorBooking.count({ where: { eventId: fresh.id } })).toBe(0);
    } finally {
      env.VENUE_REQUESTS = 'on';
    }
  });

  it('the database keeps one active booking per event and a sane group size', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    await ask(host, e.id).expect(201);
    const b = await bookingOf(e.id);
    const row = (over: Record<string, unknown> = {}) =>
      h.prisma.vendorBooking.create({
        data: {
          eventId: e.id,
          vendorId: v.vendorId,
          venueId: v.venueId,
          eventTitle: 'Board games and chili',
          startsAt: b.startsAt,
          endsAt: b.endsAt,
          partyMin: 5,
          partyMax: 13,
          askAt: new Date(),
          respondBy: new Date(Date.now() + DAY),
          ...over,
        },
      });
    await expect(row({ status: 'held' })).rejects.toThrow();
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { status: 'expired' } });
    const second = await row();
    await expect(row({ status: 'declined', partyMin: 0 })).rejects.toThrow();
    await expect(row({ status: 'declined', partyMin: 9, partyMax: 8 })).rejects.toThrow();
    await h.prisma.vendorBooking.update({
      where: { id: second.id },
      data: { status: 'cancelled' },
    });
  });

  // -------------------------------------------------------------------------
  // Sending: failures, retries, the hourly sweep
  // -------------------------------------------------------------------------

  it('a failed send is retried; one that keeps failing ends as not_sent at the deadline', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const hostEmail = await emailOf(host);

    // Fails twice, is retried by the relay (the harness skips the backoff), then
    // goes through, once.
    failTimes.set(v.contact, 2);
    const recovers = await freeEvent(host, v.venueId);
    await ask(host, recovers.id).expect(201);
    await relay();
    expect(failTimes.get(v.contact)).toBe(0);
    expect(to(v.contact).length).toBe(1);
    const sentNow = await bookingOf(recovers.id);
    expect(sentNow.sentAt).not.toBeNull();
    expect(sentNow.sendFailedAt).toBeNull();
    await relay();
    expect(to(v.contact).length).toBe(1);

    // Never goes through: the relay gives up, the host sees it failed, and at the
    // deadline it ends as not_sent and the host is told.
    failFor.add(v.contact);
    const never = await freeEvent(host, v.venueId);
    await ask(host, never.id).expect(201);
    await relay();
    const b = await bookingOf(never.id);
    expect(b).toMatchObject({ status: 'requested', sentAt: null });
    expect(b.sendFailedAt).not.toBeNull();
    // The relay keeps the error for operators; the address in it is blanked.
    const stored = await h.prisma.outboxMessage.findFirstOrThrow({
      where: { aggregateId: b.id, messageType: 'vendors.send_request' },
    });
    expect(stored.attempts).toBeGreaterThan(1);
    expect(stored.lastError).toContain('Message rejected');
    expect(stored.lastError).not.toContain(v.contact);
    const manage = await api().get(`/v1/events/${never.id}/manage`).set(host.auth).expect(200);
    expect(manage.body.venueBooking.latest).toMatchObject({ sendFailed: true, sentAt: null });
    const past = new Date(Date.now() - 60_000);
    await h.prisma.vendorBooking.update({ where: { id: b.id }, data: { respondBy: past } });
    await h.prisma.scheduledJob.update({
      where: { scheduleName: `vendor_request_expire-${b.id}` },
      data: { runAt: past },
    });
    await h.runJob('vendor_request_expire', b.id);
    expect(await bookingOf(never.id)).toMatchObject({ status: 'expired', endedReason: 'not_sent' });
    expect(to(hostEmail).some((m) => m.text.includes("We couldn't reach Vern's Hall"))).toBe(true);
    // The address works again: the queued retry finds the request ended and sends nothing.
    failFor.delete(v.contact);
    await relay();
    expect(to(v.contact).length).toBe(1);
  });

  it('an edit while the first request is being sent: the re-ask still goes out with a live link', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    duringSend.set(v.contact, async () => {
      await api()
        .patch(`/v1/events/${e.id}`)
        .set(host.auth)
        .send({ startsAt: new Date(Date.now() + 4 * DAY).toISOString() })
        .expect(200);
    });
    await ask(host, e.id).expect(201);
    await relay();
    expect(to(v.contact).length).toBe(1);
    const first = tokenIn(to(v.contact)[0]);
    const b = await bookingOf(e.id);
    expect(b).toMatchObject({ status: 'requested', revision: 1, sentAt: null });
    expect((await link('view', { token: first }).expect(200)).body.state).toBe('changed');

    await sendReask(b.id);
    expect(to(v.contact).length).toBe(2);
    const second = tokenIn(to(v.contact)[1]);
    expect((await link('view', { token: second }).expect(200)).body.state).toBe('open');
    expect((await bookingOf(e.id)).sentAt).not.toBeNull();
  });

  it('the hourly sweep sends a lost request once, never a delivered one, and ends late ones', async () => {
    const sweeper = await h.worker.resolve(VendorSweeper);
    const v = await place();
    const host = await h.person('Priya');
    const lost = await freeEvent(host, v.venueId);
    await ask(host, lost.id).expect(201);
    const b = await bookingOf(lost.id);
    // The message never reached the worker.
    await h.prisma.outboxMessage.updateMany({
      where: { aggregateId: b.id, messageType: 'vendors.send_request', publishedAt: null },
      data: { publishedAt: new Date() },
    });
    const old = new Date(Date.now() - 31 * 60_000);
    await h.prisma
      .$executeRaw`UPDATE vendor_bookings SET updated_at = ${old} WHERE id = ${b.id}::uuid`;
    await sweeper.run();
    await relay();
    expect(to(v.contact).length).toBe(1);
    // Delivered now: a later sweep sends nothing more.
    await h.prisma
      .$executeRaw`UPDATE vendor_bookings SET updated_at = ${old} WHERE id = ${b.id}::uuid`;
    await sweeper.run();
    await relay();
    expect(to(v.contact).length).toBe(1);

    // A request whose expiry job never ran is ended by the sweep.
    const late = await freeEvent(host, v.venueId);
    await asked(host, late.id, v.contact);
    const l = await bookingOf(late.id);
    await h.prisma.vendorBooking.update({
      where: { id: l.id },
      data: { respondBy: new Date(Date.now() - 60_000) },
    });
    await sweeper.run();
    expect(await bookingOf(late.id)).toMatchObject({
      status: 'expired',
      endedReason: 'no_answer',
    });
  });

  // -------------------------------------------------------------------------
  // Limits and refusals
  // -------------------------------------------------------------------------

  /** Booking rows as earlier asks leave them: the limits count rows, not emails. */
  async function earlierRows(
    n: number,
    where: { eventId: string; vendorId: string; venueId: string },
  ) {
    const e = await h.prisma.event.findUniqueOrThrow({ where: { id: where.eventId } });
    await h.prisma.vendorBooking.createMany({
      data: Array.from({ length: n }, () => ({
        ...where,
        status: 'cancelled' as const,
        endedReason: 'host_withdrew',
        eventTitle: e.title,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        partyMin: 2,
        partyMax: 13,
        askAt: new Date(),
        respondBy: new Date(Date.now() + DAY),
      })),
    });
  }

  it('enforces every count limit, and gives one neutral body for every unavailable venue', async () => {
    const withdraw = (p: Person, id: string) =>
      api().delete(`/v1/events/${id}/venue-booking`).set(p.auth).expect(204);

    // One active per event; twice in total per event and venue.
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    await ask(host, e.id).expect(201);
    expect((await ask(host, e.id).expect(409)).body.code).toBe('venue_already_asked');
    await withdraw(host, e.id);
    await ask(host, e.id).expect(201);
    await withdraw(host, e.id);
    expect((await ask(host, e.id).expect(409)).body.code).toBe('venue_already_asked_twice');
    // Two a day per host and venue.
    const e2 = await freeEvent(host, v.venueId);
    expect((await ask(host, e2.id).expect(429)).body.code).toBe('too_many_venue_requests');

    // Five open per host.
    const busy = await h.person('Raj');
    for (let i = 0; i < 5; i++) {
      const p = await place();
      await ask(busy, (await freeEvent(busy, p.venueId)).id).expect(201);
    }
    const sixth = await place();
    const refused = await ask(busy, (await freeEvent(busy, sixth.venueId)).id).expect(429);
    expect(refused.body.code).toBe('too_many_venue_requests');

    // Ten new per host per day.
    const keen = await h.person('Mei');
    const k = await place();
    const ke = await freeEvent(keen, k.venueId);
    await earlierRows(10, { eventId: ke.id, vendorId: k.vendorId, venueId: k.venueId });
    const fresh = await place();
    const tenth = await ask(keen, (await freeEvent(keen, fresh.venueId)).id).expect(429);
    expect(tenth.body.code).toBe('too_many_venue_requests');

    // Twenty new per venue per day: the neutral refusal, the same body as every other cause.
    const popular = await place();
    const elsewhere = await freeEvent(await h.person('Ana'), popular.venueId);
    await earlierRows(20, {
      eventId: elsewhere.id,
      vendorId: popular.vendorId,
      venueId: popular.venueId,
    });
    const asker = await h.person('Tomas');
    const capped = await ask(asker, (await freeEvent(asker, popular.venueId)).id).expect(409);
    expect(capped.body.code).toBe('venue_not_available');

    const paused = await place();
    await api()
      .patch(`/v1/admin/vendors/${paused.vendorId}`)
      .set(staff.auth)
      .send({ status: 'paused' })
      .expect(200);
    const pausedRefusal = await ask(asker, (await freeEvent(asker, paused.venueId)).id).expect(409);

    const self = await h.person('Ines');
    const own = await place("Ines's Studio", await emailOf(self));
    const ownRefusal = await ask(self, (await freeEvent(self, own.venueId)).id).expect(409);

    const noVendor = uuidv7();
    await h.prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${noVendor}::uuid, 'Prince''s Island Park', '698 Eau Claire Ave SW', ${cityId}::uuid,
              ST_SetSRID(ST_MakePoint(-114.0697, 51.0532), 4326)::geography, ${`test:${noVendor}`})`;
    const noVendorRefusal = await ask(asker, (await freeEvent(asker, noVendor)).id).expect(409);

    for (const r of [pausedRefusal, ownRefusal, noVendorRefusal])
      expect(r.body).toEqual(capped.body);
  });

  it('refuses co-hosts, other people, moderators and signed-out callers', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const cohost = await h.person('Raj');
    const other = await h.person('Mei');
    const mod = await h.person('Moderator');
    await h.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const e = await freeEvent(host, v.venueId);
    await h.prisma.eventCohost.create({ data: { eventId: e.id, userId: cohost.id } });

    const calls = (who?: Person) => {
      const auth = who ? who.auth : {};
      return [
        api()
          .post(`/v1/events/${e.id}/venue-booking/preview`)
          .set(auth)
          .send({ shareEmail: false }),
        api().post(`/v1/events/${e.id}/venue-booking`).set(auth).send({ shareEmail: false }),
        api().delete(`/v1/events/${e.id}/venue-booking`).set(auth),
      ];
    };
    for (const r of await Promise.all(calls(cohost))) {
      expect([r.status, r.body.code]).toEqual([403, 'only_host_asks_venue']);
    }
    for (const who of [other, mod]) {
      for (const r of await Promise.all(calls(who))) {
        expect([r.status, r.body.code]).toEqual([403, 'not_event_host']);
      }
    }
    for (const r of await Promise.all(calls())) expect(r.status).toBe(401);

    // The host asks; the co-host sees the status and cannot act on it.
    await ask(host, e.id).expect(201);
    const seen = await api().get(`/v1/events/${e.id}/manage`).set(cohost.auth).expect(200);
    expect(seen.body.venueBooking).toMatchObject({
      canAsk: false,
      latest: { status: 'requested' },
    });
    await api().delete(`/v1/events/${e.id}/venue-booking`).set(cohost.auth).expect(403);
    expect(await bookingOf(e.id)).toMatchObject({ status: 'requested' });

    // Staff routes: admins only.
    for (const who of [host, mod]) {
      await api().get('/v1/admin/vendors').set(who.auth).expect(403);
      await api()
        .patch(`/v1/admin/vendors/${v.vendorId}`)
        .set(who.auth)
        .send({ status: 'paused' })
        .expect(403);
    }
    await api().get('/v1/admin/vendors').expect(401);
  });

  // -------------------------------------------------------------------------
  // Edits that end a request
  // -------------------------------------------------------------------------

  it('a new place cancels the booking and does not ask the new venue', async () => {
    const v = await place();
    const w = await place('The Ship and Anchor');
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    await api().patch(`/v1/events/${e.id}`).set(host.auth).send({ venueId: w.venueId }).expect(200);
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'place_changed',
    });
    expect(await h.prisma.vendorBooking.count({ where: { eventId: e.id } })).toBe(1);
    await relay();
    expect(to(v.contact).at(-1)!.subject).toMatch(/^Cancelled: the group on /);
    expect(to(w.contact)).toEqual([]);
  });

  it('too late to ask again after a yes: the venue gets "lapsed" and the host is told', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const hostEmail = await emailOf(host);
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    const withdrawToken = tokenIn(to(v.contact).at(-1));
    // Four hours out: less than two hours would be left to answer.
    const soon = new Date(Date.now() + 4 * 3600_000).toISOString();
    await api().patch(`/v1/events/${e.id}`).set(host.auth).send({ startsAt: soon }).expect(200);
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'changed_too_late',
    });
    await relay();
    const lapsed = to(v.contact).at(-1)!;
    expect(lapsed.subject).toMatch(/^Changed: the group on /);
    expect(lapsed.text).toContain('What you agreed to no longer stands');
    expect(to(hostEmail).some((m) => m.text.includes("there isn't time to ask"))).toBe(true);
    expect((await link('view', { token: withdrawToken }).expect(200)).body.state).toBe('changed');
  });

  it('a request is asked at most four times; the fifth version ends it', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e = await freeEvent(host, v.venueId, { maxSpots: 12 });
    await asked(host, e.id, v.contact);
    for (const [maxSpots, revision] of [
      [13, 2],
      [14, 3],
      [15, 4],
    ] as const) {
      await api().patch(`/v1/events/${e.id}`).set(host.auth).send({ maxSpots }).expect(200);
      const b = await bookingOf(e.id);
      expect(b).toMatchObject({ status: 'requested', revision });
      await sendReask(b.id);
    }
    expect(to(v.contact).length).toBe(4);
    await api().patch(`/v1/events/${e.id}`).set(host.auth).send({ maxSpots: 16 }).expect(200);
    expect(await bookingOf(e.id)).toMatchObject({
      status: 'cancelled',
      endedReason: 'changed_too_late',
      revision: 4,
    });
    await relay();
    // Never agreed, so a plain cancel rather than "lapsed".
    expect(to(v.contact).at(-1)!.subject).toMatch(/^Cancelled: the group on /);
  });

  // -------------------------------------------------------------------------
  // A worker that dies at go/no-go
  // -------------------------------------------------------------------------

  it('a worker killed between the go decision and the venue notice: the venue hears once', async () => {
    const v = await place();
    const hostP = await h.host('Priya');
    const event = await h.paidEvent(hostP, 4 * DAY, { venueId: v.venueId, minSpots: 1 });
    const token = await asked(hostP, event.id, v.contact);
    await link('answer', { token, answer: 'yes' }).expect(200);
    await relay();
    await h.join(await h.player('Sol'), event.id).expect(200);
    const payments = await h.worker.resolve(PaymentsWorker);
    const bookings = h.worker.get(VendorBookings);
    const goes = () => to(v.contact).filter((m) => m.subject.startsWith("It's happening"));

    const kill = vi.spyOn(bookings, 'onGoNoGo').mockRejectedValueOnce(new Error('worker killed'));
    await expect(payments.goNoGo(event.id)).rejects.toThrow('worker killed');
    kill.mockRestore();
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
      'confirmed',
    );
    expect(await bookingOf(event.id)).toMatchObject({ status: 'held' });
    await relay();
    expect(goes()).toEqual([]);

    // The job runs again: the decision stands and the venue is told once.
    expect(await payments.goNoGo(event.id)).toBe('skipped');
    expect(await bookingOf(event.id)).toMatchObject({ status: 'confirmed' });
    await relay();
    expect(goes().length).toBe(1);
    // Another run, and a redelivered notice, send nothing more.
    await payments.goNoGo(event.id);
    const b = await bookingOf(event.id);
    const vendorsWorker = await h.worker.resolve(VendorsWorker);
    await vendorsWorker.sendNotice({ bookingId: b.id, revision: b.revision }, 'go');
    await relay();
    expect(goes().length).toBe(1);
  });

  it('a host notice goes once per message and follows the host settings', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const hostEmail = await emailOf(host);
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'no' }).expect(200);
    await relay();
    const b = await bookingOf(e.id);
    const vendors = await h.worker.resolve(VendorsWorker);
    const told = () => to(hostEmail).filter((m) => m.text.includes("can't host")).length;
    expect(told()).toBe(1);
    // The same message handled again, as after a run that failed past the send.
    const messageId = randomUUID();
    await withMessage(messageId, () => vendors.hostNotice(b.id, 'no'));
    await withMessage(messageId, () => vendors.hostNotice(b.id, 'no'));
    expect(told()).toBe(2);
    // Event changes off: the inbox gets the item, email does not.
    const prefs = { event_changes: false };
    await h.prisma.userSettings.upsert({
      where: { userId: host.id },
      create: { userId: host.id, notificationPrefs: prefs },
      update: { notificationPrefs: prefs },
    });
    const inbox = () =>
      h.prisma.notification.count({ where: { userId: host.id, kind: 'venue_booking' } });
    const before = await inbox();
    await withMessage(randomUUID(), () => vendors.hostNotice(b.id, 'no'));
    expect(told()).toBe(2);
    expect(await inbox()).toBe(before + 1);
    // The inbox row names the venue and says what happened.
    const { body: page } = await api().get('/v1/notifications').set(host.auth).expect(200);
    expect(
      page.items.find((n: { kind: string }) => n.kind === 'venue_booking').payload,
    ).toMatchObject({ venueName: expect.any(String), venueNotice: 'no' });
  });

  // D033: the inbox item, push and email shared one delivery key.
  it('a host notice whose email fails is sent again without a second inbox item or push', async () => {
    const v = await place();
    const host = await h.person('Tomasz');
    const hostEmail = await emailOf(host);
    const e = await freeEvent(host, v.venueId);
    const token = await asked(host, e.id, v.contact);
    await link('answer', { token, answer: 'no' }).expect(200);
    await relay();
    const b = await bookingOf(e.id);
    const vendors = await h.worker.resolve(VendorsWorker);
    const push = h.worker.get<PushSender>(PUSH_SENDER);
    let pushes = 0;
    const realPush = push.send.bind(push);
    push.send = async (userId, message) => {
      if (userId === host.id) pushes += 1;
      return realPush(userId, message);
    };
    const pushed = () => pushes;
    const inbox = () =>
      h.prisma.notification.count({ where: { userId: host.id, kind: 'venue_booking' } });
    const told = () => to(hostEmail).filter((m) => m.text.includes("can't host")).length;
    const [inboxBefore, pushBefore, toldBefore] = [await inbox(), pushed(), told()];
    // One message: the first run fails at the email, the second (the queue's
    // retry) sends it.
    const messageId = randomUUID();
    failTimes.set(hostEmail, 1);
    await expect(withMessage(messageId, () => vendors.hostNotice(b.id, 'no'))).rejects.toThrow(
      'Message rejected',
    );
    try {
      await withMessage(messageId, () => vendors.hostNotice(b.id, 'no'));
    } finally {
      push.send = realPush;
    }
    expect(told()).toBe(toldBefore + 1);
    expect(await inbox()).toBe(inboxBefore + 1);
    expect(pushed()).toBe(pushBefore + 1);
  });

  // -------------------------------------------------------------------------
  // Last: what every test above wrote to logs and audit rows
  // -------------------------------------------------------------------------

  it('no log line, audit row or stored error holds a venue link token or a venue address', async () => {
    expect(logLines.length).toBeGreaterThan(100);
    const tokens = [
      ...new Set(sent.flatMap((m) => [...m.text.matchAll(TOKENS)].map((x) => x[1]!))),
    ];
    expect(tokens.length).toBeGreaterThan(20);
    const logs = logLines.join('\n');
    const lower = logs.toLowerCase();
    for (const t of tokens) expect(logs).not.toContain(t);
    for (const c of contacts) expect(lower).not.toContain(c.toLowerCase());

    const audit = JSON.stringify(
      await h.prisma.auditLogEntry.findMany({ where: { action: { startsWith: 'vendor.' } } }),
    ).toLowerCase();
    expect(audit).toContain('vendor.created');
    const outboxErrors = JSON.stringify(
      await h.prisma.outboxMessage.findMany({
        where: { lastError: { not: null } },
        select: { lastError: true, payload: true },
      }),
    ).toLowerCase();
    for (const c of contacts) {
      expect(audit).not.toContain(c.toLowerCase());
      expect(outboxErrors).not.toContain(c.toLowerCase());
    }
    for (const t of tokens) expect(outboxErrors).not.toContain(t.toLowerCase());
  });
});
