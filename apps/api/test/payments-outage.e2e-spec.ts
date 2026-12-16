// Payments when the provider is down for longer than the queue retries a
// message (bug hunt three, D003), and go/no-go's other loose ends (D021).
import { DAY, PaymentsHarness } from './support/payments-harness.js';

describe('M3 payments: provider outage (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { host, player, paidEvent, join, runJob } = h;

  // D021: "deleted if the event is cancelled" held for a host cancel only.
  it('a paid event at a private home that is not happening deletes the address', async () => {
    const event = await paidEvent(await host(), 10 * DAY, {
      venueId: undefined,
      privatePlace: {
        address: '742 Evergreen Terrace SW',
        areaName: 'Elbow Park',
        lat: 51.0144,
        lng: -114.0912,
      },
      minSpots: 2,
    });
    expect(await h.prisma.eventPrivatePlace.count({ where: { eventId: event.id } })).toBe(1);
    await join(await player('Noor'), event.id).expect(200);
    await runJob('pay_hold_window', event.id);
    await runJob('pay_go_no_go', event.id);
    expect(await h.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({
      status: 'not_happening',
    });
    expect(await h.prisma.eventPrivatePlace.count({ where: { eventId: event.id } })).toBe(0);
  });
});
