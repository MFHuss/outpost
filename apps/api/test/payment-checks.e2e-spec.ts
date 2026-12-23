// Review of #106 (2026-12-16): payment checks that stay true, an alarm for one
// nobody answers, an invalid request that is not a declined card, a charge that
// turns up after the person left, and "Refunded" naming its own refund (E005).
// A file of its own: payment-messages.e2e-spec.ts signs in close to the API's
// 120 a minute per route, and each file has its own app.
import { PinoLogger } from 'nestjs-pino';
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentNotices, money } = await import('../src/payments/notices.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { PaymentEngine } = await import('../src/payments/engine.js');
const { PAYMENT_PROVIDER, ProviderError, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');

type Mail = { to: string; subject: string; text: string };
type Sent = { notice: string; checking?: string[]; answers?: string[] };

describe('Payment checks (e2e)', () => {
  const h = new PaymentsHarness();
  const mails: Mail[] = [];
  const pushes: { userId: string; body: string }[] = [];

  beforeAll(async () => {
    await h.start();
    const email = h.worker.get<{ send: (m: Mail) => Promise<void> }>(EMAIL_SENDER, {
      strict: false,
    });
    const send = email.send.bind(email);
    email.send = async (m) => {
      mails.push(m);
      await send(m);
    };
    const push = h.worker.get<{ send: (u: string, m: { body: string }) => Promise<void> }>(
      PUSH_SENDER,
      { strict: false },
    );
    push.send = async (userId, { body }) => {
      pushes.push({ userId, body });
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
  const sent = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((m) => m.payload as Sent);
  const notices = async (participationId: string) =>
    (await sent(participationId)).map((m) => m.notice);
  const mailTo = async (p: Person) => {
    const { email } = await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } });
    return mails.filter((m) => m.to === email);
  };

  /** A confirmed event with one person charged. */
  async function confirmed(name: string) {
    const hostP = await host(`${name} Host`);
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 4 });
    const p = await player(`${name} 0`);
    await join(p, event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    await h.deliverWebhooks();
    return { hostP, event, p };
  }

  /**
   * A late joiner's charge on a confirmed event, given up on as not found (the
   * provider's list shows nothing) and the spot released: the payment is
   * cancelled and checked again a day later. `lost`: the charge did go through,
   * and its webhooks wait to be delivered.
   */
  async function givenUp(name: string, lost: boolean) {
    const { event } = await confirmed(name);
    const p = await player(`${name} Late`);
    if (lost) provider().crashAfterNext('createPayment');
    else provider().failNext('createPayment', new ProviderUnknownOutcome('The request timed out'));
    await join(p, event.id).expect(200);
    const pay = await latest(event.id, p);
    await h.prisma.payment.update({
      where: { id: pay.id },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });
    const fake = provider();
    fake.findPayment = async () => null;
    try {
      await runJob('pay_place_retry', pay.id);
    } finally {
      delete (fake as Partial<typeof h.fake>).findPayment;
    }
    const row = await part(event.id, p.id);
    return { event, p, pay, row };
  }

  // Point 5: with two payments being checked, the first one's refund can go
  // through, and its "Refunded" go out, before the one answer.
  it('an answer written after the refund went through says it was refunded, and promises nothing more', async () => {
    const { p, pay, row } = await givenUp('Zed', true);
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

  // Point 6: an invalid request was read as a declined card.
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

  // Point 7: a check whose lookup never answered, or whose run died, left
  // someone at "still checking" with nobody told.
  it('a check still open a day after its lookup was due raises an alarm, also when its run died', async () => {
    const { pay } = await givenUp('Oki', false);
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
    // A dead run is looked at for a week after its run time, not for ever:
    // `done` rows stay behind after every run (review of #123, point 4).
    await h.prisma.scheduledJob.update({
      where: { scheduleName: `pay_place_recheck-${pay.id}` },
      data: { runAt: new Date(Date.now() - 6 * DAY) },
    });
    expect(await overdue()).toBe(1);
    await h.prisma.scheduledJob.update({
      where: { scheduleName: `pay_place_recheck-${pay.id}` },
      data: { runAt: new Date(Date.now() - 8 * DAY) },
    });
    expect(await overdue()).toBe(0);
    // Booked again by a person (runbook), it runs and answers: the check is over.
    await h.prisma.scheduledJob.update({
      where: { scheduleName: `pay_place_recheck-${pay.id}` },
      data: { status: 'scheduled', runAt: new Date() },
    });
    await runJob('pay_place_recheck', pay.id);
    expect((await job('pay_place_recheck', pay.id))?.status).toBe('cancelled');
    expect(await overdue()).toBe(0);
  });

  // Review of #123, point 2: a late `requires_action` (3-D Secure never
  // finished) on a cancelled payment was answered "a hold did go through".
  it('a payment found waiting for 3-D Secure after it was cancelled is answered "not charged"', async () => {
    const { p, pay, row } = await givenUp('Uma', true);
    expect(await latest(row.eventId, p)).toMatchObject({ id: pay.id, status: 'canceled' });
    const { providerCustomerId } = await h.prisma.paymentCustomer.findUniqueOrThrow({
      where: { userId: p.id },
    });
    const found = await provider().findPayment(providerCustomerId, pay.id, pay.createdAt);
    provider().moveTo(found!.id, 'requires_action');

    await runJob('pay_place_recheck', pay.id);
    // Cancelled at the provider all the same, so it can't be finished later.
    const cancels = await h.prisma.outboxMessage.findMany({
      where: { messageType: 'payments.cancel', aggregateId: pay.id },
    });
    expect(cancels.length).toBeGreaterThan(0);
    expect(cancels.every((m) => (m.payload as { held?: boolean }).held !== true)).toBe(true);
    expect(
      (await sent(row.id)).filter((m) => m.answers?.includes(pay.id)).map((m) => m.notice),
    ).toEqual(['checked_not_charged']);
  });

  // Point 9: the leave sheet says that while a payment is being checked, one
  // that did go through is cancelled or refunded in full.
  it('a charge that turns up after the person has left is refunded in full', async () => {
    // Charged at the provider, given up on as not found, the spot released.
    const { event, p, pay, row } = await givenUp('Odile', true);
    expect(pay).toMatchObject({ status: 'pending' });
    expect(await latest(event.id, p)).toMatchObject({ status: 'canceled' });
    // Back in with a new payment, then gone again, while the first is still
    // checked. (The first charge's webhooks are held back until then.)
    await join(p, event.id).expect(200);
    await h.relay();
    expect((await latest(event.id, p)).id).not.toBe(pay.id);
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
    expect(first.refunds).toMatchObject([{ status: 'succeeded', amountCents: first.amountCents }]);
    expect(h.fake.paymentIntent(first.providerPaymentIntentId!).amountRefunded).toBe(
      first.amountCents,
    );
    expect(
      (await sent(row.id)).filter((m) => m.answers?.includes(pay.id)).map((m) => m.notice),
    ).toEqual(['checked_refunded']);
  });

  // E005 (bug hunt four): each "Refunded" gave the guest's running total.
  it('a part refund, then the rest: each "Refunded" names the refund it is about', async () => {
    const { hostP, event, p: a } = await confirmed('Remy');
    // Leaves (the price back once the spot is refilled), and takes it again:
    // the refill is their own, so the first refund goes out.
    await leave(a, event.id).expect(200);
    await join(a, event.id).expect(200);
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
    const refunds = (await part(event.id, a.id)).payments
      .flatMap((p) => p.refunds)
      .filter((r) => r.status === 'succeeded');
    expect(refunds.length).toBeGreaterThanOrEqual(2);
    const said = (await mailTo(a))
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

  // First Android run, 2026-12-23: a declined card read "your hold was released".
  describe('a hold is only said to be released when there was one', () => {
    const outcome = async (p: Person, eventId: string) =>
      (await h.api().get(`/v1/events/${eventId}/payment/me`).set(p.auth).expect(200)).body as {
        paymentState: string;
        holdOutcome: string;
      };

    it('declined on the page', async () => {
      const event = await paidEvent(await host('Orla Host'), 3 * DAY);
      const p = await player('Orla', 'declined');
      await join(p, event.id).expect(402);
      expect(await outcome(p, event.id)).toMatchObject({
        paymentState: 'released',
        holdOutcome: 'declined',
      });
    });

    it('left before any hold, and left with one', async () => {
      const event = await paidEvent(await host('Pia Host'));
      const p = await player('Pia');
      await join(p, event.id).expect(200);
      await leave(p, event.id).expect(200);
      expect(await outcome(p, event.id)).toMatchObject({
        paymentState: 'released',
        holdOutcome: 'none',
      });

      const near = await paidEvent(await host('Pia Host 2'), 3 * DAY);
      await join(p, near.id).expect(200);
      await leave(p, near.id).expect(200);
      await h.relay();
      expect(await outcome(p, near.id)).toMatchObject({
        paymentState: 'released',
        holdOutcome: 'placed',
      });
    });

    it('not enough people: the email names the hold only to the person who had one', async () => {
      const event = await paidEvent(await host('Quin Host'), 10 * DAY, { minSpots: 3 });
      const held = await player('Quin');
      const declined = await player('Quincy', 'declined');
      await join(held, event.id).expect(200);
      await join(declined, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      await h.relay();
      expect((await outcome(held, event.id)).holdOutcome).toBe('placed');
      expect((await outcome(declined, event.id)).holdOutcome).toBe('declined');
      const off = async (p: Person) =>
        (await mailTo(p)).find((m) => m.subject.startsWith('Not happening'))!.text;
      expect(await off(held)).toContain('the hold on your card is released');
      expect(await off(declined)).toContain('Nobody was charged');
      expect(await off(declined)).not.toMatch(/hold/i);
    });

    it('the time to fix the card runs out: email, push and inbox say it was declined', async () => {
      const event = await paidEvent(await host('Rhea Host'));
      const p = await player('Rhea', 'declined');
      await join(p, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      const row = await part(event.id, p.id);
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { holdFixBy: new Date(Date.now() - 1000) },
      });
      await runJob('pay_hold_fix', row.id);
      await h.relay();
      const says = 'Nothing was held or charged for that payment.';
      const mail = (await mailTo(p)).find((m) => m.subject.startsWith('Your spot was released'));
      expect(mail!.text).toContain("Your card didn't go through");
      expect(mail!.text).toContain(says);
      expect(pushes.some((m) => m.userId === p.id && m.body.includes(says))).toBe(true);
      const inbox = await h.prisma.notification.findFirstOrThrow({
        where: { userId: p.id, kind: 'payment_spot_released' },
      });
      expect(inbox.payload).toMatchObject({ paymentDeclined: true });
    });
  });
});
