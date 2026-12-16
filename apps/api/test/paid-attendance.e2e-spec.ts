// OQ-21 (decided 2026-12-16): on a paid event a person counts as having gone
// only once their payment is captured. The completion job marks only them
// `attended`; a spot still `going` on a finished event is settled by the
// after-event job, and a late capture marks the person attended then. Money
// moves exactly as before: these tests check the charge, the refunds and the
// notices next to the attendance, and every reader of it.
import { DAY, PaymentsHarness, type Person } from './support/payments-harness.js';

const { PaymentsWorker } = await import('../src/payments/payments-worker.js');
const { PaymentEngine } = await import('../src/payments/engine.js');
const { JobRunner } = await import('../src/worker/jobs-runtime.js');

describe('Paid attendance (OQ-21, e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const { api, host, player, paidEvent, join, part, runJob, ledgerFor, payable } = h;

  const worker = () => h.worker.resolve(PaymentsWorker);
  const engine = () => h.worker.resolve(PaymentEngine);
  const eventOf = (id: string) => h.prisma.event.findUniqueOrThrow({ where: { id } });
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

  /** Everything a person or the host sees of who went. */
  async function seen(event: { id: string; slug: string }, hostP: Person, p: Person) {
    const detail = await api().get(`/v1/events/by-slug/${event.slug}`).set(p.auth).expect(200);
    const asHost = await api().get(`/v1/events/by-slug/${event.slug}`).set(hostP.auth).expect(200);
    const manage = await api().get(`/v1/events/${event.id}/manage`).set(hostP.auth).expect(200);
    const people = await api().get(`/v1/events/${event.id}/people`).set(p.auth);
    const hostPeople = await api().get(`/v1/events/${event.id}/people`).set(hostP.auth).expect(200);
    const mine = await api().get(`/v1/events/${event.id}/payment/me`).set(p.auth).expect(200);
    return {
      wasThere: detail.body.viewer.wasThere as boolean,
      status: detail.body.viewer.participationStatus as string,
      counted: asHost.body.going.count as number,
      managed: (manage.body.attendees as { person: { username: string } }[]).map(
        (a) => a.person.username,
      ),
      peopleStatus: people.status,
      listedToHost: (hostPeople.body.people as { person: { username: string } }[]).some(
        (x) => x.person.username === p.username,
      ),
      panel: mine.body.status as string,
    };
  }

  /** Confirmed with the captures queued; the worker has not run them yet. */
  async function queuedCapture(name: string) {
    const hostP = await host(`${name} Host`);
    const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
    const p = await player(name);
    await join(p, event.id).expect(200);
    expect(await (await worker()).goNoGo(event.id)).toBe('confirmed');
    const pay = (await part(event.id, p.id)).payments.at(-1)!;
    return { hostP, event, p, pay };
  }

  /** As above, with the capture message lost: nothing captures it before the end. */
  async function lostCapture(name: string) {
    const r = await queuedCapture(name);
    await h.prisma.outboxMessage.updateMany({
      where: { messageType: 'payments.capture', publishedAt: null },
      data: { publishedAt: new Date() },
    });
    return r;
  }

  it('captured before the end: attended, and counted everywhere', async () => {
    const { hostP, event, p, pay } = await queuedCapture('Amara');
    await h.relay();
    expect(await part(event.id, p.id)).toMatchObject({ status: 'going', paymentState: 'captured' });
    await runJob('event_complete', event.id);

    expect(await part(event.id, p.id)).toMatchObject({
      status: 'attended',
      paymentState: 'captured',
    });
    expect(await seen(event, hostP, p)).toEqual({
      wasThere: true,
      status: 'attended',
      counted: 1,
      managed: [p.username],
      peopleStatus: 200,
      listedToHost: true,
      panel: 'none',
    });
    expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
    expect(await payable(event.id)).toBe(-1500);
    expect(await notices((await part(event.id, p.id)).id)).toEqual(['happening']);
    await expectBalanced(event.id);
  });

  it('captured late by the after-event job: going until then, attended after', async () => {
    const { hostP, event, p, pay } = await lostCapture('Bilal');
    await runJob('event_complete', event.id);

    expect((await eventOf(event.id)).status).toBe('completed');
    expect(await part(event.id, p.id)).toMatchObject({ status: 'going', paymentState: 'held' });
    expect(await seen(event, hostP, p)).toEqual({
      wasThere: false,
      status: 'going',
      counted: 0,
      managed: [],
      peopleStatus: 403,
      listedToHost: false,
      panel: 'none',
    });
    // Nothing to cancel or fix on a finished event.
    await api().get(`/v1/events/${event.id}/payment/cancel-preview`).set(p.auth).expect(404);
    const impact = await api()
      .get(`/v1/events/${event.id}/payment/cancel-impact`)
      .set(hostP.auth)
      .expect(200);
    expect(impact.body).toEqual({ refunded: 0, refundCents: 0, released: 0 });

    await runJob('pay_after_event', event.id);
    const row = await part(event.id, p.id);
    expect(row).toMatchObject({ status: 'attended', paymentState: 'captured' });
    expect(row.payments[0]!.refunds).toEqual([]);
    expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
    expect(await payable(event.id)).toBe(-1500);
    expect(await notices(row.id)).toEqual(['charged_after']);
    expect((await eventOf(event.id)).committedCount).toBe(1);
    expect(await seen(event, hostP, p)).toMatchObject({
      wasThere: true,
      status: 'attended',
      counted: 1,
      managed: [p.username],
      peopleStatus: 200,
      listedToHost: true,
    });
    await expectBalanced(event.id);
  });

  it('never captured: stays going, not counted, nobody charged or refunded', async () => {
    const { hostP, event, p, pay } = await queuedCapture('Chen');
    h.fake.expireHold(pay.providerPaymentIntentId!);
    h.fake.takeEvents();
    await runJob('event_complete', event.id);
    await runJob('pay_after_event', event.id);

    const row = await part(event.id, p.id);
    expect(row).toMatchObject({ status: 'going', paymentState: 'capture_failed' });
    expect(row.payments[0]!.refunds).toEqual([]);
    // Added in one transaction, so in no set order.
    expect((await notices(row.id)).sort()).toEqual([
      'capture_failed_host_after',
      'not_charged_after',
    ]);
    // As before: the spot is not given back, since the event is over.
    expect((await eventOf(event.id)).committedCount).toBe(1);
    expect(await kinds(event.id, 'capture')).toHaveLength(0);
    expect(await seen(event, hostP, p)).toEqual({
      wasThere: false,
      status: 'going',
      counted: 0,
      managed: [],
      peopleStatus: 403,
      listedToHost: false,
      panel: 'none',
    });
    // Feedback and "people you met" are for people who were there.
    await api()
      .put(`/v1/events/${event.id}/feedback`)
      .set(p.auth)
      .send({ wouldGoAgain: true })
      .expect(403);
    // The card is free to remove once the event is over.
    await api().delete(`/v1/me/payment-methods/${p.cardId}`).set(p.auth).expect(200);
    // Running the after-event job again changes nothing.
    await (await worker()).afterEvent(event.id);
    await h.relay();
    expect(await notices(row.id)).toHaveLength(2);
    expect(await part(event.id, p.id)).toMatchObject({
      status: 'going',
      paymentState: 'capture_failed',
    });
  });

  it('refunded after attending: still attended, no longer there for access or counts', async () => {
    const { hostP, event, p } = await queuedCapture('Dara');
    await h.relay();
    await runJob('event_complete', event.id);
    const row = await part(event.id, p.id);
    expect(row.status).toBe('attended');
    // The state a refund after the event leaves (recordRefundedState).
    await h.prisma.participation.update({
      where: { id: row.id },
      data: { paymentState: 'refunded' },
    });
    expect(await seen(event, hostP, p)).toMatchObject({
      wasThere: false,
      status: 'attended',
      counted: 0,
      managed: [],
      peopleStatus: 403,
    });
  });

  it('a free event completes as before', async () => {
    const hostP = await host('Elif Host');
    const event = await paidEvent(hostP, 4 * DAY, { priceCents: 0, minSpots: 1 });
    const p = await h.person('Elif');
    await join(p, event.id).expect(200);
    await runJob('event_complete', event.id);
    expect(await part(event.id, p.id)).toMatchObject({ status: 'attended', paymentState: null });
    const detail = await api().get(`/v1/events/by-slug/${event.slug}`).set(p.auth).expect(200);
    expect(detail.body.viewer).toEqual({
      role: 'participant',
      participationStatus: 'attended',
      wasThere: true,
      primaryHost: false,
      paymentState: null,
    });
    expect(detail.body.going.count).toBe(1);
    const manage = await api().get(`/v1/events/${event.id}/manage`).set(hostP.auth).expect(200);
    expect(manage.body.attendees).toHaveLength(1);
    await api().get(`/v1/events/${event.id}/people`).set(p.auth).expect(200);
  });

  it('the event completes at the same moment as a capture: attended either way', async () => {
    for (const name of ['Farah', 'Gil', 'Hana']) {
      const { event, p, pay } = await queuedCapture(name);
      const job = await h.prisma.scheduledJob.findUniqueOrThrow({
        where: { scheduleName: `event_complete-${event.id}` },
      });
      const runner = await h.worker.resolve(JobRunner);
      const [completed, captured] = await Promise.all([
        runner.run(job.id, job.runAt),
        (await engine()).capture(pay.id),
      ]);
      expect(completed).toBe('done');
      expect(captured).toBe('captured');
      await h.relay();
      const row = await part(event.id, p.id);
      expect(row).toMatchObject({ status: 'attended', paymentState: 'captured' });
      expect(row.payments[0]!.refunds).toEqual([]);
      expect(h.fake.capturedFor('payment_id', pay.id)).toHaveLength(1);
      expect(await payable(event.id)).toBe(-1500);
      // One notice, whichever came first.
      expect(await notices(row.id)).toHaveLength(1);
      await expectBalanced(event.id);
    }
  });

  it('a cancel racing completion neither deadlocks nor undoes the other', async () => {
    for (const name of ['Ines', 'Jun']) {
      const hostP = await host(`${name} Host`);
      const event = await paidEvent(hostP, 4 * DAY, { minSpots: 1 });
      const p = await player(name);
      await join(p, event.id).expect(200);
      const job = await h.prisma.scheduledJob.findUniqueOrThrow({
        where: { scheduleName: `event_complete-${event.id}` },
      });
      const runner = await h.worker.resolve(JobRunner);
      const [ran, cancel] = await Promise.all([
        runner.run(job.id, job.runAt),
        api().post(`/v1/events/${event.id}/cancel`).set(hostP.auth).send({}),
      ]);
      const after = await eventOf(event.id);
      if (cancel.status === 200) {
        // Cancelled first: the completion job found itself cancelled.
        expect(ran).toBe('skipped');
        expect(after.status).toBe('cancelled_by_host');
        expect((await part(event.id, p.id)).status).not.toBe('attended');
      } else {
        expect(cancel.status).toBe(409);
        expect(ran).toBe('done');
        expect(after.status).toBe('completed');
      }
    }
  });
});
