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
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { withMessage } = await import('../src/worker/message-context.js');
const { PAYMENT_PROVIDER, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');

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

  // D021: "deleted if the event is cancelled" held for a host cancel only.
  it('a paid event at a private home that is not happening deletes the address', async () => {
    const event = await paidEvent(await host(), 10 * DAY, {
      venueId: undefined,
      privatePlace: {
        address: '742 Evergreen Terrace SW',
        areaName: 'Elbow Park',
        lat: 51.0144,
        lng: -114.0912,
      },
      minSpots: 2,
    });
    expect(await h.prisma.eventPrivatePlace.count({ where: { eventId: event.id } })).toBe(1);
    await join(await player('Noor'), event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    expect((await eventOf(event.id)).status).toBe('not_happening');
    expect(await h.prisma.eventPrivatePlace.count({ where: { eventId: event.id } })).toBe(0);
  });
});
