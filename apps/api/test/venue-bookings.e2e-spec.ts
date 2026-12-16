// Venue booking requests, PR1 (ADR 0049): the host asks, the worker emails the
// venue a signed link, the venue answers without an account, and the booking
// follows the event. The worker's email sender is replaced by a recorder, so every
// assertion about what a venue was told reads the emails themselves.
import { randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { ENV } = await import('../src/config/env.js');
const { PaymentsWorker } = await import('../src/payments/payments-worker.js');

type Sent = { to: string; subject: string; text: string; html: string };
const TOKEN = /\/venue\/answer\/([A-Za-z0-9_-]{43})/;
const GUEST = 'Gwendolyn Okafor';

describe('venue booking requests (e2e)', () => {
  const h = new PaymentsHarness();
  const sent: Sent[] = [];
  let staff: Person;
  let cityId: string;

  beforeAll(async () => {
    await h.start();
    const emails = h.worker.get(EMAIL_SENDER);
    emails.send = async (e: Parameters<typeof emails.send>[0]) => {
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
    expect((await link('view', { token: t2 }).expect(200)).body.state).toBe('changed');
    await sendReask(b3.id);
    expect(to(moved).length).toBe(1);
    expect(to(moved)[0]!.subject).toMatch(/^Changed: can you host /);
    // A flag from an email sent to the old address changes nothing at the new one.
    await link('flag', { token: t2, kind: 'stop_emails' }).expect(200);
    await link('flag', { token: t2, kind: 'not_us' }).expect(200);
    expect(await bookingOf(e.id)).toMatchObject({ status: 'requested', revision: 3 });
    expect(await h.prisma.vendorEmailOptOut.count()).toBe(optOutsBefore);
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
    expect((await link('view', { token }).expect(200)).body.request.paid).toBe(true);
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

  it('a suspended host and a deleted account end their requests', async () => {
    const v = await place();
    const suspended = await h.person('Priya');
    const e1 = await freeEvent(suspended, v.venueId);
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

  it('"not us" closes every open request to that address and tells each host', async () => {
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
    for (const e of events) {
      expect(await bookingOf(e.id)).toMatchObject({
        status: 'cancelled',
        endedReason: 'wrong_contact',
      });
    }
    expect((await h.prisma.vendor.findUniqueOrThrow({ where: { id: v.vendorId } })).status).toBe(
      'paused',
    );
    const before = sent.filter((m) => m.to.toLowerCase() === contact).length;
    await relay();
    expect(sent.filter((m) => m.to.toLowerCase() === contact).length).toBe(before);
    for (const p of hosts) {
      expect(to(await emailOf(p)).some((m) => m.text.includes('was closed'))).toBe(true);
    }
  });

  it('a muted host and an opted-out address get the same neutral refusal; stop_emails works on an expired link', async () => {
    const v = await place();
    const host = await h.person('Priya');
    const e1 = await freeEvent(host, v.venueId);
    const t1 = await asked(host, e1.id, v.contact);
    await link('flag', { token: t1, kind: 'bad_request' }).expect(200);
    expect(await bookingOf(e1.id)).toMatchObject({ status: 'declined' });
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
    await h.prisma.vendorBookingLink.updateMany({
      where: { booking: { eventId: e3.id } },
      data: { expiresAt: new Date(Date.now() - 60_000), revokedAt: new Date() },
    });
    await link('flag', { token: t3, kind: 'stop_emails' }).expect(200);
    expect(await bookingOf(e3.id)).toMatchObject({ status: 'declined' });
    expect(await bookingOf(e4.id)).toMatchObject({ status: 'declined' });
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
});
