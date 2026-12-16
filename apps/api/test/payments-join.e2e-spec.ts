// Joining a paid event and its waitlist, and the money around it: follow-ups to the reviews
// of #91 and #93 (points a to e) and the fourth bug hunt (E001, E006).
import { EVENT_FULL_PRICE_MAX_CENTS, EVENT_SPOTS_MAX } from '@outpost/validation';
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

describe('paid joins and the waitlist (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, runJob } = h;

  describe("E001: the host's cancel of the largest event", () => {
    const impact = async (hostP: Person, eventId: string) =>
      (await api().get(`/v1/events/${eventId}/payment/cancel-impact`).set(hostP.auth).expect(200))
        .body;
    const cancelAs = (hostP: Person, eventId: string, body: Record<string, unknown>) =>
      api().post(`/v1/events/${eventId}/cancel`).set(hostP.auth).send(body);

    it('takes a refund total above $100,000 and compares it, instead of a 400', async () => {
      const hostP = await host();
      // The dearest host price on the largest event.
      const event = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        maxSpots: EVENT_SPOTS_MAX,
        priceCents: 100_000,
      });
      await join(await player('Ola Large'), event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      const sheet = await impact(hostP, event.id);
      expect(sheet).toMatchObject({ refunded: 1, refundCents: 110_000 });

      // A sheet for every spot at the dearest price passes validation and reaches the
      // comparison: what is true now comes back, as for any other difference.
      const { body } = await cancelAs(hostP, event.id, {
        expectedRefunded: EVENT_SPOTS_MAX,
        expectedRefundCents: EVENT_FULL_PRICE_MAX_CENTS,
      }).expect(409);
      expect(body).toMatchObject({ code: 'cancel_changed', refunded: 1, refundCents: 110_000 });

      await cancelAs(hostP, event.id, {
        expectedRefunded: body.refunded,
        expectedRefundCents: body.refundCents,
      }).expect(200);
    });
  });
});
