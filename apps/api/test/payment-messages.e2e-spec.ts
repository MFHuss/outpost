// The payment messages the earlier payments pull requests left out (2026-12-16):
// a refund that comes back, a late decline, an offer nobody else could take,
// delivery keys on retries, a quiet rejoin, which page a notice links to, removed
// events, and the errors a person must see. Each test fails without its fix.
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentNotices, money } = await import('../src/payments/notices.js');
const { Refunds, LATE_REFUND_LOOKS } = await import('../src/payments/refunds.js');
const { Ledger } = await import('../src/payments/ledger.js');
const { settleRefundOutside } = await import('../src/payments/settle-refund.js');
const { Dispatcher } = await import('../src/worker/dispatcher.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { CANCEL_MAX_LOOKS, PaymentEngine } = await import('../src/payments/engine.js');
const { Payouts } = await import('../src/payments/payouts.js');
const { Waitlist } = await import('../src/payments/waitlist.js');
const { PAYMENT_PROVIDER, ProviderError, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');

type Mail = { to: string; subject: string; text: string };
type Push = { userId: string; message: { title: string; body: string; path?: string } };

describe('Payment messages (e2e)', () => {
  const h = new PaymentsHarness();
  const mails: Mail[] = [];
  const pushes: Push[] = [];
  /** Addresses whose next email fails once. */
  const failOnce = new Set<string>();

  beforeAll(async () => {
    await h.start();
    const email = h.worker.get<{ send: (m: Mail) => Promise<void> }>(EMAIL_SENDER, {
      strict: false,
    });
    const send = email.send.bind(email);
    email.send = async (m) => {
      if (failOnce.delete(m.to)) throw new Error('email service unavailable');
      mails.push(m);
      await send(m);
    };
    const push = h.worker.get<{ send: (u: string, m: Push['message']) => Promise<void> }>(
      PUSH_SENDER,
      { strict: false },
    );
    push.send = async (userId, message) => {
      pushes.push({ userId, message });
    };
  });
  afterAll(() => h.stop());

  const { host, player, paidEvent, join, leave, part, runJob } = h;

  /** The error-level log messages written while `run` runs, by any service. */
  async function errorsDuring(run: () => Promise<unknown>): Promise<string[]> {
    const logged: string[] = [];
    const error = PinoLogger.prototype.error;
    PinoLogger.prototype.error = function (this: PinoLogger, ...args: unknown[]) {
      const msg = args.find((a) => typeof a === 'string');
      if (msg) logged.push(msg);
      return (error as (...a: unknown[]) => void).apply(this, args);
    } as typeof error;
    try {
      await run();
    } finally {
      PinoLogger.prototype.error = error;
    }
    return logged;
  }
  const provider = () => h.worker.get<typeof h.fake>(PAYMENT_PROVIDER, { strict: false });
  const job = (kind: string, name: string) =>
    h.prisma.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
  const latest = async (eventId: string, p: Person) => (await part(eventId, p.id)).payments.at(-1)!;
  const notices = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((m) => (m.payload as { notice: string }).notice);
  const emailOf = async (p: Person) =>
    (await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } })).email;
  const mailTo = async (p: Person) => {
    const to = await emailOf(p);
    return mails.filter((m) => m.to === to);
  };

  /** A confirmed event with `people` charged. */
  async function confirmed(name: string, people = 1, maxSpots = 4) {
    const hostP = await host(`${name} Host`);
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots });
    const charged: Person[] = [];
    for (let i = 0; i < people; i++) {
      const p = await player(`${name} ${i}`);
      await join(p, event.id).expect(200);
      charged.push(p);
    }
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    await h.deliverWebhooks();
    return { hostP, event, charged };
  }

  // Point 1
  describe('a refund that does not reach the guest', () => {
    it('came back from the bank after "Refunded": the guest is told it did not go through', async () => {
      const { event, charged } = await confirmed('Ada', 2);
      const [a] = charged;
      await leave(a!, event.id).expect(200);
      await h.relay();
      await h.deliverWebhooks();
      const refund = (await latest(event.id, a!)).refunds[0]!;
      expect(refund.status).toBe('succeeded');
      h.fake.returnRefund(refund.providerRefundId!);
      await h.deliverWebhooks();
      const row = await part(event.id, a!.id);
      expect(await notices(row.id)).toEqual(['happening', 'refunded', 'refund_returned']);
      const inbox = await h.prisma.notification.findFirstOrThrow({
        where: { userId: a!.id, kind: 'payment_refund_returned' },
      });
      expect(inbox.payload).toMatchObject({ eventSlug: event.slug });
      const [mail] = (await mailTo(a!)).filter((m) => m.subject.startsWith('Your refund'));
      expect(mail!.text).toContain("didn't go through");
      expect(mail!.text).not.toMatch(/business days|by \w+day/);
    });

    it('refused at once: the guest is told too', async () => {
      const { event, charged } = await confirmed('Bo', 2);
      const [a] = charged;
      await leave(a!, event.id).expect(200);
      const refund = (await latest(event.id, a!)).refunds[0]!;
      await (
        await h.worker.resolve(Refunds)
      ).apply(refund.id, {
        id: '',
        status: 'failed',
        amountCents: refund.amountCents,
      });
      const row = await part(event.id, a!.id);
      expect(await notices(row.id)).toContain('refund_returned');
      expect(await notices(row.id)).not.toContain('refunded');
    });
  });

  // Point 2
  describe('after the event', () => {
    it('a late charge is "charged" in the inbox, not "happening"', async () => {
      const { event, charged } = await confirmed('Cy');
      const row = await part(event.id, charged[0]!.id);
      await h.worker.get(PaymentNotices).send(row.id, 'charged_after');
      const inbox = await h.prisma.notification.findMany({
        where: { userId: charged[0]!.id, kind: { in: ['payment_happening', 'payment_charged'] } },
        orderBy: { createdAt: 'desc' },
        take: 1,
      });
      expect(inbox.map((n) => n.kind)).toEqual(['payment_charged']);
    });
  });

  // Review of #88: a notice sent while its payment is being checked says so, at
  // once, and the answer follows once.
  describe('a payment being checked', () => {
    type Sent = { notice: string; checking?: string[]; answers?: string[] };
    const sent = async (participationId: string) =>
      (
        await h.prisma.outboxMessage.findMany({
          where: { messageType: 'notifications.payment', aggregateId: participationId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      ).map((m) => m.payload as Sent);
    const noAnswer = () => new ProviderUnknownOutcome('The request timed out');
    const lookup = async (run: () => Promise<unknown>) => {
      const fake = provider();
      fake.findPayment = async () => null;
      try {
        await run();
      } finally {
        delete (fake as Partial<typeof h.fake>).findPayment;
      }
    };
    const ageOut = (id: string) =>
      h.prisma.payment.update({
        where: { id },
        data: { createdAt: new Date(Date.now() - 16 * 60_000) },
      });
    const panel = async (p: Person, eventId: string) =>
      (await h.api().get(`/v1/events/${eventId}/payment/me`).set(p.auth).expect(200)).body as {
        paymentChecking: boolean;
      };

    /**
     * A charge on a confirmed event whose answer was lost, given up on while the
     * provider's list did not show it: after the event (`not_charged_after`) or
     * before it, the spot released (`hold_fix_expired`). `lost`: the call went
     * through, and its webhooks wait to be delivered.
     */
    async function givenUp(name: string, when: 'after' | 'before', lost: boolean) {
      const { hostP, event } = await confirmed(name);
      const p = await player(`${name} Late`);
      if (lost) provider().crashAfterNext('createPayment');
      else provider().failNext('createPayment', noAnswer());
      await join(p, event.id).expect(200);
      const pay = await latest(event.id, p);
      if (when === 'after') {
        await runJob('event_complete', event.id);
        await h.prisma.scheduledJob.updateMany({
          where: { scheduleName: `pay_place_retry-${pay.id}` },
          data: { status: 'cancelled' },
        });
        await runJob('pay_after_event', event.id);
      } else {
        await ageOut(pay.id);
      }
      await lookup(() => runJob('pay_place_retry', pay.id));
      const row = await part(event.id, p.id);
      return { hostP, event, p, pay, row };
    }

    const NOTICE = { after: 'not_charged_after', before: 'hold_fix_expired' } as const;

    // Review of #106, point 7: a check whose lookup never answered, or whose run
    // died, left someone at "still checking" with nobody told.
    it('a check still open a day after its lookup was due raises an alarm, also when its run died', async () => {
      const { pay } = await givenUp('Oki', 'before', false);
      const engine = await h.worker.resolve(PaymentEngine);
      // 1 when this payment's check is logged as overdue (the database is shared
      // with the other tests, which may leave checks of their own).
      const overdue = async () => {
        let ids: string[] = [];
        const logged = await errorsDuring(async () => {
          ids = await engine.overdueChecks(new Date(), 1000);
        });
        if (!ids.includes(pay.id)) return 0;
        expect(logged).toContain('payment_check_overdue');
        return 1;
      };
      // Its lookup is not even due yet.
      expect(await overdue()).toBe(0);
      await h.prisma.payment.update({
        where: { id: pay.id },
        data: { canceledAt: new Date(Date.now() - 49 * HOUR) },
      });
      expect(await overdue()).toBe(1);
      // The runner handed it over and the run died: still open.
      await h.prisma.scheduledJob.update({
        where: { scheduleName: `pay_place_recheck-${pay.id}` },
        data: { status: 'done' },
      });
      expect(await overdue()).toBe(1);
      // Booked again by a person (runbook), it runs and answers: the check is over.
      await h.prisma.scheduledJob.update({
        where: { scheduleName: `pay_place_recheck-${pay.id}` },
        data: { status: 'scheduled', runAt: new Date() },
      });
      await runJob('pay_place_recheck', pay.id);
      expect((await job('pay_place_recheck', pay.id))?.status).toBe('cancelled');
      expect(await overdue()).toBe(0);
    });

    // Review of #106, point 9: the leave sheet says that while a payment is being
    // checked, one that did go through is cancelled or refunded in full.
    it('a charge that turns up after the person has left is refunded in full', async () => {
      // Charged at the provider, given up on as not found, the spot released.
      const { event, p, pay, row } = await givenUp('Odile', 'before', true);
      expect(pay).toMatchObject({ status: 'pending' });
      expect(await latest(event.id, p)).toMatchObject({ status: 'canceled' });
      // Back in with a new payment, then gone again, while the first is still checked.
      // (The first charge's webhooks are held back until it has left.)
      await join(p, event.id).expect(200);
      await h.relay();
      const second = await latest(event.id, p);
      expect(second.id).not.toBe(pay.id);
      // The leave sheet says "if it did go through, it's cancelled or refunded in full".
      const { body: sheet } = await h
        .api()
        .get(`/v1/events/${event.id}/payment/cancel-preview`)
        .set(p.auth)
        .expect(200);
      expect(sheet).toMatchObject({ paymentChecking: true });
      await leave(p, event.id).expect(200);
      expect(await part(event.id, p.id)).toMatchObject({ status: 'cancelled' });

      // The first charge turns up: the recheck finds it, and its webhooks arrive.
      await runJob('pay_place_recheck', pay.id);
      await h.deliverWebhooks();
      await h.relay();
      await h.deliverWebhooks();
      const first = (await part(event.id, p.id)).payments.find((x) => x.id === pay.id)!;
      expect(first.status).toBe('captured');
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
      expect(first.refunds).toMatchObject([
        { status: 'succeeded', amountCents: first.amountCents },
      ]);
      expect(h.fake.paymentIntent(first.providerPaymentIntentId!).amountRefunded).toBe(
        first.amountCents,
      );
      expect(
        (await sent(row.id)).filter((m) => m.answers?.includes(pay.id)).map((m) => m.notice),
      ).toEqual(['checked_refunded']);
    });

    // Review of #106, point 6: an invalid request was read as a declined card.
    it('an invalid request is not a declined card: nobody is told to fix it, and a person is', async () => {
      const event = await paidEvent(await host('Kai Host'), 10 * DAY, {
        minSpots: 1,
        maxSpots: 4,
      });
      const p = await player('Kai');
      await join(p, event.id).expect(200);
      // Every delivery of the message is refused the same way.
      const fake = provider();
      fake.createPayment = (async () => {
        throw new ProviderError(
          'No such customer; a similar object exists in live mode',
          'resource_missing',
        );
      }) as never;
      let logged: string[];
      try {
        logged = await errorsDuring(() => runJob('pay_hold_window', event.id));
      } finally {
        delete (fake as Partial<typeof fake>).createPayment;
      }
      expect(logged).toContain('payment_request_invalid');
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'hold_pending' });
      expect(row.payments.at(-1)).toMatchObject({ status: 'pending' });
      expect(await notices(row.id)).toEqual([]);
      // Fixed on our side: the next try places it.
      await runJob('pay_hold_retry', row.payments.at(-1)!.id);
      expect(await part(event.id, p.id)).toMatchObject({ paymentState: 'held' });
      expect(await notices(row.id)).toEqual([]);
    });

    // Review of #106, point 5: with two payments being checked, the first one's
    // refund can go through, and its "Refunded" go out, before the one answer.
    it('an answer written after the refund went through says it was refunded, and promises nothing more', async () => {
      const { p, pay, row } = await givenUp('Zed', 'before', true);
      await h.deliverWebhooks();
      await runJob('pay_place_recheck', pay.id);
      await h.relay();
      await h.deliverWebhooks();
      const refund = (await latest(row.eventId, p)).refunds[0]!;
      expect(refund.status).toBe('succeeded');
      const before = (await mailTo(p)).length;
      // The answer as it is written now, after "Refunded".
      await (
        await h.worker.resolve(PaymentNotices)
      ).send(row.id, 'checked_refunded', { answers: [pay.id] });
      const [answer] = (await mailTo(p)).slice(before);
      expect(answer!.subject).toContain('was refunded');
      expect(answer!.text).toContain(`we refunded the full ${money(pay.amountCents)}`);
      expect(answer!.text).not.toMatch(/we're refunding|another message/);
    });

    for (const when of ['after', 'before'] as const) {
      const notice = NOTICE[when];

      it(`${notice}: says "still checking" at once, then "not charged" once the lookup finds nothing`, async () => {
        const { event, p, pay, row } = await givenUp(`Dee ${when}`, when, false);
        const first = (await sent(row.id)).filter((m) => m.notice === notice);
        expect(first).toEqual([{ participationId: row.id, notice, checking: [pay.id] }]);
        const [mail] = (await mailTo(p)).slice(-1);
        expect(mail!.text).toContain("We're still checking whether");
        expect(mail!.text).not.toMatch(/weren't charged|Nothing was charged/);
        expect((await panel(p, event.id)).paymentChecking).toBe(true);
        const inbox = await h.prisma.notification.findFirstOrThrow({
          where: { userId: p.id },
          orderBy: { createdAt: 'desc' },
        });
        expect(inbox.payload).toMatchObject({ paymentChecking: true });

        await runJob('pay_place_recheck', pay.id);
        await h.relay();
        const answers = (await sent(row.id)).filter((m) => m.answers?.includes(pay.id));
        expect(answers.map((m) => m.notice)).toEqual(['checked_not_charged']);
        expect((await mailTo(p)).at(-1)!.text).toContain("you weren't charged");
        expect((await panel(p, event.id)).paymentChecking).toBe(false);
        // The host's notices are as before, with nothing held back.
        if (when === 'after') {
          expect((await sent(row.id)).map((m) => m.notice)).toContain('capture_failed_host_after');
        }
      });

      for (const order of ['webhook', 'recheck'] as const) {
        it(`${notice}: a charge found (${order} first) is answered "refunded" once`, async () => {
          const { pay, row } = await givenUp(`Eve ${when} ${order}`, when, true);
          expect((await sent(row.id)).find((m) => m.notice === notice)).toMatchObject({
            checking: [pay.id],
          });
          if (order === 'webhook') {
            await h.deliverWebhooks();
            await runJob('pay_place_recheck', pay.id);
          } else {
            await runJob('pay_place_recheck', pay.id);
            await h.deliverWebhooks();
          }
          await h.deliverWebhooks();
          const all = await sent(row.id);
          expect(all.filter((m) => m.answers?.includes(pay.id)).map((m) => m.notice)).toEqual([
            'checked_refunded',
          ]);
          expect(all.map((m) => m.notice)).not.toContain('checked_not_charged');
          expect((await latest(row.eventId, { id: row.userId } as Person)).refunds).toHaveLength(1);
        });
      }
    }

    /**
     * Someone in on an open event, "fix your card", whose new card's payment was
     * given up on: they keep the spot until the deadline, with the payment being
     * checked. `lost`: the new card's hold went through.
     */
    async function fixingCard(name: string, lost: boolean) {
      const event = await paidEvent(await host(`${name} Host`), 10 * DAY, {
        minSpots: 2,
        maxSpots: 4,
      });
      const a = await player(name, 'insufficient_funds');
      await join(a, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      const card = await h.addCard(a, 'visa');
      if (lost) provider().crashAfterNext('createPayment');
      else provider().failNext('createPayment', noAnswer());
      await h
        .api()
        .post(`/v1/events/${event.id}/payment/fix`)
        .set(a.auth)
        .send({ paymentMethodId: card.id })
        .expect(200);
      const pay = await latest(event.id, a);
      await ageOut(pay.id);
      await lookup(() => runJob('pay_place_retry', pay.id));
      const row = await part(event.id, a.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
      return { event, a, pay, row };
    }

    for (const lost of [false, true]) {
      it(`not_happening: "still checking", then ${lost ? '"being cancelled" (a hold found)' : '"not charged" (nothing found)'}`, async () => {
        const { event, a, pay, row } = await fixingCard(lost ? 'Fay Hold' : 'Fay', lost);
        await runJob('pay_go_no_go', event.id);
        expect((await sent(row.id)).find((m) => m.notice === 'not_happening')).toMatchObject({
          checking: [pay.id],
        });
        expect((await mailTo(a)).at(-1)!.text).not.toContain('Nobody was charged');
        await runJob('pay_place_recheck', pay.id);
        await h.deliverWebhooks();
        const answers = (await sent(row.id)).filter((m) => m.answers?.includes(pay.id));
        // A hold that landed is being cancelled: "it didn't go through" is not
        // true of it (review of #106, point 3).
        expect(answers.map((m) => m.notice)).toEqual([
          lost ? 'checked_hold_cancelled' : 'checked_not_charged',
        ]);
      });
    }

    const pastDeadline = (participationId: string) =>
      h.prisma.participation.update({
        where: { id: participationId },
        data: { holdFixBy: new Date(Date.now() - 1000) },
      });

    // Round 3, point 1.
    it('an older attempt still being checked: a notice about a newer one says "still checking", then one answer', async () => {
      const { event, a, pay, row } = await fixingCard('Gus', false);
      // Another card, declined on the page: the newest payment has failed, for certain.
      const declined = await h.addCard(a, 'insufficient_funds');
      await h
        .api()
        .post(`/v1/events/${event.id}/payment/fix`)
        .set(a.auth)
        .send({ paymentMethodId: declined.id });
      expect((await latest(event.id, a)).id).not.toBe(pay.id);
      expect((await job('pay_place_recheck', pay.id))?.status).toBe('scheduled');
      await pastDeadline(row.id);
      await runJob('pay_hold_fix', row.id);
      const released = (await sent(row.id)).filter((m) => m.notice === 'hold_fix_expired');
      expect(released).toHaveLength(1);
      expect(released[0]!.checking).toEqual([pay.id]);
      expect((await mailTo(a)).at(-1)!.text).not.toContain("weren't charged");
      expect((await panel(a, event.id)).paymentChecking).toBe(true);
      await runJob('pay_place_recheck', pay.id);
      const answers = (await sent(row.id)).filter((m) => m.answers);
      expect(answers.map((m) => m.notice)).toEqual(['checked_not_charged']);
      expect((await panel(a, event.id)).paymentChecking).toBe(false);
    });

    it('two attempts being checked: one answer, once both have ended', async () => {
      // The first new card's hold went through at the provider; the second's never did.
      const { event, a, pay: first, row } = await fixingCard('Hob', true);
      const card = await h.addCard(a, 'visa');
      provider().failNext('createPayment', noAnswer());
      await h
        .api()
        .post(`/v1/events/${event.id}/payment/fix`)
        .set(a.auth)
        .send({ paymentMethodId: card.id })
        .expect(200);
      const second = await latest(event.id, a);
      expect(second.id).not.toBe(first.id);
      await ageOut(second.id);
      await lookup(() => runJob('pay_place_retry', second.id));
      await pastDeadline(row.id);
      await runJob('pay_hold_fix', row.id);
      const released = (await sent(row.id)).find((m) => m.notice === 'hold_fix_expired');
      expect(released!.checking!.sort()).toEqual([first.id, second.id].sort());
      // The second ends first: the first is still being checked, so no answer yet.
      await runJob('pay_place_recheck', second.id);
      expect((await sent(row.id)).filter((m) => m.answers)).toEqual([]);
      await h.deliverWebhooks();
      await runJob('pay_place_recheck', first.id);
      await h.deliverWebhooks();
      const answers = (await sent(row.id)).filter((m) => m.answers);
      // The first one's hold had landed, and is being cancelled.
      expect(answers.map((m) => m.notice)).toEqual(['checked_hold_cancelled']);
    });

    // Round 3, point 2: the job runner marks the job done before the recheck books its next look.
    it('a recheck that is running still counts; one that ended, or died a day ago, does not', async () => {
      const { event, a, pay } = await fixingCard('Ivy', false);
      const name = `pay_place_recheck-${pay.id}`;
      await h.prisma.scheduledJob.update({
        where: { scheduleName: name },
        data: { status: 'done' },
      });
      expect((await panel(a, event.id)).paymentChecking).toBe(true);
      await h.prisma
        .$executeRaw`UPDATE scheduled_jobs SET updated_at = now() - interval '25 hours' WHERE schedule_name = ${name}`;
      expect((await panel(a, event.id)).paymentChecking).toBe(false);
      await h.prisma.scheduledJob.update({
        where: { scheduleName: name },
        data: { status: 'scheduled' },
      });
      expect((await panel(a, event.id)).paymentChecking).toBe(true);
      await runJob('pay_place_recheck', pay.id);
      expect((await job('pay_place_recheck', pay.id))?.status).toBe('cancelled');
      expect((await panel(a, event.id)).paymentChecking).toBe(false);
    });

    for (const lost of [false, true]) {
      it(`the leave preview says "still checking" while a payment is checked, and leaving still works (${lost ? 'hold placed' : 'nothing placed'})`, async () => {
        const { event, a, pay } = await fixingCard(`Joy ${lost}`, lost);
        const preview = await h
          .api()
          .get(`/v1/events/${event.id}/payment/cancel-preview`)
          .set(a.auth)
          .expect(200);
        expect(preview.body).toMatchObject({ paidCents: 0, refundCents: 0, paymentChecking: true });
        // The figures are compared as before; the checking flag is not one of them.
        await h
          .api()
          .delete(`/v1/events/${event.id}/participation`)
          .query({ expectedPaidCents: 0, expectedRefundCents: 0, expectedIfRefilledCents: 0 })
          .set(a.auth)
          .expect(200);
        // What the check finds afterwards is not kept: a hold is cancelled, nothing is captured.
        await h.deliverWebhooks();
        await runJob('pay_place_recheck', pay.id);
        await h.deliverWebhooks();
        const after = await h.prisma.payment.findUniqueOrThrow({ where: { id: pay.id } });
        expect(['canceled', 'failed']).toContain(after.status);
      });
    }

    it('the leave preview stops saying "still checking" once the check has ended', async () => {
      const { event, a, pay } = await fixingCard('Kit', false);
      const read = async () =>
        (await h.api().get(`/v1/events/${event.id}/payment/cancel-preview`).set(a.auth).expect(200))
          .body as { paymentChecking: boolean };
      expect((await read()).paymentChecking).toBe(true);
      await runJob('pay_place_recheck', pay.id);
      expect((await read()).paymentChecking).toBe(false);
    });

    // Round 3, point 3.
    it('the waitlist closing says "still checking" too', async () => {
      const { event, pay, row } = await givenUp('Jo', 'before', false);
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { status: 'waitlisted', waitlistPosition: 1 },
      });
      const waitlist = await h.worker.resolve(Waitlist);
      await h.prisma.$transaction((tx) => waitlist.close(tx, event.id, 'waitlist_event_cancelled'));
      expect(
        (await sent(row.id)).find((m) => m.notice === 'waitlist_event_cancelled'),
      ).toMatchObject({ checking: [pay.id] });
    });

    // Round 3: "charged and kept" is reachable.
    it('a fix-card payment given up on, then reported as charged: kept, and "charged" is the only answer', async () => {
      const { event, pay, row } = await fixingCard('Kit', false);
      await h.prisma.event.update({ where: { id: event.id }, data: { status: 'confirmed' } });
      await h.worker.get(PaymentEngine).apply(pay.id, {
        id: `pi_late_${pay.id}`,
        status: 'succeeded',
        amountCents: pay.amountCents,
        chargeId: `ch_late_${pay.id}`,
      });
      expect((await part(event.id, row.userId)).paymentState).toBe('captured');
      const all = await sent(row.id);
      expect(all.filter((m) => m.answers).map((m) => m.notice)).toEqual(['happening']);
      expect(all.map((m) => m.notice)).not.toContain('checked_not_charged');
      expect(all.map((m) => m.notice)).not.toContain('checked_refunded');
    });

    // Round 3: the amount in "we're refunding" is the checked payment's, not the newest charge's.
    it('a checked charge refunded while a newer one is kept: the refund names the checked amount', async () => {
      const { event, p, pay, row } = await givenUp('Lu', 'before', true);
      await join(p, event.id).expect(200);
      const kept = await latest(event.id, p);
      expect(kept).toMatchObject({ status: 'captured' });
      await h.prisma.payment.update({ where: { id: kept.id }, data: { amountCents: 9999 } });
      await h.deliverWebhooks();
      await h.deliverWebhooks();
      const answers = (await sent(row.id)).filter((m) => m.answers?.includes(pay.id));
      expect(answers.map((m) => m.notice)).toEqual(['checked_refunded']);
      const answer = (await mailTo(p)).find((m) => m.text.includes("We've finished checking"));
      expect(answer!.text).toContain(money(pay.amountCents));
      expect(answer!.text).not.toContain(money(9999));
    });
  });

  // E005 (bug hunt four): each "Refunded" gave the guest's running total.
  it('a part refund, then the rest: each "Refunded" names the refund it is about', async () => {
    const { hostP, event, charged } = await confirmed('Remy');
    const [a] = charged;
    // Leaves (the price back once the spot is refilled), and takes it again:
    // the refill is their own, so the first refund goes out.
    await leave(a!, event.id).expect(200);
    await join(a!, event.id).expect(200);
    await h.relay();
    await h.deliverWebhooks();
    // The host cancels: the new payment back, and the fee kept on the first.
    await h
      .api()
      .post(`/v1/events/${event.id}/cancel`)
      .set(hostP.auth)
      .send({ reason: 'The gym at Shouldice double-booked the court.' })
      .expect(200);
    await h.relay();
    await h.deliverWebhooks();
    await h.relay();
    const refunds = (await part(event.id, a!.id)).payments
      .flatMap((p) => p.refunds)
      .filter((r) => r.status === 'succeeded');
    expect(refunds.length).toBeGreaterThanOrEqual(2);
    const said = (await mailTo(a!))
      .filter((m) => m.subject.startsWith('Refund on its way'))
      .map((m) => m.text);
    expect(said).toHaveLength(refunds.length);
    for (const r of refunds) {
      expect(said.filter((s) => s.includes(`We refunded ${money(r.amountCents)} for`))).not.toEqual(
        [],
      );
    }
    const total = refunds.reduce((sum, r) => sum + r.amountCents, 0);
    expect(said.join('\n')).not.toContain(money(total));
  });

  // Point 2: a decline found by a retry, once the person may have left the page.
  it('an on-session payment declined on its retry tells the person', async () => {
    const hostP = await host('Eve Host');
    const event = await paidEvent(hostP, 3 * DAY);
    const p = await player('Eve', 'declined');
    provider().failNext('createPayment', new ProviderUnknownOutcome('The request timed out'));
    await join(p, event.id).expect(200);
    const pay = await latest(event.id, p);
    await runJob('pay_place_retry', pay.id);
    const row = await part(event.id, p.id);
    expect(row).toMatchObject({ status: 'going', paymentState: 'hold_failed' });
    expect(await notices(row.id)).toEqual(['hold_failed']);
  });

  // Point 3
  describe('an offer that runs out', () => {
    /**
     * How the run-out offer ends: its expiry job, someone joining directly, or a
     * spot opening (here the waitlist asked to offer spots, as any opening does).
     */
    type Ending = 'job' | 'join' | 'spot';
    async function offered(name: string, waiting: number, ending: Ending = 'job') {
      const { event, charged } = await confirmed(name, 1, 1);
      const people: Person[] = [];
      for (let i = 0; i < waiting; i++) {
        const w = await player(`${name} Waiting ${i}`);
        await join(w, event.id).expect(200, { status: 'waitlisted' });
        people.push(w);
      }
      await leave(charged[0]!, event.id).expect(200);
      await h.relay();
      const first = await part(event.id, people[0]!.id);
      expect(first.offerExpiresAt).not.toBeNull();
      await h.prisma.participation.update({
        where: { id: first.id },
        data: { offerExpiresAt: new Date(Date.now() - 1000) },
      });
      if (ending === 'job') await runJob('pay_offer_expiry', first.id);
      if (ending === 'join') await join(await player(`${name} Direct`), event.id).expect(200);
      if (ending === 'spot') {
        const waitlist = await h.worker.resolve(Waitlist);
        await h.prisma.$transaction((tx) => waitlist.spotOpened(tx, event.id));
      }
      await h.relay();
      expect((await part(event.id, people[0]!.id)).status).toBe('cancelled');
      return { event, people, first };
    }

    for (const ending of ['job', 'join', 'spot'] as const) {
      it(`with someone else waiting (${ending}): "we offered it to the next person"`, async () => {
        const { event, people, first } = await offered(`Fin ${ending}`, 2, ending);
        expect(await notices(first.id)).toEqual(['waitlist_offer', 'waitlist_offer_expired']);
        expect((await part(event.id, people[1]!.id)).offerExpiresAt).not.toBeNull();
      });

      // A direct join is put on the waitlist first (the offer still held the
      // spot), so it is always someone else waiting.
      if (ending === 'join') continue;
      it(`with nobody else waiting (${ending}): it does not say the spot went to anyone`, async () => {
        const { people, first } = await offered(`Gil ${ending}`, 1, ending);
        expect(await notices(first.id)).toEqual(['waitlist_offer', 'waitlist_offer_lapsed']);
        const mail = (await mailTo(people[0]!)).at(-1)!;
        expect(mail.text).not.toContain('next person');
      });
    }

    it('a direct join with nobody else waiting: the joiner is offered the spot, so "the next person" is true', async () => {
      const { event, first } = await offered('Gil join', 1, 'join');
      expect(await notices(first.id)).toEqual(['waitlist_offer', 'waitlist_offer_expired']);
      const joiner = await h.prisma.participation.findFirstOrThrow({
        where: { eventId: event.id, userId: { not: first.userId }, status: 'waitlisted' },
      });
      expect(joiner).toMatchObject({ status: 'waitlisted' });
      expect(joiner.offerExpiresAt).not.toBeNull();
    });
  });

  // Point 4
  it('a retried payment notice repeats no inbox row, push or email', async () => {
    const { event, charged } = await confirmed('Hal');
    const p = charged[0]!;
    const row = await part(event.id, p.id);
    const envelope = {
      id: uuidv7(),
      type: 'notifications.payment' as const,
      aggregateType: 'participation',
      aggregateId: row.id,
      payload: { participationId: row.id, notice: 'charged_after' as const },
      createdAt: new Date().toISOString(),
    };
    failOnce.add(await emailOf(p));
    const dispatcher = await h.worker.resolve(Dispatcher);
    await expect(dispatcher.dispatch(envelope)).rejects.toThrow('email service unavailable');
    await dispatcher.dispatch(envelope);
    expect(
      await h.prisma.notification.count({ where: { userId: p.id, kind: 'payment_charged' } }),
    ).toBe(1);
    const charges = (await mailTo(p)).filter((m) => m.subject.startsWith('Your card was charged'));
    expect(charges).toHaveLength(1);
    expect(
      pushes.filter((s) => s.userId === p.id && s.message.title.startsWith('Your card')),
    ).toHaveLength(1);
  });

  // Point 5
  describe('coming back to a paid event after choosing to go quietly', () => {
    async function quietly(name: string, maxSpots: number) {
      const hostP = await host(`${name} Host`);
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots });
      const p = await player(name);
      await join(p, event.id).expect(200);
      await leave(p, event.id).expect(200);
      await h.prisma.userSettings.upsert({
        where: { userId: p.id },
        update: { defaultAttendanceVisibility: 'quiet' },
        create: { userId: p.id, defaultAttendanceVisibility: 'quiet' },
      });
      return { event, p };
    }

    it('taking a spot again: quiet', async () => {
      const { event, p } = await quietly('Ivy', 4);
      await join(p, event.id).expect(200);
      expect(await part(event.id, p.id)).toMatchObject({
        status: 'going',
        attendanceVisibility: 'quiet',
      });
    });

    it('joining the waitlist again: quiet', async () => {
      const { event, p } = await quietly('Jo', 1);
      await join(await player('Jo Other'), event.id).expect(200);
      await join(p, event.id).expect(200, { status: 'waitlisted' });
      expect(await part(event.id, p.id)).toMatchObject({
        status: 'waitlisted',
        attendanceVisibility: 'quiet',
      });
    });
  });

  // Point 6
  it('an invite-only event: a standing invite opens the page from the notice', async () => {
    const hostP = await host('Kit Host');
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, visibility: 'invite_link' });
    const p = await player('Kit');
    const row = await h.prisma.participation.create({
      data: { eventId: event.id, userId: p.id, status: 'cancelled' },
    });
    const notices = h.worker.get(PaymentNotices);
    await notices.send(row.id, 'waitlist_offer_lapsed');
    expect((await mailTo(p)).at(-1)!.text).toContain('/plans');
    await h.prisma.eventInvite.create({
      data: { eventId: event.id, fromUserId: hostP.id, toUserId: p.id, status: 'sent' },
    });
    await notices.send(row.id, 'waitlist_offer_lapsed');
    expect((await mailTo(p)).at(-1)!.text).toContain(`/e/${event.slug}`);
  });

  // Point 7
  it('an event staff removed is named in neither the push nor the email', async () => {
    const hostP = await host('Lu Host');
    const title = `Removed futsal ${randomUUID().slice(0, 6)}`;
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, title });
    const p = await player('Lu');
    await join(p, event.id).expect(200);
    const row = await part(event.id, p.id);
    await h.prisma.event.update({ where: { id: event.id }, data: { removedAt: new Date() } });
    await h.worker.get(PaymentNotices).send(row.id, 'refunded');
    await h.worker.get(PaymentNotices).send(row.id, 'capture_failed_host');
    for (const who of [p, hostP]) {
      const mail = (await mailTo(who)).at(-1)!;
      expect(`${mail.subject} ${mail.text}`).not.toContain(title);
      const push = pushes.filter((s) => s.userId === who.id).at(-1)!;
      expect(JSON.stringify(push.message)).not.toContain(title);
      expect(push.message.path).toBe('/plans');
    }
  });

  // Point 8
  it(`a cancel refused ${CANCEL_MAX_LOOKS} times stops and logs an error`, async () => {
    const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
    const p = await player('Mo', 'authentication_required');
    await join(p, event.id).expect(200);
    const pay = await latest(event.id, p);
    h.fake.moveTo(pay.providerPaymentIntentId!, 'processing');
    await leave(p, event.id).expect(200);
    await h.relay();
    const booked = await job('pay_cancel_retry', pay.id);
    expect(booked?.status).toBe('scheduled');
    await h.prisma.scheduledJob.update({
      where: { id: booked!.id },
      data: { payload: { paymentId: pay.id, attempt: CANCEL_MAX_LOOKS } },
    });
    const logged = await errorsDuring(() => runJob('pay_cancel_retry', pay.id));
    expect((await job('pay_cancel_retry', pay.id))?.status).not.toBe('scheduled');
    expect(logged).toContain('payment_cancel_given_up');

    // A new request to cancel the same payment counts from one again, under a new key.
    const again = await errorsDuring(async () =>
      (await h.worker.resolve(PaymentEngine)).cancel(pay.id),
    );
    expect(again).not.toContain('payment_cancel_given_up');
    expect(await job('pay_cancel_retry', pay.id)).toMatchObject({
      status: 'scheduled',
      payload: { attempt: CANCEL_MAX_LOOKS + 1, looks: 1 },
    });
  });

  it('a final payout that waits a day for the host logs the withheld refunds as an error once per amount', async () => {
    const { hostP, event, charged } = await confirmed('Rae', 2);
    await leave(charged[0]!, event.id).expect(200);
    const refund = (await latest(event.id, charged[0]!)).refunds[0]!;
    await (
      await h.worker.resolve(Refunds)
    ).apply(refund.id, { id: '', status: 'failed', amountCents: refund.amountCents });
    const account = await h.prisma.paymentAccount.update({
      where: { userId: hostP.id },
      data: { payoutsEnabled: false, status: 'restricted' },
    });
    h.fake.completeOnboarding(account.providerAccountId, false);
    const payouts = await h.worker.resolve(Payouts);
    expect(await errorsDuring(() => payouts.final(event.id))).toContain(
      'payout_withheld_for_refunds',
    );
    expect((await job('pay_payout_final', event.id))?.payload).toMatchObject({
      withheldCents: refund.amountCents,
    });
    // The next day's run: a warning, not another alarm.
    expect(await errorsDuring(() => runJob('pay_payout_final', event.id))).not.toContain(
      'payout_withheld_for_refunds',
    );
    expect((await job('pay_payout_final', event.id))?.status).toBe('scheduled');
    // Another refund fails, so more is withheld: an alarm again.
    await leave(charged[1]!, event.id).expect(200);
    const second = (await latest(event.id, charged[1]!)).refunds[0]!;
    await (
      await h.worker.resolve(Refunds)
    ).apply(second.id, { id: '', status: 'failed', amountCents: second.amountCents });
    expect(await errorsDuring(() => runJob('pay_payout_final', event.id))).toContain(
      'payout_withheld_for_refunds',
    );
  });

  // Point 9
  describe('a refund reported as succeeded after it was recorded as failed', () => {
    /**
     * A refund that went through at the provider, then a failure message for it
     * (`cameBack`): recorded as failed, and the guest told it did not go through.
     * `bank` makes the bank really return it, so the provider says failed too.
     */
    async function failedRefund(name: string, bank: boolean) {
      const { event, charged } = await confirmed(name, 2);
      const [a] = charged;
      await leave(a!, event.id).expect(200);
      await h.relay();
      await h.deliverWebhooks();
      const refund = (await latest(event.id, a!)).refunds[0]!;
      expect(refund).toMatchObject({ status: 'succeeded' });
      const refunds = await h.worker.resolve(Refunds);
      if (bank) {
        h.fake.returnRefund(refund.providerRefundId!);
        await h.deliverWebhooks();
      } else {
        await refunds.apply(refund.id, {
          id: refund.providerRefundId!,
          status: 'failed',
          amountCents: refund.amountCents,
        });
      }
      const row = await part(event.id, a!.id);
      expect(row.payments.at(-1)!.refunds[0]!.status).toBe('failed');
      expect(await notices(row.id)).toEqual(['happening', 'refunded', 'refund_returned']);
      const late = () =>
        refunds.apply(refund.id, {
          id: refund.providerRefundId!,
          status: 'succeeded',
          amountCents: refund.amountCents,
        });
      return { refund, refunds, row, late, a };
    }

    it('an old "succeeded" delivered after the bank returned it: no alarm, no notice', async () => {
      const { row, late } = await failedRefund('Ola', true);
      expect(await errorsDuring(late)).not.toContain('payment_refund_succeeded_after_failure');
      expect(await notices(row.id)).toEqual(['happening', 'refunded', 'refund_returned']);
    });

    it('one the provider confirms: an alarm, and the guest is told it was refunded, once', async () => {
      const { row, late, refund, a } = await failedRefund('Pia', false);
      expect(await errorsDuring(late)).toContain('payment_refund_succeeded_after_failure');
      expect(await notices(row.id)).toEqual([
        'happening',
        'refunded',
        'refund_returned',
        'refunded',
      ]);
      await late();
      expect(await notices(row.id)).toHaveLength(4);
      // The correction names the refund it is about, though its row still says
      // failed (E005: it said "We refunded $0.00").
      await h.relay();
      const said = (await mailTo(a!))
        .filter((m) => m.subject.startsWith('Refund on its way'))
        .map((m) => m.text);
      expect(said).toHaveLength(2);
      expect(said[1]).toContain(`We refunded ${money(refund.amountCents)} for`);
      expect(said[1]).not.toContain(money(0));
    });

    it('two late messages at once: "Refunded" is sent once', async () => {
      const { row, late } = await failedRefund('Quin', false);
      await Promise.all([late(), late()]);
      expect((await notices(row.id)).filter((n) => n === 'refunded')).toHaveLength(2);
    });

    it('a "Refunded" for another refund of the same guest does not hide the correction', async () => {
      const { refund, row, late } = await failedRefund('Ros', false);
      // The newest refund notice is a "Refunded" about another refund of theirs.
      await h.prisma.$transaction((tx) =>
        h.worker
          .get(PaymentEngine)
          .notice(tx, row.id, 'refunded', { refundId: '01900000-0000-7000-8000-000000000000' }),
      );
      expect((await notices(row.id)).at(-1)).toBe('refunded');
      await late();
      const sentAbout = (
        await h.prisma.outboxMessage.findMany({
          where: {
            messageType: 'notifications.payment',
            aggregateId: row.id,
            payload: { path: ['refundId'], equals: refund.id },
          },
          orderBy: { createdAt: 'asc' },
        })
      ).map((m) => (m.payload as { notice: string }).notice);
      expect(sentAbout).toEqual(['refunded', 'refund_returned', 'refunded']);
    });

    it('a provider that does not answer: asked again later, then an alarm', async () => {
      const { refund, late } = await failedRefund('Sol', false);
      const fake = provider();
      fake.retrieveRefund = async () => {
        throw new ProviderUnknownOutcome('The request timed out');
      };
      try {
        await late();
        expect(await job('pay_refund_check', refund.id)).toMatchObject({
          status: 'scheduled',
          payload: { refundId: refund.id, attempt: 1 },
        });
        await h.prisma.scheduledJob.update({
          where: { scheduleName: `pay_refund_check-${refund.id}` },
          data: { payload: { refundId: refund.id, attempt: LATE_REFUND_LOOKS - 1 } },
        });
        expect(await errorsDuring(() => runJob('pay_refund_check', refund.id))).toContain(
          'payment_refund_late_unchecked',
        );
      } finally {
        delete (fake as Partial<typeof h.fake>).retrieveRefund;
      }
    });

    it('settled by hand, then confirmed by the provider: an alarm', async () => {
      const { refund, refunds } = await failedRefund('Ned', false);
      await settleRefundOutside(h.prisma, new Ledger(), {
        refundId: refund.id,
        paidBy: 'outpost',
        reason: 'E-transfer sent, support ticket 31',
      });
      const logged = await errorsDuring(() =>
        refunds.apply(refund.id, {
          id: refund.providerRefundId!,
          status: 'succeeded',
          amountCents: refund.amountCents,
        }),
      );
      expect(logged).toContain('payment_refund_succeeded_after_failure');
      // Nothing else changes: the settled refund and its ledger stay as they were.
      expect((await h.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
        'succeeded',
      );
    });
  });
});
