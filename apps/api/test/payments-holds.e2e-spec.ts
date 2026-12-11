// M3 part 2: saved cards, holds, go/no-go, capture and release, with the fake
// provider and its failure injection (duplicate webhooks, a worker killed
// mid-call, a hold that expires before capture).
import request from 'supertest';
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { JobRunner } = await import('../src/worker/jobs-runtime.js');
const { ACCOUNTS } = await import('../src/payments/ledger.js');
const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { ProviderUnknownOutcome } = await import('../src/payments/provider/types.js');

type Card = 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';

describe('M3 payments: holds, go/no-go, capture (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const api = () => request(h.server());

  /** A host with a payout account that can take payouts (Connect onboarding is part 4). */
  async function host(name = 'Maya'): Promise<Person> {
    const p = await h.person(name);
    await h.prisma.paymentAccount.create({
      data: {
        userId: p.id,
        provider: 'fake',
        providerAccountId: `acct_test_${p.id}`,
        status: 'active',
        detailsSubmitted: true,
        payoutsEnabled: true,
      },
    });
    return p;
  }

  async function addCard(p: Person, card: Card = 'visa') {
    const { body: setup } = await api()
      .post('/v1/me/payment-methods/setup')
      .set(p.auth)
      .expect(200);
    const { body } = await api()
      .post('/v1/payments/fake/confirm-setup')
      .set(p.auth)
      .send({ setupIntentId: setup.setupIntentId, card })
      .expect(200);
    return body as { id: string; last4: string; isDefault: boolean };
  }

  async function player(name: string, card: Card = 'visa') {
    const p = await h.person(name);
    const c = await addCard(p, card);
    return { ...p, cardId: c.id };
  }

  function paidBody(startsInMs: number, overrides: Record<string, unknown> = {}) {
    return {
      title: 'Saturday futsal, paid court',
      description: 'Indoor court at the Genesis Centre. Price covers the court rental.',
      venueId: h.venueId,
      startsAt: new Date(Date.now() + startsInMs).toISOString(),
      durationMinutes: 90,
      minSpots: 2,
      maxSpots: 10,
      visibility: 'open',
      locationReveal: 'public',
      tagIds: [h.tagIds.soccer],
      repeat: 'none',
      priceCents: 1500,
      refundPolicy: 'full_until_48h',
      ...overrides,
    };
  }

  async function paidEvent(hostP: Person, startsInMs = 10 * DAY, overrides = {}) {
    const { body: draft } = await api()
      .post('/v1/events')
      .set(hostP.auth)
      .send(paidBody(startsInMs, overrides))
      .expect(201);
    const { body } = await api().post(`/v1/events/${draft.id}/publish`).set(hostP.auth).expect(200);
    return body as { id: string; slug: string; price: { allInCents: number; goNoGoAt: string } };
  }

  const join = (p: Person, eventId: string, body: Record<string, unknown> = {}) =>
    api().post(`/v1/events/${eventId}/participation`).set(p.auth).send(body);

  const part = (eventId: string, userId: string) =>
    h.prisma.participation.findUniqueOrThrow({
      where: { eventId_userId: { eventId, userId } },
      include: { payments: { orderBy: { attempt: 'asc' } } },
    });

  /** Runs one of the event's payment jobs as if its time had come, then drains the outbox. */
  async function runJob(kind: string, name: string) {
    const job = await h.prisma.scheduledJob.findUniqueOrThrow({
      where: { scheduleName: `${kind}-${name}` },
    });
    const runner = await h.worker.resolve(JobRunner);
    await runner.run(job.id, job.runAt);
    await h.relay();
  }

  const ledgerFor = (eventId: string) =>
    h.prisma.ledgerTransaction.findMany({ where: { eventId }, include: { entries: true } });

  async function payable(eventId: string) {
    const rows = await h.prisma.ledgerEntry.findMany({
      where: { account: ACCOUNTS.hostPayable(eventId) },
    });
    return rows.reduce((s, r) => s + r.amountCents, 0);
  }

  /** Calls the fake provider saw for one operation under one idempotency key. */
  const keyed = (op: string, key: string) =>
    h.fake.calls().filter((c) => c.op === op && c.idempotencyKey === key).length;

  describe('publishing', () => {
    it('needs a payout account, then shows the all-in price', async () => {
      const noAccount = await h.person('Priya');
      const { body: draft } = await api()
        .post('/v1/events')
        .set(noAccount.auth)
        .send(paidBody(10 * DAY))
        .expect(201);
      const refused = await api()
        .post(`/v1/events/${draft.id}/publish`)
        .set(noAccount.auth)
        .expect(409);
      expect(refused.body.code).toBe('payout_account_required');

      const event = await paidEvent(await host());
      // $15.00 plus the 10% placeholder fee.
      expect(event.price).toMatchObject({ allInCents: 1650, currency: 'CAD' });
      const jobs = await h.prisma.scheduledJob.findMany({ where: { eventId: event.id } });
      expect(jobs.map((j) => j.kind)).toEqual(
        expect.arrayContaining(['pay_hold_window', 'pay_go_no_go']),
      );
    });

    it('locks the price once published', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP);
      const res = await api()
        .patch(`/v1/events/${event.id}`)
        .set(hostP.auth)
        .send({ priceCents: 900 })
        .expect(409);
      expect(res.body.code).toBe('paid_terms_locked');
    });
  });

  describe('cards', () => {
    it('saves cards, keeps one default, and refuses to remove a card in use', async () => {
      const p = await h.person('Jordan');
      const first = await addCard(p);
      const second = await addCard(p, 'visa');
      expect(first.isDefault).toBe(true);
      expect(second.isDefault).toBe(false);

      const { body: after } = await api()
        .post(`/v1/me/payment-methods/${second.id}/default`)
        .set(p.auth)
        .expect(200);
      expect(after.filter((c: { isDefault: boolean }) => c.isDefault)).toEqual([
        expect.objectContaining({ id: second.id }),
      ]);

      const event = await paidEvent(await host());
      await join(p, event.id, { paymentMethodId: second.id }).expect(200);
      const busy = await api()
        .delete(`/v1/me/payment-methods/${second.id}`)
        .set(p.auth)
        .expect(409);
      expect(busy.body.code).toBe('card_in_use');
      await api().delete(`/v1/me/payment-methods/${first.id}`).set(p.auth).expect(200);
    });

    it('asks for a card before committing to a paid event', async () => {
      const p = await h.person('Tomas');
      const event = await paidEvent(await host());
      const res = await join(p, event.id).expect(409);
      expect(res.body.code).toBe('card_required');
    });
  });

  describe('a commit well ahead of the event', () => {
    it('holds three days before go/no-go, then captures when the minimum is met', async () => {
      const event = await paidEvent(await host());
      const a = await player('Avery');
      const b = await player('Bea');

      const { body } = await join(a, event.id).expect(200);
      expect(body).toMatchObject({ status: 'going', paymentState: 'committed' });
      await join(b, event.id).expect(200);
      // Nothing is charged or held at commit time.
      expect((await part(event.id, a.id)).payments).toHaveLength(0);

      await runJob('pay_hold_window', event.id);
      for (const p of [a, b]) {
        const row = await part(event.id, p.id);
        expect(row.paymentState).toBe('held');
        expect(row.payments).toMatchObject([{ status: 'held', amountCents: 1650 }]);
      }

      await runJob('pay_go_no_go', event.id);
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.status).toBe('confirmed');
      for (const p of [a, b]) {
        const row = await part(event.id, p.id);
        expect(row.paymentState).toBe('captured');
        expect(row.payments[0]!.status).toBe('captured');
      }

      // Double entry: each capture owes the host the price, Outpost the fee.
      const txs = await ledgerFor(event.id);
      for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      expect(txs.filter((t) => t.kind === 'capture')).toHaveLength(2);
      expect(await payable(event.id)).toBe(-3000);

      // Webhooks for the same holds and captures arrive afterwards: nothing changes.
      await h.deliverWebhooks();
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(2);
      expect(
        await h.prisma.outboxMessage.count({
          where: {
            messageType: 'notifications.payment',
            payload: { path: ['notice'], equals: 'happening' },
          },
        }),
      ).toBeGreaterThanOrEqual(2);
    });

    it('releases every hold and charges nobody when the minimum is not met', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 3 });
      const a = await player('Casey');
      await join(a, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      expect((await part(event.id, a.id)).paymentState).toBe('held');

      await runJob('pay_go_no_go', event.id);
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.status).toBe('not_happening');
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('released');
      expect(row.payments[0]!.status).toBe('canceled');
      expect(h.fake.paymentIntent(row.payments[0]!.providerPaymentIntentId!)?.status).toBe(
        'canceled',
      );
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('lets people leave for free before go/no-go, releasing the hold', async () => {
      const event = await paidEvent(await host());
      const a = await player('Dev');
      await join(a, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await api().delete(`/v1/events/${event.id}/participation`).set(a.auth).expect(200);
      await h.relay();
      const row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      expect(row.payments[0]!.status).toBe('canceled');
    });
  });

  describe('a failed hold', () => {
    it('keeps the spot for 24 hours and takes a new card', async () => {
      const event = await paidEvent(await host());
      const a = await player('Eli', 'insufficient_funds');
      await join(a, event.id).expect(200);
      await runJob('pay_hold_window', event.id);

      let row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
      expect(row.holdFixBy!.getTime()).toBeGreaterThan(Date.now() + 23 * HOUR);

      const good = await addCard(a, 'visa');
      const { body } = await api()
        .post(`/v1/events/${event.id}/payment/fix`)
        .set(a.auth)
        .send({ paymentMethodId: good.id })
        .expect(200);
      expect(body.paymentState).toBe('held');
      row = await part(event.id, a.id);
      expect(row.payments.map((p) => [p.attempt, p.status])).toEqual([
        [1, 'failed'],
        [2, 'held'],
      ]);
      // The deadline job is gone.
      const fix = await h.prisma.scheduledJob.findUnique({
        where: { scheduleName: `pay_hold_fix-${row.id}` },
      });
      expect(fix?.status).toBe('cancelled');
    });

    it('releases the spot when the 24 hours run out', async () => {
      const event = await paidEvent(await host());
      const a = await player('Fern', 'declined');
      await join(a, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('hold_failed');

      // The deadline passes.
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { holdFixBy: new Date(Date.now() - 1000) },
      });
      await runJob('pay_hold_fix', row.id);
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.committedCount).toBe(0);
    });
  });

  describe('short notice (hold window already open)', () => {
    it('places the hold while the person is on the page', async () => {
      const event = await paidEvent(await host(), 3 * DAY);
      const a = await player('Gus');
      const { body } = await join(a, event.id).expect(200);
      expect(body.paymentState).toBe('held');
    });

    it('gives the spot back on a decline, with a 402', async () => {
      const event = await paidEvent(await host(), 3 * DAY);
      const a = await player('Hana', 'declined');
      const res = await join(a, event.id).expect(402);
      expect(res.body).toMatchObject({ code: 'card_declined', reason: 'card_declined' });
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.committedCount).toBe(0);
    });

    it('hands back a 3-D Secure step, then holds once it is done', async () => {
      const event = await paidEvent(await host(), 3 * DAY);
      const a = await player('Iris', 'authentication_required');
      const { body } = await join(a, event.id).expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_pending' });
      expect(body.action).toMatchObject({
        paymentId: expect.any(String),
        clientSecret: expect.any(String),
      });

      const { body: after } = await api()
        .post(`/v1/payments/${body.action.paymentId}/fake/complete-action`)
        .set(a.auth)
        .expect(200);
      expect(after).toMatchObject({ paymentState: 'held' });
      expect(after.action).toBeUndefined();
    });
  });

  describe('failure injection', () => {
    it('a duplicate webhook delivery changes nothing', async () => {
      const event = await paidEvent(await host(), 3 * DAY, { minSpots: 1 });
      const a = await player('Jun');
      await join(a, event.id).expect(200);
      await runJob('pay_go_no_go', event.id);
      const events = h.fake.takeEvents();
      const captured = events.find((e) => e.type === 'payment_intent.succeeded');
      expect(captured).toBeDefined();
      for (let i = 0; i < 2; i++) {
        // Each delivery is a new HTTP request with the same event id.
        const { body, signature } = h.fake.sign(captured!);
        const res = await api()
          .post('/v1/payments/webhook')
          .set('content-type', 'application/json')
          .set('stripe-signature', signature)
          .send(body)
          .expect(200);
        expect(res.body.duplicate).toBe(i === 1);
      }
      await h.relay();
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(1);
    });

    /** How often the outbox tried a payments message for this payment. */
    const attempts = async (type: string, paymentId: string) =>
      (
        await h.prisma.outboxMessage.findFirstOrThrow({
          where: { messageType: type, aggregateId: paymentId },
        })
      ).attempts;

    it('a worker killed after the hold call: the retry replays the key, one hold', async () => {
      const event = await paidEvent(await host());
      const a = await player('Kai');
      await join(a, event.id).expect(200);

      h.fake.crashAfterNext('createPayment');
      // The place_hold message fails after the provider took the call; the outbox
      // tries it again, and the same idempotency key returns the same hold.
      await runJob('pay_hold_window', event.id);
      await h.relay();
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('held');
      expect(row.payments).toHaveLength(1);
      const pay = row.payments[0]!;
      expect(await attempts('payments.place_hold', pay.id)).toBe(2);
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(2);
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('requires_capture');

      // Its webhooks arrive late and change nothing.
      await h.deliverWebhooks();
      expect((await part(event.id, a.id)).payments).toHaveLength(1);
    });

    it('a webhook alone finds a payment whose id we never recorded', async () => {
      const event = await paidEvent(await host());
      const a = await player('Kit');
      await join(a, event.id).expect(200);
      h.fake.takeEvents();
      await runJob('pay_hold_window', event.id);
      // As if the worker died after the call and before recording anything: the
      // row is pending with no PaymentIntent id, and no retry is coming.
      const pay = (await part(event.id, a.id)).payments[0]!;
      await h.prisma.payment.update({
        where: { id: pay.id },
        data: { status: 'pending', providerPaymentIntentId: null, providerChargeId: null },
      });
      await h.prisma.participation.update({
        where: { id: pay.participationId },
        data: { paymentState: 'hold_pending' },
      });

      // Stripe's webhook carries metadata.payment_id.
      await h.deliverWebhooks();
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('held');
      expect(row.payments[0]!.providerPaymentIntentId).toBe(pay.providerPaymentIntentId);
    });

    it('a worker killed mid-capture: the retry captures once and posts once', async () => {
      const event = await paidEvent(await host(), 3 * DAY, { minSpots: 1 });
      const a = await player('Lee');
      await join(a, event.id).expect(200);

      h.fake.crashAfterNext('capturePayment');
      await runJob('pay_go_no_go', event.id);
      await h.relay(); // the outbox retries the capture message
      const row = await part(event.id, a.id);
      const pay = row.payments[0]!;
      expect(row.paymentState).toBe('captured');
      expect(pay.status).toBe('captured');
      expect(await attempts('payments.capture', pay.id)).toBe(2);
      expect(keyed('capturePayment', `capture:${pay.id}`)).toBe(2);

      await h.deliverWebhooks();
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(1);
      expect(await payable(event.id)).toBe(-1500);
    });

    it('an expired hold: capture fails, the spot is released, the event stays confirmed', async () => {
      const event = await paidEvent(await host(), 3 * DAY, { minSpots: 1 });
      const a = await player('Mo');
      const b = await player('Noor');
      await join(a, event.id).expect(200);
      await join(b, event.id).expect(200);
      const held = (await part(event.id, b.id)).payments[0]!;
      // The authorisation lapses, and its webhook has not reached us yet.
      h.fake.expireHold(held.providerPaymentIntentId!);
      h.fake.takeEvents();

      await runJob('pay_go_no_go', event.id);
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.status).toBe('confirmed');
      expect(await part(event.id, a.id)).toMatchObject({ paymentState: 'captured' });
      const rowB = await part(event.id, b.id);
      expect(rowB).toMatchObject({ status: 'cancelled', paymentState: 'capture_failed' });
      expect(rowB.payments[0]!.status).toBe('failed');
      expect(ev.committedCount).toBe(1);
      expect(await payable(event.id)).toBe(-1500);
    });
  });

  // A payment may only act on the spot it belongs to (review of 2026-12-11).
  describe('a payment and the spot it belongs to', () => {
    // Short notice (go/no-go in two days). Four days out, so these events sort
    // after the ones other suites look for in Explore.
    const worker = () => h.worker.resolve(PaymentsWorker);
    const captures = async (eventId: string) =>
      (await ledgerFor(eventId)).filter((t) => t.kind === 'capture');
    const leave = (p: Person, eventId: string) =>
      api().delete(`/v1/events/${eventId}/participation`).set(p.auth);
    const cancelEvent = (p: Person, eventId: string) =>
      api().post(`/v1/events/${eventId}/cancel`).set(p.auth).send({});

    it('refuses a host cancel while the captures are on their way', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
      const a = await player('Odile');
      await join(a, event.id).expect(200);

      // Go/no-go confirms and queues the capture. The worker has not handled it yet.
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      expect((await part(event.id, a.id)).payments[0]!.status).toBe('held');
      const refused = await cancelEvent(hostP, event.id).expect(409);
      expect(refused.body.code).toBe('cancel_after_charge_unavailable');

      await h.relay();
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.status).toBe('confirmed');
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'going',
        paymentState: 'captured',
      });
      expect(await captures(event.id)).toHaveLength(1);
    });

    it('a capture message for a cancelled event charges nobody', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
      const a = await player('Pascal');
      await join(a, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;
      expect(pay.status).toBe('held');

      // The host cancels before go/no-go: the hold's cancel is queued, not yet handled.
      await cancelEvent(hostP, event.id).expect(200);
      expect(await (await worker()).capture(pay.id)).toBe('skipped');
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('requires_capture');

      await h.relay();
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('released');
      expect(row.payments[0]!.status).toBe('canceled');
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('leaving and coming back: the old hold cannot fail or double the new one', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player('Quinn');
      await join(a, event.id).expect(200);
      const first = (await part(event.id, a.id)).payments[0]!;
      expect(first.status).toBe('held');

      // Leaves (the first hold's cancel is queued) and comes back on a second hold
      // before the worker has handled that cancel.
      await leave(a, event.id).expect(200);
      await join(a, event.id).expect(200);
      let row = await part(event.id, a.id);
      expect(row.payments.map((p) => p.status)).toEqual(['held', 'held']);
      const second = row.payments[1]!;

      // The first hold's cancel now runs. It must not read as "the hold failed".
      await h.relay();
      row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'held', holdFixBy: null });
      expect(row.payments.map((p) => p.status)).toEqual(['canceled', 'held']);
      expect(
        await h.prisma.scheduledJob.count({
          where: { scheduleName: `pay_hold_fix-${row.id}`, status: 'scheduled' },
        }),
      ).toBe(0);

      await runJob('pay_go_no_go', event.id);
      row = await part(event.id, a.id);
      expect(row.paymentState).toBe('captured');
      expect(row.payments.map((p) => p.status)).toEqual(['canceled', 'captured']);
      expect(h.fake.paymentIntent(first.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(h.fake.paymentIntent(second.providerPaymentIntentId!)?.status).toBe('succeeded');
      expect(await captures(event.id)).toHaveLength(1);
      expect(await payable(event.id)).toBe(-1500);
    });

    it('go/no-go captures only the current hold when an old one is still waiting for its cancel', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player('Rania');
      await join(a, event.id).expect(200);
      await leave(a, event.id).expect(200);
      await join(a, event.id).expect(200);
      const [first, second] = (await part(event.id, a.id)).payments;
      expect([first!.status, second!.status]).toEqual(['held', 'held']);

      // Both rows are still held when go/no-go runs. A capture message for the
      // old one, however it got queued, is refused.
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      expect(await (await worker()).capture(first!.id)).toBe('skipped');
      expect(h.fake.paymentIntent(first!.providerPaymentIntentId!)?.status).toBe(
        'requires_capture',
      );

      await h.relay();
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('captured');
      expect(row.payments.map((p) => p.status)).toEqual(['canceled', 'captured']);
      expect(await captures(event.id)).toHaveLength(1);
      expect(await payable(event.id)).toBe(-1500);
    });
  });

  // Review of 2026-12-11, finding A: every way a paid event or a paid spot ends
  // goes through the payments side, not only the host's cancel.
  describe('paid events and spots ended outside the host cancel', () => {
    const worker = () => h.worker.resolve(PaymentsWorker);
    const cancels = (paymentId: string) => keyed('cancelPayment', `cancel:${paymentId}`);

    async function moderator() {
      const m = await h.person('Mod');
      await h.prisma.userRole.create({ data: { userId: m.id, role: 'moderator' } });
      return m;
    }

    async function balanced(eventId: string) {
      for (const t of await ledgerFor(eventId)) {
        expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      }
    }

    it('a moderator removes a confirmed event: the queued capture charges nobody, the hold is cancelled once', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
      const a = await player('Sol');
      await join(a, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;
      // Go/no-go confirms and queues the capture; the worker has not run it yet.
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');

      const reporter = await h.person('Reporter');
      const { body: report } = await api()
        .post('/v1/reports')
        .set(reporter.auth)
        .send({ targetType: 'event', targetId: event.id, reason: 'fraud' })
        .expect(201);
      const mod = await moderator();
      await api()
        .post(`/v1/admin/reports/${report.id}/actions`)
        .set(mod.auth)
        .send({ action: 'remove_content', reason: 'Not a real event.' })
        .expect(200);
      await h.relay();

      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('released');
      expect(row.payments[0]!.status).toBe('canceled');
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(cancels(pay.id)).toBe(1);
      expect(keyed('capturePayment', `capture:${pay.id}`)).toBe(0);
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('a suspended host: holds on their upcoming paid event are cancelled once', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 2 });
      const a = await player('Tam');
      await join(a, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;
      expect(pay.status).toBe('held');

      const mod = await moderator();
      await api()
        .post(`/v1/admin/users/${hostP.id}/suspend`)
        .set(mod.auth)
        .send({ reason: 'Repeated no-shows with paid guests.' })
        .expect(200);
      await h.relay();

      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(cancels(pay.id)).toBe(1);
      expect((await part(event.id, a.id)).paymentState).toBe('released');
      // Go/no-go was called off with the event.
      expect(await (await worker()).goNoGo(event.id)).toBe('skipped');
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('the host deletes their account: holds on their paid event are cancelled once', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 2 });
      const a = await player('Uma');
      await join(a, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;

      await api()
        .post('/v1/me/delete-account')
        .set(hostP.auth)
        .send({ confirm: true })
        .expect(204);
      await h.relay();

      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(cancels(pay.id)).toBe(1);
      expect((await part(event.id, a.id)).paymentState).toBe('released');
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('a ticket holder deletes their account: their hold is cancelled once and the spot goes back', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 2 });
      const a = await player('Vic');
      const b = await player('Wen');
      await join(a, event.id).expect(200);
      await join(b, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;

      await api().post('/v1/me/delete-account').set(a.auth).send({ confirm: true }).expect(204);
      await h.relay();

      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(cancels(pay.id)).toBe(1);
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.committedCount).toBe(1);
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('a ticket holder deletes their account with the capture queued: nobody is charged', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player('Xan');
      const b = await player('Yara');
      await join(a, event.id).expect(200);
      await join(b, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');

      await api().post('/v1/me/delete-account').set(a.auth).send({ confirm: true }).expect(204);
      await h.relay();

      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('canceled');
      expect(keyed('capturePayment', `capture:${pay.id}`)).toBe(0);
      expect(await part(event.id, b.id)).toMatchObject({ paymentState: 'captured' });
      expect(await payable(event.id)).toBe(-1500);
      await balanced(event.id);
    });
  });

  // Review of 2026-12-11, finding C: "a request with this key is in progress" is
  // not a refusal. Two copies of one message must not record a failure for money
  // that moved.
  describe('an idempotency conflict at the provider', () => {
    const worker = () => h.worker.resolve(PaymentsWorker);
    const inProgress = () =>
      new ProviderUnknownOutcome('Another request with this idempotency key is in progress');

    it('a duplicate capture message: the loser retries, one capture, the spot stays', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player('Zed');
      await join(a, event.id).expect(200);
      const pay = (await part(event.id, a.id)).payments[0]!;
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');

      // Two copies of the capture message run at once. This one meets the key
      // in use; the other copy's capture succeeds at the provider, and its
      // answer has not been recorded yet.
      h.fake.failNext('capturePayment', inProgress());
      await expect((await worker()).capture(pay.id)).rejects.toBeInstanceOf(ProviderUnknownOutcome);
      await h.fake.capturePayment(pay.providerPaymentIntentId!, `capture:${pay.id}`);
      let row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'held' });
      expect(row.payments[0]!.status).toBe('held');

      // The queue's retry (and the late webhook) replay the key: one capture.
      await h.relay();
      await h.deliverWebhooks();
      row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
      expect(row.payments[0]!.status).toBe('captured');
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(1);
      expect(await payable(event.id)).toBe(-1500);
    });

    it('a duplicate place_hold message: the row is not marked failed, one hold', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1 });
      const a = await player('Abe');
      await join(a, event.id).expect(200);
      await (await worker()).holdWindow(event.id);
      const pay = (await part(event.id, a.id)).payments[0]!;
      expect(pay.status).toBe('pending');

      h.fake.failNext('createPayment', inProgress());
      await expect((await worker()).placeHold(pay.id)).rejects.toBeInstanceOf(
        ProviderUnknownOutcome,
      );
      expect((await part(event.id, a.id)).payments[0]!.status).toBe('pending');

      await h.relay();
      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('held');
      expect(row.payments).toHaveLength(1);
      expect(row.payments[0]!.status).toBe('held');
      expect(h.fake.paymentIntent(row.payments[0]!.providerPaymentIntentId!)?.status).toBe(
        'requires_capture',
      );
    });
  });

  it('reports whether payments are on', async () => {
    const { body } = await api().get('/v1/payments/config').expect(200);
    expect(body).toEqual({ enabled: true, provider: 'fake', serviceFeeBps: 1000, currency: 'CAD' });
  });
});
