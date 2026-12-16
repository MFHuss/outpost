// M3 part 2: saved cards, holds, go/no-go, capture and release, with the fake
// provider and its failure injection (duplicate webhooks, a worker killed
// mid-call, a hold that expires before capture).
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { ProviderUnknownOutcome } = await import('../src/payments/provider/types.js');

describe('M3 payments: holds, go/no-go, capture (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const {
    api,
    host,
    addCard,
    player,
    paidBody,
    paidEvent,
    join,
    part,
    runJob,
    ledgerFor,
    payable,
  } = h;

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

    // Review of #49: the provider's failure webhook can be recorded before the
    // API records its own answer (the API waits on the event's lock meanwhile).
    it('gives the spot back on a decline whose webhook was recorded first', async () => {
      const event = await paidEvent(await host(), 3 * DAY);
      const a = await player('Hedy', 'declined');
      const createPayment = h.fake.createPayment.bind(h.fake);
      // A failure here would replace the decline, and the join would answer 200
      // (an error with no answer): kept apart and reported as itself instead.
      let webhookError: unknown;
      h.fake.createPayment = async (...args: Parameters<typeof createPayment>) => {
        h.fake.createPayment = createPayment;
        try {
          return await createPayment(...args);
        } finally {
          await h.deliverWebhooks().catch((error: unknown) => {
            webhookError = error;
          });
        }
      };
      const res = await join(a, event.id);
      if (webhookError) {
        throw new Error(
          `The decline's webhook, delivered inside createPayment, failed, so the join could not see the decline: ${String(webhookError)}`,
        );
      }
      expect(res.status).toBe(402);
      expect(res.body).toMatchObject({ code: 'card_declined' });
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.committedCount).toBe(0);
      // No "fix your card" notice for an on-session decline, and no deadline
      // left for a spot that went back (reviews of #51).
      const { id: participationId } = await part(event.id, a.id);
      const notices = await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
      });
      expect(notices.map((n) => (n.payload as { notice: string }).notice)).not.toContain(
        'hold_failed',
      );
      const fix = await h.prisma.scheduledJob.findUnique({
        where: { scheduleName: `pay_hold_fix-${participationId}` },
      });
      expect(fix?.status ?? 'none').not.toBe('scheduled');
    });

    // Follow-up to #51: only `canceled` rows had a late hold cancelled.
    it('a hold that arrives for a failed payment whose spot is gone is cancelled at the provider', async () => {
      // Four days out: short notice, and listed after the events suite's own
      // three-day event in explore when both e2e passes share a database.
      const event = await paidEvent(await host(), 4 * DAY);
      const a = await player('Ulla', 'authentication_required');
      await join(a, event.id).expect(200);
      const payment = (await part(event.id, a.id)).payments.at(-1)!;
      const piId = payment.providerPaymentIntentId!;
      h.fake.failAction(piId);
      await h.deliverWebhooks();
      const failed = await part(event.id, a.id);
      expect(failed).toMatchObject({ paymentState: 'hold_failed' });
      await h.prisma.participation.update({
        where: { id: failed.id },
        data: { holdFixBy: new Date(Date.now() - 1000) },
      });
      await runJob('pay_hold_fix', failed.id);
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });

      // The person confirms the intent again from the page they left open.
      h.fake.confirmAgain(piId);
      expect(h.fake.paymentIntent(piId).status).toBe('requires_capture');
      await h.deliverWebhooks();
      expect(h.fake.paymentIntent(piId).status).toBe('canceled');
      expect(keyed('cancelPayment', `cancel:${payment.id}`)).toBe(1);
      const row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      expect(row.payments.at(-1)).toMatchObject({ status: 'failed' });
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

      await api().post('/v1/me/delete-account').set(hostP.auth).send({ confirm: true }).expect(204);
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
  // Second review of #51: an on-session payment that fails however it is
  // recorded frees the spot, and the waitlist gets its offer.
  describe('an on-session payment that fails outside the request', () => {
    const notices = async (participationId: string) =>
      (
        await h.prisma.outboxMessage.findMany({
          where: { messageType: 'notifications.payment', aggregateId: participationId },
          orderBy: { createdAt: 'asc' },
        })
      ).map((m) => (m.payload as { notice: string }).notice);

    /** A confirmed event made full by a late joiner whose card asks for 3-D Secure, with someone waiting. */
    async function lateJoinerWithWaiter(name: string) {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 2 });
      await join(await player(`${name} First`), event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      const late = await player(name, 'authentication_required');
      const { body } = await join(late, event.id).expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_pending', action: expect.anything() });
      const waiter = await player(`${name} Waiting`);
      expect((await join(waiter, event.id).expect(200)).body).toMatchObject({
        status: 'waitlisted',
      });
      const row = await part(event.id, late.id);
      const payment = row.payments.at(-1)!;
      return { event, late, waiter, row, payment, piId: payment.providerPaymentIntentId! };
    }

    /** Short deadline and no notice; once it passes, the spot goes to the person waiting. */
    async function expectFreed(eventId: string, lateId: string, waiterId: string) {
      const row = await part(eventId, lateId);
      expect(row).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
      expect(row.holdFixBy!.getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
      expect(await notices(row.id)).not.toContain('hold_failed');
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { holdFixBy: new Date(Date.now() - 1000) },
      });
      await runJob('pay_hold_fix', row.id);
      expect(await part(eventId, lateId)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      expect((await part(eventId, waiterId)).offerExpiresAt).not.toBeNull();
    }

    it('3-D Secure fails and the webhook reports it', async () => {
      const { event, late, waiter, piId } = await lateJoinerWithWaiter('Kofi');
      h.fake.failAction(piId);
      await h.deliverWebhooks();
      await expectFreed(event.id, late.id, waiter.id);
    });

    it('3-D Secure fails and the app reads the payment again', async () => {
      const { event, late, waiter, piId, payment } = await lateJoinerWithWaiter('Lena');
      h.fake.failAction(piId);
      h.fake.takeEvents();
      const { body } = await api()
        .post(`/v1/payments/${payment.id}/refresh`)
        .set(late.auth)
        .expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_failed' });
      await expectFreed(event.id, late.id, waiter.id);
    });

    it('a new card for a failed hold fails 3-D Secure: the deadline already set still frees the spot', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const a = await player('Milo', 'insufficient_funds');
      await join(a, event.id).expect(200);
      const waiter = await player('Milo Waiting');
      expect((await join(waiter, event.id).expect(200)).body).toMatchObject({
        status: 'waitlisted',
      });
      await runJob('pay_hold_window', event.id);
      const failed = await part(event.id, a.id);
      expect(failed.paymentState).toBe('hold_failed');

      const card = await addCard(a, 'authentication_required');
      const { body } = await api()
        .post(`/v1/events/${event.id}/payment/fix`)
        .set(a.auth)
        .send({ paymentMethodId: card.id })
        .expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_pending', action: expect.anything() });
      const retry = (await part(event.id, a.id)).payments.at(-1)!;
      h.fake.failAction(retry.providerPaymentIntentId!);
      await h.deliverWebhooks();

      const row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
      expect(row.holdFixBy).toEqual(failed.holdFixBy);
      // One notice, from the off-session failure; none for the attempt made on the page.
      expect((await notices(row.id)).filter((n) => n === 'hold_failed')).toHaveLength(1);
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { holdFixBy: new Date(Date.now() - 1000) },
      });
      await runJob('pay_hold_fix', row.id);
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      expect((await part(event.id, waiter.id)).offerExpiresAt).not.toBeNull();
    });

    // Follow-up to #51: the tests above run go/no-go early, so `goNoGoAt` is
    // still ahead. These put it in the past, as in production.
    describe('after the go/no-go time', () => {
      const pastGoNoGo = (eventId: string) =>
        h.prisma.event.update({
          where: { id: eventId },
          data: { goNoGoAt: new Date(Date.now() - HOUR) },
        });

      it('a confirmed event: a failed 3-D Secure step leaves a fix window that is still open and works', async () => {
        const { event, late, waiter, piId } = await lateJoinerWithWaiter('Rhea');
        await pastGoNoGo(event.id);
        h.fake.failAction(piId);
        await h.deliverWebhooks();
        // The app reads the state: "Update it by" a time still ahead, not the go/no-go time.
        const { body } = await api()
          .get(`/v1/events/${event.id}/payment/me`)
          .set(late.auth)
          .expect(200);
        expect(body).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
        const by = new Date(body.holdFixBy).getTime();
        expect(by).toBeGreaterThan(Date.now() + 4 * 60_000);
        expect(by).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
        // And the fix it offers is accepted: a new charge on another card.
        const card = await addCard(late, 'visa');
        const { body: fixed } = await api()
          .post(`/v1/events/${event.id}/payment/fix`)
          .set(late.auth)
          .send({ paymentMethodId: card.id })
          .expect(200);
        expect(fixed).toMatchObject({ status: 'going', paymentState: 'captured' });
        expect((await part(event.id, waiter.id)).offerExpiresAt).toBeNull();
      });

      it('a confirmed event: a decline whose webhook and the job poller run before the request answers is still a 402', async () => {
        const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 2 });
        await join(await player('Sami First'), event.id).expect(200);
        await runJob('pay_hold_window', event.id);
        await runJob('pay_go_no_go', event.id);
        await pastGoNoGo(event.id);
        const late = await player('Sami', 'declined');
        const createPayment = h.fake.createPayment.bind(h.fake);
        h.fake.createPayment = async (...args: Parameters<typeof createPayment>) => {
          h.fake.createPayment = createPayment;
          try {
            return await createPayment(...args);
          } finally {
            // Between the provider's answer and the API recording it: the
            // failure webhook is recorded, then the job poller runs.
            await h.deliverWebhooks();
            await h.runJobs();
          }
        };
        const res = await join(late, event.id).expect(402);
        expect(res.body).toMatchObject({ code: 'card_declined' });
        const row = await part(event.id, late.id);
        expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
        expect(await notices(row.id)).not.toContain('hold_fix_expired');
        const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
        expect(ev.committedCount).toBe(1);
      });

      it('an open event whose go/no-go is due: a failed 3-D Secure step frees the spot at once', async () => {
        const event = await paidEvent(await host(), 4 * DAY);
        const a = await player('Tove', 'authentication_required');
        const { body } = await join(a, event.id).expect(200);
        expect(body).toMatchObject({ paymentState: 'hold_pending', action: expect.anything() });
        // The go/no-go time has passed and its job has not run yet.
        await pastGoNoGo(event.id);
        const payment = (await part(event.id, a.id)).payments.at(-1)!;
        h.fake.failAction(payment.providerPaymentIntentId!);
        h.fake.takeEvents();
        const { body: after } = await api()
          .post(`/v1/payments/${payment.id}/refresh`)
          .set(a.auth)
          .expect(200);
        expect(after).toMatchObject({ paymentState: 'released' });
        expect(await part(event.id, a.id)).toMatchObject({
          status: 'cancelled',
          paymentState: 'released',
          holdFixBy: null,
        });
      });
    });
  });

  // Follow-up to #51: the preview said "free" while leaving was refused.
  it('the cancel preview on a confirmed event with the payment still on its way says what leaving says', async () => {
    const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 3 });
    await join(await player('Vera First'), event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    const late = await player('Vera');
    // The charge goes through at the provider; the answer never reaches us.
    h.fake.crashAfterNext('createPayment');
    const { body } = await join(late, event.id).expect(200);
    expect(body).toMatchObject({ status: 'going', paymentState: 'hold_pending' });

    const preview = await api()
      .get(`/v1/events/${event.id}/payment/cancel-preview`)
      .set(late.auth)
      .expect(409);
    expect(preview.body).toMatchObject({ code: 'payment_in_progress' });
    const left = await h.leave(late, event.id).expect(409);
    expect(left.body).toMatchObject({ code: 'payment_in_progress' });

    // Once the charge lands, the preview gives the policy's outcome.
    await h.deliverWebhooks();
    const { body: after } = await api()
      .get(`/v1/events/${event.id}/payment/cancel-preview`)
      .set(late.auth)
      .expect(200);
    expect(after.paidCents).toBe(1650);
  });

  // Follow-up to #51: an on-session payment whose 3-D Secure step is never
  // finished gets no provider event at all, so a timeout gives the spot back.
  describe('a 3-D Secure step that is never finished', () => {
    const notices = async (participationId: string) =>
      (
        await h.prisma.outboxMessage.findMany({
          where: { messageType: 'notifications.payment', aggregateId: participationId },
        })
      ).map((m) => (m.payload as { notice: string }).notice);
    const timeoutJob = (paymentId: string) =>
      h.prisma.scheduledJob.findUniqueOrThrow({
        where: { scheduleName: `pay_action_timeout-${paymentId}` },
      });

    /** A confirmed event made full by a late joiner who is asked for 3-D Secure, with someone waiting. */
    async function confirmedWithLateJoiner(name: string, opts: { startsAt?: Date } = {}) {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 2 });
      await join(await player(`${name} First`), event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      await h.deliverWebhooks();
      if (opts.startsAt) await h.moveEvent(event.id, opts.startsAt);
      const late = await player(name, 'authentication_required');
      const { body } = await join(late, event.id).expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_pending', action: expect.anything() });
      const waiter = await player(`${name} Waiting`);
      expect((await join(waiter, event.id).expect(200)).body).toMatchObject({
        status: 'waitlisted',
      });
      const payment = (await part(event.id, late.id)).payments.at(-1)!;
      return { event, late, waiter, payment, piId: payment.providerPaymentIntentId! };
    }

    /** The intent was cancelled at the provider, the spot went back, and the next person waiting has the offer. */
    async function expectReleased(eventId: string, userId: string, nextId: string, piId: string) {
      const row = await part(eventId, userId);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      expect(row.payments.at(-1)).toMatchObject({ status: 'canceled' });
      expect(h.fake.paymentIntent(piId).status).toBe('canceled');
      expect(await notices(row.id)).toContain('hold_fix_expired');
      expect((await part(eventId, nextId)).offerExpiresAt).not.toBeNull();
    }

    it('abandoned on a confirmed event: the intent is cancelled and the spot goes to the waitlist', async () => {
      const { event, late, waiter, payment, piId } = await confirmedWithLateJoiner('Noor');
      const job = await timeoutJob(payment.id);
      expect(job.status).toBe('scheduled');
      expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
      expect(job.runAt.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
      // Nothing happens until then: no provider event arrives for a step never finished.
      const events = await h.deliverWebhooks();
      expect(events.filter((e) => e.type.startsWith('payment_intent.'))).toEqual([]);
      expect(await part(event.id, late.id)).toMatchObject({ paymentState: 'hold_pending' });

      await runJob('pay_action_timeout', payment.id);
      await expectReleased(event.id, late.id, waiter.id, piId);
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.committedCount).toBe(1);
    });

    it('abandoned on a waitlist offer: the next person waiting is offered the spot', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const first = await player('Omar First');
      await join(first, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      const offered = await player('Omar', 'authentication_required');
      const next = await player('Omar Next');
      for (const p of [offered, next]) {
        expect((await join(p, event.id).expect(200)).body).toMatchObject({ status: 'waitlisted' });
      }
      await h.leave(first, event.id).expect(200);
      expect((await part(event.id, offered.id)).offerExpiresAt).not.toBeNull();

      const { body } = await join(offered, event.id).expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_pending', action: expect.anything() });
      const payment = (await part(event.id, offered.id)).payments.at(-1)!;
      expect((await timeoutJob(payment.id)).status).toBe('scheduled');

      await runJob('pay_action_timeout', payment.id);
      await expectReleased(event.id, offered.id, next.id, payment.providerPaymentIntentId!);
    });

    it('finished just before the timeout: the charge is recorded and the spot kept', async () => {
      // The event starts in 10 minutes: the timeout is never later than the start.
      const startsAt = new Date(Date.now() + 10 * 60_000);
      const { event, late, waiter, payment, piId } = await confirmedWithLateJoiner('Pia', {
        startsAt,
      });
      expect((await timeoutJob(payment.id)).runAt).toEqual(startsAt);
      // The person finishes the step while the timeout asks to cancel: the
      // provider settles the charge first and refuses the cancel.
      h.fake.beforeNext('cancelPayment', async () => {
        h.fake.completeAction(piId);
      });
      await runJob('pay_action_timeout', payment.id);
      await h.deliverWebhooks();

      const row = await part(event.id, late.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
      expect(row.payments.at(-1)).toMatchObject({ status: 'captured', refunds: [] });
      expect(h.fake.paymentIntent(piId).status).toBe('succeeded');
      expect((await part(event.id, waiter.id)).offerExpiresAt).toBeNull();
      expect(await notices(row.id)).not.toContain('hold_fix_expired');
      // Over, so it does not crowd explore for the suites that run after this one.
      await h.moveEvent(event.id, new Date(Date.now() - 3 * HOUR));
    });

    it('a success that lands after the spot went back is refunded in full', async () => {
      const { event, late, waiter, payment, piId } = await confirmedWithLateJoiner('Quinn');
      await runJob('pay_action_timeout', payment.id);
      await expectReleased(event.id, late.id, waiter.id, piId);

      h.fake.confirmAgain(piId);
      await h.deliverWebhooks();
      const row = await part(event.id, late.id);
      expect(row.status).toBe('cancelled');
      const paid = row.payments.at(-1)!;
      expect(paid.status).toBe('captured');
      expect(paid.refunds).toMatchObject([{ reason: 'no_spot', amountCents: paid.amountCents }]);
      // The person waiting keeps the offer.
      expect((await part(event.id, waiter.id)).offerExpiresAt).not.toBeNull();
    });
  });
});
