// The payment messages the earlier payments pull requests left out (2026-12-16):
// a refund that comes back, a late decline, an offer nobody else could take,
// delivery keys on retries, a quiet rejoin, which page a notice links to, removed
// events, and the errors a person must see. Each test fails without its fix.
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentNotices } = await import('../src/payments/notices.js');
const { Refunds } = await import('../src/payments/refunds.js');
const { Ledger } = await import('../src/payments/ledger.js');
const { settleRefundOutside } = await import('../src/payments/settle-refund.js');
const { Dispatcher } = await import('../src/worker/dispatcher.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PUSH_SENDER } = await import('../src/notifications/push.js');
const { CANCEL_MAX_LOOKS, PaymentEngine } = await import('../src/payments/engine.js');
const { Payouts } = await import('../src/payments/payouts.js');
const { PAYMENT_PROVIDER, ProviderUnknownOutcome } =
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

    /**
     * A payment whose answer was lost, given up after the event. `lost` makes
     * the call go through at the provider, though its list does not show it yet.
     */
    async function givenUpAfter(name: string, lost: boolean) {
      const { event } = await confirmed(name);
      const p = await player(`${name} Late`);
      if (lost) provider().crashAfterNext('createPayment');
      else
        provider().failNext('createPayment', new ProviderUnknownOutcome('The request timed out'));
      await join(p, event.id).expect(200);
      provider().takeEvents();
      const pay = await latest(event.id, p);
      await runJob('event_complete', event.id);
      await h.prisma.scheduledJob.updateMany({
        where: { scheduleName: `pay_place_retry-${pay.id}` },
        data: { status: 'cancelled' },
      });
      await runJob('pay_after_event', event.id);
      const fake = provider();
      fake.findPayment = async () => null;
      try {
        await runJob('pay_place_retry', pay.id);
      } finally {
        delete (fake as Partial<typeof h.fake>).findPayment;
      }
      const row = await part(event.id, p.id);
      expect(row.paymentState).toBe('capture_failed');
      return { event, p, pay, row };
    }

    it('a payment that never went through: the host at once, the guest once the provider is asked again', async () => {
      const { p, pay, row } = await givenUpAfter('Dee', false);
      // The provider may yet find it, so the guest hears nothing yet.
      expect(await notices(row.id)).toEqual(['capture_failed_host_after']);
      expect((await job('pay_place_recheck', pay.id))?.status).toBe('scheduled');
      await runJob('pay_place_recheck', pay.id);
      // Added in one transaction each, so in no set order.
      expect((await notices(row.id)).sort()).toEqual([
        'capture_failed_host_after',
        'not_charged_after',
      ]);
      const [mail] = await mailTo(p);
      expect(mail!.subject).toContain("didn't go through");
      expect(mail!.text).not.toContain('released');
    });

    it('a charge found by the second lookup: the guest is never told "you weren\'t charged"', async () => {
      const { p, pay, row } = await givenUpAfter('Eve', true);
      expect(await notices(row.id)).toEqual(['capture_failed_host_after']);
      await runJob('pay_place_recheck', pay.id);
      await h.deliverWebhooks();
      expect(await notices(row.id)).not.toContain('not_charged_after');
      expect(await notices(row.id)).toContain('refunded');
      expect((await mailTo(p)).map((m) => m.text).join('\n')).not.toContain("weren't charged");
    });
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
    async function offered(name: string, waiting: number) {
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
      await runJob('pay_offer_expiry', first.id);
      return { event, people, first };
    }

    it('with someone else waiting: "we offered it to the next person"', async () => {
      const { event, people, first } = await offered('Fin', 2);
      expect(await notices(first.id)).toEqual(['waitlist_offer', 'waitlist_offer_expired']);
      expect((await part(event.id, people[1]!.id)).offerExpiresAt).not.toBeNull();
    });

    it('with nobody else waiting: it does not say the spot went to anyone', async () => {
      const { people, first } = await offered('Gil', 1);
      expect(await notices(first.id)).toEqual(['waitlist_offer', 'waitlist_offer_lapsed']);
      const mail = (await mailTo(people[0]!)).at(-1)!;
      expect(mail.text).not.toContain('next person');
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

  it('a final payout that waits a day for the host logs the withheld refunds as an error once', async () => {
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
      withheldLogged: true,
    });
    // The next day's run: a warning, not another alarm.
    expect(await errorsDuring(() => runJob('pay_payout_final', event.id))).not.toContain(
      'payout_withheld_for_refunds',
    );
    expect((await job('pay_payout_final', event.id))?.status).toBe('scheduled');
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
      return { refund, refunds, row, late };
    }

    it('an old "succeeded" delivered after the bank returned it: no alarm, no notice', async () => {
      const { row, late } = await failedRefund('Ola', true);
      expect(await errorsDuring(late)).not.toContain('payment_refund_succeeded_after_failure');
      expect(await notices(row.id)).toEqual(['happening', 'refunded', 'refund_returned']);
    });

    it('one the provider confirms: an alarm, and the guest is told it was refunded, once', async () => {
      const { row, late } = await failedRefund('Pia', false);
      expect(await errorsDuring(late)).toContain('payment_refund_succeeded_after_failure');
      expect(await notices(row.id)).toEqual([
        'happening',
        'refunded',
        'refund_returned',
        'refunded',
      ]);
      await late();
      expect(await notices(row.id)).toHaveLength(4);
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
