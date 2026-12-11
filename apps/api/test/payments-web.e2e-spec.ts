// M3 part 5: what the web screens read. The event's price breakdown (4.2, 5.4)
// and the viewer's own payment state (4.2, 4.6 to 4.9).
import { DAY, PaymentsHarness } from './support/payments-harness.js';

describe('M3 payments: web reads (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, runJob } = h;

  it('shows the price breakdown and where my money stands', async () => {
    const event = await paidEvent(await host(), 10 * DAY, { minSpots: 1, maxSpots: 1 });
    const ana = await player('Ana');
    const ben = await player('Ben');

    const { body: detail } = await api()
      .get(`/v1/events/by-slug/${event.slug}`)
      .set(ana.auth)
      .expect(200);
    expect(detail.price).toMatchObject({
      allInCents: 1650,
      priceCents: 1500,
      serviceFeeCents: 150,
      refundPolicy: 'full_until_48h',
      currency: 'CAD',
    });

    const mine = (p: { auth: Record<string, string> }) =>
      api().get(`/v1/events/${event.id}/payment/me`).set(p.auth).expect(200);

    expect((await mine(ana)).body).toMatchObject({ status: 'none', paymentState: null });

    await join(ana, event.id).expect(200);
    await join(ben, event.id).expect(200, { status: 'waitlisted' });
    expect((await mine(ana)).body).toMatchObject({
      status: 'going',
      paymentState: 'committed',
      amountCents: 1650,
      paymentMethodId: ana.cardId,
      chargedCents: 0,
      refundedCents: 0,
    });
    expect((await mine(ben)).body).toMatchObject({ status: 'waitlisted', waitlistPosition: 1 });

    // The viewer block on the event shows the waitlist too.
    const { body: asBen } = await api()
      .get(`/v1/events/by-slug/${event.slug}`)
      .set(ben.auth)
      .expect(200);
    expect(asBen.viewer.participationStatus).toBe('waitlisted');

    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    expect((await mine(ana)).body).toMatchObject({
      status: 'going',
      paymentState: 'captured',
      chargedCents: 1650,
    });
  });
});
