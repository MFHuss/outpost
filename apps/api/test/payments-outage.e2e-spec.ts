// Payments when the provider is down for longer than the queue retries a
// message (bug hunt three, D003), and go/no-go's other loose ends (D021).
import { randomBytes, randomUUID } from 'node:crypto';
import type { EmailSender } from '../src/notifications/email.js';
import type { PushSender } from '../src/notifications/push.js';
import type { Person } from './support/payments-harness.js';

// A private home address is stored encrypted (D021 below). Set before the
// harness loads the app modules, which read the environment.
process.env.FIELD_ENCRYPTION = 'local';
process.env.LOCAL_FIELD_KEY = randomBytes(32).toString('base64');

const { DAY, HOUR, PaymentsHarness } = await import('./support/payments-harness.js');
const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { PaymentNotices } = await import('../src/payments/notices.js');
const { PaymentEngine } = await import('../src/payments/engine.js');
const { JobRunner } = await import('../src/worker/jobs-runtime.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { withMessage } = await import('../src/worker/message-context.js');
const { PAYMENT_PROVIDER, ProviderError, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');
const { checkRefundOutside, settleRefundOutside } =
  await import('../src/payments/settle-refund.js');
const { Ledger } = await import('../src/payments/ledger.js');
const { Refunds } = await import('../src/payments/refunds.js');

describe('M3 payments: provider outage (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { host, player, paidEvent, join, leave, part, runJob } = h;

  const worker = () => h.worker.resolve(PaymentsWorker);
  const job = (kind: string, name: string) =>
    h.prisma.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
  const eventOf = (id: string) => h.prisma.event.findUniqueOrThrow({ where: { id } });
  const latest = async (eventId: string, p: Person) => (await part(eventId, p.id)).payments.at(-1)!;
  const keyed = (op: string, key: string) =>
    h.fake.calls().filter((c) => c.op === op && c.idempotencyKey === key).length;
  const notices = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
      })
    ).map((m) => (m.payload as { notice: string }).notice);
  /** The payment notices queued for someone, whole, oldest first. */
  const sent = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((m) => m.payload as { notice: string; checking?: string[]; answers?: string[] });
  const engine = () => h.worker.resolve(PaymentEngine);
  const panel = async (p: Person, eventId: string) =>
    (await h.api().get(`/v1/events/${eventId}/payment/me`).set(p.auth).expect(200)).body as {
      paymentChecking: boolean;
    };
  /** The text of each email sent to `p` while `run` runs. */
  async function mailsTo(p: Person, run: () => Promise<unknown>) {
    const { email: address } = await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } });
    const emails = h.worker.get<EmailSender>(EMAIL_SENDER);
    const real = emails.send.bind(emails);
    const texts: string[] = [];
    emails.send = async (e) => {
      if (e.to === address) texts.push(e.text);
      return real(e);
    };
    try {
      await run();
    } finally {
      emails.send = real;
    }
    return texts;
  }

  /**
   * Runs `work` while every call of these kinds gets no answer, as when the
   * provider is down or unreachable. The worker's provider is the one that
   * places holds and refunds. With `firstLands`, the first call takes effect at
   * the provider and only its answer is lost.
   */
  async function outage<T>(
    ops: ('createPayment' | 'refundPayment')[],
    work: () => Promise<T>,
    opts: { firstLands?: boolean } = {},
  ) {
    const provider = h.worker.get<typeof h.fake>(PAYMENT_PROVIDER, { strict: false });
    for (const op of ops) {
      const real = (provider[op] as (...args: unknown[]) => Promise<unknown>).bind(provider);
      let landed = !opts.firstLands;
      provider[op] = (async (...args: unknown[]) => {
        if (!landed) {
          landed = true;
          provider.crashAfterNext(op);
          return real(...args);
        }
        throw new ProviderUnknownOutcome('The request timed out');
      }) as never;
    }
    try {
      return await work();
    } finally {
      for (const op of ops) delete (provider as Partial<typeof h.fake>)[op];
    }
  }

  /**
   * The queue has used up its deliveries and moved these messages to the
   * dead-letter queue. In tests the relay would otherwise hand them to the
   * worker again on its next pass, which SQS does not do.
   */
  const deadLettered = (type: 'payments.place_hold' | 'payments.refund') =>
    h.prisma.outboxMessage.updateMany({
      where: { messageType: type, publishedAt: null },
      data: { publishedAt: new Date() },
    });

  async function joined(eventId: string, name: string) {
    const p = await player(name);
    expect((await join(p, eventId).expect(200)).body).toMatchObject({ status: 'going' });
    return p;
  }

  /** The hold window opens while the provider is down, and the queue gives up on every hold. */
  async function holdWindowInOutage(eventId: string, opts: { firstLands?: boolean } = {}) {
    await outage(
      ['createPayment'],
      async () => {
        await runJob('pay_hold_window', eventId);
        await deadLettered('payments.place_hold');
      },
      opts,
    );
  }

  // D003: only the queue's own deliveries ever placed a hold or sent a refund.
  describe('holds', () => {
    it('are placed again once the provider is back, under the same key; the event is confirmed and each person charged once', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 2, maxSpots: 4 });
      const people = [await joined(event.id, 'Amara'), await joined(event.id, 'Beck')];
      await holdWindowInOutage(event.id);
      const pays = await Promise.all(people.map((p) => latest(event.id, p)));
      for (const [i, pay] of pays.entries()) {
        expect(pay).toMatchObject({ status: 'pending', providerPaymentIntentId: null });
        expect(await part(event.id, people[i]!.id)).toMatchObject({ paymentState: 'hold_pending' });
        const retry = await job('pay_hold_retry', pay.id);
        expect(retry?.status).toBe('scheduled');
        expect(retry!.runAt.getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
      }

      // Still down at the first try: the next one is booked, and nobody is told anything.
      await outage(['createPayment'], async () => {
        for (const pay of pays) await runJob('pay_hold_retry', pay.id);
      });
      for (const [i, pay] of pays.entries()) {
        expect((await job('pay_hold_retry', pay.id))?.status).toBe('scheduled');
        expect(await notices((await part(event.id, people[i]!.id)).id)).toEqual([]);
      }

      // Back: the next try places each hold.
      for (const pay of pays) await runJob('pay_hold_retry', pay.id);
      for (const [i, pay] of pays.entries()) {
        const row = await part(event.id, people[i]!.id);
        expect(row).toMatchObject({ status: 'going', paymentState: 'held' });
        expect(row.payments).toHaveLength(1);
        expect(keyed('createPayment', pay.idempotencyKey)).toBe(1);
        expect((await job('pay_hold_retry', pay.id))?.status).toBe('cancelled');
      }
      // The job's message delivered again places nothing.
      await (await worker()).jobDue((await job('pay_hold_retry', pays[0]!.id))!.id);
      expect(keyed('createPayment', pays[0]!.idempotencyKey)).toBe(1);

      await runJob('pay_go_no_go', event.id);
      await h.deliverWebhooks();
      expect((await eventOf(event.id)).status).toBe('confirmed');
      for (const [i, pay] of pays.entries()) {
        expect(await part(event.id, people[i]!.id)).toMatchObject({ paymentState: 'captured' });
        expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
      }
      expect(await h.payable(event.id)).toBe(-3000);
    });

    it('a hold that went through while its answer was lost is read back, not placed twice', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 4 });
      const p = await joined(event.id, 'Ike');
      await holdWindowInOutage(event.id, { firstLands: true });
      const pay = await latest(event.id, p);
      expect(pay).toMatchObject({ status: 'pending', providerPaymentIntentId: null });
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(1);

      await runJob('pay_hold_retry', pay.id);
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ paymentState: 'held' });
      expect(row.payments).toHaveLength(1);
      // The try sent the same key, and the provider answered with the hold it had.
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(2);

      await runJob('pay_go_no_go', event.id);
      await h.deliverWebhooks();
      expect(await part(event.id, p.id)).toMatchObject({ paymentState: 'captured' });
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
    });

    it('go/no-go waits while holds are still being tried, then decides on them', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 2, maxSpots: 4 });
      const people = [await joined(event.id, 'Chidi'), await joined(event.id, 'Dana')];
      await holdWindowInOutage(event.id);

      const before = Date.now();
      await outage(['createPayment'], async () => {
        expect(await (await worker()).goNoGo(event.id)).toBe('skipped');
      });
      expect((await eventOf(event.id)).status).toBe('open');
      const again = await job('pay_go_no_go', event.id);
      expect(again?.status).toBe('scheduled');
      expect(again!.runAt.getTime()).toBeGreaterThanOrEqual(before + 14 * 60_000);
      for (const p of people) {
        expect(await notices((await part(event.id, p.id)).id)).toEqual([]);
      }

      for (const p of people) await runJob('pay_hold_retry', (await latest(event.id, p)).id);
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      await h.relay();
      await h.deliverWebhooks();
      for (const p of people) {
        expect(await part(event.id, p.id)).toMatchObject({ paymentState: 'captured' });
        expect(h.fake.capturedFor('payment_id', (await latest(event.id, p)).id)).toHaveLength(1);
      }
    });

    it('still untried when the tries end: the spot goes at go/no-go, and the person is told it was not their card', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 4 });
      const placed = await joined(event.id, 'Esme');
      const untried = await joined(event.id, 'Farid');
      await holdWindowInOutage(event.id);
      await runJob('pay_hold_retry', (await latest(event.id, placed)).id);

      // Twelve hours of tries, all unanswered: the last one books no other.
      const pay = await latest(event.id, untried);
      await h.prisma.payment.update({
        where: { id: pay.id },
        data: { createdAt: new Date(Date.now() - 12 * HOUR - 60_000) },
      });
      await outage(['createPayment'], () => runJob('pay_hold_retry', pay.id));
      expect((await job('pay_hold_retry', pay.id))?.status).toBe('done');
      expect(keyed('createPayment', pay.idempotencyKey)).toBe(0);

      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      await h.relay();
      await h.deliverWebhooks();
      const row = await part(event.id, untried.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      expect(await notices(row.id)).toEqual(['hold_unplaced']);
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(0);
      expect(await part(event.id, placed.id)).toMatchObject({ paymentState: 'captured' });
    });

    // Review of #106 after #88, point 3: a hold still being placed again has had no
    // answer, like a payment under recheck (`checkingPayments`).
    it('the spot goes while a hold is still being tried: "still checking", then one answer', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 4 });
      const placed = await joined(event.id, 'Gita');
      const trying = await joined(event.id, 'Hamza');
      await holdWindowInOutage(event.id);
      await runJob('pay_hold_retry', (await latest(event.id, placed)).id);
      const pay = await latest(event.id, trying);
      expect((await job('pay_hold_retry', pay.id))?.status).toBe('scheduled');
      expect((await panel(trying, event.id)).paymentChecking).toBe(true);

      // Too close to the start for go/no-go to wait for the tries.
      await h.prisma.event.update({
        where: { id: event.id },
        data: { startsAt: new Date(Date.now() + 30 * 60_000) },
      });
      const mails = await mailsTo(trying, () =>
        outage(['createPayment'], async () => {
          expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
          await h.relay();
        }),
      );
      const row = await part(event.id, trying.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      expect(await sent(row.id)).toEqual([
        { participationId: row.id, notice: 'hold_unplaced', checking: [pay.id] },
      ]);
      expect(mails.join('\n')).toContain("We're still checking whether");
      expect(mails.join('\n')).not.toMatch(/weren't charged/);
      const inbox = await h.prisma.notification.findFirstOrThrow({
        where: { userId: trying.id, kind: 'payment_spot_released' },
      });
      expect(inbox.payload).toMatchObject({ paymentChecking: true });
      // The cancel the release sent marked the row cancelled and booked its
      // recheck: still being checked, one way then the other.
      expect(await latest(event.id, trying)).toMatchObject({ status: 'canceled' });
      expect((await panel(trying, event.id)).paymentChecking).toBe(true);

      await runJob('pay_place_recheck', pay.id);
      expect((await sent(row.id)).map((m) => m.notice)).toEqual([
        'hold_unplaced',
        'checked_not_charged',
      ]);
      expect((await panel(trying, event.id)).paymentChecking).toBe(false);
    });

    it('a try already on its way when the spot goes: its answer is the answer', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 4 });
      const p = await joined(event.id, 'Ines');
      await holdWindowInOutage(event.id, { firstLands: true });
      const pay = await latest(event.id, p);
      await h.prisma.event.update({
        where: { id: event.id },
        data: { startsAt: new Date(Date.now() + 30 * 60_000) },
      });
      expect(await (await worker()).goNoGo(event.id)).toBe('not_happening');
      const row = await part(event.id, p.id);
      expect(await sent(row.id)).toEqual([
        { participationId: row.id, notice: 'not_happening', checking: [pay.id] },
      ]);

      // A try that passed its checks before the release reads back the hold
      // that landed, before the release's cancel has run. The hold did go
      // through, so the answer says it is being cancelled, not that it failed
      // (review of #106, point 3).
      const mails = await mailsTo(p, async () => {
        await (await engine()).execute(pay.id, { offSession: true });
        await h.relay();
      });
      expect(await latest(event.id, p)).toMatchObject({ status: 'canceled' });
      expect((await sent(row.id)).map((m) => m.notice)).toEqual([
        'not_happening',
        'checked_hold_cancelled',
      ]);
      const answer = mails.find((m) => m.includes("We've finished checking"))!;
      expect(answer).toContain("we're cancelling the hold");
      expect(answer).not.toMatch(/didn't go through|weren't charged/);
      const inbox = await h.prisma.notification.findFirstOrThrow({
        where: { userId: p.id, kind: 'payment_not_charged' },
      });
      expect(inbox.payload).toMatchObject({ paymentHoldCancelled: true });
      await h.deliverWebhooks();
      expect(await latest(event.id, p)).toMatchObject({ status: 'canceled' });
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(0);
      expect((await panel(p, event.id)).paymentChecking).toBe(false);
      expect((await sent(row.id)).map((m) => m.notice)).toEqual([
        'not_happening',
        'checked_hold_cancelled',
      ]);
    });

    // Review of #106, point 4: `apply` returned before answering for an earlier attempt.
    it('left and joined again while the old hold was being tried: its answer still comes', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 3, maxSpots: 4 });
      const p = await joined(event.id, 'Kemal');
      await holdWindowInOutage(event.id, { firstLands: true });
      const old = await latest(event.id, p);
      expect(old).toMatchObject({ status: 'pending' });
      // Leaves and joins again before the release's cancel has run.
      await leave(p, event.id).expect(200);
      await join(p, event.id).expect(200);
      // The hold window places the new hold (its message not delivered yet).
      await (await worker()).holdWindow(event.id);
      const now = await latest(event.id, p);
      expect(now.id).not.toBe(old.id);
      await h.prisma.event.update({
        where: { id: event.id },
        data: { startsAt: new Date(Date.now() + 30 * 60_000) },
      });
      expect(await (await worker()).goNoGo(event.id)).toBe('not_happening');
      const row = await part(event.id, p.id);
      const said = await sent(row.id);
      expect(said.find((m) => m.notice === 'not_happening')).toMatchObject({
        checking: [old.id, now.id],
      });

      // The new hold is answered first; the old one is still being tried.
      await (await engine()).execute(now.id, { offSession: true });
      expect((await sent(row.id)).filter((m) => m.answers)).toEqual([]);
      // The old try reads back the hold that landed: an earlier attempt, cancelled.
      await (await engine()).execute(old.id, { offSession: true });
      expect((await sent(row.id)).filter((m) => m.answers)).toEqual([
        {
          participationId: row.id,
          notice: 'checked_hold_cancelled',
          answers: [old.id, now.id],
        },
      ]);
      await h.relay();
      await h.deliverWebhooks();
      expect(h.fake.capturedFor('payment_id', old.id)).toHaveLength(0);
      expect((await sent(row.id)).filter((m) => m.answers)).toHaveLength(1);
    });

    // Review of #123, second round, point 2: the cancel of an earlier attempt's
    // hold was not marked, so once it had run the answer said "not charged".
    it('an earlier attempt whose hold landed and was cancelled before the answer: "hold cancelled"', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 3, maxSpots: 4 });
      const p = await joined(event.id, 'Ilse');
      await holdWindowInOutage(event.id, { firstLands: true });
      const old = await latest(event.id, p);
      await leave(p, event.id).expect(200);
      await join(p, event.id).expect(200);
      await (await worker()).holdWindow(event.id);
      const now = await latest(event.id, p);
      expect(now.id).not.toBe(old.id);
      await h.prisma.event.update({
        where: { id: event.id },
        data: { startsAt: new Date(Date.now() + 30 * 60_000) },
      });
      expect(await (await worker()).goNoGo(event.id)).toBe('not_happening');
      const row = await part(event.id, p.id);

      // The old try reads back its hold first; the new one is still being tried.
      await (await engine()).execute(old.id, { offSession: true });
      expect((await sent(row.id)).filter((m) => m.answers)).toEqual([]);
      // Its cancel runs before the answer is written.
      await (await worker()).cancel(old.id);
      expect((await part(event.id, p.id)).payments.find((x) => x.id === old.id)).toMatchObject({
        status: 'canceled',
      });
      // The new card is turned down: no hold there, and the check is over.
      h.fake.failNext('createPayment', new ProviderError('Declined', 'card_declined', true));
      await (await engine()).execute(now.id, { offSession: true });
      expect((await part(event.id, p.id)).payments.find((x) => x.id === now.id)?.status).toBe(
        'failed',
      );
      expect(
        (await sent(row.id)).filter((m) => m.answers?.includes(old.id)).map((m) => m.notice),
      ).toEqual(['checked_hold_cancelled']);
    });

    // Review of #106 after #88, point 4: the job runner marks the job `done` when it
    // hands it to the queue, before `retryHold` books the next try.
    it('a try that is running at go/no-go still counts, for a limited time', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 4 });
      const p = await joined(event.id, 'Jun');
      await holdWindowInOutage(event.id);
      const pay = await latest(event.id, p);
      const retry = (await job('pay_hold_retry', pay.id))!;
      // Handed to the queue (the message is not delivered yet).
      expect(await (await h.worker.resolve(JobRunner)).run(retry.id, retry.runAt)).toBe('done');
      expect((await job('pay_hold_retry', pay.id))?.status).toBe('done');

      expect(await (await worker()).goNoGo(event.id)).toBe('skipped');
      expect((await eventOf(event.id)).status).toBe('open');
      expect(await part(event.id, p.id)).toMatchObject({
        status: 'going',
        paymentState: 'hold_pending',
      });
      expect((await panel(p, event.id)).paymentChecking).toBe(true);
      // A run handed over longer ago than the queue's deliveries take has died.
      const name = `pay_hold_retry-${pay.id}`;
      await h.prisma
        .$executeRaw`UPDATE scheduled_jobs SET updated_at = now() - interval '16 minutes' WHERE schedule_name = ${name}`;
      expect((await panel(p, event.id)).paymentChecking).toBe(false);
      await h.prisma
        .$executeRaw`UPDATE scheduled_jobs SET updated_at = now() WHERE schedule_name = ${name}`;

      // The provider is back when the handler runs: the hold is placed, then confirmed.
      await h.relay();
      expect(await part(event.id, p.id)).toMatchObject({ paymentState: 'held' });
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      await h.relay();
      await h.deliverWebhooks();
      expect(await part(event.id, p.id)).toMatchObject({ paymentState: 'captured' });
      expect(await notices((await part(event.id, p.id)).id)).toEqual(['happening']);
    });
  });

  describe('refunds', () => {
    async function confirmedPair(name: string) {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 2, maxSpots: 4 });
      const a = await joined(event.id, `${name} A`);
      await joined(event.id, `${name} B`);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      await h.deliverWebhooks();
      return { event, a };
    }
    const refundOf = async (eventId: string, p: Person) =>
      (await part(eventId, p.id)).payments.at(-1)!.refunds[0]!;

    it('are sent again once the provider is back, under the same key, once', async () => {
      const { event, a } = await confirmedPair('Gus');
      await outage(['refundPayment'], async () => {
        await leave(a, event.id).expect(200);
        await h.relay();
        await deadLettered('payments.refund');
      });
      const refund = await refundOf(event.id, a);
      expect(refund).toMatchObject({ status: 'pending', providerRefundId: null });
      const retry = await job('pay_refund_retry', refund.id);
      expect(retry?.status).toBe('scheduled');
      expect(retry!.runAt.getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);

      // Still down at the first try: the next one is booked.
      await outage(['refundPayment'], () => runJob('pay_refund_retry', refund.id));
      expect((await job('pay_refund_retry', refund.id))?.status).toBe('scheduled');
      expect((await refundOf(event.id, a)).status).toBe('pending');

      await runJob('pay_refund_retry', refund.id);
      expect(await refundOf(event.id, a)).toMatchObject({ status: 'succeeded' });
      expect(keyed('refundPayment', refund.idempotencyKey)).toBe(1);
      // The try booked before the call finds nothing more to send.
      await runJob('pay_refund_retry', refund.id);
      expect(keyed('refundPayment', refund.idempotencyKey)).toBe(1);
      expect((await job('pay_refund_retry', refund.id))?.status).toBe('done');
    });

    it('a refund made while its answer was lost is read back, not made twice', async () => {
      const { event, a } = await confirmedPair('Jo');
      await outage(
        ['refundPayment'],
        async () => {
          await leave(a, event.id).expect(200);
          await h.relay();
          await deadLettered('payments.refund');
        },
        { firstLands: true },
      );
      const refund = await refundOf(event.id, a);
      expect(refund).toMatchObject({ status: 'pending', providerRefundId: null });
      expect(keyed('refundPayment', refund.idempotencyKey)).toBe(1);

      await runJob('pay_refund_retry', refund.id);
      expect(await refundOf(event.id, a)).toMatchObject({ status: 'succeeded' });
      expect(keyed('refundPayment', refund.idempotencyKey)).toBe(2);
      const pay = (await part(event.id, a.id)).payments.at(-1)!;
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!).amountRefunded).toBe(
        refund.amountCents,
      );
    });

    it('stop after twelve hours, leaving the refund pending for a person', async () => {
      const { event, a } = await confirmedPair('Hana');
      await outage(['refundPayment'], async () => {
        await leave(a, event.id).expect(200);
        await h.relay();
        await deadLettered('payments.refund');
        const refund = await refundOf(event.id, a);
        await h.prisma.scheduledJob.update({
          where: { scheduleName: `pay_refund_retry-${refund.id}` },
          data: {
            payload: {
              refundId: refund.id,
              retrySince: new Date(Date.now() - 12 * HOUR - 60_000).toISOString(),
            },
          },
        });
        await runJob('pay_refund_retry', refund.id);
      });
      const refund = await refundOf(event.id, a);
      expect(refund.status).toBe('pending');
      expect((await job('pay_refund_retry', refund.id))?.status).toBe('done');
      expect(keyed('refundPayment', refund.idempotencyKey)).toBe(0);
    });

    // Review of #106, point 1: a refund given up on stayed `pending`, and payouts
    // hold back pending refunds, with no supported way out.
    describe('given up on, then settled by staff', () => {
      /** A refund sent during an outage whose tries have all run, `ago` before now. */
      async function givenUp(name: string, opts: { firstLands?: boolean } = {}) {
        const { event, a } = await confirmedPair(name);
        await outage(
          ['refundPayment'],
          async () => {
            await leave(a, event.id).expect(200);
            await h.relay();
            await deadLettered('payments.refund');
          },
          opts,
        );
        const refund = await refundOf(event.id, a);
        return { event, a, refund };
      }
      async function triesEnd(refundId: string) {
        const name = `pay_refund_retry-${refundId}`;
        await h.prisma.scheduledJob.update({
          where: { scheduleName: name },
          data: {
            payload: {
              refundId,
              retrySince: new Date(Date.now() - 12 * HOUR - 16 * 60_000).toISOString(),
            },
          },
        });
        await outage(['refundPayment'], () => runJob('pay_refund_retry', refundId));
        expect((await job('pay_refund_retry', refundId))?.status).toBe('done');
      }
      /** The last run handed over longer ago than a try can take. */
      const runEnded = (refundId: string) =>
        h.prisma
          .$executeRaw`UPDATE scheduled_jobs SET updated_at = now() - interval '16 minutes' WHERE schedule_name = ${`pay_refund_retry-${refundId}`}`;
      const settle = async (
        refundId: string,
        provider: Pick<typeof h.fake, 'findRefund'> = h.fake,
      ) =>
        settleRefundOutside(
          h.prisma,
          new Ledger(),
          { refundId, paidBy: 'outpost', reason: 'e-transfer sent by support' },
          { provider, refunds: await h.worker.resolve(Refunds) },
        );
      const check = async (refundId: string) =>
        checkRefundOutside(h.prisma, refundId, {
          provider: h.fake,
          refunds: await h.worker.resolve(Refunds),
        });
      const ledgerKeys = async (eventId: string) =>
        (await h.ledgerFor(eventId)).map((t) => t.idempotencyKey);

      it('only once the tries are over and the provider has no record; then it is never sent', async () => {
        const { event, refund } = await givenUp('Kofi');
        await expect(settle(refund.id)).rejects.toThrow('still being tried');
        await triesEnd(refund.id);
        // The last run was handed over a moment ago: it may still be calling.
        await expect(settle(refund.id)).rejects.toThrow('may still be running');
        await runEnded(refund.id);

        // Checked first, before anyone pays by hand: clear, and nothing recorded.
        await expect(check(refund.id)).resolves.toMatchObject({ outcome: 'clear' });
        expect((await h.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
          'pending',
        );
        expect(await ledgerKeys(event.id)).not.toContain(`refund_settled:${refund.id}`);
        await expect(settle(refund.id)).resolves.toMatchObject({ eventId: event.id });
        const row = await h.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
        expect(row.status).toBe('succeeded');
        // Nothing in the app sends it any more, whatever runs again.
        await h.worker.resolve(Refunds).then((r) => r.execute(refund.id));
        await runJob('pay_refund_retry', refund.id);
        expect(keyed('refundPayment', refund.idempotencyKey)).toBe(0);
        await expect(settle(refund.id)).rejects.toThrow('settled already');
      });

      // Review of #123, point 1: found at the provider, it stayed `pending` for good.
      it('found at the provider, refunded: recorded as the webhook would, not settled', async () => {
        const { event, a, refund } = await givenUp('Lena', { firstLands: true });
        await triesEnd(refund.id);
        await runEnded(refund.id);
        // The check staff run before paying finds it and records it.
        const result = await check(refund.id);
        expect(result).toMatchObject({ outcome: 'found', status: 'succeeded' });
        expect(result.message).toContain('recorded as refunded');
        expect(result.message).toContain('If you already paid them yourself, get that back');
        const row = await refundOf(event.id, a);
        expect(row).toMatchObject({ status: 'succeeded', providerRefundId: expect.any(String) });
        const keys = await ledgerKeys(event.id);
        expect(keys.filter((k) => k === `refund:${refund.id}`)).toHaveLength(1);
        expect(keys).not.toContain(`refund_settled:${refund.id}`);
        const pay = (await part(event.id, a.id)).payments.at(-1)!;
        expect(await notices(pay.participationId)).toContain('refunded');
        expect(h.fake.paymentIntent(pay.providerPaymentIntentId!).amountRefunded).toBe(
          refund.amountCents,
        );
        // Once only: the webhook arriving after changes nothing, and staff can't settle it.
        await h.deliverWebhooks();
        await h.relay();
        expect(
          (await ledgerKeys(event.id)).filter((k) => k === `refund:${refund.id}`),
        ).toHaveLength(1);
        expect((await notices(pay.participationId)).filter((n) => n === 'refunded')).toHaveLength(
          1,
        );
        await expect(settle(refund.id)).rejects.toThrow('Only a failed refund');
      });

      it('found at the provider, not finished: its id is kept, nothing settled', async () => {
        const { event, a, refund } = await givenUp('Mateo', { firstLands: true });
        await triesEnd(refund.id);
        await runEnded(refund.id);
        const stillPending = {
          findRefund: async (intent: string, id: string) => {
            const r = await h.fake.findRefund(intent, id);
            return r && { ...r, status: 'pending' as const };
          },
        };
        const result = await settle(refund.id, stillPending);
        expect(result).toMatchObject({ outcome: 'found', status: 'pending' });
        expect(result.outcome === 'found' && result.message).toContain('has not finished it');
        const row = await refundOf(event.id, a);
        expect(row).toMatchObject({ status: 'pending', providerRefundId: expect.any(String) });
        expect(await ledgerKeys(event.id)).not.toContain(`refund_settled:${refund.id}`);
        // The provider id is now known, so it is not settled by hand either.
        await expect(settle(refund.id, stillPending)).rejects.toThrow(
          'The provider has this refund',
        );
      });

      it('found at the provider, failed: recorded as failed, then settled by hand in a later run', async () => {
        const { event, a, refund } = await givenUp('Noor', { firstLands: true });
        await triesEnd(refund.id);
        await runEnded(refund.id);
        const pay = (await part(event.id, a.id)).payments.at(-1)!;
        const there = await h.fake.findRefund(pay.providerPaymentIntentId!, refund.id);
        h.fake.returnRefund(there!.id);
        const result = await settle(refund.id);
        expect(result).toMatchObject({ outcome: 'found', status: 'failed' });
        const message = result.outcome === 'found' ? result.message : '';
        expect(message).toContain('failed');
        expect(message).not.toContain('may have the money already');
        expect((await refundOf(event.id, a)).status).toBe('failed');
        expect(await ledgerKeys(event.id)).not.toContain(`refund_settled:${refund.id}`);
        expect(await notices(pay.participationId)).toContain('refund_returned');
        // Not settled in that run; the next one settles it under the usual rules.
        await expect(settle(refund.id)).resolves.toMatchObject({ outcome: 'settled' });
        expect((await refundOf(event.id, a)).status).toBe('succeeded');
      });
    });
  });

  // D015: a payment notice whose email failed repeated its inbox row and push on the retry.
  it('a payment notice whose email fails is sent again without a second inbox row or push', async () => {
    const event = await paidEvent(await host(), 10 * DAY, { minSpots: 2 });
    const p = await joined(event.id, 'Ines');
    const row = await part(event.id, p.id);
    const { email: address } = await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } });
    const emails = h.worker.get<EmailSender>(EMAIL_SENDER);
    const push = h.worker.get<PushSender>(PUSH_SENDER);
    const [realEmail, realPush] = [emails.send.bind(emails), push.send.bind(push)];
    let [emailFails, pushes, sent] = [1, 0, 0];
    emails.send = async (e) => {
      if (e.to === address && emailFails-- > 0) throw new Error('Throttling: rate exceeded');
      if (e.to === address) sent += 1;
      return realEmail(e);
    };
    push.send = async (userId, message) => {
      if (userId === p.id) pushes += 1;
      return realPush(userId, message);
    };
    const inbox = () => h.prisma.notification.count({ where: { userId: p.id } });
    const before = await inbox();
    const notices = await h.worker.resolve(PaymentNotices);
    const messageId = randomUUID();
    try {
      await expect(
        withMessage(messageId, () => notices.send(row.id, 'hold_fix_expired')),
      ).rejects.toThrow('Throttling');
      await withMessage(messageId, () => notices.send(row.id, 'hold_fix_expired'));
    } finally {
      emails.send = realEmail;
      push.send = realPush;
    }
    expect(await inbox()).toBe(before + 1);
    expect(pushes).toBe(1);
    expect(sent).toBe(1);
  });

  // G005 (Fahad, 2026-12-22): the cards of a deleted account are detached at the provider too.
  describe('the saved cards of a deleted account', () => {
    const cardsOf = (p: Person) => h.prisma.paymentMethod.findMany({ where: { userId: p.id } });
    const close = (p: Person) =>
      h.api().post('/v1/me/delete-account').set(p.auth).send({ confirm: true }).expect(204);
    /** Brings a booked try forward and runs it. */
    const tryNow = async (cardId: string) => {
      await h.prisma.scheduledJob.updateMany({
        where: { scheduleName: `pay_detach_card-${cardId}` },
        data: { runAt: new Date() },
      });
      await h.runJobs();
    };

    it('are detached, one already gone included, and the job forgets them', async () => {
      const p = await player('Oda');
      await h.addCard(p);
      const cards = await cardsOf(p);
      expect(cards).toHaveLength(2);
      await h.fake.detachPaymentMethod(cards[1]!.providerPaymentMethodId);
      await close(p);
      expect(await cardsOf(p)).toHaveLength(0);
      await h.runJobs();
      for (const c of cards) {
        expect(h.fake.cardCustomer(c.providerPaymentMethodId)).toBeUndefined();
        expect(await job('pay_detach_card', c.id)).toMatchObject({
          status: 'cancelled',
          payload: {},
        });
      }
    });

    it('an outage does not hold up the deletion, and the detach is tried again', async () => {
      const p = await player('Pim');
      const [card] = await cardsOf(p);
      const attached = () => h.fake.cardCustomer(card!.providerPaymentMethodId);
      h.fake.failNext('detachPaymentMethod', new ProviderUnknownOutcome('The request timed out'));
      h.fake.failNext('detachPaymentMethod', new ProviderError('Not now', 'lock_timeout'));
      await close(p);
      expect((await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } })).status).toBe(
        'deleted',
      );
      await h.runJobs();
      expect(attached()).toBeDefined();
      const next = await job('pay_detach_card', card!.id);
      expect(next).toMatchObject({ status: 'scheduled', payload: { attempt: 1 } });
      expect(next!.runAt.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
      await tryNow(card!.id);
      expect(attached()).toBeDefined();
      await tryNow(card!.id);
      expect(attached()).toBeUndefined();
      expect((await job('pay_detach_card', card!.id))?.status).toBe('cancelled');
    });

    it('after the last try the job keeps what a person needs, and books no more', async () => {
      const p = await player('Quy');
      const [card] = await cardsOf(p);
      await close(p);
      const { DETACH_TRIES } = await import('../src/payments/cards.js');
      const payload = {
        cardId: card!.id,
        providerPaymentMethodId: card!.providerPaymentMethodId,
        attempt: DETACH_TRIES - 1,
      };
      await h.prisma.scheduledJob.updateMany({
        where: { scheduleName: `pay_detach_card-${card!.id}` },
        data: { payload },
      });
      h.fake.failNext('detachPaymentMethod', new ProviderUnknownOutcome('The request timed out'));
      await h.runJobs();
      expect(await job('pay_detach_card', card!.id)).toMatchObject({ status: 'done', payload });
    });

    it('a card whose webhook comes after the deletion is detached, not saved', async () => {
      const p = await h.person('Rue');
      const { body: setup } = await h
        .api()
        .post('/v1/me/payment-methods/setup')
        .set(p.auth)
        .expect(200);
      const { card } = h.fake.confirmSetupIntent(setup.setupIntentId as string);
      await close(p);
      await h.deliverWebhooks();
      expect(await cardsOf(p)).toHaveLength(0);
      expect(h.fake.cardCustomer(card!.providerPaymentMethodId)).toBeDefined();
      await h.runJobs();
      expect(h.fake.cardCustomer(card!.providerPaymentMethodId)).toBeUndefined();
    });
  });

  // D021: "deleted if the event is cancelled" held for a host cancel only.
  it('a paid event at a private home that is not happening deletes the address and the arrival note', async () => {
    const event = await paidEvent(await host(), 10 * DAY, {
      venueId: undefined,
      privatePlace: {
        address: '742 Evergreen Terrace SW',
        areaName: 'Elbow Park',
        lat: 51.0144,
        lng: -114.0912,
      },
      hostNote: 'First time? Come anyway.',
      arrivalNote: 'Buzz 204, the blue door behind the garage.',
      minSpots: 2,
    });
    expect((await eventOf(event.id)).arrivalNote).not.toBeNull();
    expect(await h.prisma.eventPrivatePlace.count({ where: { eventId: event.id } })).toBe(1);
    await join(await player('Noor'), event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    expect((await eventOf(event.id)).status).toBe('not_happening');
    expect(await h.prisma.eventPrivatePlace.count({ where: { eventId: event.id } })).toBe(0);
    expect(await eventOf(event.id)).toMatchObject({
      arrivalNote: null,
      hostNote: 'First time? Come anyway.',
    });
  });
});
