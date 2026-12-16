// Joining a paid event and its waitlist, and the money around it: follow-ups to the reviews
// of #91 and #93 (points a to e) and the fourth bug hunt (E001, E006).
import { EVENT_FULL_PRICE_MAX_CENTS, EVENT_SPOTS_MAX } from '@outpost/validation';
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { EMAIL_SENDER } = await import('../src/notifications/email.js');

type Mail = { to: string; subject: string; text: string };

describe('paid joins and the waitlist (e2e)', () => {
  const h = new PaymentsHarness();
  const mails: Mail[] = [];
  beforeAll(async () => {
    await h.start();
    const email = h.worker.get<{ send: (m: Mail) => Promise<void> }>(EMAIL_SENDER, {
      strict: false,
    });
    const send = email.send.bind(email);
    email.send = async (m) => {
      mails.push(m);
      await send(m);
    };
  });
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave, part, runJob } = h;
  const mailTo = async (p: Person) => {
    const to = (await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } })).email;
    return mails.filter((m) => m.to === to);
  };

  const notices = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((m) => (m.payload as { notice: string }).notice);
  const asShown = (waitlist: boolean, amountCents = 1650) => ({
    expectWaitlist: waitlist,
    expectedAmountCents: amountCents,
  });
  /** An open event of one spot: Ana has it, Ben waits. */
  async function fullWithBenWaiting(name: string, overrides: Record<string, unknown> = {}) {
    const event = await paidEvent(await host(`${name} Host`), 10 * DAY, {
      minSpots: 1,
      maxSpots: 1,
      ...overrides,
    });
    const ana = await player(`Ana ${name}`);
    const ben = await player(`Ben ${name}`);
    await join(ana, event.id, asShown(false)).expect(200);
    await join(ben, event.id, asShown(true)).expect(200, { status: 'waitlisted' });
    return { event, ana, ben };
  }
  /** Ana leaves, Ben is offered her spot, and his offer runs out without the expiry job. */
  async function benOfferRanOut(event: { id: string }, ana: Person, ben: Person) {
    await leave(ana, event.id).expect(200);
    const offered = await part(event.id, ben.id);
    expect(offered.offerExpiresAt).not.toBeNull();
    await h.prisma.participation.update({
      where: { id: offered.id },
      data: { offerExpiresAt: new Date(Date.now() - 60_000) },
    });
    return offered.id;
  }
  /** A spot frees up with nobody offered it (as when someone suspended is let back in). */
  const spotWithoutOffer = (eventId: string) =>
    h.prisma.event.update({ where: { id: eventId }, data: { maxSpots: 2 } });

  describe('(a) the last hour before the start', () => {
    it('a spot freed by an offer that ran out is offered to the joiner, not the waitlist', async () => {
      const { event, ana, ben } = await fullWithBenWaiting('Last');
      const benId = await benOfferRanOut(event, ana, ben);
      // 50 minutes to go: no offers any more.
      await h.moveEvent(
        event.id,
        new Date(Date.now() + 50 * 60_000),
        new Date(Date.now() + 20 * 60_000),
      );
      const cleo = await player('Cleo Last');

      // The card counts Ben's offer until it is ended, so it said "Join the waitlist".
      const { body } = await join(cleo, event.id, asShown(true)).expect(409);
      expect(body).toMatchObject({ code: 'join_changed', waitlist: false, amountCents: 1650 });
      // Ben's offer ended and stays ended; Cleo is not on the list.
      expect(
        (await h.prisma.participation.findUniqueOrThrow({ where: { id: benId } })).status,
      ).toBe('cancelled');
      expect(
        await h.prisma.participation.count({ where: { eventId: event.id, userId: cleo.id } }),
      ).toBe(0);

      // Asked again with what is true now, she takes the spot.
      await join(cleo, event.id, asShown(false)).expect(200, {
        status: 'going',
        paymentState: 'held',
      });
    });
  });

  describe('(b) joining the waitlist and being offered a spot at once', () => {
    it('says so in the answer, with the time the offer runs out', async () => {
      const { event, ana, ben } = await fullWithBenWaiting('AtOnce');
      const benId = await benOfferRanOut(event, ana, ben);
      const cleo = await player('Cleo AtOnce');

      const { body } = await join(cleo, event.id, asShown(true)).expect(200);
      const row = await part(event.id, cleo.id);
      expect(row).toMatchObject({ status: 'waitlisted', paymentState: null });
      expect(row.offerExpiresAt).not.toBeNull();
      expect(body).toEqual({
        status: 'waitlisted',
        offerExpiresAt: row.offerExpiresAt!.toISOString(),
      });
      expect(row.payments).toEqual([]);
      expect(await notices(benId)).toEqual(['waitlist_offer', 'waitlist_offer_expired']);
    });
  });

  describe('(c) a join refused because the spot went to someone ahead in line', () => {
    it('keeps the offer it passed on', async () => {
      const { event, ben } = await fullWithBenWaiting('Keep');
      await spotWithoutOffer(event.id);
      const benRow = await part(event.id, ben.id);
      expect(benRow.offerExpiresAt).toBeNull();
      const cleo = await player('Cleo Keep');

      // The card showed a free spot; joining passes it to Ben first.
      const { body } = await join(cleo, event.id, asShown(false)).expect(409);
      expect(body).toMatchObject({ code: 'join_changed', waitlist: true, amountCents: 1650 });
      expect((await part(event.id, ben.id)).offerExpiresAt).not.toBeNull();
      expect(await notices(benRow.id)).toEqual(['waitlist_offer']);
      expect(
        await h.prisma.scheduledJob.count({
          where: { scheduleName: `pay_offer_expiry-${benRow.id}`, status: 'scheduled' },
        }),
      ).toBe(1);
      expect(
        await h.prisma.participation.count({ where: { eventId: event.id, userId: cleo.id } }),
      ).toBe(0);
    });
  });

  describe('(d) someone on the waitlist taking a free spot', () => {
    it('is not told "a spot is yours" while taking it', async () => {
      const { event, ben } = await fullWithBenWaiting('Quiet');
      await spotWithoutOffer(event.id);
      const benId = (await part(event.id, ben.id)).id;

      await join(ben, event.id, asShown(false)).expect(200, {
        status: 'going',
        paymentState: 'committed',
      });
      const row = await part(event.id, ben.id);
      expect(row).toMatchObject({ status: 'going', offerExpiresAt: null, waitlistPosition: null });
      expect(await notices(benId)).not.toContain('waitlist_offer');
      expect(
        await h.prisma.scheduledJob.count({
          where: { scheduleName: `pay_offer_expiry-${benId}`, status: 'scheduled' },
        }),
      ).toBe(0);
    });
  });

  describe('(e) a rejoin whose 3-D Secure step is finished after the refill wait ended', () => {
    async function rejoinPending(name: string, policy: 'none' | 'half') {
      const hostP = await host(`${name} Host`);
      const event = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        maxSpots: 2,
        refundPolicy: policy,
      });
      const ana = await player(`Ana ${name}`);
      await join(ana, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      // Ana leaves early: her refund waits for a refill.
      await leave(ana, event.id).expect(200);
      const first = (await part(event.id, ana.id)).payments[0]!;
      expect(first).toMatchObject({ status: 'captured', amountCents: 1650 });
      expect(first.refunds).toMatchObject([{ status: 'awaiting_refill' }]);

      // She joins again, with a card that asks for 3-D Secure: the host's price alone.
      const card = await h.addCard(ana, 'authentication_required');
      const { body } = await join(ana, event.id, { paymentMethodId: card.id }).expect(200);
      expect(body.action).toBeDefined();
      // The wait ends (48 hours before the start) before she finishes the step.
      await runJob('pay_refill_settle', event.id);
      return { hostP, event, ana, first, actionId: body.action.paymentId as string };
    }
    const finish = (ana: Person, paymentId: string) =>
      api().post(`/v1/payments/${paymentId}/fake/complete-action`).set(ana.auth).expect(200);
    const refundedOn = async (paymentId: string) =>
      (
        await h.prisma.refund.findMany({
          where: { paymentId, status: { in: ['pending', 'succeeded'] } },
        })
      ).reduce((s, r) => s + r.amountCents, 0);

    for (const [policy, settledCents] of [
      ['none', 0],
      ['half', 750],
    ] as const) {
      it(`policy ${policy}: she pays the all-in price once, not twice`, async () => {
        const { event, ana, first, actionId } = await rejoinPending(`Twice ${policy}`, policy);
        expect(await refundedOn(first.id)).toBe(settledCents);

        await finish(ana, actionId);
        await h.relay();
        const row = await part(event.id, ana.id);
        expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
        const second = row.payments[1]!;
        expect(second).toMatchObject({ status: 'captured', amountCents: 1500 });
        // The earlier payment gets the host's whole price back, as a refill would have
        // given: 1650 + 1500 - 1500 = 1650, one all-in price.
        expect(await refundedOn(first.id)).toBe(1500);
        expect(await refundedOn(second.id)).toBe(0);

        // Recorded once: a second landing of the same charge adds nothing.
        await finish(ana, actionId).catch(() => undefined);
        expect(await refundedOn(first.id)).toBe(1500);
      });
    }

    it('the host cancels before she finishes: both payments come back in full', async () => {
      const { hostP, event, ana, first, actionId } = await rejoinPending('Twice cancel', 'none');
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await finish(ana, actionId).catch(() => undefined);
      await h.deliverWebhooks();
      const row = await part(event.id, ana.id);
      const second = row.payments[1]!;
      expect(second.status).toBe('captured');
      expect(await refundedOn(second.id)).toBe(1500);
      // Kept fee (150) and the host's price (1500).
      expect(await refundedOn(first.id)).toBe(1650);
    });

    /** Her rejoin charge lands at the provider without her (she cannot finish the step any more). */
    const landWithoutHer = async (paymentId: string) => {
      const payment = await h.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      h.fake.completeAction(payment.providerPaymentIntentId!);
      await h.deliverWebhooks();
    };

    it('she lost the spot before the host cancelled: she is a leaver, the policy stands', async () => {
      const { hostP, event, ana, first, actionId } = await rejoinPending('Lost cancel', 'none');
      // Removed from the event (suspended, removed by staff, account deleted) before the cancel.
      const row = await part(event.id, ana.id);
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { status: 'cancelled', cancelledAt: new Date(Date.now() - 60_000) },
      });
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await landWithoutHer(actionId);

      const second = (await part(event.id, ana.id)).payments[1]!;
      expect(second.status).toBe('captured');
      // The rejoin paid for no spot and comes back; the earlier payment keeps its
      // settled refund (0 under `none`): no kept fee, no top-up. Net 1650, a leaver's price.
      expect(await refundedOn(second.id)).toBe(1500);
      expect(await refundedOn(first.id)).toBe(0);
    });

    it('she held the spot at the cancel and deleted her account afterwards: all comes back', async () => {
      const { hostP, event, ana, first, actionId } = await rejoinPending('Held cancel', 'none');
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await api().post('/v1/me/delete-account').set(ana.auth).send({ confirm: true }).expect(204);
      const row = await h.prisma.participation.findFirstOrThrow({
        where: { eventId: event.id, userId: ana.id },
      });
      expect(row.status).toBe('cancelled');
      await landWithoutHer(actionId);

      expect(await refundedOn(actionId)).toBe(1500);
      // Kept fee (150) and the host's price (1500): net 0, as for everyone the host cancelled on.
      expect(await refundedOn(first.id)).toBe(1650);
    });
  });

  describe('(e) a rejoin made after the refill wait ended', () => {
    it('pays again: the earlier payment gets no top-up', async () => {
      const hostP = await host('After Host');
      const event = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        maxSpots: 2,
        refundPolicy: 'none',
      });
      const ana = await player('Ana After');
      await join(ana, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      await leave(ana, event.id).expect(200);
      const first = (await part(event.id, ana.id)).payments[0]!;
      expect(first.refunds).toMatchObject([{ status: 'awaiting_refill' }]);
      // Her refund was written an hour ago; the start moves so that the wait ended
      // 30 minutes ago, between her leaving and her rejoin.
      await h.prisma.refund.update({
        where: { id: first.refunds[0]!.id },
        data: { createdAt: new Date(Date.now() - HOUR) },
      });
      await h.moveEvent(event.id, new Date(Date.now() + 48 * HOUR - 30 * 60_000));
      await runJob('pay_refill_settle', event.id);

      const card = await h.addCard(ana, 'authentication_required');
      const { body } = await join(ana, event.id, { paymentMethodId: card.id }).expect(200);
      await api()
        .post(`/v1/payments/${body.action.paymentId as string}/fake/complete-action`)
        .set(ana.auth)
        .expect(200);
      await h.relay();

      const row = await part(event.id, ana.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
      expect(row.payments[1]).toMatchObject({ status: 'captured', amountCents: 1500 });
      expect(
        await h.prisma.refund.count({
          where: { idempotencyKey: `refund:${first.id}:refill_after_wait` },
        }),
      ).toBe(0);
      expect(
        await h.prisma.refund.count({
          where: { paymentId: first.id, status: { in: ['pending', 'succeeded'] } },
        }),
      ).toBe(0);
    });
  });

  describe('E006: the waitlist closing after a host cancel', () => {
    it('does not tell someone who paid, left and joined the waitlist that they were not charged', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        maxSpots: 1,
        refundPolicy: 'none',
      });
      const pia = await player('Pia Rejoin');
      await join(pia, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      expect((await part(event.id, pia.id)).paymentState).toBe('captured');
      // Less than 48 hours to go: leaving gives nothing back under "none".
      await h.moveEvent(event.id, new Date(Date.now() + 40 * HOUR));
      await leave(pia, event.id).expect(200);
      await join(await player('Quin Spot'), event.id).expect(200);
      // Full again, so Pia's join puts her on the waitlist.
      await join(pia, event.id).expect(200, { status: 'waitlisted' });

      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();
      const closed = (await mailTo(pia)).find((m) => m.text.includes('the waitlist is closed'));
      expect(closed).toBeDefined();
      expect(closed!.text).not.toMatch(/weren't charged/);
      expect(closed!.text).toContain('Your place on the waitlist cost nothing.');
    });
  });

  describe("E001: the host's cancel of the largest event", () => {
    const impact = async (hostP: Person, eventId: string) =>
      (await api().get(`/v1/events/${eventId}/payment/cancel-impact`).set(hostP.auth).expect(200))
        .body;
    const cancelAs = (hostP: Person, eventId: string, body: Record<string, unknown>) =>
      api().post(`/v1/events/${eventId}/cancel`).set(hostP.auth).send(body);

    it('takes a refund total above $100,000 and compares it, instead of a 400', async () => {
      const hostP = await host();
      // The dearest host price on the largest event.
      const event = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        maxSpots: EVENT_SPOTS_MAX,
        priceCents: 100_000,
      });
      await join(await player('Ola Large'), event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      const sheet = await impact(hostP, event.id);
      expect(sheet).toMatchObject({ refunded: 1, refundCents: 110_000 });

      // A sheet for every spot at the dearest price passes validation and reaches the
      // comparison: what is true now comes back, as for any other difference.
      const { body } = await cancelAs(hostP, event.id, {
        expectedRefunded: EVENT_SPOTS_MAX,
        expectedRefundCents: EVENT_FULL_PRICE_MAX_CENTS,
      }).expect(409);
      expect(body).toMatchObject({ code: 'cancel_changed', refunded: 1, refundCents: 110_000 });

      await cancelAs(hostP, event.id, {
        expectedRefunded: body.refunded,
        expectedRefundCents: body.refundCents,
      }).expect(200);
    });
  });
});
