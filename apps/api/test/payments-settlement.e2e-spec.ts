// Refunds that come back, payouts, host edits, waitlists and suspensions: the bug
// hunt of 2026-12-16 (money out, and who holds a spot). Each test names its finding.
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PAYMENT_PROVIDER, ProviderError } = await import('../src/payments/provider/types.js');
const { Payouts } = await import('../src/payments/payouts.js');

describe('M3 payments: settlement and spots (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave, part, runJob, ledgerFor, payable } = h;

  const job = (kind: string, name: string) =>
    h.prisma.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
  const eventOf = (id: string) => h.prisma.event.findUniqueOrThrow({ where: { id } });
  const accountOf = (p: Person) =>
    h.prisma.paymentAccount.findUniqueOrThrow({ where: { userId: p.id } });
  const paidOut = async (eventId: string) =>
    (await h.prisma.transfer.findMany({ where: { eventId }, orderBy: { createdAt: 'asc' } })).map(
      (t) => [t.part, t.amountCents, t.status],
    );
  const notices = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((m) => (m.payload as { notice: string }).notice);
  const inbox = async (p: Person) =>
    (await h.prisma.notification.findMany({ where: { userId: p.id } })).map((n) => n.kind);
  const edit = (p: Person, eventId: string, body: Record<string, unknown>) =>
    api().patch(`/v1/events/${eventId}`).set(p.auth).send(body);

  async function joined(eventId: string, name: string, card: 'visa' | 'declined' = 'visa') {
    const p = await player(name, card);
    expect((await join(p, eventId).expect(200)).body).toMatchObject({ status: 'going' });
    return p;
  }

  async function waiting(eventId: string, name: string) {
    const p = await player(name);
    expect((await join(p, eventId).expect(200)).body).toMatchObject({ status: 'waitlisted' });
    return p;
  }

  async function confirm(eventId: string) {
    await runJob('pay_hold_window', eventId);
    await runJob('pay_go_no_go', eventId);
    await h.deliverWebhooks();
  }

  /** Two people charged: the host is owed 2 x $15.00. */
  async function confirmedPair(name: string) {
    const hostP = await host(`${name} Host`);
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 2, maxSpots: 4 });
    const a = await joined(event.id, `${name} A`);
    const b = await joined(event.id, `${name} B`);
    await confirm(event.id);
    expect(await payable(event.id)).toBe(-3000);
    return { hostP, event, a, b };
  }

  const refundOf = async (eventId: string, p: Person) =>
    (await part(eventId, p.id)).payments.at(-1)!.refunds[0]!;

  // B047, B050
  it('a refund the bank returns is owed again, and the ledger says so, once', async () => {
    const { event, a } = await confirmedPair('Ada');
    await leave(a, event.id).expect(200);
    await h.relay();
    const refund = await refundOf(event.id, a);
    expect(refund.status).toBe('succeeded');
    expect(await payable(event.id)).toBe(-1500);

    await h.deliverWebhooks();
    h.fake.returnRefund(refund.providerRefundId!);
    const [event1] = await h.deliverWebhooks();
    expect(event1?.type).toBe('refund.failed');
    const check = async () => {
      expect((await refundOf(event.id, a)).status).toBe('failed');
      expect((await part(event.id, a.id)).paymentState).toBe('refund_pending');
      expect(await payable(event.id)).toBe(-3000);
      const back = (await ledgerFor(event.id)).filter((t) => t.kind === 'adjustment');
      expect(back).toHaveLength(1);
      expect(back[0]!.externalId).toBe(refund.providerRefundId);
    };
    await check();

    // The same news under another event id, then an old `succeeded`: nothing more.
    for (const status of ['failed', 'succeeded']) {
      const { body, signature } = h.fake.sign({
        ...event1!,
        id: `${event1!.id}_${status}`,
        type: 'refund.updated',
        object: { ...event1!.object, status },
      });
      await api()
        .post('/v1/payments/webhook')
        .set('content-type', 'application/json')
        .set('stripe-signature', signature)
        .send(body)
        .expect(200);
      await h.relay();
      await check();
    }
  });

  // B051
  describe("money attendees are owed is not the host's", () => {
    it.each(['failed', 'pending'] as const)(
      'the final payout leaves out a refund that is %s',
      async (status) => {
        const { event, a } = await confirmedPair(`Bo ${status}`);
        h.fake.failNext('refundPayment', new ProviderError('Card closed', 'charge_not_refundable'));
        await leave(a, event.id).expect(200);
        await h.relay();
        const refund = await refundOf(event.id, a);
        expect(refund.status).toBe('failed');
        await h.prisma.refund.update({ where: { id: refund.id }, data: { status } });

        await runJob('pay_payout_final', event.id);
        expect(await paidOut(event.id)).toEqual([['final', 1500, 'paid']]);
        expect(await payable(event.id)).toBe(-1500);
      },
    );

    it('the early payout is a share of what is left', async () => {
      const hostP = await host('Cy Host');
      await h.prisma.paymentAccount.update({
        where: { userId: hostP.id },
        data: { trustedOverride: true },
      });
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 2, maxSpots: 4 });
      const a = await joined(event.id, 'Cy A');
      await joined(event.id, 'Cy B');
      await confirm(event.id);
      h.fake.failNext('refundPayment', new ProviderError('Card closed', 'charge_not_refundable'));
      await leave(a, event.id).expect(200);
      await h.relay();

      await runJob('pay_payout_early', event.id);
      expect(await paidOut(event.id)).toEqual([['early', 750, 'paid']]);
    });
  });

  // B055
  describe("the host's payout account", () => {
    it('events out of order leave it as the provider has it now', async () => {
      const hostP = await host('Di');
      const { providerAccountId } = await accountOf(hostP);
      await h.deliverWebhooks();
      h.fake.completeOnboarding(providerAccountId, false);
      h.fake.completeOnboarding(providerAccountId, true);
      for (const event of h.fake.takeEvents().reverse()) {
        const { body, signature } = h.fake.sign(event);
        await api()
          .post('/v1/payments/webhook')
          .set('content-type', 'application/json')
          .set('stripe-signature', signature)
          .send(body)
          .expect(200);
        await h.relay();
      }
      expect(await accountOf(hostP)).toMatchObject({ status: 'active', payoutsEnabled: true });
    });

    it('an answer read before another sync wrote does not overwrite it', async () => {
      const hostP = await host('Ed');
      const { providerAccountId } = await accountOf(hostP);
      const payouts = await h.worker.resolve(Payouts);
      const provider = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER, { strict: false });
      provider.retrieveConnectedAccount = async (id) => {
        delete (provider as Partial<typeof h.fake>).retrieveConnectedAccount;
        const stale = { ...(await provider.retrieveConnectedAccount(id)) };
        h.fake.completeOnboarding(id, false);
        await payouts.syncAccount(id);
        return stale;
      };
      await payouts.syncAccount(providerAccountId);
      expect(await accountOf(hostP)).toMatchObject({ payoutsEnabled: false });
    });

    it('the final payout asks again before it waits for a closed account', async () => {
      const { hostP, event } = await confirmedPair('Flo');
      await h.prisma.paymentAccount.update({
        where: { userId: hostP.id },
        data: { payoutsEnabled: false, status: 'restricted' },
      });
      await runJob('pay_payout_final', event.id);
      expect(await paidOut(event.id)).toEqual([['final', 3000, 'paid']]);
    });
  });

  // B048, B052
  it('more spots are offered to the waitlist, in order', async () => {
    const hostP = await host('Gil');
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 });
    await joined(event.id, 'Gil A');
    const first = await waiting(event.id, 'Gil B');
    const second = await waiting(event.id, 'Gil C');

    await edit(hostP, event.id, { maxSpots: 2 }).expect(200);
    const offered = await part(event.id, first.id);
    expect(offered.offerExpiresAt).not.toBeNull();
    expect(await notices(offered.id)).toEqual(['waitlist_offer']);
    expect((await part(event.id, second.id)).offerExpiresAt).toBeNull();

    // The same number again opens nothing.
    await edit(hostP, event.id, { maxSpots: 2 }).expect(200);
    expect((await part(event.id, second.id)).offerExpiresAt).toBeNull();
  });

  // B048 through a series edit. A paid event cannot be created as a series, so one
  // is put in a series row to reach the shared per-date edit.
  it('more spots from a series edit are offered to the waitlist too', async () => {
    const hostP = await host('Gus');
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 });
    const row = await eventOf(event.id);
    const series = await h.prisma.eventSeries.create({
      data: {
        hostUserId: hostP.id,
        rrule: 'FREQ=WEEKLY',
        template: { minSpots: 1, maxSpots: 1 },
        timezone: row.timezone,
        firstStartsAt: row.startsAt,
        durationMinutes: 120,
        materializedUntil: row.startsAt,
      },
    });
    await h.prisma.event.update({ where: { id: event.id }, data: { seriesId: series.id } });
    await joined(event.id, 'Gus A');
    const first = await waiting(event.id, 'Gus B');
    const second = await waiting(event.id, 'Gus C');

    await api().patch(`/v1/series/${series.id}`).set(hostP.auth).send({ maxSpots: 2 }).expect(200);
    expect((await part(event.id, first.id)).offerExpiresAt).not.toBeNull();
    expect((await part(event.id, second.id)).offerExpiresAt).toBeNull();
  });

  // B049
  it("the minimum can't change once someone has joined", async () => {
    const hostP = await host('Hal');
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 4, maxSpots: 8 });
    await edit(hostP, event.id, { minSpots: 3 }).expect(200);
    await joined(event.id, 'Hal A');

    for (const minSpots of [1, 5]) {
      const { body } = await edit(hostP, event.id, { minSpots }).expect(409);
      expect(body.code).toBe('paid_terms_locked');
    }
    expect((await eventOf(event.id)).minSpots).toBe(3);
    // The form sends it back unchanged with the other fields.
    await edit(hostP, event.id, { minSpots: 3, title: 'Sunday futsal' }).expect(200);
  });

  describe('a waitlist whose event ends', () => {
    // B053, B106
    it('not enough people: everyone waiting is told, offers included', async () => {
      const hostP = await host('Ida');
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 2, maxSpots: 2 });
      await joined(event.id, 'Ida A');
      await joined(event.id, 'Ida B', 'declined');
      const offered = await waiting(event.id, 'Ida C');
      const plain = await waiting(event.id, 'Ida D');
      await edit(hostP, event.id, { maxSpots: 3 }).expect(200);
      expect((await part(event.id, offered.id)).offerExpiresAt).not.toBeNull();

      await confirm(event.id);
      expect((await eventOf(event.id)).status).toBe('not_happening');
      for (const p of [offered, plain]) {
        const row = await part(event.id, p.id);
        expect(row).toMatchObject({
          status: 'cancelled',
          waitlistPosition: null,
          offerExpiresAt: null,
        });
        expect((await notices(row.id)).at(-1)).toBe('waitlist_not_happening');
        expect(await inbox(p)).toContain('payment_not_happening');
      }
      const offerId = (await part(event.id, offered.id)).id;
      expect((await job('pay_offer_expiry', offerId))?.status).toBe('cancelled');
    });

    // B105, B107
    it('the host cancels: everyone waiting is told', async () => {
      const hostP = await host('Jo');
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 });
      await joined(event.id, 'Jo A');
      const p = await waiting(event.id, 'Jo B');
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ status: 'cancelled', waitlistPosition: null });
      expect(await notices(row.id)).toEqual(['waitlist_event_cancelled']);
      expect(await inbox(p)).toEqual(['event_cancelled']);
    });

    it('an offer that runs out after the event says nothing about a next person', async () => {
      const hostP = await host('Kit');
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 });
      await joined(event.id, 'Kit A');
      const p = await waiting(event.id, 'Kit B');
      await edit(hostP, event.id, { maxSpots: 2 }).expect(200);
      await h.prisma.event.update({ where: { id: event.id }, data: { status: 'completed' } });
      const { id } = await part(event.id, p.id);
      await h.prisma.participation.update({ where: { id }, data: { offerExpiresAt: new Date() } });
      await runJob('pay_offer_expiry', id);
      expect((await part(event.id, p.id)).status).toBe('cancelled');
      expect(await notices(id)).toEqual(['waitlist_offer']);
    });
  });

  // B054
  describe('someone who is suspended', () => {
    async function suspend(p: Person) {
      const mod = await h.person('Mod');
      await h.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
      await api()
        .post(`/v1/admin/users/${p.id}/suspend`)
        .set(mod.auth)
        .send({ reason: 'Repeated reports.' })
        .expect(200);
      await h.relay();
    }

    it('gives up a held spot: no charge, no place in the count, and the next person is asked', async () => {
      const event = await paidEvent(await host('Lou'), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const p = await joined(event.id, 'Lou A');
      const next = await waiting(event.id, 'Lou B');
      await runJob('pay_hold_window', event.id);
      await h.deliverWebhooks();
      expect((await part(event.id, p.id)).paymentState).toBe('held');

      await suspend(p);
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      expect(row.payments.at(-1)!.status).toBe('canceled');
      expect((await eventOf(event.id)).committedCount).toBe(0);
      expect((await part(event.id, next.id)).offerExpiresAt).not.toBeNull();
      await runJob('pay_go_no_go', event.id);
      expect(h.fake.capturedFor('payment_id', row.payments.at(-1)!.id)).toHaveLength(0);
    });

    it('already charged: the refund policy applies, as if they had left', async () => {
      const { event, a } = await confirmedPair('Max');
      await suspend(a);
      expect((await part(event.id, a.id)).status).toBe('cancelled');
      expect((await refundOf(event.id, a)).status).toBe('succeeded');
      expect(await payable(event.id)).toBe(-1500);
    });

    it('leaves the waitlist, and is never offered a spot', async () => {
      const event = await paidEvent(await host('Ned'), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const going = await joined(event.id, 'Ned A');
      const gone = await waiting(event.id, 'Ned B');
      const skipped = await waiting(event.id, 'Ned C');
      const next = await waiting(event.id, 'Ned D');
      await suspend(gone);
      expect((await part(event.id, gone.id)).status).toBe('cancelled');

      // Suspended while still on the list (before this fix, or a join in flight).
      await h.prisma.user.update({ where: { id: skipped.id }, data: { status: 'suspended' } });
      await leave(going, event.id).expect(200);
      expect((await part(event.id, skipped.id)).offerExpiresAt).toBeNull();
      expect((await part(event.id, next.id)).offerExpiresAt).not.toBeNull();
    });
  });
});
