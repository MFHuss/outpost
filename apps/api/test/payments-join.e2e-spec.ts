// Joining a paid event and its waitlist, and the money around it: follow-ups to the reviews
// of #91 and #93 (points a to e) and the fourth bug hunt (E001, E006).
import { EVENT_FULL_PRICE_MAX_CENTS, EVENT_SPOTS_MAX } from '@outpost/validation';
import { DAY, HOUR, PaymentsHarness, type Person } from './support/payments-harness.js';

const { EMAIL_SENDER } = await import('../src/notifications/email.js');

type Mail = { to: string; subject: string; text: string };

describe('paid joins and the waitlist (e2e)', () => {
  const h = new PaymentsHarness();
  const mails: Mail[] = [];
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
  });
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, leave, part, runJob } = h;
  const mailTo = async (p: Person) => {
    const to = (await h.prisma.user.findUniqueOrThrow({ where: { id: p.id } })).email;
    return mails.filter((m) => m.to === to);
  };

  describe('E006: the waitlist closing after a host cancel', () => {
    it('does not tell someone who paid, left and joined the waitlist that they were not charged', async () => {
      const hostP = await host();
      const event = await paidEvent(hostP, 10 * DAY, {
        minSpots: 1,
        maxSpots: 1,
        refundPolicy: 'none',
      });
      const pia = await player('Pia Rejoin');
      await join(pia, event.id).expect(200);
      await runJob('pay_hold_window', event.id);
      await runJob('pay_go_no_go', event.id);
      expect((await part(event.id, pia.id)).paymentState).toBe('captured');
      // Less than 48 hours to go: leaving gives nothing back under "none".
      await h.moveEvent(event.id, new Date(Date.now() + 40 * HOUR));
      await leave(pia, event.id).expect(200);
      await join(await player('Quin Spot'), event.id).expect(200);
      // Full again, so Pia's join puts her on the waitlist.
      await join(pia, event.id).expect(200, { status: 'waitlisted' });

      await api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}).expect(200);
      await h.relay();
      const closed = (await mailTo(pia)).find((m) => m.text.includes('the waitlist is closed'));
      expect(closed).toBeDefined();
      expect(closed!.text).not.toMatch(/weren't charged/);
      expect(closed!.text).toContain('Your place on the waitlist cost nothing.');
    });
  });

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
