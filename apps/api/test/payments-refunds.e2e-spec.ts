// M3 part 3: the waitlist (offers, expiry, spots held for an offer), refunds
// per the refund policy (refill wait, host cancel), and nightly reconciliation.
import { DAY, HOUR, PaymentsHarness } from './support/payments-harness.js';

const { Reconciliation } = await import('../src/payments/reconciliation.js');
const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { ProviderError } = await import('../src/payments/provider/types.js');
const { Ledger } = await import('../src/payments/ledger.js');
const { settleRefundOutside } = await import('../src/payments/settle-refund.js');

describe('M3 payments: waitlist, refunds, reconciliation (e2e)', () => {
  const h = new PaymentsHarness();
  let t0: Date;
  beforeAll(async () => {
    await h.start();
    t0 = new Date();
  });
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave, part, runJob, ledgerFor, payable } = h;

  const offerOf = async (eventId: string, userId: string) =>
    (await part(eventId, userId)).offerExpiresAt;

  /** A confirmed event with these people charged (go/no-go run). */
  async function confirmed(
    names: string[],
    opts: {
      maxSpots?: number;
      refundPolicy?: string;
      startsInMs?: number;
      goNoGoHours?: number;
    } = {},
  ) {
    const hostP = await host();
    const event = await paidEvent(hostP, opts.startsInMs ?? 10 * DAY, {
      minSpots: 1,
      maxSpots: opts.maxSpots ?? names.length,
      refundPolicy: opts.refundPolicy ?? 'none',
      ...(opts.goNoGoHours && { goNoGoHoursBefore: opts.goNoGoHours }),
    });
    const people = [];
    for (const name of names) {
      const p = await player(name);
      await join(p, event.id).expect(200);
      people.push(p);
    }
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    for (const p of people) expect((await part(event.id, p.id)).paymentState).toBe('captured');
    return { event, people, hostP };
  }

  describe('waitlist', () => {
    it('joins when full, offers the spot that opens, and holds it for the offer', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const a = await player('Ana');
      const b = await player('Ben');
      const c = await player('Cleo');
      await join(a, event.id).expect(200, { status: 'going', paymentState: 'committed' });
      await join(b, event.id).expect(200, { status: 'waitlisted' });
      expect((await part(event.id, b.id)).waitlistPosition).toBe(1);

      await leave(a, event.id).expect(200);
      await h.relay();
      const offer = await offerOf(event.id, b.id);
      expect(offer!.getTime()).toBeGreaterThan(Date.now() + 1.9 * HOUR);

      // The open offer holds the spot: Cleo goes on the list behind Ben.
      await join(c, event.id).expect(200, { status: 'waitlisted' });
      expect((await part(event.id, c.id)).waitlistPosition).toBe(2);

      // Ben takes it: the ordinary commit.
      await join(b, event.id).expect(200, { status: 'going', paymentState: 'committed' });
      const row = await part(event.id, b.id);
      expect(row).toMatchObject({ waitlistPosition: null, offerExpiresAt: null });
      const job = await h.prisma.scheduledJob.findUnique({
        where: { scheduleName: `pay_offer_expiry-${row.id}` },
      });
      expect(job?.status).toBe('cancelled');
    });

    it('moves to the next person when an offer runs out', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const a = await player('Dana');
      const b = await player('Eon');
      const c = await player('Fay');
      await join(a, event.id).expect(200);
      await join(b, event.id).expect(200, { status: 'waitlisted' });
      await join(c, event.id).expect(200, { status: 'waitlisted' });
      await leave(a, event.id).expect(200);

      const rowB = await part(event.id, b.id);
      await h.prisma.participation.update({
        where: { id: rowB.id },
        data: { offerExpiresAt: new Date(Date.now() - 1000) },
      });
      await runJob('pay_offer_expiry', rowB.id);
      expect(await part(event.id, b.id)).toMatchObject({ status: 'cancelled' });
      expect(await offerOf(event.id, c.id)).not.toBeNull();
      // Ben can't take a spot that was never his again without rejoining the list.
      await join(b, event.id).expect(200, { status: 'waitlisted' });
    });

    it('leaving the list passes the offer on', async () => {
      const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 });
      const a = await player('Gil');
      const b = await player('Hal');
      const c = await player('Ida');
      await join(a, event.id).expect(200);
      await join(b, event.id).expect(200);
      await join(c, event.id).expect(200);
      await leave(a, event.id).expect(200);
      expect(await offerOf(event.id, b.id)).not.toBeNull();
      await leave(b, event.id).expect(200);
      expect(await offerOf(event.id, c.id)).not.toBeNull();
    });

    // C006: an open offer holds its spot, so the maximum cannot drop under it.
    it('the host cannot lower the maximum below the spots taken plus open offers', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 2 });
      const a = await player('Jun');
      const b = await player('Kai');
      const w = await player('Lea');
      await join(a, event.id).expect(200);
      await join(b, event.id).expect(200);
      await join(w, event.id).expect(200, { status: 'waitlisted' });
      await leave(a, event.id).expect(200);
      expect(await offerOf(event.id, w.id)).not.toBeNull();

      const edit = (maxSpots: number) =>
        api().patch(`/v1/events/${event.id}`).set(hostP.auth).send({ maxSpots });
      const { body } = await edit(1).expect(409);
      // The date, so a series edit says which one has the open offer.
      const { startsAt } = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(body).toMatchObject({
        code: 'max_below_offers',
        offers: 1,
        startsAt: startsAt.toISOString(),
      });
      // The promise stands: Lea takes the spot she was offered.
      await join(w, event.id).expect(200, { status: 'going', paymentState: 'committed' });
      await edit(2).expect(200);
    });
  });

  describe('attendee cancels after go/no-go', () => {
    it('48 hours or more ahead: waits for a refill, then refunds the price (not the fee)', async () => {
      const { event, people } = await confirmed(['Jo', 'Kim'], { refundPolicy: 'none' });
      const [jo] = people;
      const waiting = await player('Lou');
      await join(waiting, event.id).expect(200, { status: 'waitlisted' });

      const { body: preview } = await api()
        .get(`/v1/events/${event.id}/payment/cancel-preview`)
        .set(jo!.auth)
        .expect(200);
      expect(preview).toMatchObject({
        paidCents: 1650,
        refundCents: 0,
        ifRefilledCents: 1500,
        waitsForRefill: true,
      });

      await leave(jo!, event.id).expect(200);
      let row = await part(event.id, jo!.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'refund_pending' });
      expect(row.payments[0]!.refunds).toMatchObject([
        { status: 'awaiting_refill', amountCents: 0 },
      ]);
      expect(await offerOf(event.id, waiting.id)).not.toBeNull();

      // Lou takes the spot: charged at once (the event is confirmed), which refills Jo's.
      await join(waiting, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();
      row = await part(event.id, jo!.id);
      expect(row.payments[0]!.refunds).toMatchObject([{ status: 'succeeded', amountCents: 1500 }]);
      expect(row.paymentState).toBe('partially_refunded');
      // Captures 3 x 1500 to the host, one refund of 1500 from it.
      expect(await payable(event.id)).toBe(-3000);
      const refundTx = (await ledgerFor(event.id)).filter((t) => t.kind === 'refund');
      expect(refundTx).toHaveLength(1);
    });

    it('no refill by 48 hours before: the policy amount is sent', async () => {
      const { event, people } = await confirmed(['Max', 'Nia'], { refundPolicy: 'half' });
      await leave(people[0]!, event.id).expect(200);
      await runJob('pay_refill_settle', event.id);
      const row = await part(event.id, people[0]!.id);
      expect(row.payments[0]!.refunds).toMatchObject([{ status: 'succeeded', amountCents: 750 }]);
      expect(row.paymentState).toBe('partially_refunded');
    });

    it('nothing back and nothing waiting keeps the payment as it was', async () => {
      const { event, people } = await confirmed(['Oli', 'Pat'], { refundPolicy: 'none' });
      await leave(people[0]!, event.id).expect(200);
      await runJob('pay_refill_settle', event.id);
      const row = await part(event.id, people[0]!.id);
      expect(row.payments[0]!.refunds).toMatchObject([{ status: 'cancelled' }]);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'captured' });
    });

    it("inside 48 hours: the host's policy applies straight away", async () => {
      const { event, people } = await confirmed(['Quin', 'Rae'], {
        refundPolicy: 'half',
        startsInMs: 30 * HOUR,
        goNoGoHours: 24,
      });
      await leave(people[0]!, event.id).expect(200);
      await h.relay();
      const row = await part(event.id, people[0]!.id);
      expect(row.payments[0]!.refunds).toMatchObject([{ status: 'succeeded', amountCents: 750 }]);
      // The refund's webhook arrives twice: still one ledger posting.
      const events = h.fake.takeEvents().filter((e) => e.type === 'charge.refunded');
      for (const e of [...events, ...events]) {
        const { body, signature } = h.fake.sign(e);
        await api()
          .post('/v1/payments/webhook')
          .set('content-type', 'application/json')
          .set('stripe-signature', signature)
          .send(body)
          .expect(200);
      }
      await h.relay();
      expect((await ledgerFor(event.id)).filter((t) => t.kind === 'refund')).toHaveLength(1);
    });

    // Review of 2026-12-11: a participation's payment state follows its current
    // payment, so an earlier payment's refund cannot touch the new spot.
    it('leaving, rejoining and leaving again: each payment keeps its own refund', async () => {
      const { event, people } = await confirmed(['Xan', 'Yui'], { refundPolicy: 'none' });
      const [xan] = people;
      await leave(xan!, event.id).expect(200);
      expect((await part(event.id, xan!.id)).payments[0]!.refunds).toMatchObject([
        { status: 'awaiting_refill' },
      ]);

      // Back in on a new charge, which also refills the spot they gave up.
      await join(xan!, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();
      let row = await part(event.id, xan!.id);
      expect(row).toMatchObject({ status: 'going', paymentState: 'captured' });
      expect(row.payments.map((p) => p.status)).toEqual(['captured', 'captured']);
      expect(row.payments[0]!.refunds).toMatchObject([{ status: 'succeeded', amountCents: 1500 }]);
      expect(row.payments[1]!.refunds).toHaveLength(0);
      // Three captures and one refund of the host's price.
      expect(await payable(event.id)).toBe(-3000);

      // The second payment is the host's price alone: the fee was paid once (payments.md).
      const { body: preview } = await api()
        .get(`/v1/events/${event.id}/payment/cancel-preview`)
        .set(xan!.auth)
        .expect(200);
      expect(preview).toMatchObject({ paidCents: 1500, ifRefilledCents: 1500 });

      // Leaving again is about the second payment only.
      await leave(xan!, event.id).expect(200);
      row = await part(event.id, xan!.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'refund_pending' });
      expect(row.payments[0]!.refunds).toHaveLength(1);
      expect(row.payments[1]!.refunds).toMatchObject([
        { status: 'awaiting_refill', reason: 'attendee_cancelled' },
      ]);
    });

    // C002: only a spot taken from the waitlist refills a leaver's (payments.md, refund policy).
    it('a direct join into a free spot refills nobody', async () => {
      const { event, people } = await confirmed(['Ada', 'Bo'], {
        refundPolicy: 'none',
        maxSpots: 4,
      });
      const [ada] = people;
      await leave(ada!, event.id).expect(200);
      const late = await player('Cy');
      await join(late, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();
      expect((await part(event.id, ada!.id)).payments[0]!.refunds).toMatchObject([
        { status: 'awaiting_refill', amountCents: 0 },
      ]);

      // The wait ends with what the policy gives: nothing.
      await runJob('pay_refill_settle', event.id);
      const row = await part(event.id, ada!.id);
      expect(row.payments[0]!.refunds).toMatchObject([{ status: 'cancelled' }]);
      expect(row.paymentState).toBe('captured');
      // Three captures of the host's price, nothing refunded.
      expect(await payable(event.id)).toBe(-4500);
    });

    // C003: the rejoin is the refill of the rejoiner's own spot (open-questions.md, 2026-12-11).
    it('a rejoin refills the rejoiner first, though someone else left before them', async () => {
      const { event, people } = await confirmed(['Kit', 'Ana', 'Oz'], { refundPolicy: 'none' });
      const [kit, ana] = people;
      await leave(kit!, event.id).expect(200);
      await leave(ana!, event.id).expect(200);
      await join(ana!, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();

      const anaRow = await part(event.id, ana!.id);
      expect(anaRow.payments.map((p) => p.amountCents)).toEqual([1650, 1500]);
      expect(anaRow.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500 },
      ]);
      expect((await part(event.id, kit!.id)).payments[0]!.refunds).toMatchObject([
        { status: 'awaiting_refill', amountCents: 0 },
      ]);

      // Kit's spot was never refilled: the policy gives nothing, and Ana's refund stands.
      await runJob('pay_refill_settle', event.id);
      expect((await part(event.id, kit!.id)).payments[0]!.refunds).toMatchObject([
        { status: 'cancelled' },
      ]);
      expect((await part(event.id, ana!.id)).payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500 },
      ]);
      // Four captures of the host's price, one refund of it.
      expect(await payable(event.id)).toBe(-4500);
      const txs = await ledgerFor(event.id);
      for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      expect(txs.filter((t) => t.kind === 'refund')).toHaveLength(1);
    });

    // Review of #93: an offer that ran out before its expiry job ran.
    async function offerRunOut(names: [string, string, string], nextInLine?: string) {
      const { event, people } = await confirmed(names.slice(0, 2), { refundPolicy: 'none' });
      const [ann] = people;
      const offered = await player(names[2]);
      await join(offered, event.id).expect(200, { status: 'waitlisted' });
      await leave(ann!, event.id).expect(200);
      const next = nextInLine ? await player(nextInLine) : undefined;
      if (next) await join(next, event.id).expect(200, { status: 'waitlisted' });
      const row = await part(event.id, offered.id);
      expect(row.offerExpiresAt).not.toBeNull();
      await h.prisma.participation.update({
        where: { id: row.id },
        data: { offerExpiresAt: new Date(Date.now() - 1000) },
      });
      return { event, ann: ann!, offered, next };
    }

    it('taking an offer that ran out before its job ran is still a refill', async () => {
      const { event, ann, offered } = await offerRunOut(['Ama', 'Ben', 'Cal']);
      await join(offered, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();
      expect((await part(event.id, ann.id)).payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500 },
      ]);
    });

    it('a direct join cannot take a spot the next person waiting is owed', async () => {
      const { event, ann, offered, next } = await offerRunOut(['Dot', 'Eli', 'Fen'], 'Gia');
      const second = next!;
      // Hugo joins before the expiry job ran: Fen's offer ends now and Gia is next.
      const hugo = await player('Hugo');
      await join(hugo, event.id).expect(200, { status: 'waitlisted' });
      expect(await part(event.id, offered.id)).toMatchObject({ status: 'cancelled' });
      expect(await offerOf(event.id, second.id)).not.toBeNull();
      await join(second, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();
      expect((await part(event.id, ann.id)).payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500 },
      ]);
    });
  });

  describe('host cancels', () => {
    const worker = () => h.worker.resolve(PaymentsWorker);
    const cancelEvent = (p: { auth: Record<string, string> }, eventId: string) =>
      api().post(`/v1/events/${eventId}/cancel`).set(p.auth).send({});

    // Review of 2026-12-11: captures still on their way when the host cancels.
    it('while the captures are queued: nobody is charged', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
      const a = await player('Wren');
      await join(a, event.id).expect(200);
      // Go/no-go confirms and queues the capture. The worker has not handled it yet.
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      await cancelEvent(hostP, event.id).expect(200);
      await h.relay();

      const row = await part(event.id, a.id);
      expect(row.paymentState).toBe('released');
      expect(row.payments).toMatchObject([{ status: 'canceled', refunds: [] }]);
      expect(h.fake.paymentIntent(row.payments[0]!.providerPaymentIntentId!)?.status).toBe(
        'canceled',
      );
      expect(await ledgerFor(event.id)).toHaveLength(0);
    });

    it('a capture already at the provider when the host cancels is refunded in full', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
      const a = await player('Yara');
      await join(a, event.id).expect(200);

      // The capture reaches the provider, and the worker dies before recording it.
      expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
      const held = (await part(event.id, a.id)).payments[0]!;
      h.fake.crashAfterNext('capturePayment');
      await expect((await worker()).capture(held.id)).rejects.toThrow();
      let row = await part(event.id, a.id);
      expect(row.payments[0]!.status).toBe('held');
      expect(h.fake.paymentIntent(held.providerPaymentIntentId!)?.status).toBe('succeeded');

      // The host cancels in that gap. The charge is found afterwards and sent back.
      await cancelEvent(hostP, event.id).expect(200);
      await h.relay();
      row = await part(event.id, a.id);
      expect(row.payments[0]!.status).toBe('captured');
      expect(row.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1650, feeCents: 150, reason: 'host_cancelled' },
      ]);
      expect(row.paymentState).toBe('refunded');
      const kinds = (await ledgerFor(event.id)).map((t) => t.kind);
      expect(kinds.filter((k) => k === 'capture')).toHaveLength(1);
      expect(kinds.filter((k) => k === 'refund')).toHaveLength(1);
      expect(await payable(event.id)).toBe(0);

      // The provider's own webhooks for all of this arrive late and change nothing.
      await h.deliverWebhooks();
      expect((await ledgerFor(event.id)).map((t) => t.kind).sort()).toEqual(kinds.sort());
    });

    // Review of 2026-12-11, finding B: a late joiner's charge in flight when the
    // host cancels. The cancel marks the row (no PaymentIntent id yet) canceled,
    // then the provider answers `succeeded`.
    it("a late joiner's charge that lands after the host cancels is recorded and refunded once", async () => {
      const { event, hostP } = await confirmed(['Kit'], { maxSpots: 3 });
      const late = await player('Lou');
      const createPayment = h.fake.createPayment.bind(h.fake);
      let cancelledMidCall = false;
      h.fake.createPayment = async (...args: Parameters<typeof createPayment>) => {
        h.fake.createPayment = createPayment;
        // While the charge is on its way: the host cancels, and the worker
        // handles the cancel that queues for the late joiner's row.
        await cancelEvent(hostP, event.id).expect(200);
        await h.relay();
        const row = await part(event.id, late.id);
        cancelledMidCall =
          row.payments[0]?.status === 'canceled' && !row.payments[0]?.providerPaymentIntentId;
        return createPayment(...args);
      };
      await join(late, event.id);
      expect(cancelledMidCall).toBe(true);

      await h.relay();
      let row = await part(event.id, late.id);
      const pay = row.payments[0]!;
      expect(pay.status).toBe('captured');
      expect(h.fake.paymentIntent(pay.providerPaymentIntentId!)?.status).toBe('succeeded');
      expect(pay.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1650, feeCents: 150, reason: 'host_cancelled' },
      ]);
      expect(row.paymentState).toBe('refunded');

      // The provider's late webhooks (payment_intent.succeeded among them) change nothing.
      await h.deliverWebhooks();
      await h.relay();
      row = await part(event.id, late.id);
      expect(row.payments[0]!.refunds).toHaveLength(1);
      const txs = await ledgerFor(event.id);
      for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      // Kit's capture and refund, and Lou's: one of each per person.
      expect(txs.filter((t) => t.kind === 'capture')).toHaveLength(2);
      expect(txs.filter((t) => t.kind === 'refund')).toHaveLength(2);
      expect(await payable(event.id)).toBe(0);
    });

    // Review follow-up (2026-12-12): deleting the account afterwards must not
    // turn `refunded` into `released`.
    it('a ticket holder who deletes their account after the host cancelled keeps the refund as it was', async () => {
      const { event, people, hostP } = await confirmed(['Max', 'Nia']);
      const [max] = people;
      await cancelEvent(hostP, event.id).expect(200);
      await h.relay();
      expect(await part(event.id, max!.id)).toMatchObject({ paymentState: 'refunded' });

      await api().post('/v1/me/delete-account').set(max!.auth).send({ confirm: true }).expect(204);
      await h.relay();
      const row = await part(event.id, max!.id);
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'refunded' });
      expect(row.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1650, reason: 'host_cancelled' },
      ]);
      expect(await payable(event.id)).toBe(0);
    });

    it('after someone left and rejoined: refunds the payment they are in on', async () => {
      const { event, people, hostP } = await confirmed(['Zed', 'Ari'], { refundPolicy: 'none' });
      const [zed] = people;
      await leave(zed!, event.id).expect(200);
      await join(zed!, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();

      const { body: impact } = await api()
        .get(`/v1/events/${event.id}/payment/cancel-impact`)
        .set(hostP.auth)
        .expect(200);
      expect(impact).toEqual({ refunded: 2, refundCents: 3300, released: 0 });

      await cancelEvent(hostP, event.id).expect(200);
      await h.relay();
      const row = await part(event.id, zed!.id);
      expect(row.paymentState).toBe('refunded');
      // The first payment keeps the refund Zed's own cancellation earned, and its
      // fee, which the rejoin carried, comes back with the host's cancel.
      expect(row.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500, reason: 'attendee_cancelled' },
        { status: 'succeeded', amountCents: 150, feeCents: 150, reason: 'host_cancelled' },
      ]);
      expect(row.payments[1]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500, feeCents: 0, reason: 'host_cancelled' },
      ]);
      expect(await payable(event.id)).toBe(0);
    });

    it('after go/no-go: everyone gets everything back, the fee included', async () => {
      const { event, people, hostP } = await confirmed(['Sol', 'Tia', 'Uma'], {
        refundPolicy: 'none',
        maxSpots: 3,
      });
      const waiting = await player('Vic');
      await join(waiting, event.id).expect(200, { status: 'waitlisted' });
      // Uma already left and is waiting for a refill.
      await leave(people[2]!, event.id).expect(200);
      await h.relay();

      const { body: impact } = await api()
        .get(`/v1/events/${event.id}/payment/cancel-impact`)
        .set(hostP.auth)
        .expect(200);
      // Uma's refund waiting for a refill becomes the host's whole price (C004).
      expect(impact).toEqual({ refunded: 3, refundCents: 4800, released: 0 });
      await api()
        .get(`/v1/events/${event.id}/payment/cancel-impact`)
        .set(people[0]!.auth)
        .expect(403);

      await api()
        .post(`/v1/events/${event.id}/cancel`)
        .set(hostP.auth)
        .send({ reason: 'The court flooded.' })
        .expect(200);
      await h.relay();

      for (const p of people.slice(0, 2)) {
        const row = await part(event.id, p.id);
        expect(row.paymentState).toBe('refunded');
        expect(row.payments[0]!.refunds).toMatchObject([
          { status: 'succeeded', amountCents: 1650, feeCents: 150, reason: 'host_cancelled' },
        ]);
      }
      // Uma left before the cancel: the host's price back, as if refilled.
      const uma = await part(event.id, people[2]!.id);
      expect(uma.payments[0]!.refunds).toMatchObject([{ status: 'succeeded', amountCents: 1500 }]);
      expect(await part(event.id, waiting.id)).toMatchObject({ status: 'cancelled' });
      // Nothing is owed to the host any more; Outpost's fee went back to the two still going.
      expect(await payable(event.id)).toBe(0);
      const fees = await h.prisma.ledgerEntry.findMany({
        where: { account: 'revenue:service_fee', transaction: { eventId: event.id } },
      });
      expect(fees.reduce((s, e) => s + e.amountCents, 0)).toBe(-150);
    });

    // C004: the cancel-impact screen and the cancel share one calculation.
    it('the cancel-impact screen shows what the cancel gives back', async () => {
      const { event, people, hostP } = await confirmed(['Pia', 'Rex', 'Sid', 'Tam'], {
        refundPolicy: 'half',
      });
      const [pia, rex] = people;
      // Pia left and waits for a refill; Rex left and came back (his fee is kept).
      await leave(pia!, event.id).expect(200);
      await leave(rex!, event.id).expect(200);
      await join(rex!, event.id).expect(200, { status: 'going', paymentState: 'captured' });
      await h.relay();

      const { body: impact } = await api()
        .get(`/v1/events/${event.id}/payment/cancel-impact`)
        .set(hostP.auth)
        .expect(200);
      const before = new Map(
        (await h.prisma.refund.findMany({ where: { payment: { eventId: event.id } } })).map((r) => [
          r.id,
          r.status,
        ]),
      );
      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();

      // Every refund the cancel raised: new ones, and the refill wait it ended.
      const raised = (
        await h.prisma.refund.findMany({
          where: { payment: { eventId: event.id } },
          include: { payment: true },
        })
      ).filter(
        (r) =>
          r.status === 'succeeded' && [undefined, 'awaiting_refill'].includes(before.get(r.id)),
      );
      expect(impact).toEqual({
        refunded: new Set(raised.map((r) => r.payment.participationId)).size,
        refundCents: raised.reduce((s, r) => s + r.amountCents, 0),
        released: 0,
      });
      // Pia 1500 (the host's price), Rex 1500 and his kept fee 150, Sid and Tam 1650 each.
      expect(impact).toEqual({ refunded: 4, refundCents: 6450, released: 0 });
      expect(await payable(event.id)).toBe(0);
    });

    // G001 (Fahad, 2026-12-22): someone who left late and got part or nothing back
    // is refunded the rest of the host's price when the host cancels.
    describe('someone had left late', () => {
      const LATE = { startsInMs: 30 * HOUR, goNoGoHours: 24 };
      const impactOf = async (hostP: { auth: Record<string, string> }, eventId: string) =>
        (await api().get(`/v1/events/${eventId}/payment/cancel-impact`).set(hostP.auth).expect(200))
          .body;
      /** One payment's refunds as [reason, status, amount, fee], in a fixed order. */
      const refundsOf = async (eventId: string, userId: string, attempt = 0) =>
        (await part(eventId, userId)).payments[attempt]!.refunds.map((r) => [
          r.reason,
          r.status,
          r.amountCents,
          r.feeCents,
        ]).sort((a, b) => String(a).localeCompare(String(b)));
      const feeKept = async (eventId: string) => {
        const txs = await ledgerFor(eventId);
        for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
        return txs
          .flatMap((t) => t.entries)
          .filter((e) => e.account === 'revenue:service_fee')
          .reduce((s, e) => s - e.amountCents, 0);
      };
      const refundNotices = async (eventId: string, userId: string) =>
        (
          await h.prisma.outboxMessage.findMany({
            where: {
              messageType: 'notifications.payment',
              aggregateId: (await part(eventId, userId)).id,
            },
          })
        ).filter((m) => (m.payload as { notice: string }).notice === 'refunded').length;

      it.each([
        ['none', 0],
        ['half', 750],
      ])('policy %s: the leaver gets the rest, the fee stays kept', async (policy, given) => {
        const { event, people, hostP } = await confirmed([`Abe ${policy}`, 'Bea'], {
          ...LATE,
          refundPolicy: policy,
        });
        const [abe] = people;
        await leave(abe!, event.id).expect(200);
        await h.relay();
        expect(await payable(event.id)).toBe(-(3000 - given));

        // The leaver's rest, and Bea's all-in price.
        const impact = await impactOf(hostP, event.id);
        expect(impact).toEqual({ refunded: 2, refundCents: 1500 - given + 1650, released: 0 });
        await api()
          .post(`/v1/events/${event.id}/cancel`)
          .set(hostP.auth)
          .send({ expectedRefunded: impact.refunded, expectedRefundCents: impact.refundCents })
          .expect(200);
        expect((await part(event.id, abe!.id)).paymentState).toBe('refund_pending');
        await h.relay();

        expect(await refundsOf(event.id, abe!.id)).toEqual([
          ...(given ? [['attendee_cancelled', 'succeeded', given, 0]] : []),
          ['host_cancelled', 'succeeded', 1500 - given, 0],
        ]);
        expect((await part(event.id, abe!.id)).paymentState).toBe('partially_refunded');
        expect(await refundNotices(event.id, abe!.id)).toBe(given ? 2 : 1);
        expect(await payable(event.id)).toBe(0);
        expect(await feeKept(event.id)).toBe(150);
      });

      it('the refill wait ended with nothing: the whole price of the host comes back', async () => {
        const { event, people, hostP } = await confirmed(['Cal', 'Dot'], { refundPolicy: 'none' });
        await leave(people[0]!, event.id).expect(200);
        await runJob('pay_refill_settle', event.id);
        expect(await impactOf(hostP, event.id)).toMatchObject({ refunded: 2, refundCents: 3150 });
        await cancelEvent(hostP, event.id).expect(200);
        await h.relay();
        expect(await refundsOf(event.id, people[0]!.id)).toEqual([
          ['attendee_cancelled', 'cancelled', 0, 0],
          ['host_cancelled', 'succeeded', 1500, 0],
        ]);
        expect(await payable(event.id)).toBe(0);
      });

      it('and came back on a new charge: both payments and the kept fee, once each', async () => {
        const { event, people, hostP } = await confirmed(['Edd', 'Flo'], {
          ...LATE,
          refundPolicy: 'half',
        });
        const [edd] = people;
        await leave(edd!, event.id).expect(200);
        await join(edd!, event.id).expect(200, { status: 'going', paymentState: 'captured' });
        await h.relay();
        // His first price's other half, the kept fee, his second price, and Flo's all-in price.
        expect(await impactOf(hostP, event.id)).toEqual({
          refunded: 2,
          refundCents: 750 + 150 + 1500 + 1650,
          released: 0,
        });
        await cancelEvent(hostP, event.id).expect(200);
        await h.relay();
        expect(await refundsOf(event.id, edd!.id)).toEqual([
          ['attendee_cancelled', 'succeeded', 750, 0],
          ['host_cancelled', 'succeeded', 150, 150],
          ['host_cancelled', 'succeeded', 750, 0],
        ]);
        expect(await refundsOf(event.id, edd!.id, 1)).toEqual([
          ['host_cancelled', 'succeeded', 1500, 0],
        ]);
        expect((await part(event.id, edd!.id)).paymentState).toBe('refunded');
        expect(await payable(event.id)).toBe(0);
        expect(await feeKept(event.id)).toBe(0);
      });

      it('and deleted the account or was suspended since: the card still gets the rest', async () => {
        const { event, people, hostP } = await confirmed(['Gil', 'Hue', 'Ira'], {
          ...LATE,
          refundPolicy: 'none',
        });
        const [gil, hue] = people;
        await leave(gil!, event.id).expect(200);
        await api()
          .post('/v1/me/delete-account')
          .set(gil!.auth)
          .send({ confirm: true })
          .expect(204);
        const mod = await h.person('Mod');
        await h.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
        await api()
          .post(`/v1/admin/users/${hue!.id}/suspend`)
          .set(mod.auth)
          .send({ reason: 'Harassing people at events.' })
          .expect(200);
        await h.relay();
        expect(await payable(event.id)).toBe(-4500);

        expect(await impactOf(hostP, event.id)).toMatchObject({ refunded: 3, refundCents: 4650 });
        await cancelEvent(hostP, event.id).expect(200);
        await h.relay();
        for (const p of [gil!, hue!]) {
          expect(await refundsOf(event.id, p.id)).toEqual([
            ['host_cancelled', 'succeeded', 1500, 0],
          ]);
          // Nobody to tell: neither account is active.
          expect(
            await h.prisma.notification.count({
              where: { userId: p.id, kind: 'payment_refunded' },
            }),
          ).toBe(0);
        }
        expect(await payable(event.id)).toBe(0);
      });

      it('before the charge was recorded: refunded in full already, so nothing more', async () => {
        const { event, hostP } = await confirmed(['Jan'], { ...LATE, maxSpots: 2 });
        const kit = await player('Kit');
        // Kit's charge goes through, the answer is lost, and Kit's account is
        // deleted before the webhook reports it: no spot behind the charge.
        h.fake.crashAfterNext('createPayment');
        await join(kit, event.id);
        const row = await part(event.id, kit.id);
        await api().post('/v1/me/delete-account').set(kit.auth).send({ confirm: true }).expect(204);
        await h.deliverWebhooks();
        const refunds = () =>
          h.prisma.refund.findMany({
            where: { payment: { participationId: row.id } },
            select: { reason: true, status: true, amountCents: true },
          });
        const before = [{ reason: 'no_spot', status: 'succeeded', amountCents: 1650 }];
        expect(await refunds()).toEqual(before);

        expect(await impactOf(hostP, event.id)).toMatchObject({ refunded: 1, refundCents: 1650 });
        await cancelEvent(hostP, event.id).expect(200);
        await h.relay();
        expect(await refunds()).toEqual(before);
        expect(await payable(event.id)).toBe(0);
      });

      it.each(['failed', 'pending', 'settled by hand'] as const)(
        'and the policy refund is %s: only the other half is added',
        async (state) => {
          const { event, people, hostP } = await confirmed([`Lee ${state}`, 'Moe'], {
            ...LATE,
            refundPolicy: 'half',
          });
          const [lee] = people;
          await leave(lee!, event.id).expect(200);
          if (state !== 'pending') {
            h.fake.failNext('refundPayment', new ProviderError('Card closed', 'card_closed'));
            await h.relay();
          }
          const [policy] = (await part(event.id, lee!.id)).payments[0]!.refunds;
          expect(policy!.status).toBe(state === 'pending' ? 'pending' : 'failed');
          const settle = () =>
            settleRefundOutside(h.prisma, new Ledger(), {
              refundId: policy!.id,
              paidBy: 'outpost',
              reason: 'E-transfer sent.',
            });
          if (state === 'settled by hand') await settle();

          expect(await impactOf(hostP, event.id)).toMatchObject({
            refunded: 2,
            refundCents: 750 + 1650,
          });
          await cancelEvent(hostP, event.id).expect(200);
          await h.relay();
          expect(await refundsOf(event.id, lee!.id)).toEqual([
            ['attendee_cancelled', state === 'failed' ? 'failed' : 'succeeded', 750, 0],
            ['host_cancelled', 'succeeded', 750, 0],
          ]);
          if (state === 'failed') {
            // Still owed, and not hidden by the refund that went through.
            expect((await part(event.id, lee!.id)).paymentState).toBe('refund_pending');
            expect(await payable(event.id)).toBe(-750);
            await settle();
          }
          expect((await part(event.id, lee!.id)).paymentState).toBe('partially_refunded');
          expect(await payable(event.id)).toBe(0);
        },
      );
    });
  });

  // Review of 2026-12-11, finding A: moderation and account deletion end a paid
  // event or spot exactly as the host's cancel and leaving do, money included.
  describe('ended outside the host cancel', () => {
    async function moderator() {
      const m = await h.person('Mod');
      await h.prisma.userRole.create({ data: { userId: m.id, role: 'moderator' } });
      return m;
    }

    /** Everyone refunded in full once, nothing owed to the host, every transaction balanced. */
    async function refundedInFull(eventId: string, people: { id: string }[]) {
      for (const p of people) {
        const row = await part(eventId, p.id);
        expect(row.paymentState).toBe('refunded');
        expect(row.payments[0]!.refunds).toMatchObject([
          { status: 'succeeded', amountCents: 1650, feeCents: 150, reason: 'host_cancelled' },
        ]);
      }
      const txs = await ledgerFor(eventId);
      for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      expect(txs.filter((t) => t.kind === 'refund')).toHaveLength(people.length);
      expect(await payable(eventId)).toBe(0);
    }

    it('a moderator removes a confirmed event: everyone charged is refunded in full', async () => {
      const { event, people } = await confirmed(['Ama', 'Ben']);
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
      await refundedInFull(event.id, people);
    });

    it('a suspended host: everyone charged on their confirmed event is refunded in full', async () => {
      const { event, people, hostP } = await confirmed(['Cy', 'Dee']);
      const mod = await moderator();
      await api()
        .post(`/v1/admin/users/${hostP.id}/suspend`)
        .set(mod.auth)
        .send({ reason: 'Took payment for an event that was never booked.' })
        .expect(200);
      await h.relay();
      await refundedInFull(event.id, people);
    });

    it('the host deletes their account: everyone charged is refunded in full', async () => {
      const { event, people, hostP } = await confirmed(['Eli', 'Fay']);
      await api().post('/v1/me/delete-account').set(hostP.auth).send({ confirm: true }).expect(204);
      await h.relay();
      await refundedInFull(event.id, people);
    });

    it('a ticket holder deletes their account: the refund policy for leaving applies', async () => {
      // `full_until_48h`, ten days out: the host's whole price back, not the fee.
      const { event, people } = await confirmed(['Gus', 'Hal'], {
        refundPolicy: 'full_until_48h',
      });
      const [gus, hal] = people;
      await api().post('/v1/me/delete-account').set(gus!.auth).send({ confirm: true }).expect(204);
      await h.relay();

      const row = await part(event.id, gus!.id);
      // The fee is kept, as for anyone who leaves after go/no-go.
      expect(row).toMatchObject({ status: 'cancelled', paymentState: 'partially_refunded' });
      expect(row.payments[0]!.refunds).toMatchObject([
        { status: 'succeeded', amountCents: 1500, reason: 'attendee_cancelled' },
      ]);
      expect(await part(event.id, hal!.id)).toMatchObject({ paymentState: 'captured' });
      const ev = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(ev.committedCount).toBe(1);
      const txs = await ledgerFor(event.id);
      for (const t of txs) expect(t.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      expect(txs.filter((t) => t.kind === 'refund')).toHaveLength(1);
      // Hal's price is still owed to the host; Gus's came back to Gus.
      expect(await payable(event.id)).toBe(-1500);
    });
  });

  it('reconciles the ledger with the provider, and reports a difference', async () => {
    const rec = await h.worker.resolve(Reconciliation);
    const window = { start: t0, end: new Date(Date.now() + 60_000) };
    const ok = await rec.run(window);
    expect(ok).toMatchObject({ status: 'ok' });
    expect(
      (ok!.summary as { provider: { paymentsCents: number } }).provider.paymentsCents,
    ).toBeGreaterThan(0);

    h.fake.injectBalanceLine({
      type: 'payment',
      amountCents: 999,
      feeCents: 0,
      currency: 'cad',
      sourceId: 'ch_nobody_knows',
    });
    const bad = await rec.run({ start: t0, end: new Date(Date.now() + 60_000) });
    expect(bad).toMatchObject({ status: 'mismatch' });
    expect((bad!.summary as { differences: unknown[] }).differences).toEqual([
      {
        kind: 'missing_in_ledger',
        what: 'payment',
        externalId: 'ch_nobody_knows',
        providerCents: 999,
      },
    ]);
  });
});
