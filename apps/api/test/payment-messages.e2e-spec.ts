// The payment messages the earlier payments pull requests left out (2026-12-16):
// a refund that comes back, a late decline, an offer nobody else could take,
// delivery keys on retries, a quiet rejoin, which page a notice links to, removed
// events, and the errors a person must see. Each test fails without its fix.
import { randomBytes, randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import type { Person } from './support/payments-harness.js';

// A private home address is stored encrypted. Set before the harness loads the
// app modules, which read the environment.
process.env.FIELD_ENCRYPTION = 'local';
process.env.LOCAL_FIELD_KEY = randomBytes(32).toString('base64');

const { DAY, PaymentsHarness } = await import('./support/payments-harness.js');
const { PrivatePlaces } = await import('../src/events/private-place.js');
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
const { PAYMENT_PROVIDER, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');

type Mail = {
  to: string;
  subject: string;
  text: string;
  attachments?: { contentType: string; content: string }[];
};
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
      if (when === 'after') await endWithout(event.id, pay.id);
      else {
        await ageOut(pay.id);
        await lookup(() => runJob('pay_place_retry', pay.id));
      }
      const row = await part(event.id, p.id);
      return { hostP, event, p, pay, row };
    }

    /** The event ends, and the payment is given up on after it. */
    async function endWithout(eventId: string, paymentId: string) {
      await runJob('event_complete', eventId);
      await h.prisma.scheduledJob.updateMany({
        where: { scheduleName: `pay_place_retry-${paymentId}` },
        data: { status: 'cancelled' },
      });
      await runJob('pay_after_event', eventId);
      await lookup(() => runJob('pay_place_retry', paymentId));
    }

    /** Where the host's list has this person, and what their own card says. */
    async function listed(hostP: Person, eventId: string, p: Person) {
      const { body: list } = await h
        .api()
        .get(`/v1/events/${eventId}/manage`)
        .set(hostP.auth)
        .expect(200);
      const { body: page } = await h
        .api()
        .get(`/v1/events/by-slug/${list.event.slug}`)
        .set(p.auth)
        .expect(200);
      const { id } = await part(eventId, p.id);
      const find = (g: 'attendees' | 'pending' | 'unpaid' | 'refunded') =>
        list[g].find((a: { participationId: string }) => a.participationId === id);
      return {
        attendees: find('attendees'),
        pending: find('pending'),
        unpaid: find('unpaid'),
        refunded: find('refunded'),
        viewer: page.viewer,
      };
    }

    const NOTICE = { after: 'not_charged_after', before: 'hold_fix_expired' } as const;

    for (const when of ['after', 'before'] as const) {
      const notice = NOTICE[when];

      it(`${notice}: says "still checking" at once, then "not charged" once the lookup finds nothing`, async () => {
        const { hostP, event, p, pay, row } = await givenUp(`Dee ${when}`, when, false);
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
        // Nor "Not charged" on the host's list or the person's own card (only after
        // the event: before it the spot is gone, so neither shows a payment).
        const shown = () => listed(hostP, event.id, p);
        if (when === 'after') {
          const during = await shown();
          expect(during.pending).toMatchObject({ paymentChecking: true });
          expect(during.unpaid).toBeUndefined();
          expect(during.viewer).toMatchObject({ paymentChecking: true });
        }

        await runJob('pay_place_recheck', pay.id);
        await h.relay();
        const answers = (await sent(row.id)).filter((m) => m.answers?.includes(pay.id));
        expect(answers.map((m) => m.notice)).toEqual(['checked_not_charged']);
        expect((await mailTo(p)).at(-1)!.text).toContain("you weren't charged");
        expect((await panel(p, event.id)).paymentChecking).toBe(false);
        if (when === 'after') {
          const settled = await shown();
          expect(settled.pending).toBeUndefined();
          expect(settled.unpaid).toMatchObject({ paymentState: 'capture_failed' });
          expect(settled.unpaid.paymentChecking).toBeUndefined();
          expect(settled.viewer.paymentChecking).toBeUndefined();
        }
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

    it.each(['webhook', 'recheck'] as const)(
      'a charge found after the event (%s) reads as a refund, on its way and after it fails',
      async (order) => {
        const { hostP, event, p, pay, row } = await givenUp(`Fin ${order}`, 'after', true);
        expect(row.paymentState).toBe('capture_failed');
        // The provider takes the refund and has not finished it.
        const fake = provider();
        fake.refundPayment = (async (_intent: string, amountCents: number) => ({
          id: `re_slow_${pay.id}`,
          status: 'pending',
          amountCents,
        })) as never;
        try {
          if (order === 'webhook') await h.deliverWebhooks();
          else await runJob('pay_place_recheck', pay.id);
        } finally {
          delete (fake as Partial<typeof h.fake>).refundPayment;
        }

        const reads = async (status: 'pending' | 'failed') => {
          expect((await latest(event.id, p)).refunds).toMatchObject([
            { status, amountCents: 1650, reason: 'no_spot' },
          ]);
          const now = await listed(hostP, event.id, p);
          expect(now.refunded).toMatchObject({ paymentState: 'refund_pending' });
          expect(now.refunded.paymentChecking).toBeUndefined();
          expect([now.attendees, now.pending, now.unpaid]).toEqual([
            undefined,
            undefined,
            undefined,
          ]);
          expect(now.viewer).toMatchObject({ paymentState: 'refund_pending' });
          expect(now.viewer.paymentChecking).toBeUndefined();
        };
        await reads('pending');

        const refund = (await latest(event.id, p)).refunds[0]!;
        await (
          await h.worker.resolve(Refunds)
        ).apply(refund.id, {
          id: refund.providerRefundId!,
          status: 'failed',
          amountCents: refund.amountCents,
        });
        await reads('failed');
      },
    );

    it('a charge found on an earlier payment leaves the state of the newer one alone', async () => {
      const { hostP, event, p } = await givenUp('Gia', 'before', true);
      provider().failNext('createPayment', noAnswer());
      await join(p, event.id).expect(200);
      const newer = await latest(event.id, p);
      await endWithout(event.id, newer.id);
      const before = await part(event.id, p.id);
      expect(before).toMatchObject({ status: 'going', paymentState: 'capture_failed' });
      expect(before.payments).toHaveLength(2);

      // The first charge's webhook: refunded in full, and nothing else changes.
      await h.deliverWebhooks();
      const after = await part(event.id, p.id);
      expect(after.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', reason: 'no_spot' },
      ]);
      expect(after.payments[1]!.refunds).toHaveLength(0);
      expect(after).toMatchObject({ status: 'going', paymentState: 'capture_failed' });
      // The newer one is still being checked, so nobody says "not charged" either.
      const now = await listed(hostP, event.id, p);
      expect(now.pending).toMatchObject({ paymentState: 'capture_failed', paymentChecking: true });
      expect(now.refunded).toBeUndefined();
    });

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

  describe('go/no-go reaches the hosts', () => {
    const KINDS = ['host_happening', 'host_not_happening'];

    /** An event with a host, a co-host and `people` guests; the last `declined` of them have no working card. */
    async function hosted(name: string, minSpots: number, people: number, declined = 0) {
      const hostP = await host(`${name} Host`);
      const cohost = await h.person(`${name} Cohost`);
      const event = await paidEvent(hostP, 10 * DAY, { minSpots });
      await h.prisma.eventCohost.create({ data: { eventId: event.id, userId: cohost.id } });
      const guests: Person[] = [];
      for (let i = 0; i < people; i++) {
        const p = await player(`${name} ${i}`, i < people - declined ? 'visa' : 'declined');
        await join(p, event.id).expect(200);
        guests.push(p);
      }
      await runJob('pay_hold_window', event.id);
      return { hostP, cohost, event, guests };
    }
    const inboxOf = (p: Person) =>
      h.prisma.notification.findMany({ where: { userId: p.id, kind: { in: KINDS } } });
    const pushesTo = (p: Person) =>
      pushes.filter((s) => s.userId === p.id && s.message.path?.endsWith('/manage'));

    it('it is on: the host and the co-host hear it once, with how many are in and no amounts', async () => {
      const { hostP, cohost, event, guests } = await hosted('Una', 2, 3, 1);
      // The host's email fails the first time, so the message is handled twice.
      failOnce.add(await emailOf(hostP));
      await runJob('pay_go_no_go', event.id);
      await runJob('pay_go_no_go', event.id);
      await h.deliverWebhooks();
      for (const p of [hostP, cohost]) {
        const rows = await inboxOf(p);
        expect(rows.map((r) => r.kind)).toEqual(['host_happening']);
        expect(rows[0]!.payload).toMatchObject({ eventSlug: event.slug, peopleIn: 2 });
        const sent = (await mailTo(p)).filter((m) => m.subject.startsWith("It's happening"));
        expect(sent).toHaveLength(1);
        expect(sent[0]!.text).toContain('2 people are in');
        expect(sent[0]!.text).toContain(`/e/${event.slug}/manage`);
        expect(sent[0]!.text).not.toContain('$');
        expect(pushesTo(p)).toHaveLength(1);
        expect(pushesTo(p)[0]!.message.body).toContain('2 people are in');
      }
      // The app shows it through the API, with the count.
      const { body } = await h.api().get('/v1/notifications').set(cohost.auth).expect(200);
      expect(body.items[0]).toMatchObject({ kind: 'host_happening', payload: { peopleIn: 2 } });
      for (const g of guests) expect(await inboxOf(g)).toEqual([]);
    });

    it('it is off: they hear that nobody was charged, once', async () => {
      const { hostP, cohost, event } = await hosted('Vic', 3, 1);
      failOnce.add(await emailOf(cohost));
      await runJob('pay_go_no_go', event.id);
      await runJob('pay_go_no_go', event.id);
      for (const p of [hostP, cohost]) {
        expect((await inboxOf(p)).map((r) => r.kind)).toEqual(['host_not_happening']);
        const sent = (await mailTo(p)).filter((m) => m.subject.startsWith('Not happening'));
        expect(sent).toHaveLength(1);
        expect(sent[0]!.text).toContain('Nobody was charged');
        expect(pushesTo(p)).toHaveLength(1);
      }
    });

    it('the event-change setting turns the email and the push off, not the inbox', async () => {
      const { hostP, event } = await hosted('Wes', 1, 1);
      const notificationPrefs = { event_changes: false };
      await h.prisma.userSettings.upsert({
        where: { userId: hostP.id },
        update: { notificationPrefs },
        create: { userId: hostP.id, notificationPrefs },
      });
      await runJob('pay_go_no_go', event.id);
      expect(await inboxOf(hostP)).toHaveLength(1);
      expect(pushesTo(hostP)).toEqual([]);
      expect((await mailTo(hostP)).filter((m) => m.subject.includes('happening'))).toEqual([]);
    });
  });

  describe('the "It\'s happening" email has what "You\'re in" has', () => {
    const PLACE = { address: '742 Evergreen Terrace SW', areaName: 'Elbow Park' };
    const privatePlace = { ...PLACE, lat: 51.0144, lng: -114.0912 };
    const happening = async (p: Person) =>
      (await mailTo(p)).filter((m) => m.subject.startsWith("It's happening")).at(-1)!;

    it('the place and a calendar file, a private address included', async () => {
      const hostP = await host('Xan Host');
      const atVenue = await paidEvent(hostP, 10 * DAY, { minSpots: 1 });
      const atHome = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        venueId: undefined,
        locationReveal: 'after_approval',
        privatePlace,
      });
      for (const [event, place] of [
        [atVenue, 'Shouldice Athletic Park, 1515 Home Rd NW'],
        [atHome, PLACE.address],
      ] as const) {
        const p = await player('Xan');
        await join(p, event.id).expect(200);
        await runJob('pay_hold_window', event.id);
        await runJob('pay_go_no_go', event.id);
        await h.deliverWebhooks();
        const mail = await happening(p);
        expect(mail.text).toContain(place);
        expect(mail.attachments).toHaveLength(1);
        const file = mail.attachments![0]!;
        expect(file.contentType).toContain('method=PUBLISH');
        expect(file.content).toContain(`UID:${event.id}@outpost`);
        expect(file.content.replace(/\r\n /g, '').replace(/\\,/g, ',')).toContain(
          `LOCATION:${place}`,
        );
      }
    });

    it('an address that cannot be read: the receipt still goes out, without it, and it is logged', async () => {
      const { event, charged } = await confirmed('Zoe');
      await h.prisma.event.update({ where: { id: event.id }, data: { venueId: null } });
      const row = await part(event.id, charged[0]!.id);
      const places = h.worker.get(PrivatePlaces, { strict: false });
      places.address = () => Promise.reject(new Error(`cannot decrypt ${PLACE.address}`));
      const logged: unknown[] = [];
      const error = PinoLogger.prototype.error;
      PinoLogger.prototype.error = function (...args: unknown[]) {
        logged.push(args);
      } as typeof error;
      const before = (await mailTo(charged[0]!)).length;
      try {
        await h.worker.get(PaymentNotices).send(row.id, 'happening');
      } finally {
        PinoLogger.prototype.error = error;
        delete (places as Partial<typeof places>).address;
      }
      const mails = (await mailTo(charged[0]!)).slice(before);
      expect(mails).toHaveLength(1);
      expect(mails[0]!.text).toContain('$16.50');
      expect(mails[0]!.attachments).toHaveLength(1);
      expect(mails[0]!.attachments![0]!.content).not.toContain('LOCATION');
      expect(JSON.stringify(logged)).toContain('payment_notice_address_unreadable');
      expect(JSON.stringify(logged)).toContain(event.id);
      expect(JSON.stringify([logged, mails])).not.toContain(PLACE.address);
    });

    it('neither across a block, nor once the event was cancelled or the spot was given up', async () => {
      const { hostP, event, charged } = await confirmed('Yan', 3);
      const [blocked, left, late] = charged;
      const send = async (p: Person) => {
        const row = await part(event.id, p.id);
        await h.worker.get(PaymentNotices).send(row.id, 'happening');
        return happening(p);
      };
      await h.prisma.block.create({ data: { blockerId: hostP.id, blockedId: blocked!.id } });
      await leave(left!, event.id).expect(200);
      const bare = [await send(blocked!), await send(left!)];
      await h.prisma.event.update({
        where: { id: event.id },
        data: { status: 'cancelled_by_host' },
      });
      bare.push(await send(late!));
      for (const mail of bare) {
        expect(mail.text).toContain('$16.50');
        expect(mail.text).not.toContain('1515 Home Rd NW');
        expect(mail.attachments ?? []).toEqual([]);
      }
    });
  });
});
