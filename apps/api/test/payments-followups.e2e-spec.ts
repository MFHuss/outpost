// Follow-ups from the reviews of #73 and #78 (2026-12-16), money safety: payments
// given up on, refused cancels, payments open when the event ends, removing
// someone with many spots, and refunds settled by hand.
import { v7 as uuidv7 } from 'uuid';
import { DAY, PaymentsHarness, type Card, type Person } from './support/payments-harness.js';

const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { PaidCommit } = await import('../src/payments/commit.js');
const { Ledger } = await import('../src/payments/ledger.js');
const { settleRefundOutside } = await import('../src/payments/settle-refund.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { PAYMENT_PROVIDER, ProviderUnknownOutcome } =
  await import('../src/payments/provider/types.js');

describe('M3 payments: review follow-ups (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave, part, runJob, ledgerFor, payable } = h;

  const worker = () => h.worker.resolve(PaymentsWorker);
  const provider = () => h.worker.get<typeof h.fake>(PAYMENT_PROVIDER, { strict: false });
  const noAnswer = () => new ProviderUnknownOutcome('The request timed out');
  const job = (kind: string, name: string) =>
    h.prisma.scheduledJob.findUnique({ where: { scheduleName: `${kind}-${name}` } });
  const eventOf = (id: string) => h.prisma.event.findUniqueOrThrow({ where: { id } });
  const latest = async (eventId: string, p: Person) => (await part(eventId, p.id)).payments.at(-1)!;
  const notices = async (participationId: string) =>
    (
      await h.prisma.outboxMessage.findMany({
        where: { messageType: 'notifications.payment', aggregateId: participationId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((m) => (m.payload as { notice: string }).notice);
  const kinds = async (eventId: string, kind: string) =>
    (await ledgerFor(eventId)).filter((t) => t.kind === kind);

  async function expectBalanced(eventId: string) {
    for (const t of await ledgerFor(eventId)) {
      expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
    }
  }

  /** A confirmed event with one person charged and `free` spots left. */
  async function confirmed(name: string, free = 1) {
    const hostP = await host(`${name} Host`);
    const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 + free });
    const first = await player(`${name} First`);
    await join(first, event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    await h.deliverWebhooks();
    return { hostP, event, first };
  }

  /** Joins a confirmed event; the charge is made but its answer is lost, webhook included. */
  async function lostCharge(eventId: string, name: string) {
    const p = await player(name);
    h.fake.crashAfterNext('createPayment');
    await join(p, eventId).expect(200);
    h.fake.takeEvents();
    const pay = await latest(eventId, p);
    expect(pay).toMatchObject({ status: 'pending', providerPaymentIntentId: null });
    return { p, pay };
  }

  const ageOut = (id: string) =>
    h.prisma.payment.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });

  async function withFindPayment(fn: typeof h.fake.findPayment, run: () => Promise<unknown>) {
    const p = provider();
    p.findPayment = fn;
    try {
      await run();
    } finally {
      delete (p as Partial<typeof h.fake>).findPayment;
    }
  }

  // Point 1
  describe('giving up on a payment with no answer', () => {
    it('asks the provider first: someone whose charge went through keeps the spot', async () => {
      const { event } = await confirmed('Abe');
      const { p, pay } = await lostCharge(event.id, 'Abe');
      await ageOut(pay.id);
      await runJob('pay_place_retry', pay.id);
      expect(await part(event.id, p.id)).toMatchObject({
        status: 'going',
        paymentState: 'captured',
      });
      expect((await job('pay_place_retry', pay.id))?.status).toBe('cancelled');
      expect(await payable(event.id)).toBe(-3000);
      await expectBalanced(event.id);
    });

    it('decides nothing while the provider does not answer', async () => {
      const { event } = await confirmed('Bea');
      const { p, pay } = await lostCharge(event.id, 'Bea');
      await ageOut(pay.id);
      await withFindPayment(
        async () => {
          throw noAnswer();
        },
        () => runJob('pay_place_retry', pay.id),
      );
      expect(await part(event.id, p.id)).toMatchObject({
        status: 'going',
        paymentState: 'hold_pending',
      });
      expect((await job('pay_place_retry', pay.id))?.status).toBe('scheduled');
    });

    it('asks once more a day later: a charge found then is refunded, once', async () => {
      const { event } = await confirmed('Cal');
      const { p, pay } = await lostCharge(event.id, 'Cal');
      await ageOut(pay.id);
      await withFindPayment(
        async () => null,
        () => runJob('pay_place_retry', pay.id),
      );
      const released = await part(event.id, p.id);
      expect(released).toMatchObject({ status: 'cancelled', paymentState: 'released' });
      // Told at once, without "you weren't charged": the second lookup answers that.
      expect(await notices(released.id)).toContain('hold_fix_expired');
      const again = await job('pay_place_recheck', pay.id);
      expect(again!.runAt.getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);

      await runJob('pay_place_recheck', pay.id);
      expect((await job('pay_place_recheck', pay.id))?.status).toBe('cancelled');
      // The message delivered again, then every webhook the provider has.
      await (await worker()).jobDue(again!.id);
      await h.deliverWebhooks();
      const row = await latest(event.id, p);
      expect(row).toMatchObject({
        status: 'captured',
        refunds: [{ reason: 'no_spot', amountCents: 1650, status: 'succeeded' }],
      });
      expect(h.fake.paymentIntent(row.providerPaymentIntentId!).amountRefunded).toBe(1650);
      expect(await kinds(event.id, 'capture')).toHaveLength(2);
      expect(await kinds(event.id, 'refund')).toHaveLength(1);
      expect(await payable(event.id)).toBe(-1500);
      await expectBalanced(event.id);
      // It found a charge: the guest hears it is refunded, never that it wasn't taken.
      expect(await notices(released.id)).toContain('checked_refunded');
      expect(await notices(released.id)).not.toContain('checked_not_charged');
    });

    it('someone leaves before the answer: a hold that was placed is cancelled without its webhook', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const { p, pay } = await lostCharge(event.id, 'Dee');
      await leave(p, event.id).expect(200);
      await h.relay();
      const row = await latest(event.id, p);
      expect(row.status).toBe('canceled');
      expect(h.fake.paymentIntent(row.providerPaymentIntentId!).status).toBe('canceled');
      expect((await job('pay_place_recheck', pay.id))?.status).toBe('scheduled');
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });
  });

  // Point 2
  it('a cancel refused under every key it used is tried again under a new one', async () => {
    const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
    const p = await player('Eli', 'authentication_required');
    await join(p, event.id).expect(200);
    const pay = await latest(event.id, p);
    const piId = pay.providerPaymentIntentId!;
    const processing = async () => h.fake.moveTo(piId, 'processing');
    h.fake.beforeNext('cancelPayment', processing);
    h.fake.beforeNext('cancelPayment', processing);
    // Read back as cancellable after the first refusal, then it moves again.
    const prov = provider();
    prov.retrievePayment = async (id) => {
      delete (prov as Partial<typeof h.fake>).retrievePayment;
      h.fake.moveTo(id, 'requires_action');
      return prov.retrievePayment(id);
    };
    await leave(p, event.id).expect(200);
    await h.relay();
    expect(h.fake.paymentIntent(piId).status).toBe('processing');

    // Cancellable again. The old message only replays the stored refusals, and
    // must not fail for it: that is what filled the dead-letter queue.
    h.fake.moveTo(piId, 'requires_action');
    await (await worker()).cancel(pay.id);
    expect(h.fake.paymentIntent(piId).status).toBe('requires_action');
    expect((await job('pay_cancel_retry', pay.id))?.status).toBe('scheduled');

    await runJob('pay_cancel_retry', pay.id);
    expect(h.fake.paymentIntent(piId).status).toBe('canceled');
    expect((await latest(event.id, p)).status).toBe('canceled');
    expect(await ledgerFor(event.id)).toHaveLength(0);
  });

  // Point 4
  describe('a payment still open when the event is over', () => {
    /** The event ends, and the job that looked after the payment is gone. */
    async function over(eventId: string, kind: string, paymentId: string) {
      await runJob('event_complete', eventId);
      await h.prisma.scheduledJob.updateMany({
        where: { scheduleName: `${kind}-${paymentId}` },
        data: { status: 'cancelled' },
      });
      await runJob('pay_after_event', eventId);
      await runJob(kind, paymentId);
    }

    it('never reached the provider: closed, and the host is told', async () => {
      const { event } = await confirmed('Fay');
      const p = await player('Fay');
      h.fake.failNext('createPayment', noAnswer());
      await join(p, event.id).expect(200);
      const pay = await latest(event.id, p);
      await over(event.id, 'pay_place_retry', pay.id);

      const row = await part(event.id, p.id);
      // Never paid, so never counted as having gone (OQ-21).
      expect(row).toMatchObject({ status: 'going', paymentState: 'capture_failed' });
      expect(row.payments[0]!.status).toBe('canceled');
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(0);
      // Both at once (the guest's says we're still checking), in no set order;
      // the guest's answer once the provider has been asked again.
      expect((await notices(row.id)).sort()).toEqual([
        'capture_failed_host_after',
        'not_charged_after',
      ]);
      expect(await payable(event.id)).toBe(-1500);
      await runJob('pay_place_recheck', pay.id);
      expect((await notices(row.id)).sort()).toEqual([
        'capture_failed_host_after',
        'checked_not_charged',
        'not_charged_after',
      ]);
      // Again: nobody is told twice.
      await runJob('pay_after_event', event.id);
      expect(await notices(row.id)).toHaveLength(3);
    });

    it('the charge had gone through: recorded, and the host is owed it', async () => {
      const { event } = await confirmed('Gus');
      const { p, pay } = await lostCharge(event.id, 'Gus');
      await over(event.id, 'pay_place_retry', pay.id);
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ status: 'attended', paymentState: 'captured' });
      expect(row.payments[0]!.refunds).toEqual([]);
      expect(await payable(event.id)).toBe(-3000);
      await expectBalanced(event.id);
    });

    it('an unfinished 3-D Secure step: cancelled there, and the host is told', async () => {
      const { event } = await confirmed('Hope');
      const p = await player('Hope', 'authentication_required');
      await join(p, event.id).expect(200);
      const pay = await latest(event.id, p);
      await over(event.id, 'pay_action_timeout', pay.id);
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!).status).toBe('canceled');
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'capture_failed' });
      // Cancelled at the provider, so certain: both at once, in no set order.
      expect((await notices(row.id)).sort()).toEqual([
        'capture_failed_host_after',
        'not_charged_after',
      ]);
    });

    it('a hold whose capture message was lost is captured', async () => {
      const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1 });
      const p = await player('Ian');
      await join(p, event.id).expect(200);
      await (await worker()).goNoGo(event.id);
      await h.prisma.outboxMessage.updateMany({
        where: { messageType: 'payments.capture', publishedAt: null },
        data: { publishedAt: new Date() },
      });
      await runJob('event_complete', event.id);
      expect(await part(event.id, p.id)).toMatchObject({ status: 'going', paymentState: 'held' });
      await runJob('pay_after_event', event.id);
      expect(await part(event.id, p.id)).toMatchObject({
        status: 'attended',
        paymentState: 'captured',
      });
      expect(await payable(event.id)).toBe(-1500);
    });
  });

  // Point 5
  describe('removing someone with many paid spots', () => {
    const SPOTS = 30;

    /** Copies of one paid event, all with this person in. */
    async function busyPerson(name: string) {
      const p = await player(name);
      const first = await paidEvent(await host(), 10 * DAY, { minSpots: 1 });
      const { id: _id, slug, inviteLinkToken: _token, ...event } = await eventOf(first.id);
      const ids = Array.from({ length: SPOTS }, () => uuidv7());
      await h.prisma.event.createMany({
        data: ids.map((id) => ({ ...event, id, slug: `${slug}-${id}`, committedCount: 1 })),
      });
      await h.prisma.participation.createMany({
        data: ids.map((eventId) => ({
          eventId,
          userId: p.id,
          status: 'going' as const,
          paymentState: 'committed' as const,
          amountCents: 1650,
          committedAt: new Date(),
        })),
      });
      return { p, ids };
    }

    /** Runs with each spot taking 200 ms to give up, as on a slow database. */
    async function slowly(run: () => Promise<unknown>, failOn?: number) {
      const commit = h.app.get(PaidCommit);
      const real = commit.leaveOnAccountDeletion.bind(commit);
      let seen = 0;
      commit.leaveOnAccountDeletion = async (tx, id) => {
        if (++seen === failOn) throw new Error('The database went away');
        await new Promise((r) => setTimeout(r, failOn ? 0 : 200));
        await real(tx, id);
      };
      try {
        await run();
      } finally {
        delete (commit as Partial<typeof commit>).leaveOnAccountDeletion;
      }
    }

    async function suspend(p: Person) {
      const mod = await h.person('Mod');
      await h.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
      return api()
        .post(`/v1/admin/users/${p.id}/suspend`)
        .set(mod.auth)
        .send({ reason: 'Repeated reports.' });
    }

    const still = (userId: string) =>
      h.prisma.participation.count({ where: { userId, status: 'going' } });
    const taken = async (ids: string[]) =>
      (
        await h.prisma.event.aggregate({
          where: { id: { in: ids } },
          _sum: { committedCount: true },
        })
      )._sum.committedCount;

    it('a suspension that takes longer than 5 seconds still settles every spot', async () => {
      const { p, ids } = await busyPerson('Jan');
      await slowly(async () => expect((await suspend(p)).status).toBe(200));
      expect(await still(p.id)).toBe(0);
      expect(await taken(ids)).toBe(0);
    }, 40_000);

    it('so does deleting the account', async () => {
      const { p, ids } = await busyPerson('Kai');
      await slowly(() =>
        api().post('/v1/me/delete-account').set(p.auth).send({ confirm: true }).expect(204),
      );
      expect(await still(p.id)).toBe(0);
      expect(await taken(ids)).toBe(0);
    }, 40_000);

    it('one that fails on the last spot changes nothing', async () => {
      const { p, ids } = await busyPerson('Lee');
      await slowly(async () => expect((await suspend(p)).status).toBe(500), SPOTS);
      expect((await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } })).status).toBe(
        'active',
      );
      expect(await still(p.id)).toBe(SPOTS);
      expect(await taken(ids)).toBe(SPOTS);
    }, 40_000);
  });

  // From the review of #69
  it('rejoining on the waitlist keeps a refund that is on its way, to the end', async () => {
    const { event, first } = await confirmed('Quinn', 0);
    const next = await player('Quinn Next');
    await join(next, event.id).expect(200, { status: 'waitlisted' });
    await leave(first, event.id).expect(200);
    // The free spot is on offer to the next person, so coming back means waiting.
    await join(first, event.id).expect(200, { status: 'waitlisted' });
    expect(await part(event.id, first.id)).toMatchObject({
      status: 'waitlisted',
      paymentState: 'refund_pending',
    });
    await h.relay();
    const row = await part(event.id, first.id);
    expect(row).toMatchObject({ status: 'waitlisted', paymentState: 'partially_refunded' });
    expect(row.payments[0]!.refunds).toMatchObject([{ status: 'succeeded', amountCents: 1500 }]);
    await expectBalanced(event.id);
  });

  describe('a notice about an event page that does not open for the person', () => {
    /** Cancels a full event with two people waiting; what each was sent. */
    async function cancelWith(
      name: string,
      change: (e: { id: string; hostId: string; a: Person }) => Promise<unknown>,
    ) {
      const hostP = await host(`${name} Host`);
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 1 });
      await join(await player(`${name} In`), event.id).expect(200);
      const a = await player(`${name} A`);
      const b = await player(`${name} B`);
      for (const p of [a, b]) await join(p, event.id).expect(200, { status: 'waitlisted' });
      await change({ id: event.id, hostId: hostP.id, a });

      const email = h.worker.get<{ send: (m: { to: string; text: string }) => Promise<void> }>(
        EMAIL_SENDER,
        { strict: false },
      );
      const texts = new Map<string, string>();
      const send = email.send.bind(email);
      email.send = async (m) => {
        texts.set(m.to, m.text);
        await send(m);
      };
      try {
        await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
        await h.relay();
      } finally {
        delete (email as Partial<typeof email>).send;
      }
      const { slug } = await eventOf(event.id);
      const sentTo = async (p: Person) => {
        const user = await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } });
        const row = await h.prisma.notification.findFirstOrThrow({
          where: { userId: p.id, kind: 'event_cancelled' },
        });
        const text = texts.get(user.email)!;
        return {
          inbox: (row.payload as { eventSlug?: string }).eventSlug === slug,
          email: text.includes(`/e/${slug}`),
          plans: text.includes('/plans'),
        };
      };
      return { a: await sentTo(a), b: await sentTo(b) };
    }
    const page = { inbox: true, email: true, plans: false };
    const plans = { inbox: false, email: false, plans: true };

    it('invite-only, and they were only on the waitlist: links to their plans', async () => {
      const sent = await cancelWith('Rae', ({ id }) =>
        h.prisma.event.update({ where: { id }, data: { visibility: 'invite_link' } }),
      );
      expect(sent).toEqual({ a: plans, b: plans });
    });

    it('blocked by the host: links to their plans; everyone else gets the page', async () => {
      const sent = await cancelWith('Sid', ({ hostId, a }) =>
        h.prisma.block.create({ data: { blockerId: hostId, blockedId: a.id } }),
      );
      expect(sent).toEqual({ a: plans, b: page });
    });
  });

  // Point 7
  describe('a failed refund settled outside the app', () => {
    const settle = (refundId: string, paidBy: 'outpost' | 'host') =>
      settleRefundOutside(h.prisma, new Ledger(), {
        refundId,
        paidBy,
        reason: 'E-transfer sent, support ticket 12',
      });
    const paidOut = async (eventId: string) =>
      (await h.prisma.transfer.findMany({ where: { eventId } })).map((t) => [
        t.part,
        t.amountCents,
        t.status,
      ]);

    async function charge(eventId: string, name: string, card: Card = 'visa') {
      const p = await player(name, card);
      await join(p, eventId).expect(200);
      return p;
    }

    /** `people` charged $15.00 each for the host; the first left, and the bank returned the refund. */
    async function returned(hostP: Person, name: string, people: number) {
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 4 });
      const a = await charge(event.id, `${name} A`);
      for (let i = 1; i < people; i++) await charge(event.id, `${name} ${i}`);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      await h.deliverWebhooks();
      await leave(a, event.id).expect(200);
      await h.relay();
      await h.deliverWebhooks();
      const refund = (await latest(event.id, a)).refunds[0]!;
      h.fake.returnRefund(refund.providerRefundId!);
      const [failure] = await h.deliverWebhooks();
      expect((await latest(event.id, a)).refunds[0]!.status).toBe('failed');
      return { event, a, refund, failure: failure! };
    }

    it("paid by the host, after the event's payout: their next payout carries it, once", async () => {
      const hostP = await host('Mo');
      const { event, a, refund, failure } = await returned(hostP, 'Mo', 2);
      await runJob('pay_payout_final', event.id);
      expect(await paidOut(event.id)).toEqual([['final', 1500, 'paid']]);
      expect(await payable(event.id)).toBe(-1500);

      await settle(refund.id, 'host');
      expect(await part(event.id, a.id)).toMatchObject({ paymentState: 'partially_refunded' });
      expect(await payable(event.id)).toBe(-1500);
      const audit = await h.prisma.auditLogEntry.findFirstOrThrow({
        where: { subjectId: refund.id, action: 'payments.refund_settled' },
      });
      expect(audit.metadata).toMatchObject({ reason: 'E-transfer sent, support ticket 12' });

      // The old failure reported again does not undo it, and it settles once.
      const { body, signature } = h.fake.sign({ ...failure, id: `${failure.id}_again` });
      await api()
        .post('/v1/payments/webhook')
        .set('content-type', 'application/json')
        .set('stripe-signature', signature)
        .send(body)
        .expect(200);
      await h.relay();
      expect((await latest(event.id, a)).refunds[0]!.status).toBe('succeeded');
      await expect(settle(refund.id, 'host')).rejects.toThrow('settled already');

      const next = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 4 });
      await charge(next.id, 'Mo Next');
      await runJob('pay_hold_window', next.id);
      await runJob('pay_go_no_go', next.id);
      await h.deliverWebhooks();
      await runJob('pay_payout_final', next.id);
      expect(await paidOut(next.id)).toEqual([['final', 3000, 'paid']]);
      expect(await payable(event.id)).toBe(0);
      expect(await payable(next.id)).toBe(0);
      await expectBalanced(event.id);
      await expectBalanced(next.id);
    });

    it('paid by the host, and the payout had nothing to send: it runs again', async () => {
      const { event, refund } = await returned(await host('Nan'), 'Nan', 1);
      await runJob('pay_payout_final', event.id);
      expect((await eventOf(event.id)).status).toBe('paid_out');
      expect(await paidOut(event.id)).toEqual([]);

      await settle(refund.id, 'host');
      await runJob('pay_payout_final', event.id);
      expect(await paidOut(event.id)).toEqual([['final', 1500, 'paid']]);
      expect((await eventOf(event.id)).status).toBe('paid_out');
      expect(await payable(event.id)).toBe(0);
    });

    it("paid by Outpost: it comes off the host's share, and the payout holds nothing back", async () => {
      const { event, refund } = await returned(await host('Ora'), 'Ora', 2);
      await settle(refund.id, 'outpost');
      expect(await payable(event.id)).toBe(-1500);
      const posting = (await ledgerFor(event.id)).at(-1)!;
      expect(posting.entries.map((e) => [e.account, e.amountCents]).sort()).toEqual([
        [`host_payable:${event.id}`, 1500],
        ['outside_provider', -1500],
      ]);
      await runJob('pay_payout_final', event.id);
      expect(await paidOut(event.id)).toEqual([['final', 1500, 'paid']]);
      expect(await payable(event.id)).toBe(0);
      await expectBalanced(event.id);
    });

    it('needs a reason, and a refund that failed', async () => {
      const { event, first } = await confirmed('Pia');
      await leave(first, event.id).expect(200);
      await h.relay();
      const refund = (await latest(event.id, first)).refunds[0]!;
      await expect(settle(refund.id, 'outpost')).rejects.toThrow('Only a failed refund');
      await expect(
        settleRefundOutside(h.prisma, new Ledger(), {
          refundId: refund.id,
          paidBy: 'host',
          reason: ' ',
        }),
      ).rejects.toThrow('reason');
      await expect(settle(uuidv7(), 'host')).rejects.toThrow('No such refund');
    });
  });
});
