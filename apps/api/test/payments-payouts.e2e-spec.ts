// M3 part 4: Connect onboarding and host payouts (ADR 0014, ADR 0033): the
// early part for trusted hosts, the final part after the dispute buffer, taking
// an early payout back when the host cancels, and netting a debt the provider
// wouldn't return against the next payout.
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { Reconciliation } = await import('../src/payments/reconciliation.js');
const { ProviderError } = await import('../src/payments/provider/types.js');
const { Payouts } = await import('../src/payments/payouts.js');

describe('M3 payments: Connect payouts (e2e)', () => {
  const h = new PaymentsHarness();
  let t0: Date;
  beforeAll(async () => {
    await h.start();
    t0 = new Date();
  });
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, runJob, payable } = h;

  const accountOf = (p: Person) =>
    h.prisma.paymentAccount.findUniqueOrThrow({ where: { userId: p.id } });
  const transfers = (eventId: string) =>
    h.prisma.transfer.findMany({ where: { eventId }, orderBy: { createdAt: 'asc' } });
  const job = (kind: string, eventId: string) =>
    h.prisma.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${eventId}` } });

  /** A confirmed event with two people charged: the host is owed 2 x $15.00. */
  async function confirmedEvent(hostP: Person) {
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 2, maxSpots: 4 });
    for (const name of ['Ari', 'Bo']) {
      await join(await player(name), event.id).expect(200);
    }
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    expect(await payable(event.id)).toBe(-3000);
    return event;
  }

  const trust = async (p: Person) =>
    h.prisma.paymentAccount.update({ where: { userId: p.id }, data: { trustedOverride: true } });

  it('onboards a payout account', async () => {
    const p = await h.person('Cyd');
    const { body: none } = await api().get('/v1/me/payout-account').set(p.auth).expect(200);
    expect(none).toMatchObject({ status: 'none', payoutsEnabled: false, trusted: false });

    const { body: link } = await api()
      .post('/v1/me/payout-account/onboarding')
      .set(p.auth)
      .expect(200);
    expect(link.url).toMatch(/^https?:\/\//);
    const { body: started } = await api().get('/v1/me/payout-account').set(p.auth).expect(200);
    expect(started.status).toBe('onboarding');
    expect(started.requirementsDue.length).toBeGreaterThan(0);

    // Stripe's account.updated webhook finishes it.
    h.fake.completeOnboarding((await accountOf(p)).providerAccountId);
    await h.deliverWebhooks();
    const { body: done } = await api().get('/v1/me/payout-account').set(p.auth).expect(200);
    expect(done).toMatchObject({
      status: 'active',
      payoutsEnabled: true,
      requirementsDue: [],
      trusted: false,
      completedPaidEvents: 0,
      early: { shareBps: 5000, capCents: 50000, minEvents: 2 },
    });
  });

  it('a new host is paid everything after the event, then the event is paid out', async () => {
    const hostP = await host('Dee');
    const event = await confirmedEvent(hostP);
    expect(await job('pay_payout_early', event.id)).toBeNull();
    const final = await job('pay_payout_final', event.id);
    const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    // After the event plus the 7-day dispute buffer.
    expect(final!.runAt.getTime()).toBe(ev.endsAt.getTime() + 7 * DAY);

    await runJob('pay_payout_final', event.id);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'final', amountCents: 3000, status: 'paid' },
    ]);
    expect(await payable(event.id)).toBe(0);
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
      'paid_out',
    );
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct).map((t) => t.amountCents)).toEqual([3000]);

    const { body: history } = await api().get('/v1/me/payouts').set(hostP.auth).expect(200);
    expect(history).toMatchObject([{ part: 'final', amountCents: 3000, status: 'paid' }]);

    // The job delivered again (SQS redelivery) pays nothing twice.
    await (await h.worker.resolve(Payouts)).final(event.id);
    expect(h.fake.transfersTo(acct)).toHaveLength(1);
  });

  it('a trusted host gets half early, capped, and the rest after', async () => {
    const hostP = await host('Eve');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    expect(await job('pay_payout_early', event.id)).not.toBeNull();

    await runJob('pay_payout_early', event.id);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'early', amountCents: 1500, status: 'paid' },
    ]);
    expect(await payable(event.id)).toBe(-1500);

    await runJob('pay_payout_final', event.id);
    expect((await transfers(event.id)).map((t) => [t.part, t.amountCents])).toEqual([
      ['early', 1500],
      ['final', 1500],
    ]);
    expect(await payable(event.id)).toBe(0);
  });

  it('earns trust with two completed paid events and no cancellation after confirming', async () => {
    const hostP = await host('Fin');
    for (let i = 0; i < 2; i++) {
      const e = await paidEvent(hostP);
      await h.prisma.event.update({ where: { id: e.id }, data: { status: 'completed' } });
    }
    const { body } = await api().get('/v1/me/payout-account').set(hostP.auth).expect(200);
    expect(body).toMatchObject({ trusted: true, completedPaidEvents: 2 });
  });

  it('host cancels after an early payout: attendees refunded, the early payout taken back', async () => {
    const hostP = await host('Gia');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    await runJob('pay_payout_early', event.id);

    await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();
    const [early] = await transfers(event.id);
    expect(early).toMatchObject({ status: 'reversed', reversedCents: 1500 });
    expect(await payable(event.id)).toBe(0);
    expect(await job('pay_payout_final', event.id)).toMatchObject({ status: 'cancelled' });
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct)[0]).toMatchObject({ amountCents: 1500, reversedCents: 1500 });
  });

  it("nets a debt the provider wouldn't return against the host's next payout", async () => {
    const hostP = await host('Hux');
    await trust(hostP);
    const first = await confirmedEvent(hostP);
    await runJob('pay_payout_early', first.id);
    h.fake.failNext(
      'reverseTransfer',
      new ProviderError('Insufficient funds in the connected account', 'insufficient_funds'),
    );
    await api().post(`/v1/events/${first.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();
    expect(await payable(first.id)).toBe(1500); // the host owes this

    const second = await confirmedEvent(hostP);
    await runJob('pay_payout_early', second.id);
    await runJob('pay_payout_final', second.id);
    const parts = (await transfers(second.id)).map((t) => [t.part, t.amountCents]);
    // Owed 3000: 1500 early; the final 1500 is netted against the debt.
    expect(parts).toEqual([['early', 1500]]);
    expect(await payable(first.id)).toBe(0);
    expect(await payable(second.id)).toBe(0);
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: second.id } })).status).toBe(
      'paid_out',
    );
  });

  it('reconciles transfers and reversals', async () => {
    const rec = await h.worker.resolve(Reconciliation);
    const run = await rec.run({ start: t0, end: new Date(Date.now() + 60_000) });
    expect(run).toMatchObject({ status: 'ok' });
    const summary = run!.summary as { provider: { transfersCents: number } };
    expect(summary.provider.transfersCents).toBeLessThan(0);
  });
});
