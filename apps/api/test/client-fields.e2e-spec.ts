// Fields the API knew but the screens could not show (PR "API fields for
// clients"). Each one is checked for who may see it and, above all, who may not:
// money and payment states go only to the person concerned and to the host who
// is paid, never to co-hosts, guests, strangers or blocked people.
import { randomUUID } from 'node:crypto';
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

describe('API fields for clients (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave } = h;
  // `person` is a method, not an arrow function, so it keeps its `this`.
  const person = (name: string) => h.person(name);

  const detail = (slug: string, who?: Person) => {
    const r = api().get(`/v1/events/by-slug/${slug}`);
    return who ? r.set(who.auth) : r;
  };
  const addCohost = (eventId: string, userId: string) =>
    h.prisma.eventCohost.create({ data: { eventId, userId } });
  const block = (blockerId: string, blockedId: string) =>
    h.prisma.block.create({ data: { blockerId, blockedId } });

  /** A full paid event (one spot) with one open waitlist offer, held for `offered`. */
  async function withOpenOffer(name: string) {
    const hostP = await host(`${name} Host`);
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 });
    const first = await player(`${name} First`);
    const offered = await player(`${name} Offered`);
    await join(first, event.id).expect(200);
    expect((await join(offered, event.id).expect(200)).body.status).toBe('waitlisted');
    // Leaving before go/no-go is free and offers the spot to the next in line.
    await leave(first, event.id).expect(200);
    const row = await h.prisma.participation.findUniqueOrThrow({
      where: { eventId_userId: { eventId: event.id, userId: offered.id } },
    });
    expect(row.offerExpiresAt).not.toBeNull();
    return { hostP, event, offered };
  }

  describe('spots count open waitlist offers', () => {
    it('shows no free spot to anyone but the person the spot is offered to', async () => {
      const { event, offered } = await withOpenOffer('Spots');
      const stranger = await player('Spots Stranger');
      const { body: theirs } = await detail(event.slug, stranger).expect(200);
      expect(theirs.spots).toEqual({ taken: 0, min: 1, max: 1, open: 0 });
      const { body: anon } = await detail(event.slug).expect(200);
      expect(anon.spots).toMatchObject({ open: 0 });
      // The person holding the offer can take it.
      const { body: mine } = await detail(event.slug, offered).expect(200);
      expect(mine.spots).toMatchObject({ open: 1 });
      // The join agrees with the card: the stranger goes to the waitlist.
      expect((await join(stranger, event.id).expect(200)).body.status).toBe('waitlisted');
      expect((await join(offered, event.id).expect(200)).body.status).toBe('going');
    });

    describe('an offer that ran out but has not been ended', () => {
      const shown = async (slug: string, who: Person) =>
        (await detail(slug, who).expect(200)).body.spots.open as number;
      // What each person's button sends: what their own card showed.
      const asShown = (open: number) => ({ expectWaitlist: open === 0, expectedAmountCents: 1650 });
      const offerOf = async (eventId: string, userId: string) =>
        (
          await h.prisma.participation.findUniqueOrThrow({
            where: { eventId_userId: { eventId, userId } },
          })
        ).offerExpiresAt;

      /** The offer's time is up, but its expiry job has not run. `next` waits behind it. */
      async function ranOut(name: string, withNext = true) {
        const { event, offered } = await withOpenOffer(name);
        const next = withNext ? await player(`${name} Next`) : null;
        if (next) expect((await join(next, event.id).expect(200)).body.status).toBe('waitlisted');
        await h.prisma.participation.updateMany({
          where: { eventId: event.id, userId: offered.id },
          data: { offerExpiresAt: new Date(Date.now() - 60_000) },
        });
        return { event, offered, next, stranger: await player(`${name} Stranger`) };
      }

      it('still holds the spot on every card: open for its holder only', async () => {
        const { event, offered, next, stranger } = await ranOut('Run Out Cards');
        expect(await shown(event.slug, offered)).toBe(1);
        expect(await shown(event.slug, next!)).toBe(0);
        expect(await shown(event.slug, stranger)).toBe(0);
        expect((await detail(event.slug).expect(200)).body.spots.open).toBe(0);
      });

      it('its holder takes it with what their card showed', async () => {
        const { event, offered } = await ranOut('Run Out Holder');
        const r = await join(offered, event.id, asShown(await shown(event.slug, offered)));
        expect(r.status).toBe(200);
        expect(r.body.status).toBe('going');
      });

      it('a stranger joins the waitlist as shown, and the spot goes to the next in line', async () => {
        const { event, offered, next, stranger } = await ranOut('Run Out Stranger');
        const r = await join(stranger, event.id, asShown(await shown(event.slug, stranger)));
        expect(r.status).toBe(200);
        expect(r.body.status).toBe('waitlisted');
        // The join ended the run-out offer and passed the spot down the line.
        expect(await offerOf(event.id, next!.id)).not.toBeNull();
        expect(await offerOf(event.id, stranger.id)).toBeNull();
        expect(await shown(event.slug, next!)).toBe(1);
        expect(await shown(event.slug, stranger)).toBe(0);
        expect(await shown(event.slug, offered)).toBe(0);
        const n = await join(next!, event.id, asShown(1)).expect(200);
        expect(n.body.status).toBe('going');
      });

      it('the next in line, joining as shown, is not refused and gets the offer', async () => {
        const { event, next } = await ranOut('Run Out Next');
        const r = await join(next!, event.id, asShown(await shown(event.slug, next!)));
        expect(r.status).toBe(200);
        expect(r.body.status).toBe('waitlisted');
        expect(await offerOf(event.id, next!.id)).not.toBeNull();
        expect(await shown(event.slug, next!)).toBe(1);
      });

      it('with nobody else waiting, a stranger joins the waitlist as shown and is offered the spot', async () => {
        const { event, stranger } = await ranOut('Run Out Alone', false);
        expect(await shown(event.slug, stranger)).toBe(0);
        const r = await join(stranger, event.id, asShown(0));
        expect(r.status).toBe(200);
        expect(r.body.status).toBe('waitlisted');
        expect(await offerOf(event.id, stranger.id)).not.toBeNull();
        expect(await shown(event.slug, stranger)).toBe(1);
      });
    });

    it('free events have no offers', async () => {
      const hostP = await host('Free Spots');
      const { body } = await api()
        .post('/v1/events')
        .set(hostP.auth)
        .send({ ...h.paidBody(5 * DAY), priceCents: undefined, refundPolicy: undefined })
        .expect(201);
      await api().post(`/v1/events/${body.id}/publish`).set(hostP.auth).expect(200);
      const { body: e } = await detail(body.slug).expect(200);
      expect(e.spots).toMatchObject({ taken: 0, max: 10, open: 10 });
    });
  });

  describe('a paid join checks what the screen showed', () => {
    const noRow = async (eventId: string, userId: string) =>
      expect(
        await h.prisma.participation.findUnique({
          where: { eventId_userId: { eventId, userId } },
        }),
      ).toBeNull();

    it('refuses the waitlist button once a spot is free, and charges nothing', async () => {
      const hostP = await host('Expect Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Expect Waitlist');
      const r = await join(p, event.id, { expectWaitlist: true, expectedAmountCents: 1650 }).expect(
        409,
      );
      expect(r.body).toMatchObject({ code: 'join_changed', waitlist: false, amountCents: 1650 });
      await noRow(event.id, p.id);
      expect(await h.prisma.payment.count({ where: { eventId: event.id } })).toBe(0);
    });

    it('refuses an amount that is not the price, with the price', async () => {
      const hostP = await host('Amount Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Expect Amount');
      const shown = { expectWaitlist: false };
      const r = await join(p, event.id, { ...shown, expectedAmountCents: 1500 }).expect(409);
      expect(r.body).toMatchObject({ code: 'join_changed', waitlist: false, amountCents: 1650 });
      await noRow(event.id, p.id);
      // Asked again with what is true now, it goes through.
      const ok = await join(p, event.id, { ...shown, expectedAmountCents: 1650 }).expect(200);
      expect(ok.body.status).toBe('going');
    });

    it('refuses a spot that went to the waitlist, and accepts the waitlist when expected', async () => {
      const { event } = await withOpenOffer('Expect Full');
      const p = await player('Expect Full Late');
      const r = await join(p, event.id, {
        expectWaitlist: false,
        expectedAmountCents: 1650,
      }).expect(409);
      expect(r.body).toMatchObject({ code: 'join_changed', waitlist: true, amountCents: 1650 });
      await noRow(event.id, p.id);
      const ok = await join(p, event.id, { expectWaitlist: true, expectedAmountCents: 1650 });
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('waitlisted');
    });

    it('keeps older clients that send nothing working', async () => {
      const hostP = await host('Old Client Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Old Client');
      expect((await join(p, event.id).expect(200)).body.status).toBe('going');
    });

    it('refuses half an expectation on a paid event, and charges nothing', async () => {
      const hostP = await host('Half Expect Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Half Expect');
      for (const half of [{ expectWaitlist: false }, { expectedAmountCents: 1650 }]) {
        const r = await join(p, event.id, half).expect(400);
        expect(r.body.code).toBe('join_expectation_incomplete');
      }
      await noRow(event.id, p.id);
    });

    it('refuses a malformed expectation', async () => {
      const hostP = await host('Bad Expect Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Bad Expect');
      await join(p, event.id, { expectedAmountCents: -1 }).expect(400);
      await join(p, event.id, { expectWaitlist: 'yes' }).expect(400);
    });
  });

  describe('payment states for the host who is paid', () => {
    /** A paid event that has ended: one person paid, one never did. */
    async function endedWithUnpaid(name: string) {
      const hostP = await host(`${name} Host`);
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1 });
      const paid = await player(`${name} Paid`);
      const unpaid = await player(`${name} Unpaid`);
      await join(paid, event.id).expect(200);
      await join(unpaid, event.id).expect(200);
      const cohost = await person(`${name} Cohost`);
      await addCohost(event.id, cohost.id);
      // Straight to the state after the event: only `paid` was captured (OQ-21).
      await h.moveEvent(event.id, new Date(Date.now() - 4 * HOUR));
      await h.prisma.event.update({ where: { id: event.id }, data: { status: 'confirmed' } });
      await h.prisma.participation.updateMany({
        where: { eventId: event.id, userId: paid.id },
        data: { paymentState: 'captured' },
      });
      await h.prisma.participation.updateMany({
        where: { eventId: event.id, userId: unpaid.id },
        data: { paymentState: 'capture_failed' },
      });
      return { hostP, event, paid, unpaid, cohost };
    }
    const names = (rows: { person: { username: string } }[]) => rows.map((r) => r.person.username);

    it('gives the host each payment state and a "didn\'t pay" list', async () => {
      const { hostP, event, paid, unpaid } = await endedWithUnpaid('Paid State');
      const { body } = await api().get(`/v1/events/${event.id}/manage`).set(hostP.auth).expect(200);
      expect(body.event.viewer.primaryHost).toBe(true);
      expect(names(body.attendees)).toEqual([paid.username]);
      expect(body.attendees[0].paymentState).toBe('captured');
      expect(names(body.unpaid)).toEqual([unpaid.username]);
      expect(body.unpaid[0].paymentState).toBe('capture_failed');
      // Only the state: nothing about the card or why it failed.
      const text = JSON.stringify(body.unpaid);
      for (const word of ['last4', 'brand', 'failureCode', 'reason', 'paymentMethod']) {
        expect(text).not.toContain(word);
      }
    });

    it('puts everyone who held a spot at the end in exactly one list, by payment state', async () => {
      const hostP = await host('Every State Host');
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 20 });
      const cohost = await person('Every State Cohost');
      await addCohost(event.id, cohost.id);
      const STATES = [
        ['captured', 'attendees'],
        ['held', 'pending'],
        ['hold_pending', 'pending'],
        ['committed', 'unpaid'],
        ['hold_failed', 'unpaid'],
        ['capture_failed', 'unpaid'],
        ['released', 'unpaid'],
        ['refund_pending', 'refunded'],
        ['partially_refunded', 'refunded'],
        ['refunded', 'refunded'],
      ] as const;
      const people: { username: string; list: string }[] = [];
      for (const [i, [state, list]] of STATES.entries()) {
        const p = await player(`Every State ${i}`);
        await join(p, event.id).expect(200);
        await h.prisma.participation.updateMany({
          where: { eventId: event.id, userId: p.id },
          data: { paymentState: state },
        });
        people.push({ username: p.username, list });
      }
      // The reported case: charged, went, then a partial refund.
      const went = await player('Every State Went');
      await join(went, event.id).expect(200);
      await h.prisma.participation.updateMany({
        where: { eventId: event.id, userId: went.id },
        data: { status: 'attended', paymentState: 'partially_refunded' },
      });
      people.push({ username: went.username, list: 'refunded' });
      // Someone who left before the end had no spot then, refund or not.
      const left = await player('Every State Left');
      await join(left, event.id).expect(200);
      await h.prisma.participation.updateMany({
        where: { eventId: event.id, userId: left.id },
        data: { status: 'cancelled', paymentState: 'refund_pending' },
      });
      await h.moveEvent(event.id, new Date(Date.now() - 4 * HOUR));
      await h.prisma.event.update({ where: { id: event.id }, data: { status: 'confirmed' } });

      const { body } = await api().get(`/v1/events/${event.id}/manage`).set(hostP.auth).expect(200);
      const lists = ['attendees', 'pending', 'unpaid', 'refunded'] as const;
      const seen = lists.flatMap((l) => names(body[l]));
      expect([...seen].sort()).toEqual(people.map((p) => p.username).sort());
      expect(seen).not.toContain(left.username);
      for (const l of lists) {
        expect(names(body[l]).sort()).toEqual(
          people
            .filter((p) => p.list === l)
            .map((p) => p.username)
            .sort(),
        );
      }

      const { body: co } = await api()
        .get(`/v1/events/${event.id}/manage`)
        .set(cohost.auth)
        .expect(200);
      expect(co.unpaid).toEqual([]);
      expect(co.pending).toEqual([]);
      expect(co.refunded).toEqual([]);
      expect(co.attendees.every((a: { paymentState: unknown }) => a.paymentState === null)).toBe(
        true,
      );
    });

    it('gives a co-host the list but no money', async () => {
      const { event, cohost, paid } = await endedWithUnpaid('Cohost State');
      const { body } = await api()
        .get(`/v1/events/${event.id}/manage`)
        .set(cohost.auth)
        .expect(200);
      expect(body.event.viewer).toMatchObject({ role: 'host', primaryHost: false });
      expect(names(body.attendees)).toEqual([paid.username]);
      expect(body.attendees[0].paymentState).toBeNull();
      expect(body.unpaid).toEqual([]);
    });

    it('refuses the manage view to guests, strangers and blocked people', async () => {
      const { hostP, event, paid, unpaid } = await endedWithUnpaid('Refused State');
      const stranger = await person('Refused Stranger');
      const blocked = await person('Refused Blocked');
      await block(hostP.id, blocked.id);
      for (const who of [paid, unpaid, stranger, blocked]) {
        await api().get(`/v1/events/${event.id}/manage`).set(who.auth).expect(403);
      }
      await api().get(`/v1/events/${event.id}/manage`).expect(401);
    });

    it('shows nobody as unpaid before the event ends, nor on a free event', async () => {
      const hostP = await host('Before End Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Before End');
      await join(p, event.id).expect(200);
      const { body } = await api().get(`/v1/events/${event.id}/manage`).set(hostP.auth).expect(200);
      expect(body.unpaid).toEqual([]);
      expect(body.pending).toEqual([]);
      expect(body.refunded).toEqual([]);
      expect(body.attendees[0].paymentState).toBe('committed');
    });
  });

  describe("a person's own payment state on their cards and plans", () => {
    it('is theirs alone', async () => {
      const hostP = await host('Own State Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const p = await player('Own State');
      const cohost = await person('Own State Cohost');
      await addCohost(event.id, cohost.id);
      await join(p, event.id).expect(200);
      const { body: plans } = await api().get('/v1/me/plans?tab=going').set(p.auth).expect(200);
      const row = (plans as { id: string; viewer: { paymentState: string } }[]).find(
        (e) => e.id === event.id,
      );
      expect(row?.viewer.paymentState).toBe('committed');
      expect((await detail(event.slug, p).expect(200)).body.viewer.paymentState).toBe('committed');
      // Nobody else sees it: the viewer block is always the viewer's own.
      const stranger = await person('Own State Stranger');
      for (const who of [hostP, cohost, stranger]) {
        const { body } = await detail(event.slug, who).expect(200);
        expect(body.viewer.paymentState).toBeNull();
      }
      expect((await detail(event.slug).expect(200)).body.viewer.paymentState).toBeNull();
      const { body: hosting } = await api()
        .get('/v1/me/plans?tab=hosting')
        .set(hostP.auth)
        .expect(200);
      const hosted = (hosting as { id: string; viewer: Record<string, unknown> }[]).find(
        (e) => e.id === event.id,
      );
      expect(hosted?.viewer).toMatchObject({ primaryHost: true, paymentState: null });
    });
  });

  describe("one event's payouts", () => {
    it('go to the host who is paid, and nobody else', async () => {
      const hostP = await host('Payout Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const other = await paidEvent(hostP, 11 * DAY);
      const account = await h.prisma.paymentAccount.findUniqueOrThrow({
        where: { userId: hostP.id },
      });
      for (const [eventId, amountCents] of [
        [event.id, 1200],
        [other.id, 3400],
      ] as const) {
        await h.prisma.transfer.create({
          data: {
            eventId,
            paymentAccountId: account.id,
            part: 'final',
            idempotencyKey: randomUUID(),
            amountCents,
          },
        });
      }
      const { body } = await api()
        .get(`/v1/me/payouts?eventId=${event.id}`)
        .set(hostP.auth)
        .expect(200);
      expect(body).toHaveLength(1);
      expect(body[0]).toMatchObject({ amountCents: 1200, event: { id: event.id } });
      expect((await api().get('/v1/me/payouts').set(hostP.auth).expect(200)).body).toHaveLength(2);

      const cohost = await host('Payout Cohost');
      await addCohost(event.id, cohost.id);
      const guest = await player('Payout Guest');
      await join(guest, event.id).expect(200);
      for (const who of [cohost, guest, await person('Payout Stranger')]) {
        const r = await api().get(`/v1/me/payouts?eventId=${event.id}`).set(who.auth).expect(200);
        expect(r.body).toEqual([]);
      }
      await api().get('/v1/me/payouts?eventId=not-a-uuid').set(hostP.auth).expect(400);
    });
  });

  describe('the chat link setter', () => {
    const A = 'https://chat.whatsapp.com/Fk3Lq9ZpX2r8';
    const B = 'https://chat.whatsapp.com/Qw7Er5Ty1Ui9';
    const setLink = (who: Person, eventId: string, chatLink: string | null) =>
      api().put(`/v1/events/${eventId}/chat-link`).set(who.auth).send({ chatLink });

    it('is shown to hosts and co-hosts only', async () => {
      const hostP = await host('Setter Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const cohost = await person('Setter Cohost');
      await addCohost(event.id, cohost.id);
      await setLink(cohost, event.id, A).expect(200);
      for (const who of [hostP, cohost]) {
        const { body } = await detail(event.slug, who).expect(200);
        expect(body.chatLinkSetBy?.username).toBe(cohost.username);
      }
      const guest = await player('Setter Guest');
      await join(guest, event.id).expect(200);
      for (const who of [guest, await person('Setter Stranger')]) {
        expect((await detail(event.slug, who).expect(200)).body.chatLinkSetBy).toBeNull();
      }
      expect((await detail(event.slug).expect(200)).body.chatLinkSetBy).toBeNull();
      // Re-saving the same link keeps the setter; a new link moves it; clearing ends it.
      await setLink(hostP, event.id, A).expect(200);
      expect((await detail(event.slug, hostP)).body.chatLinkSetBy.username).toBe(cohost.username);
      await setLink(hostP, event.id, B).expect(200);
      expect((await detail(event.slug, cohost)).body.chatLinkSetBy.username).toBe(hostP.username);
      await setLink(hostP, event.id, null).expect(200);
      expect((await detail(event.slug, hostP)).body.chatLinkSetBy).toBeNull();
    });

    it('matches the stored link when two people set it at once', async () => {
      const hostP = await host('Race Host');
      const event = await paidEvent(hostP, 10 * DAY);
      const cohost = await person('Race Cohost');
      await addCohost(event.id, cohost.id);
      for (let i = 0; i < 3; i++) {
        const [r1, r2] = await Promise.all([
          setLink(hostP, event.id, i % 2 ? A : B),
          setLink(cohost, event.id, i % 2 ? B : A),
        ]);
        expect([r1.status, r2.status]).toEqual([200, 200]);
        const row = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
        const byHost = row.chatLink === (i % 2 ? A : B);
        expect(row.chatLinkSetByUserId).toBe(byHost ? hostP.id : cohost.id);
        const { body } = await detail(event.slug, hostP).expect(200);
        expect(body.chatLink).toBe(row.chatLink);
        expect(body.chatLinkSetBy.username).toBe(byHost ? hostP.username : cohost.username);
      }
    });
  });
});
