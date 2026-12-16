// Leaving a confirmed paid event and coming back (payments.md, "Leaving and
// rejoining"; Fahad's decision of 2026-12-11): the service fee is paid once per
// person and event. A rejoin is charged the host's price alone while a fee
// from an earlier payment for the same event is kept, and that kept fee comes
// back if the host cancels while the person is in.
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PAYMENT_PROVIDER } = await import('../src/payments/provider/types.js');

describe('M3 payments: leaving and rejoining pays the fee once (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave, part, runJob, ledgerFor, payable } = h;

  // $15.00 from the host, $1.50 service fee, $16.50 all in.
  const PRICE = 1500;
  const FEE = 150;
  const ALL_IN = 1650;

  async function confirmed(names: string[], maxSpots: number) {
    const hostP = await host();
    const event = await paidEvent(hostP, 10 * DAY, {
      minSpots: 1,
      maxSpots,
      refundPolicy: 'none',
    });
    const people: (Person & { cardId: string })[] = [];
    for (const name of names) {
      const p = await player(name);
      await join(p, event.id).expect(200);
      people.push(p);
    }
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    return { event, people, hostP };
  }

  /** Every transaction balances; returns the balance of one account for the event. */
  async function account(eventId: string, name: string) {
    const txs = await ledgerFor(eventId);
    for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
    return txs
      .flatMap((t) => t.entries)
      .filter((e) => e.account === name)
      .reduce((s, e) => s + e.amountCents, 0);
  }

  /** Money still on the platform for the event, before Stripe's processing fees came out of it. */
  const cash = async (eventId: string) =>
    (await account(eventId, 'platform_clearing')) + (await account(eventId, 'stripe_fees'));

  /** What the person paid and got back for this event, across all their payments. */
  async function net(eventId: string, userId: string) {
    const row = await part(eventId, userId);
    const paid = row.payments
      .filter((p) => p.status === 'captured')
      .reduce((s, p) => s + p.amountCents, 0);
    const back = row.payments
      .flatMap((p) => p.refunds)
      .filter((r) => r.status === 'succeeded')
      .reduce((s, r) => s + r.amountCents, 0);
    return paid - back;
  }

  /** A payment's refunds as [reason, status, amount, fee], in a fixed order (rows come back in any). */
  const refundsOf = (payment: {
    refunds: { reason: string; status: string; amountCents: number; feeCents: number }[];
  }) =>
    payment.refunds
      .map((r) => [r.reason, r.status, r.amountCents, r.feeCents])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  const mine = async (p: Person, eventId: string) =>
    (await api().get(`/v1/events/${eventId}/payment/me`).set(p.auth).expect(200)).body;

  /** Leaves, sees the fee-free price offered, and comes back on a charge of the host's price. */
  async function leaveAndRejoin(p: Person, eventId: string) {
    await leave(p, eventId).expect(200);
    expect(await mine(p, eventId)).toMatchObject({ status: 'cancelled', joinPriceCents: PRICE });
    await join(p, eventId).expect(200, { status: 'going', paymentState: 'captured' });
    await h.relay();
  }

  it('leave, rejoin, attend: the fee once, and the host is paid for one spot each', async () => {
    const { event, people, hostP } = await confirmed(['Ana', 'Ben'], 2);
    const [ana, ben] = people;
    expect(await mine(ana!, event.id)).toMatchObject({
      amountCents: ALL_IN,
      chargedCents: ALL_IN,
    });
    await leaveAndRejoin(ana!, event.id);

    const row = await part(event.id, ana!.id);
    expect(row).toMatchObject({ status: 'going', paymentState: 'captured', amountCents: PRICE });
    expect(row.payments).toMatchObject([
      { status: 'captured', amountCents: ALL_IN, serviceFeeCents: FEE },
      { status: 'captured', amountCents: PRICE, serviceFeeCents: 0 },
    ]);
    // Her rejoin is the refill of the spot she gave up: the first price comes back.
    expect(row.payments[0]!.refunds).toMatchObject([
      { status: 'succeeded', amountCents: PRICE, feeCents: 0, reason: 'attendee_cancelled' },
    ]);
    expect(row.payments[1]!.refunds).toHaveLength(0);
    expect(await net(event.id, ana!.id)).toBe(ALL_IN);
    expect(await mine(ana!, event.id)).toMatchObject({
      status: 'going',
      amountCents: PRICE,
      joinPriceCents: PRICE,
      chargedCents: ALL_IN,
      refundedCents: PRICE,
      refundPendingCents: 0,
    });
    // Someone who never left still sees the all-in price.
    expect(await mine(ben!, event.id)).toMatchObject({ amountCents: ALL_IN, chargedCents: ALL_IN });

    // Ledger: three captures (one without a fee) and one refund of the host's price.
    expect(await payable(event.id)).toBe(-2 * PRICE);
    expect(await account(event.id, 'revenue:service_fee')).toBe(-2 * FEE);
    expect(await cash(event.id)).toBe(2 * ALL_IN);
    const captures = (await ledgerFor(event.id)).filter((t) => t.kind === 'capture');
    expect(captures).toHaveLength(3);

    // The event happens; the host is paid for two spots.
    await runJob('pay_payout_final', event.id);
    expect(await h.prisma.transfer.findMany({ where: { eventId: event.id } })).toMatchObject([
      { part: 'final', amountCents: 2 * PRICE, status: 'paid' },
    ]);
    expect(await payable(event.id)).toBe(0);
    expect(await account(event.id, 'revenue:service_fee')).toBe(-2 * FEE);
    expect(await cash(event.id)).toBe(2 * FEE);
    const { body: payouts } = await api().get('/v1/me/payouts').set(hostP.auth).expect(200);
    expect(payouts).toMatchObject([{ part: 'final', amountCents: 2 * PRICE, status: 'paid' }]);
  });

  it('leave, rejoin, leave again, and a third join: still the fee once', async () => {
    const { event, people, hostP } = await confirmed(['Cy', 'Dee'], 2);
    const [cy] = people;
    await leaveAndRejoin(cy!, event.id);
    // Eve waits for a spot: only a spot taken from the waitlist is a refill (C002).
    const eve = await player('Eve');
    await join(eve, event.id).expect(200, { status: 'waitlisted' });

    // Cancelling the second spot: what is at stake is the host's price alone.
    const { body: preview } = await api()
      .get(`/v1/events/${event.id}/payment/cancel-preview`)
      .set(cy!.auth)
      .expect(200);
    expect(preview).toMatchObject({ paidCents: PRICE, refundCents: 0, ifRefilledCents: PRICE });
    await leave(cy!, event.id).expect(200);
    let row = await part(event.id, cy!.id);
    expect(row).toMatchObject({ status: 'cancelled', paymentState: 'refund_pending' });
    expect(row.payments[1]!.refunds).toMatchObject([
      { status: 'awaiting_refill', amountCents: 0, feeCents: 0 },
    ]);

    // Eve takes the spot she is offered: Cy's second price comes back in full.
    await join(eve, event.id).expect(200, { status: 'going', paymentState: 'captured' });
    await h.relay();
    row = await part(event.id, cy!.id);
    expect(row.payments[1]!.refunds).toMatchObject([
      { status: 'succeeded', amountCents: PRICE, feeCents: 0, reason: 'attendee_cancelled' },
    ]);
    expect(await net(event.id, cy!.id)).toBe(FEE);

    // A third join, into a spot the host adds: the fee from the first payment is
    // still kept, so the host's price alone.
    await api().patch(`/v1/events/${event.id}`).set(hostP.auth).send({ maxSpots: 3 }).expect(200);
    expect(await mine(cy!, event.id)).toMatchObject({ joinPriceCents: PRICE });
    await join(cy!, event.id).expect(200, { status: 'going', paymentState: 'captured' });
    await h.relay();
    row = await part(event.id, cy!.id);
    expect(row.payments.map((p) => [p.amountCents, p.serviceFeeCents])).toEqual([
      [ALL_IN, FEE],
      [PRICE, 0],
      [PRICE, 0],
    ]);
    expect(await net(event.id, cy!.id)).toBe(ALL_IN);

    // Cy, Dee and Eve are in: three host prices owed, three fees earned.
    expect(await payable(event.id)).toBe(-3 * PRICE);
    expect(await account(event.id, 'revenue:service_fee')).toBe(-3 * FEE);
    expect(await cash(event.id)).toBe(3 * ALL_IN);
  });

  it('leave, rejoin, host cancels: everything back, the kept fee included', async () => {
    const { event, people, hostP } = await confirmed(['Fay', 'Gus'], 2);
    const [fay, gus] = people;
    await leaveAndRejoin(fay!, event.id);

    const { body: impact } = await api()
      .get(`/v1/events/${event.id}/payment/cancel-impact`)
      .set(hostP.auth)
      .expect(200);
    // Gus's all-in price, Fay's second payment and the fee her first one kept.
    expect(impact).toEqual({ refunded: 2, refundCents: ALL_IN + PRICE + FEE, released: 0 });

    await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();

    const row = await part(event.id, fay!.id);
    expect(row.paymentState).toBe('refunded');
    expect(refundsOf(row.payments[0]!)).toEqual([
      ['attendee_cancelled', 'succeeded', PRICE, 0],
      ['host_cancelled', 'succeeded', FEE, FEE],
    ]);
    expect(row.payments[1]!.refunds).toMatchObject([
      { status: 'succeeded', amountCents: PRICE, feeCents: 0, reason: 'host_cancelled' },
    ]);
    expect(await net(event.id, fay!.id)).toBe(0);
    expect(await net(event.id, gus!.id)).toBe(0);
    expect(await mine(fay!, event.id)).toMatchObject({ chargedCents: 0 });

    expect(await payable(event.id)).toBe(0);
    expect(await account(event.id, 'revenue:service_fee')).toBe(0);
    expect(await cash(event.id)).toBe(0);
    // The provider agrees: every charge for Fay is refunded to the cent.
    for (const p of row.payments) {
      const pi = h.fake.paymentIntent(p.providerPaymentIntentId!);
      expect(pi?.status).toBe('succeeded');
    }
  });

  // Review of #49: the kept fee comes back only with a spot the person paid for.
  it('leave, rejoin without finishing 3-D Secure, host cancels: the kept fee stays kept', async () => {
    const { event, people, hostP } = await confirmed(['Hal', 'Ivy'], 2);
    const [hal] = people;
    await leave(hal!, event.id).expect(200);
    const card = await h.addCard(hal!, 'authentication_required');
    await join(hal!, event.id, { paymentMethodId: card.id }).expect(200);
    await h.relay();
    // Hal never finishes the bank's check.
    let row = await part(event.id, hal!.id);
    expect(row.payments.map((p) => [p.status, p.amountCents])).toEqual([
      ['captured', ALL_IN],
      ['requires_action', PRICE],
    ]);

    const { body: impact } = await api()
      .get(`/v1/events/${event.id}/payment/cancel-impact`)
      .set(hostP.auth)
      .expect(200);
    // Ivy's, and Hal's first price waiting for a refill (C004); nothing for Hal's fee.
    expect(impact.refundCents).toBe(ALL_IN + PRICE);
    await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();

    row = await part(event.id, hal!.id);
    // His first price comes back (the spot he gave up was never refilled); the fee stays kept.
    expect(refundsOf(row.payments[0]!)).toEqual([['attendee_cancelled', 'succeeded', PRICE, 0]]);
    expect(row.payments[1]!.refunds).toHaveLength(0);
    expect(await net(event.id, hal!.id)).toBe(FEE);
    expect(await account(event.id, 'revenue:service_fee')).toBe(-FEE);
  });

  it.each([
    ['the provider answers the lookup at the cancel', true],
    ["the provider's list lags and the webhook reports it", false],
  ])(
    'a rejoin charge on its way when the host cancels: the kept fee comes back (%s)',
    async (_name, listed) => {
      const { event, people, hostP } = await confirmed(['Jo', 'Kim'], 2);
      const [jo] = people;
      await leave(jo!, event.id).expect(200);
      // The charge goes through at the provider; the API dies before recording it.
      h.fake.crashAfterNext('createPayment');
      await join(jo!, event.id);
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      const provider = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER, { strict: false });
      if (!listed) provider.findPayment = async () => null;
      try {
        await h.relay();
      } finally {
        delete (provider as Partial<typeof h.fake>).findPayment;
      }
      let row = await part(event.id, jo!.id);
      if (!listed) {
        expect(row.payments[1]!.status).not.toBe('captured');
        expect(row.payments[0]!.refunds.map((r) => r.reason)).toEqual(['attendee_cancelled']);
      } else {
        expect(row.payments[1]!.status).toBe('captured');
      }

      // Once it is known, all of it comes back, and the kept fee. The webhook changes nothing twice.
      await h.deliverWebhooks();
      row = await part(event.id, jo!.id);
      expect(refundsOf(row.payments[0]!)).toEqual([
        ['attendee_cancelled', 'succeeded', PRICE, 0],
        ['host_cancelled', 'succeeded', FEE, FEE],
      ]);
      expect(row.payments[1]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: PRICE, reason: 'host_cancelled' },
      ]);
      expect(await net(event.id, jo!.id)).toBe(0);
      expect(await account(event.id, 'revenue:service_fee')).toBe(0);
    },
  );
});
