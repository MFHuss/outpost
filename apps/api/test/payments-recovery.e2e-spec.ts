// Payments that get no answer, arrive late or are handled in part: the bug hunt
// of 2026-12-16 (charge side) and the follow-ups from the review of #57.
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { PAYMENT_PROVIDER, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');
const { OutboxService } = await import('../src/outbox/outbox.service.js');

describe('M3 payments: recovery (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, addCard, player, paidEvent, join, leave, part, runJob, ledgerFor, payable } =
    h;

  const worker = () => h.worker.resolve(PaymentsWorker);
  const noAnswer = () => new ProviderUnknownOutcome('The request timed out');
  const keyed = (op: string, key: string) =>
    h.fake.calls().filter((c) => c.op === op && c.idempotencyKey === key).length;
  const job = (kind: string, name: string) =>
    h.prisma.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
  const eventOf = (id: string) => h.prisma.event.findUniqueOrThrow({ where: { id } });
  const notices = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((m) => (m.payload as { notice: string }).notice);

  /** A confirmed event with one person charged and `free` spots left. */
  async function confirmed(name: string, free = 1) {
    const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 + free });
    const first = await player(`${name} First`);
    await join(first, event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    await h.deliverWebhooks();
    return { event, first };
  }

  async function waitFor(eventId: string, name: string) {
    const p = await player(name);
    expect((await join(p, eventId).expect(200)).body).toMatchObject({ status: 'waitlisted' });
    return p;
  }

  const latest = async (eventId: string, p: Person) => (await part(eventId, p.id)).payments.at(-1)!;

  // B010, B011: nothing placed an on-session payment again.
  describe('an on-session payment the provider never answered', () => {
    it('is placed again under the same key, once', async () => {
      const { event } = await confirmed('Ada');
      const late = await player('Ada');
      h.fake.failNext('createPayment', noAnswer());
      const { body } = await join(late, event.id).expect(200);
      expect(body).toMatchObject({ status: 'going', paymentState: 'hold_pending' });
      const pay = await latest(event.id, late);
      expect(pay).toMatchObject({ status: 'pending', providerPaymentIntentId: null });

      await runJob('pay_place_retry', pay.id);
      const row = await part(event.id, late.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
      expect(row.payments).toHaveLength(1);
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(2);
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
      expect((await job('pay_place_retry', pay.id))?.status).toBe('cancelled');
      // The job's message delivered again places nothing.
      await (await worker()).jobDue((await job('pay_place_retry', pay.id))!.id);
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(2);
      expect(await payable(event.id)).toBe(-3000);
    });

    it('a charge whose answer was lost is read back, not made twice', async () => {
      const { event } = await confirmed('Bo');
      const late = await player('Bo');
      h.fake.crashAfterNext('createPayment');
      await join(late, event.id).expect(200);
      const pay = await latest(event.id, late);
      expect(pay.status).toBe('pending');

      await runJob('pay_place_retry', pay.id);
      expect(await part(event.id, late.id)).toMatchObject({ paymentState: 'captured' });
      await h.deliverWebhooks();
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(2);
    });

    it('keeps trying, then gives the spot to the waitlist; a charge that landed after all is refunded', async () => {
      const { event } = await confirmed('Cy');
      const late = await player('Cy');
      h.fake.crashAfterNext('createPayment');
      await join(late, event.id).expect(200);
      const waiter = await waitFor(event.id, 'Cy Waiting');
      const pay = await latest(event.id, late);

      // Still no answer: the next try is booked before each call.
      const provider = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER, { strict: false });
      provider.createPayment = async () => {
        throw noAnswer();
      };
      try {
        await runJob('pay_place_retry', pay.id);
      } finally {
        delete (provider as Partial<typeof h.fake>).createPayment;
      }
      const next = await job('pay_place_retry', pay.id);
      expect(next?.status).toBe('scheduled');
      expect(next!.runAt.getTime()).toBeGreaterThan(Date.now());
      expect(await part(event.id, late.id)).toMatchObject({ paymentState: 'hold_pending' });

      await h.prisma.payment.update({
        where: { id: pay.id },
        data: { createdAt: new Date(Date.now() - 16 * 60_000) },
      });
      const calls = keyed('createPayment', pay.idempotencyKey);
      // The provider's list does not show the first call yet (else it is found here,
      // and the person keeps the spot: payments-followups.e2e-spec.ts).
      provider.findPayment = async () => null;
      try {
        await runJob('pay_place_retry', pay.id);
      } finally {
        delete (provider as Partial<typeof h.fake>).findPayment;
      }
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(calls);
      let row = await part(event.id, late.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      // Told at once, but "still checking" rather than "you weren't charged": just as well.
      expect(await notices(row.id)).toContain('hold_fix_expired');
      expect((await part(event.id, waiter.id)).offerExpiresAt).not.toBeNull();
      expect((await eventOf(event.id)).committedCount).toBe(1);

      // The first call had gone through: its webhook arrives now.
      await h.deliverWebhooks();
      row = await part(event.id, late.id);
      expect(row.status).toBe('cancelled');
      expect(row.payments.at(-1)).toMatchObject({
        status: 'captured',
        refunds: [{ reason: 'no_spot', amountCents: 1650, status: 'succeeded' }],
      });
      expect(await payable(event.id)).toBe(-1500);
      // The webhook answered it ("refunded"); the second lookup adds nothing.
      expect(await notices(row.id)).toContain('checked_refunded');
      await runJob('pay_place_recheck', pay.id);
      expect(await notices(row.id)).not.toContain('checked_not_charged');
      expect((await notices(row.id)).filter((n) => n === 'checked_refunded')).toHaveLength(1);
    });

    it('a new card for a failed hold goes back to "fix your card" until the deadline already set', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 2 });
      const a = await player('Di', 'insufficient_funds');
      await join(a, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      const { holdFixBy } = await part(event.id, a.id);
      const card = await addCard(a, 'visa');
      h.fake.failNext('createPayment', noAnswer());
      const { body } = await api()
        .post(`/v1/events/${event.id}/payment/fix`)
        .set(a.auth)
        .send({ paymentMethodId: card.id })
        .expect(200);
      expect(body).toMatchObject({ paymentState: 'hold_pending' });

      const pay = await latest(event.id, a);
      await h.prisma.payment.update({
        where: { id: pay.id },
        data: { createdAt: new Date(Date.now() - 16 * 60_000) },
      });
      await runJob('pay_place_retry', pay.id);
      const row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
      expect(row.holdFixBy).toEqual(holdFixBy);
    });

    it('does not place a payment for someone who has left', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player('Ed');
      h.fake.failNext('createPayment', noAnswer());
      await join(a, event.id).expect(200);
      const pay = await latest(event.id, a);
      await leave(a, event.id).expect(200);
      await (await worker()).jobDue((await job('pay_place_retry', pay.id))!.id);
      await runJob('pay_place_retry', pay.id);
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(1);
      expect(await latest(event.id, a)).toMatchObject({ status: 'canceled' });
    });
  });

  // Follow-ups 1 and 2 from the review of #57.
  describe('a cancel refused because the payment is processing', () => {
    async function lateJoiner(name: string) {
      const { event } = await confirmed(name);
      const late = await player(name, 'authentication_required');
      await join(late, event.id).expect(200);
      const waiter = await waitFor(event.id, `${name} Waiting`);
      const pay = await latest(event.id, late);
      return { event, late, waiter, pay, piId: pay.providerPaymentIntentId! };
    }

    it('the timeout looks again, under a new key, and then frees the spot', async () => {
      const { event, late, waiter, pay, piId } = await lateJoiner('Flo');
      h.fake.beforeNext('cancelPayment', async () => h.fake.moveTo(piId, 'processing'));
      await runJob('pay_action_timeout', pay.id);
      expect(await part(event.id, late.id)).toMatchObject({ paymentState: 'hold_pending' });
      const again = await job('pay_action_timeout', pay.id);
      expect(again?.status).toBe('scheduled');
      expect(again!.runAt.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);

      // The bank asks the person again, and nobody answers.
      h.fake.moveTo(piId, 'requires_action');
      await runJob('pay_action_timeout', pay.id);
      expect(h.fake.paymentIntent(piId).status).toBe('canceled');
      expect(keyed('cancelPayment', `cancel:${pay.id}`)).toBe(0);
      expect(await part(event.id, late.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      expect((await part(event.id, waiter.id)).offerExpiresAt).not.toBeNull();
      expect((await job('pay_action_timeout', pay.id))?.status).toBe('cancelled');
    });

    it('a hold that lands after its cancel was refused is still cancelled', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player('Gil', 'authentication_required');
      await join(a, event.id).expect(200);
      const pay = await latest(event.id, a);
      const piId = pay.providerPaymentIntentId!;
      await leave(a, event.id).expect(200);
      h.fake.beforeNext('cancelPayment', async () => h.fake.moveTo(piId, 'processing'));
      await h.relay();
      expect(h.fake.paymentIntent(piId).status).toBe('processing');

      // The hold lands. The provider replays the refusal under the first key.
      h.fake.confirmAgain(piId);
      await h.deliverWebhooks();
      expect(h.fake.paymentIntent(piId).status).toBe('canceled');
      expect(await latest(event.id, a)).toMatchObject({ status: 'canceled' });
      expect(await part(event.id, a.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
    });
  });

  // Follow-up 3 from the review of #57.
  describe('leaving a confirmed event when nothing was paid and nothing is on its way', () => {
    const preview = (p: Person, eventId: string) =>
      api().get(`/v1/events/${eventId}/payment/cancel-preview`).set(p.auth);

    async function expectLeavesFree(eventId: string, p: Person, waiter: Person) {
      const { body } = await preview(p, eventId).expect(200);
      expect(body).toMatchObject({ paidCents: 0, refundCents: 0, waitsForRefill: false });
      await leave(p, eventId).expect(200);
      expect(await part(eventId, p.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
        holdFixBy: null,
      });
      expect((await part(eventId, waiter.id)).offerExpiresAt).not.toBeNull();
      expect((await eventOf(eventId)).committedCount).toBe(1);
    }

    it('during an unfinished 3-D Secure step: free, and a step finished anyway is refunded', async () => {
      const { event } = await confirmed('Hal');
      const late = await player('Hal', 'authentication_required');
      await join(late, event.id).expect(200);
      const waiter = await waitFor(event.id, 'Hal Waiting');
      const pay = await latest(event.id, late);
      await expectLeavesFree(event.id, late, waiter);

      // They finish the step in another tab before the cancel reaches the provider.
      h.fake.completeAction(pay.providerPaymentIntentId!);
      await h.relay();
      await h.deliverWebhooks();
      expect(await latest(event.id, late)).toMatchObject({
        status: 'captured',
        refunds: [{ reason: 'no_spot', amountCents: 1650, status: 'succeeded' }],
      });
      expect(await payable(event.id)).toBe(-1500);
    });

    it('during the "fix your card" minutes after a declined step', async () => {
      const { event } = await confirmed('Ina');
      const late = await player('Ina', 'authentication_required');
      await join(late, event.id).expect(200);
      const waiter = await waitFor(event.id, 'Ina Waiting');
      h.fake.failAction((await latest(event.id, late)).providerPaymentIntentId!);
      await h.deliverWebhooks();
      const row = await part(event.id, late.id);
      expect(row.paymentState).toBe('hold_failed');
      await expectLeavesFree(event.id, late, waiter);
      expect((await job('pay_hold_fix', row.id))?.status).toBe('cancelled');
    });

    it('is still refused while a charge has no answer', async () => {
      const { event } = await confirmed('Jo');
      const late = await player('Jo');
      h.fake.failNext('createPayment', noAnswer());
      await join(late, event.id).expect(200);
      await preview(late, event.id).expect(409);
      const { body } = await leave(late, event.id).expect(409);
      expect(body).toMatchObject({ code: 'payment_in_progress' });
    });
  });

  // B104. Completion marks only captured people `attended` (OQ-21); a capture
  // that lands after it marks them then.
  describe('a payment that lands after the event is over', () => {
    /** Confirmed with the captures queued; the worker has not run them yet. */
    async function queuedCaptures(name: string) {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const a = await player(name);
      await join(a, event.id).expect(200);
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      return { event, a, pay: await latest(event.id, a) };
    }

    it('a queued capture is still made, and the host is owed it', async () => {
      const { event, a, pay } = await queuedCaptures('Kim');
      // Completes the event first, then drains the queue.
      await runJob('event_complete', event.id);
      expect((await eventOf(event.id)).status).toBe('completed');
      const row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'attended', paymentState: 'captured' });
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
      expect(row.payments[0]!.refunds).toEqual([]);
      expect(await payable(event.id)).toBe(-1500);
      expect(await notices(row.id)).toEqual(['charged_after']);
    });

    it('a capture that fails then tells the host and leaves the attendance alone', async () => {
      const { event, a, pay } = await queuedCaptures('Lou');
      h.fake.expireHold(pay.providerPaymentIntentId!);
      h.fake.takeEvents();
      await runJob('event_complete', event.id);
      const row = await part(event.id, a.id);
      // Never paid, so never counted as having gone (OQ-21).
      expect(row).toMatchObject({ status: 'going', paymentState: 'capture_failed' });
      // Added in one transaction, so in no set order.
      expect((await notices(row.id)).sort()).toEqual([
        'capture_failed_host_after',
        'not_charged_after',
      ]);
      expect((await eventOf(event.id)).committedCount).toBe(1);
    });

    it('a late charge reported after the event is kept, not refunded', async () => {
      const { event } = await confirmed('Mia');
      const late = await player('Mia');
      h.fake.crashAfterNext('createPayment');
      await join(late, event.id).expect(200);
      await runJob('event_complete', event.id);
      await h.deliverWebhooks();
      const row = await part(event.id, late.id);
      expect(row).toMatchObject({ status: 'attended', paymentState: 'captured' });
      expect(row.payments[0]).toMatchObject({ status: 'captured', refunds: [] });
      expect(await payable(event.id)).toBe(-3000);
    });
  });

  // B082: one transaction for everyone rolled back as a whole, on every retry.
  describe('a large event, handled in batches', () => {
    const NAMES = ['Nia', 'Oz', 'Pam', 'Raj', 'Sue'];
    let peoplePerTx: number;
    beforeAll(async () => {
      const w = await worker();
      peoplePerTx = w.peoplePerTx;
      w.peoplePerTx = 2;
    });
    afterAll(async () => {
      (await worker()).peoplePerTx = peoplePerTx;
    });

    /** Makes the worker's nth message of one type fail, as a transaction that ran out of time would. */
    async function failOnNth(type: string, n: number, run: () => Promise<unknown>) {
      const outbox = h.worker.get(OutboxService, { strict: false });
      const add = outbox.add.bind(outbox) as (...args: unknown[]) => Promise<void>;
      let seen = 0;
      outbox.add = (async (...args: unknown[]) => {
        if (args[1] === type && ++seen === n) throw new Error('Transaction timed out');
        return add(...args);
      }) as typeof outbox.add;
      try {
        await expect(run()).rejects.toThrow('Transaction timed out');
      } finally {
        delete (outbox as Partial<typeof outbox>).add;
      }
    }

    async function fullEvent(minSpots: number, startsIn = 10 * DAY) {
      const event = await paidEvent(await host(), startsIn, { minSpots, maxSpots: 8 });
      const people: Person[] = [];
      for (const name of NAMES) {
        const p = await player(name);
        await join(p, event.id).expect(200);
        people.push(p);
      }
      return { event, people };
    }
    const states = async (eventId: string) =>
      (await h.prisma.participation.findMany({ where: { eventId } })).map((p) => p.paymentState);

    it('the hold window keeps what it did, and the rest follows', async () => {
      const { event, people } = await fullEvent(2);
      await failOnNth('payments.place_hold', 4, async () => (await worker()).holdWindow(event.id));
      expect((await states(event.id)).filter((s) => s === 'hold_pending')).toHaveLength(2);
      expect((await job('pay_hold_window', event.id))?.status).toBe('scheduled');

      await runJob('pay_hold_window', event.id);
      for (const p of people) {
        const row = await part(event.id, p.id);
        expect(row.paymentState).toBe('held');
        expect(row.payments).toHaveLength(1);
      }
      expect((await job('pay_hold_window', event.id))?.status).toBe('cancelled');
    });

    it('go/no-go: the decision stands, and the rest of the captures follow', async () => {
      const { event, people } = await fullEvent(2, 4 * DAY);
      // One more without a working hold: loses the spot, in whichever batch.
      const broke = await player('Tia', 'authentication_required');
      await join(broke, event.id).expect(200);
      await failOnNth('payments.capture', 4, async () => (await worker()).goNoGo(event.id));
      expect((await eventOf(event.id)).status).toBe('confirmed');
      expect((await job('pay_go_no_go', event.id))?.status).toBe('scheduled');

      // Someone joins in between on a charge of their own: not go/no-go's to judge.
      const late = await player('Uli', 'authentication_required');
      await join(late, event.id).expect(200);

      await runJob('pay_go_no_go', event.id);
      for (const p of people) {
        const row = await part(event.id, p.id);
        expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
        expect(h.fake.capturedFor('payment_id', row.payments[0]!.id)).toHaveLength(1);
      }
      expect(await part(event.id, broke.id)).toMatchObject({
        status: 'cancelled',
        paymentState: 'released',
      });
      expect(await part(event.id, late.id)).toMatchObject({
        status: 'going',
        paymentState: 'hold_pending',
      });
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(5);
      expect((await job('pay_go_no_go', event.id))?.status).toBe('cancelled');
    });

    it('go/no-go right before the start: the rest of the captures still follow', async () => {
      const { event, people } = await fullEvent(2, 4 * DAY);
      await h.moveEvent(event.id, new Date(Date.now() + 90_000), new Date());
      // The booked job has fired: it is this very run. Only a new booking resumes it.
      await h.prisma.scheduledJob.updateMany({
        where: { scheduleName: `pay_go_no_go-${event.id}` },
        data: { status: 'done' },
      });
      await failOnNth('payments.capture', 4, async () => (await worker()).goNoGo(event.id));
      expect((await eventOf(event.id)).status).toBe('confirmed');
      expect((await job('pay_go_no_go', event.id))?.status).toBe('scheduled');

      await runJob('pay_go_no_go', event.id);
      for (const p of people) {
        expect(await part(event.id, p.id)).toMatchObject({ paymentState: 'captured' });
      }
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'capture')).toHaveLength(5);
    });

    it('not enough people: everyone is released and told once', async () => {
      const { event, people } = await fullEvent(6, 4 * DAY);
      await failOnNth('payments.cancel', 4, async () => (await worker()).goNoGo(event.id));
      expect((await eventOf(event.id)).status).toBe('not_happening');

      await runJob('pay_go_no_go', event.id);
      for (const p of people) {
        const row = await part(event.id, p.id);
        expect(row.paymentState).toBe('released');
        expect(row.payments[0]!.status).toBe('canceled');
        expect((await notices(row.id)).filter((n) => n === 'not_happening')).toHaveLength(1);
      }
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('not enough people, and someone deletes their account before their batch: the hold is cancelled', async () => {
      const { event, people } = await fullEvent(6, 4 * DAY);
      await failOnNth('payments.cancel', 1, async () => (await worker()).goNoGo(event.id));
      const [a] = people;
      await api().post('/v1/me/delete-account').set(a!.auth).send({ confirm: true }).expect(204);
      await runJob('pay_go_no_go', event.id);
      const pay = await latest(event.id, a!);
      expect(pay.status).toBe('canceled');
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!).status).toBe('canceled');
    });
  });
});
