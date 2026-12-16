// D001: giving up a paid spot, and the host's cancel, do what the sheet showed or nothing.
// The leave sends the cancel preview's figures and the cancel the cancel impact's; the API
// compares them under the event's lock and refuses with what is true now when they differ.
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentsWorker } = await import('../src/payments/payments-worker.js');

describe('leaving and cancelling check what the sheet showed (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, part, runJob } = h;
  const worker = () => h.worker.resolve(PaymentsWorker);

  const preview = async (p: Person, eventId: string) =>
    (await api().get(`/v1/events/${eventId}/payment/cancel-preview`).set(p.auth).expect(200)).body;
  const asShown = (s: { paidCents: number; refundCents: number; ifRefilledCents: number }) => ({
    expectedPaidCents: s.paidCents,
    expectedRefundCents: s.refundCents,
    expectedIfRefilledCents: s.ifRefilledCents,
  });
  const leaveAs = (p: Person, eventId: string, shown: Record<string, number>) =>
    api().delete(`/v1/events/${eventId}/participation`).query(shown).set(p.auth);
  const refunds = (eventId: string) => h.prisma.refund.count({ where: { payment: { eventId } } });
  const committed = async (eventId: string) =>
    (await h.prisma.event.findUniqueOrThrow({ where: { id: eventId } })).committedCount;

  it('go/no-go passing while the sheet is open: "Nothing is charged" is refused, then the new figures are asked for', async () => {
    const event = await paidEvent(await host(), 10 * DAY, {
      minSpots: 1,
      maxSpots: 2,
      refundPolicy: 'none',
    });
    const ana = await player('Ana Leave');
    await join(ana, event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    // The sheet opens before go/no-go: leaving is free.
    const sheet = await preview(ana, event.id);
    expect(sheet).toMatchObject({ paidCents: 0, refundCents: 0, ifRefilledCents: 0 });

    // Go/no-go runs while the sheet is open, and the card is charged.
    await runJob('pay_go_no_go', event.id);
    expect((await part(event.id, ana.id)).paymentState).toBe('captured');

    const { body } = await leaveAs(ana, event.id, asShown(sheet)).expect(409);
    expect(body).toMatchObject({
      code: 'leave_changed',
      paidCents: 1650,
      refundCents: 0,
      ifRefilledCents: 1500,
      waitsForRefill: true,
    });
    // Nothing changed: still going, still charged, the spot still counted, no refund written.
    expect(await part(event.id, ana.id)).toMatchObject({
      status: 'going',
      paymentState: 'captured',
    });
    expect(await committed(event.id)).toBe(1);
    expect(await refunds(event.id)).toBe(0);

    // The sheet shows the new figures; confirming those gives the spot up under the policy.
    await leaveAs(ana, event.id, asShown(body)).expect(200);
    const row = await part(event.id, ana.id);
    expect(row).toMatchObject({ status: 'cancelled', paymentState: 'refund_pending' });
    expect(row.payments[0]!.refunds).toMatchObject([{ status: 'awaiting_refill' }]);
  });

  it('a capture still on its way is refused as before, and once it lands the free sheet is refused', async () => {
    const event = await paidEvent(await host(), 4 * DAY, { minSpots: 1, maxSpots: 2 });
    const ben = await player('Ben Leave');
    await join(ben, event.id).expect(200);
    const sheet = await preview(ben, event.id);
    expect(sheet.paidCents).toBe(0);

    // Go/no-go confirms; the capture reaches the provider and the worker dies before recording it.
    expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
    const held = (await part(event.id, ben.id)).payments[0]!;
    h.fake.crashAfterNext('capturePayment');
    await expect((await worker()).capture(held.id)).rejects.toThrow();
    const inFlight = await leaveAs(ben, event.id, asShown(sheet)).expect(409);
    expect(inFlight.body).toMatchObject({ code: 'payment_in_progress' });

    // The retry records it.
    await (await worker()).capture(held.id);
    expect((await part(event.id, ben.id)).paymentState).toBe('captured');
    const { body } = await leaveAs(ben, event.id, asShown(sheet)).expect(409);
    expect(body).toMatchObject({ code: 'leave_changed', paidCents: 1650 });
    expect((await part(event.id, ben.id)).status).toBe('going');
  });

  it('a refund shown before the 48-hour line is refused once it has passed', async () => {
    const event = await paidEvent(await host(), 10 * DAY, {
      minSpots: 1,
      maxSpots: 2,
      refundPolicy: 'full_until_48h',
    });
    const cleo = await player('Cleo Leave');
    await join(cleo, event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    const sheet = await preview(cleo, event.id);
    expect(sheet).toMatchObject({ paidCents: 1650, refundCents: 1500 });

    // Time passes the line while the sheet is open (moved by hand here).
    await h.prisma.event.update({
      where: { id: event.id },
      data: { startsAt: new Date(Date.now() + 47 * HOUR) },
    });
    const { body } = await leaveAs(cleo, event.id, asShown(sheet)).expect(409);
    expect(body).toMatchObject({ code: 'leave_changed', paidCents: 1650, refundCents: 0 });
    expect(await refunds(event.id)).toBe(0);
  });

  it('the sheet that matches goes through; older clients without figures leave as before', async () => {
    const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 3 });
    const dee = await player('Dee Leave');
    const eli = await player('Eli Leave');
    await join(dee, event.id).expect(200);
    await join(eli, event.id).expect(200);
    await leaveAs(dee, event.id, asShown(await preview(dee, event.id))).expect(200);
    await h.leave(eli, event.id).expect(200);
    expect((await part(event.id, dee.id)).status).toBe('cancelled');
    expect((await part(event.id, eli.id)).status).toBe('cancelled');
  });

  it('some figures without the others are refused before anything is read', async () => {
    const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 3 });
    const fay = await player('Fay Leave');
    await join(fay, event.id).expect(200);
    const { body } = await leaveAs(fay, event.id, { expectedPaidCents: 0 }).expect(400);
    expect(body).toMatchObject({ code: 'leave_expectation_incomplete' });
    await leaveAs(fay, event.id, { expectedPaidCents: -1 } as never).expect(400);
    expect((await part(event.id, fay.id)).status).toBe('going');
  });

  describe("the host's cancel", () => {
    const impact = async (hostP: Person, eventId: string) =>
      (await api().get(`/v1/events/${eventId}/payment/cancel-impact`).set(hostP.auth).expect(200))
        .body;
    const cancelAs = (hostP: Person, eventId: string, body: Record<string, unknown>) =>
      api().post(`/v1/events/${eventId}/cancel`).set(hostP.auth).send(body);

    it('refuses refunds other than the sheet showed, with the impact now, and changes nothing', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 3 });
      await join(await player('Gus Cancel'), event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      const sheet = await impact(hostP, event.id);
      expect(sheet).toMatchObject({ refunded: 1, refundCents: 1650 });

      // Someone joins the confirmed event, and is charged, while the sheet is open.
      await join(await player('Hana Cancel'), event.id).expect(200, {
        status: 'going',
        paymentState: 'captured',
      });
      const shown = { expectedRefunded: sheet.refunded, expectedRefundCents: sheet.refundCents };
      const { body } = await cancelAs(hostP, event.id, shown).expect(409);
      expect(body).toMatchObject({ code: 'cancel_changed', refunded: 2, refundCents: 3300 });
      const still = await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(still.status).toBe('confirmed');
      expect(await refunds(event.id)).toBe(0);

      await cancelAs(hostP, event.id, {
        expectedRefunded: body.refunded,
        expectedRefundCents: body.refundCents,
      }).expect(200);
      expect(await refunds(event.id)).toBe(2);
    });

    it('holds released are not compared, and one figure alone is refused', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 10 * DAY, { minSpots: 1, maxSpots: 3 });
      const shown = { expectedRefunded: 0, expectedRefundCents: 0 };
      await join(await player('Ivy Cancel'), event.id).expect(200);
      const half = await cancelAs(hostP, event.id, { expectedRefunded: 0 }).expect(400);
      expect(half.body).toMatchObject({ code: 'cancel_expectation_incomplete' });
      // Before go/no-go nobody is charged: a join since the sheet opened does not refuse it.
      await join(await player('Jae Cancel'), event.id).expect(200);
      await cancelAs(hostP, event.id, shown).expect(200);
    });
  });
});
