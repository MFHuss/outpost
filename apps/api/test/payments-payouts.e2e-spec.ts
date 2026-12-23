// M3 part 4: Connect onboarding and host payouts (ADR 0014, ADR 0033): the
// early part for trusted hosts, the final part after the dispute buffer, taking
// an early payout back when the host cancels, and netting a debt the provider
// wouldn't return against the next payout.
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { Reconciliation } = await import('../src/payments/reconciliation.js');
const { PAYMENT_PROVIDER, ProviderError, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');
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

  /** An event's transfers (and the event) as if last touched an hour ago: past TRANSFER_STALE_MS. */
  const age = async (eventId: string) => {
    await h.prisma
      .$executeRaw`UPDATE transfers SET updated_at = now() - interval '1 hour' WHERE event_id = ${eventId}::uuid`;
    await h.prisma
      .$executeRaw`UPDATE events SET updated_at = now() - interval '1 hour' WHERE id = ${eventId}::uuid`;
  };

  /** The hourly sweeper (ADR 0048), imported here so the rest of the file loads without it. */
  const sweep = async () => {
    const { TransferSweeper } = await import('../src/payments/transfer-sweeper.js');
    const result = await (await h.worker.resolve(TransferSweeper)).sweep();
    await h.relay();
    return result;
  };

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

  // G001: under policy `none` the late leaver's price stood as the host's, so the
  // reversal took back only what the others were refunded.
  it('host cancels after an early payout and a late leave: all of the payout is taken back', async () => {
    const hostP = await host('Gwen');
    await trust(hostP);
    const event = await paidEvent(hostP, 10 * DAY, {
      minSpots: 1,
      maxSpots: 4,
      refundPolicy: 'none',
    });
    const leaver = await player('Hopper');
    await join(leaver, event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    await h.moveEvent(event.id, new Date(Date.now() + 40 * HOUR));
    await h.leave(leaver, event.id).expect(200);
    await runJob('pay_payout_early', event.id);
    expect(await transfers(event.id)).toMatchObject([{ amountCents: 750, status: 'paid' }]);

    await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();
    expect(await transfers(event.id)).toMatchObject([{ status: 'reversed', reversedCents: 750 }]);
    expect(await payable(event.id)).toBe(0);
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

  // Review of 2026-12-11.
  it('a refused final payout is tried again the next day, under a new key', async () => {
    const hostP = await host('Ivo');
    const event = await confirmedEvent(hostP);
    h.fake.failNext(
      'createTransfer',
      new ProviderError('Insufficient funds in the platform balance', 'balance_insufficient'),
    );
    const before = Date.now();
    await runJob('pay_payout_final', event.id);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'final', status: 'failed', idempotencyKey: `transfer:${event.id}:final` },
    ]);
    expect(await payable(event.id)).toBe(-3000);
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
      'confirmed',
    );
    const again = await job('pay_payout_final', event.id);
    expect(again!.status).toBe('scheduled');
    expect(again!.runAt.getTime()).toBeGreaterThanOrEqual(before + DAY);

    await runJob('pay_payout_final', event.id);
    expect(await transfers(event.id)).toMatchObject([
      {
        part: 'final',
        status: 'paid',
        amountCents: 3000,
        idempotencyKey: `transfer:${event.id}:final:2`,
      },
    ]);
    expect(await payable(event.id)).toBe(0);
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
      'paid_out',
    );
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct).map((t) => t.amountCents)).toEqual([3000]);
  });

  it('an early payout that never left is not sent after the host cancels', async () => {
    const hostP = await host('Jun');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    // The row is written, the call to the provider drops, and the job waits for its retry.
    h.fake.failNext('createTransfer', new Error('socket hang up') as never);
    await expect(payouts.early(event.id)).rejects.toThrow('socket hang up');
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'sending' }]);

    await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
    // The retry arrives before anything else: nothing is sent for a cancelled event.
    await payouts.early(event.id);
    await h.relay();
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct)).toHaveLength(0);
    // The call may still be on its way (ADR 0048): the row waits for the sweeper,
    // which drops it once no call can still land.
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'sending' }]);
    await age(event.id);
    await sweep();
    expect(h.fake.transfersTo(acct)).toHaveLength(0);
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'failed' }]);
    expect(await payable(event.id)).toBe(0);
  });

  it('an early payout that left just before a crash is taken back when the host cancels', async () => {
    const hostP = await host('Kai');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    // The provider makes the transfer; the worker dies before recording it.
    h.fake.crashAfterNext('createTransfer');
    await expect(payouts.early(event.id)).rejects.toThrow();
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'sending' }]);
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 0 }]);

    await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();
    expect(await transfers(event.id)).toMatchObject([
      { part: 'early', status: 'reversed', amountCents: 1500, reversedCents: 1500 },
    ]);
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 1500 }]);
    expect(await payable(event.id)).toBe(0);
    // The job's own retry afterwards sends nothing more.
    await payouts.early(event.id);
    expect(h.fake.transfersTo(acct)).toHaveLength(1);
  });

  it("two final payouts at once net the host's debt only once", async () => {
    const hostP = await host('Lev');
    await trust(hostP);
    const first = await confirmedEvent(hostP);
    await runJob('pay_payout_early', first.id);
    h.fake.failNext(
      'reverseTransfer',
      new ProviderError('Insufficient funds in the connected account', 'insufficient_funds'),
    );
    await api().post(`/v1/events/${first.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await h.relay();
    expect(await payable(first.id)).toBe(1500);

    const second = await confirmedEvent(hostP);
    const third = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    await Promise.all([payouts.final(second.id), payouts.final(third.id)]);

    expect(await payable(first.id)).toBe(0);
    expect(await payable(second.id)).toBe(0);
    expect(await payable(third.id)).toBe(0);
    const sent = [...(await transfers(second.id)), ...(await transfers(third.id))];
    expect(sent.every((t) => t.status === 'paid')).toBe(true);
    // 2 x 3000 owed, less the 1500 debt, taken off one of the two.
    expect(sent.map((t) => t.amountCents).sort()).toEqual([1500, 3000]);
  });

  // Review of 2026-12-11, finding A on payouts: moderation takes the same path
  // as the host's cancel, early payout recovery included.
  it('a moderator removes an event after an early payout: attendees refunded, the payout taken back', async () => {
    const hostP = await host('Kai');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    await runJob('pay_payout_early', event.id);
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'paid' }]);

    const reporter = await h.person('Reporter');
    const mod = await h.person('Mod');
    await h.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    const { body: report } = await api()
      .post('/v1/reports')
      .set(reporter.auth)
      .send({ targetType: 'event', targetId: event.id, reason: 'fraud' })
      .expect(201);
    await api()
      .post(`/v1/admin/reports/${report.id}/actions`)
      .set(mod.auth)
      .send({ action: 'remove_content', reason: 'Not a real event.' })
      .expect(200);
    await h.relay();

    const people = await h.prisma.participation.findMany({
      where: { eventId: event.id },
      include: { payments: { include: { refunds: true } } },
    });
    expect(people).toHaveLength(2);
    for (const p of people) {
      expect(p.paymentState).toBe('refunded');
      expect(p.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1650, reason: 'host_cancelled' },
      ]);
    }
    const [early] = await transfers(event.id);
    expect(early).toMatchObject({ status: 'reversed', reversedCents: 1500 });
    expect(await payable(event.id)).toBe(0);
    expect(await job('pay_payout_final', event.id)).toMatchObject({ status: 'cancelled' });
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 1500 }]);
  });

  // Review follow-ups (2026-12-12): suspension and account deletion end an event
  // after an early payout the same way, and neither undoes an event the worker
  // completed while they were on their way.
  async function moderator() {
    const mod = await h.person('Mod');
    await h.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    return mod;
  }
  const suspend = async (mod: Person, p: Person) =>
    api()
      .post(`/v1/admin/users/${p.id}/suspend`)
      .set(mod.auth)
      .send({ reason: 'Took payment for an event that was never booked.' })
      .expect(200);
  const deleteAccount = async (p: Person) =>
    api().post('/v1/me/delete-account').set(p.auth).send({ confirm: true }).expect(204);

  async function refundedAndTakenBack(eventId: string, hostP: Person) {
    await h.relay();
    const people = await h.prisma.participation.findMany({
      where: { eventId },
      include: { payments: { include: { refunds: true } } },
    });
    expect(people).toHaveLength(2);
    for (const p of people) {
      expect(p.paymentState).toBe('refunded');
      expect(p.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1650, feeCents: 150, reason: 'host_cancelled' },
      ]);
    }
    expect(await transfers(eventId)).toMatchObject([
      { part: 'early', status: 'reversed', reversedCents: 1500 },
    ]);
    expect(await payable(eventId)).toBe(0);
    expect(await job('pay_payout_final', eventId)).toMatchObject({ status: 'cancelled' });
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 1500 }]);
  }

  it('a host suspended after an early payout: attendees refunded, the payout taken back', async () => {
    const hostP = await host('Mae');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    await runJob('pay_payout_early', event.id);
    await suspend(await moderator(), hostP);
    await refundedAndTakenBack(event.id, hostP);
  });

  it('a host who deletes their account after an early payout: attendees refunded, the payout taken back', async () => {
    const hostP = await host('Ned');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    await runJob('pay_payout_early', event.id);
    await deleteAccount(hostP);
    await refundedAndTakenBack(event.id, hostP);
  });

  /**
   * Another transaction holds the event's row lock and completes the event (as
   * the worker's `event_complete` does); `act` starts while it is open and the
   * completion commits once `act` is waiting on that lock.
   */
  async function completedWhile(eventId: string, act: () => Promise<unknown>) {
    let open!: () => void;
    let release!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    const gate = new Promise<void>((r) => (release = r));
    const completing = h.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
        await tx.event.update({ where: { id: eventId }, data: { status: 'completed' } });
        open();
        await gate;
      },
      { timeout: 30_000 },
    );
    await opened;
    const acting = act();
    let waiting = false;
    for (let i = 0; i < 200 && !waiting; i++) {
      const [row] = await h.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      waiting = (row?.n ?? 0n) > 0n;
      if (!waiting) await new Promise((r) => setTimeout(r, 25));
    }
    release();
    await completing;
    await acting;
    expect(waiting).toBe(true);
  }

  async function untouched(eventId: string) {
    await h.relay();
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status).toBe(
      'completed',
    );
    const people = await h.prisma.participation.findMany({
      where: { eventId },
      include: { payments: { include: { refunds: true } } },
    });
    for (const p of people) {
      expect(p).toMatchObject({ status: 'going', paymentState: 'captured' });
      expect(p.payments[0]!.refunds).toHaveLength(0);
    }
    expect(await transfers(eventId)).toMatchObject([
      { part: 'early', status: 'paid', reversedCents: 0 },
    ]);
    expect(await payable(eventId)).toBe(-1500);
  }

  it('a suspension racing the event completing leaves the completed event and its payout alone', async () => {
    const hostP = await host('Oli');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    await runJob('pay_payout_early', event.id);
    const mod = await moderator();
    await completedWhile(event.id, () => suspend(mod, hostP));
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: hostP.id } })).status).toBe(
      'suspended',
    );
    await untouched(event.id);
  });

  it('an account deletion racing the event completing leaves the completed event and its payout alone', async () => {
    const hostP = await host('Pip');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    await runJob('pay_payout_early', event.id);
    await completedWhile(event.id, () => deleteAccount(hostP));
    await untouched(event.id);
  });

  // Review of 2026-12-11, finding C on transfers: a key in use is not a refusal,
  // so the final payout is not retried under a new key (which could pay twice).
  it('a final payout that meets its key in use stays in flight and is sent again under the same key', async () => {
    const hostP = await host('Lux');
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    h.fake.failNext(
      'createTransfer',
      new ProviderUnknownOutcome('Another request with this idempotency key is in progress'),
    );
    await expect(payouts.final(event.id)).rejects.toBeInstanceOf(ProviderUnknownOutcome);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'final', status: 'sending', idempotencyKey: `transfer:${event.id}:final` },
    ]);

    // The message is handled again: same row, same key, paid once.
    await payouts.final(event.id);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'final', status: 'paid', idempotencyKey: `transfer:${event.id}:final` },
    ]);
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct).map((t) => t.amountCents)).toEqual([3000]);
    expect(await payable(event.id)).toBe(0);
  });

  // Review follow-up (2026-12-12): the competing request with the same key did move the money.
  it('a final payout whose key was in use while the other request paid it is recorded once', async () => {
    const hostP = await host('Quin');
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    // The worker's own provider instance: payouts run there.
    const fake = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER);
    const createTransfer = fake.createTransfer.bind(fake);
    fake.createTransfer = async (...args: Parameters<typeof createTransfer>) => {
      fake.createTransfer = createTransfer;
      await createTransfer(...args);
      throw new ProviderUnknownOutcome('Another request with this idempotency key is in progress');
    };
    await expect(payouts.final(event.id)).rejects.toBeInstanceOf(ProviderUnknownOutcome);
    expect(await transfers(event.id)).toMatchObject([{ part: 'final', status: 'sending' }]);

    // Handled again: the provider is asked first and has the transfer it made.
    await payouts.final(event.id);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'final', status: 'paid', amountCents: 3000 },
    ]);
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct).map((t) => t.amountCents)).toEqual([3000]);
    expect(await payable(event.id)).toBe(0);
    const posted = (await h.ledgerFor(event.id)).filter((t) => t.kind === 'transfer');
    expect(posted).toHaveLength(1);
  });

  // Payout recovery (ADR 0048). Each of these fails on the code before it.
  const providerTransfer = (acct: string, transferId: string) =>
    h.fake.transfersTo(acct).find((t) => t.transferId === transferId);
  /** As if the queued `recover_transfer` messages went to the dead-letter queue. */
  const dropRecoverMessages = () => h.prisma.$executeRaw`
    UPDATE outbox_messages SET published_at = now()
    WHERE message_type = 'payments.recover_transfer' AND published_at IS NULL`;

  it('a reversal delayed past the next payout is not netted as well: the debt is recovered once', async () => {
    const hostP = await host('Mio');
    await trust(hostP);
    const first = await confirmedEvent(hostP);
    await runJob('pay_payout_early', first.id);
    const early = (await transfers(first.id))[0]!;
    const payouts = await h.worker.resolve(Payouts);
    await api().post(`/v1/events/${first.id}/cancel`).set(hostP.auth).send({}).expect(200);
    // The relay retries a failed message at once in tests, so this one is handled by hand.
    await dropRecoverMessages();
    await h.relay();
    // The reversal's call drops; the message waits for the queue's next try.
    h.fake.failNext('reverseTransfer', new Error('socket hang up') as never);
    await expect(payouts.recover(early.id)).rejects.toThrow('socket hang up');
    expect(await payable(first.id)).toBe(1500);

    // The host's next event pays out in the meantime: the debt is being reversed, not netted.
    const second = await confirmedEvent(hostP);
    await runJob('pay_payout_early', second.id);
    await runJob('pay_payout_final', second.id);
    expect((await transfers(second.id)).map((t) => [t.part, t.amountCents, t.status])).toEqual([
      ['early', 1500, 'paid'],
      ['final', 1500, 'paid'],
    ]);

    // The retry goes through.
    await (await h.worker.resolve(Payouts)).recover(early.id);
    expect(await transfers(first.id)).toMatchObject([
      { status: 'reversed', reversalCents: 1500, reversedCents: 1500 },
    ]);
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(providerTransfer(acct, early.id)).toMatchObject({ reversedCents: 1500 });
    expect(await payable(first.id)).toBe(0);
    expect(await payable(second.id)).toBe(0);
  });

  it('a reversal decided after the next payout netted the debt takes nothing back', async () => {
    const hostP = await host('Nia');
    await trust(hostP);
    const first = await confirmedEvent(hostP);
    await runJob('pay_payout_early', first.id);
    const early = (await transfers(first.id))[0]!;
    await api().post(`/v1/events/${first.id}/cancel`).set(hostP.auth).send({}).expect(200);
    // The recover message goes to the dead-letter queue; the refunds go through.
    await dropRecoverMessages();
    await h.relay();
    expect(await payable(first.id)).toBe(1500);

    const second = await confirmedEvent(hostP);
    await runJob('pay_payout_early', second.id);
    await runJob('pay_payout_final', second.id);
    expect(await payable(first.id)).toBe(0); // netted

    // The message comes back from the dead-letter queue.
    await (await h.worker.resolve(Payouts)).recover(early.id);
    expect(await transfers(first.id)).toMatchObject([
      { status: 'paid', reversalCents: 0, reversedCents: 0 },
    ]);
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(providerTransfer(acct, early.id)).toMatchObject({ reversedCents: 0 });
    expect(await payable(first.id)).toBe(0);
    expect(await payable(second.id)).toBe(0);
  });

  it('an early payout that lands after the cancel looked for it is recorded and taken back', async () => {
    const hostP = await host('Oto');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    // While the call is on its way, the host cancels and the cancel's messages are
    // handled: the provider has no transfer yet.
    h.fake.beforeNext('createTransfer', async () => {
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();
    });
    // Then the transfer is made, and the worker dies before recording it.
    h.fake.crashAfterNext('createTransfer');
    await expect(payouts.early(event.id)).rejects.toThrow();
    const acct = (await accountOf(hostP)).providerAccountId;
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 0 }]);

    // The job's retry.
    await payouts.early(event.id);
    await h.relay();
    expect(await transfers(event.id)).toMatchObject([
      { part: 'early', status: 'reversed', amountCents: 1500, reversedCents: 1500 },
    ]);
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 1500 }]);
    expect(await payable(event.id)).toBe(0);
  });

  it('a redriven early payout that lands after the cancel looked for it is recorded and taken back', async () => {
    const hostP = await host('Ines');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    const acct = (await accountOf(hostP)).providerAccountId;
    // The row is claimed, the worker dies before the call reaches the provider,
    // and the message goes to the dead-letter queue.
    h.fake.failNext('createTransfer', new Error('socket hang up') as never);
    await expect(payouts.early(event.id)).rejects.toThrow('socket hang up');
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'sending' }]);
    // An operator redrives it long after the first claim (review of #51). The
    // retry asks, finds nothing and calls again; the host cancels while that
    // call is on its way, and the cancel's lookup finds nothing yet.
    await age(event.id);
    h.fake.beforeNext('createTransfer', async () => {
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();
    });
    // Then the transfer is made, and the worker dies before recording it.
    h.fake.crashAfterNext('createTransfer');
    await expect(payouts.early(event.id)).rejects.toThrow();
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 0 }]);
    // The grace period counts from the second call, so the row was not dropped.
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'sending' }]);

    await age(event.id);
    await sweep();
    expect(await transfers(event.id)).toMatchObject([
      { part: 'early', status: 'reversed', amountCents: 1500, reversedCents: 1500 },
    ]);
    expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 1500 }]);
    expect(await payable(event.id)).toBe(0);
  });

  // ADR 0048's open item: a `sending` row the provider's list did not show
  // within the grace period was dropped for good.
  describe('a transfer list that lags past the grace period', () => {
    /** The worker's transfer lookup, made to lag on demand and counted. */
    function laggingList() {
      const provider = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER);
      const findTransfer = provider.findTransfer.bind(provider);
      const list = { lagging: true, lookups: 0, restore: () => {} };
      provider.findTransfer = async (...args: Parameters<typeof findTransfer>) => {
        list.lookups += 1;
        return list.lagging ? null : findTransfer(...args);
      };
      list.restore = () => {
        provider.findTransfer = findTransfer;
      };
      return list;
    }
    const dayOld = (transferId: string) =>
      h.prisma.transfer.update({
        where: { id: transferId },
        data: { failedUnseenAt: new Date(Date.now() - DAY - 60_000) },
      });

    it('a transfer that landed after the cancel is found a day later, recorded and taken back', async () => {
      const hostP = await host('Wen');
      await trust(hostP);
      const event = await confirmedEvent(hostP);
      const payouts = await h.worker.resolve(Payouts);
      const acct = (await accountOf(hostP)).providerAccountId;
      // The host cancels while the call is on its way; the transfer lands and
      // the worker dies before recording it.
      h.fake.beforeNext('createTransfer', async () => {
        await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
        await h.relay();
      });
      h.fake.crashAfterNext('createTransfer');
      await expect(payouts.early(event.id)).rejects.toThrow();
      expect(h.fake.transfersTo(acct)).toMatchObject([{ amountCents: 1500, reversedCents: 0 }]);

      const list = laggingList();
      try {
        // The list still shows nothing after the grace period: dropped, and marked.
        await age(event.id);
        await sweep();
        const [row] = await transfers(event.id);
        expect(row).toMatchObject({ part: 'early', status: 'failed' });
        expect(row!.failedUnseenAt).toBeInstanceOf(Date);
        // Not asked again within the day.
        list.lagging = false;
        const asked = list.lookups;
        await sweep();
        expect(list.lookups).toBe(asked);

        // A day later the list has caught up.
        await dayOld(row!.id);
        expect((await sweep()).rechecked).toBe(1);
        expect(list.lookups).toBe(asked + 1);
        expect(await transfers(event.id)).toMatchObject([
          { part: 'early', status: 'reversed', amountCents: 1500, reversedCents: 1500 },
        ]);
        expect(h.fake.transfersTo(acct)).toMatchObject([
          { amountCents: 1500, reversedCents: 1500 },
        ]);
        expect(await payable(event.id)).toBe(0);
      } finally {
        list.restore();
      }
    });

    it('a transfer still not found on its second lookup is never asked about again', async () => {
      const hostP = await host('Xia');
      await trust(hostP);
      const event = await confirmedEvent(hostP);
      const payouts = await h.worker.resolve(Payouts);
      // The row is claimed and the call never reaches the provider.
      h.fake.failNext('createTransfer', new Error('socket hang up') as never);
      await expect(payouts.early(event.id)).rejects.toThrow('socket hang up');
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();

      const list = laggingList();
      list.lagging = false;
      try {
        await age(event.id);
        await sweep();
        const [row] = await transfers(event.id);
        expect(row).toMatchObject({ part: 'early', status: 'failed' });
        expect(row!.failedUnseenAt).toBeInstanceOf(Date);

        await dayOld(row!.id);
        const asked = list.lookups;
        expect((await sweep()).rechecked).toBe(1);
        expect(list.lookups).toBe(asked + 1);
        expect(await transfers(event.id)).toMatchObject([
          { part: 'early', status: 'failed', failedUnseenAt: null },
        ]);
        await sweep();
        expect(list.lookups).toBe(asked + 1);
        expect(h.fake.transfersTo((await accountOf(hostP)).providerAccountId)).toHaveLength(0);
        expect(await payable(event.id)).toBe(0);
      } finally {
        list.restore();
      }
    });
  });

  it('a final payout that finds the early transfer in flight books itself again, a bounded number of times', async () => {
    const hostP = await host('Joss');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    const acct = (await accountOf(hostP)).providerAccountId;
    // The early call never reached the provider and its message went to the dead-letter queue.
    h.fake.failNext('createTransfer', new Error('socket hang up') as never);
    await expect(payouts.early(event.id)).rejects.toThrow('socket hang up');

    // The final job runs while the early row is still `sending`: booked again
    // for later, not thrown into the queue's retries (review of #51).
    await runJob('pay_payout_final', event.id);
    const booked = await job('pay_payout_final', event.id);
    expect(booked).toMatchObject({ status: 'scheduled', payload: { earlyWaits: 1 } });
    expect(booked!.runAt.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect((await transfers(event.id)).map((t) => t.part)).toEqual(['early']);
    // A redelivered copy of the message that ran it finds it booked for later
    // and does nothing, so it cannot use up the waits (second review of #51).
    const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
    await (await h.worker.resolve(PaymentsWorker)).jobDue(booked!.id);
    expect(await job('pay_payout_final', event.id)).toMatchObject({
      status: 'scheduled',
      payload: { earlyWaits: 1 },
    });

    // Bounded: once it has waited FINAL_WAITS times it stops and logs an error.
    const { FINAL_WAITS } = await import('../src/payments/payouts.js');
    await h.prisma.scheduledJob.update({
      where: { id: booked!.id },
      data: { payload: { earlyWaits: FINAL_WAITS } },
    });
    await runJob('pay_payout_final', event.id);
    expect(await job('pay_payout_final', event.id)).toMatchObject({ status: 'done' });

    // The event ends. The sweeper settles the early row and, since nothing
    // would run the final payout now, books it again; it pays the rest.
    await h.prisma.event.update({ where: { id: event.id }, data: { status: 'completed' } });
    await age(event.id);
    await sweep();
    expect(await transfers(event.id)).toMatchObject([{ part: 'early', status: 'paid' }]);
    expect(await job('pay_payout_final', event.id)).toMatchObject({ status: 'scheduled' });
    await runJob('pay_payout_final', event.id);
    expect(await transfers(event.id)).toMatchObject([
      { part: 'early', status: 'paid', amountCents: 1500 },
      { part: 'final', status: 'paid', amountCents: 1500 },
    ]);
    expect(h.fake.transfersTo(acct).map((t) => t.amountCents)).toEqual([1500, 1500]);
    expect((await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
      'paid_out',
    );
  });

  it('a retried send whose row changed while it asked the provider does not call it with the old amount', async () => {
    const hostP = await host('Kiri');
    await trust(hostP);
    const event = await confirmedEvent(hostP);
    const payouts = await h.worker.resolve(Payouts);
    const acct = (await accountOf(hostP)).providerAccountId;
    h.fake.failNext('createTransfer', new Error('socket hang up') as never);
    await expect(payouts.early(event.id)).rejects.toThrow('socket hang up');
    const [row] = await transfers(event.id);
    // While the retry asks the provider, the row's amount changes (second review of #51).
    const provider = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER);
    const findTransfer = provider.findTransfer.bind(provider);
    provider.findTransfer = async (...args: Parameters<typeof findTransfer>) => {
      provider.findTransfer = findTransfer;
      await h.prisma.transfer.update({ where: { id: row!.id }, data: { amountCents: 1200 } });
      return findTransfer(...args);
    };
    await expect(payouts.early(event.id)).rejects.toThrow('changed while it was being sent');
    expect(h.fake.transfersTo(acct)).toHaveLength(0);
    // The job's retry reads it again and sends what the row now says.
    await payouts.early(event.id);
    expect(h.fake.transfersTo(acct).map((t) => t.amountCents)).toEqual([1200]);
    expect(await transfers(event.id)).toMatchObject([{ status: 'paid', amountCents: 1200 }]);
  });

  it('the sweeper settles transfers whose messages were lost, asking the provider first', async () => {
    const hostP = await host('Pim');
    await trust(hostP);
    const acct = (await accountOf(hostP)).providerAccountId;
    const payouts = await h.worker.resolve(Payouts);

    // 1. Sent, then the worker died, and the job went to the dead-letter queue.
    const landed = await confirmedEvent(hostP);
    h.fake.crashAfterNext('createTransfer');
    await expect(payouts.early(landed.id)).rejects.toThrow();
    // 2. The call never reached the provider, and the job went to the dead-letter queue.
    const lost = await confirmedEvent(hostP);
    h.fake.failNext('createTransfer', new Error('socket hang up') as never);
    await expect(payouts.early(lost.id)).rejects.toThrow('socket hang up');
    // 3. Cancelled; the reversal went through, then the worker died.
    const reversing = await confirmedEvent(hostP);
    await runJob('pay_payout_early', reversing.id);
    await api().post(`/v1/events/${reversing.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await dropRecoverMessages();
    await h.relay();
    h.fake.crashAfterNext('reverseTransfer');
    const [toReverse] = await transfers(reversing.id);
    await expect(payouts.recover(toReverse!.id)).rejects.toThrow();
    // 4. Cancelled; the recover message went to the dead-letter queue.
    const unrecovered = await confirmedEvent(hostP);
    await runJob('pay_payout_early', unrecovered.id);
    await api().post(`/v1/events/${unrecovered.id}/cancel`).set(hostP.auth).send({}).expect(200);
    await dropRecoverMessages();
    await h.relay();

    const status = async (eventId: string) => (await transfers(eventId)).map((t) => t.status);
    expect(await status(landed.id)).toEqual(['sending']);
    expect(await status(lost.id)).toEqual(['sending']);
    expect(await status(reversing.id)).toEqual(['reversing']);
    expect(await status(unrecovered.id)).toEqual(['paid']);

    // Too recent: a call may still be on its way.
    await sweep();
    expect(await status(landed.id)).toEqual(['sending']);
    expect(await status(lost.id)).toEqual(['sending']);
    expect(await status(reversing.id)).toEqual(['reversing']);

    for (const e of [landed, lost, reversing, unrecovered]) await age(e.id);
    await sweep();
    expect(await status(landed.id)).toEqual(['paid']);
    expect(await status(lost.id)).toEqual(['paid']);
    expect(await status(reversing.id)).toEqual(['reversed']);
    expect(await status(unrecovered.id)).toEqual(['reversed']);
    // One transfer each, and each reversal made once.
    const byEvent = async (eventId: string) =>
      providerTransfer(acct, (await transfers(eventId))[0]!.id);
    expect(h.fake.transfersTo(acct)).toHaveLength(4);
    expect(await byEvent(landed.id)).toMatchObject({ amountCents: 1500, reversedCents: 0 });
    expect(await byEvent(lost.id)).toMatchObject({ amountCents: 1500, reversedCents: 0 });
    expect(await byEvent(reversing.id)).toMatchObject({ amountCents: 1500, reversedCents: 1500 });
    expect(await byEvent(unrecovered.id)).toMatchObject({ reversedCents: 1500 });
    expect(await payable(landed.id)).toBe(-1500);
    expect(await payable(lost.id)).toBe(-1500);
    expect(await payable(reversing.id)).toBe(0);
    expect(await payable(unrecovered.id)).toBe(0);
  });

  it('reconciles transfers and reversals', async () => {
    const rec = await h.worker.resolve(Reconciliation);
    const run = await rec.run({ start: t0, end: new Date(Date.now() + 60_000) });
    expect(run).toMatchObject({ status: 'ok' });
    const summary = run!.summary as { provider: { transfersCents: number } };
    expect(summary.provider.transfersCents).toBeLessThan(0);
  });
});
