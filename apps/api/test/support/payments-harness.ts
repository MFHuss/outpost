// Shared set-up for the payments e2e suites (M3). Import it first in a spec file:
// it sets the environment before the app modules load. The API and the worker run
// in this process against the test database, with the fake payment provider.
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
// A spec that reads the logs sets its own level before importing this file.
process.env.LOG_LEVEL ??= 'error';
process.env.EMAIL_FROM = '';
process.env.PAYMENTS_PROVIDER = 'fake';
process.env.FAKE_WEBHOOK_SECRET = 'whsec_e2e_fake_secret';
process.env.PAYMENTS_SERVICE_FEE_BPS = '1000';

const { AppModule } = await import('../../src/app.module.js');
const { PrismaService } = await import('../../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../../src/worker/worker.module.js');
const { OutboxRelay } = await import('../../src/worker/outbox-relay.js');
const { JobPoller } = await import('../../src/worker/jobs-runtime.js');
const { PAYMENT_PROVIDER } = await import('../../src/payments/provider/types.js');
const { FakePaymentProvider } = await import('../../src/payments/provider/fake.js');
const { JobRunner } = await import('../../src/worker/jobs-runtime.js');
const { ACCOUNTS } = await import('../../src/payments/ledger.js');

export const DAY = 24 * 3600_000;
export const HOUR = 3600_000;

export type Auth = Record<string, string>;
export type Card = 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';
export interface Person {
  auth: Auth;
  id: string;
  username: string;
}

export class PaymentsHarness {
  app!: INestApplication;
  worker!: INestApplicationContext;
  prisma!: InstanceType<typeof PrismaService>;
  fake!: InstanceType<typeof FakePaymentProvider>;
  venueId!: string;
  tagIds: Record<string, string> = {};

  server = () => this.app.getHttpServer();

  /**
   * CI runs the e2e suites twice on one database (the second time as the app
   * role). Outbox messages and scheduled jobs left over from earlier files would
   * otherwise fill the oldest-first relay batches and the poller's window, and
   * hold up this file's own messages. Nothing here needs them.
   */
  private async clearLeftovers() {
    await this.prisma
      .$executeRaw`UPDATE outbox_messages SET published_at = now() WHERE published_at IS NULL`;
    await this.prisma
      .$executeRaw`UPDATE scheduled_jobs SET status = 'cancelled' WHERE status = 'scheduled'`;
  }

  async start() {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    // Webhook signatures are checked over the raw body, as in main.ts.
    this.app = moduleRef.createNestApplication({ rawBody: true });
    await this.app.init();
    this.worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    this.prisma = this.app.get(PrismaService);
    await this.clearLeftovers();
    this.fake = this.app.get(PAYMENT_PROVIDER);
    if (!(this.fake instanceof FakePaymentProvider)) throw new Error('Expected the fake provider');
    this.fake.reset();

    const { body: tags } = await request(this.server()).get('/v1/tags').expect(200);
    this.tagIds = Object.fromEntries(tags.map((t: { slug: string; id: string }) => [t.slug, t.id]));
    if (!this.tagIds.soccer)
      throw new Error('Run the seed first: pnpm --filter @outpost/api db:seed');
    const city = await this.prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
    this.venueId = uuidv7();
    await this.prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${this.venueId}::uuid, 'Shouldice Athletic Park', '1515 Home Rd NW', ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(-114.1472, 51.0744), 4326)::geography, ${`test:${this.venueId}`})`;
  }

  async stop() {
    await this.clearLeftovers();
    await this.worker.close();
    await this.app.close();
  }

  /** Drains the outbox the way the worker does, including follow-on messages. */
  async relay() {
    const r = await this.worker.resolve(OutboxRelay);
    for (let i = 0; i < 20; i++) {
      const published = await r.relayBatch();
      // A failed row waits out a backoff before its retry (B019). No time passes
      // here, so the harness ends the wait at once, as if it had.
      const { count: retrying } = await this.prisma.outboxMessage.updateMany({
        where: { publishedAt: null, lastError: { not: null }, lockedUntil: { gt: new Date() } },
        data: { lockedUntil: null },
      });
      if (!published && !retrying) break;
    }
  }

  /** Runs every scheduled job due by `now`, then drains the outbox. */
  async runJobs(now = new Date()) {
    const poller = await this.worker.resolve(JobPoller);
    poller.graceMs = 0;
    await poller.pollOnce(now);
    await this.relay();
  }

  /** Delivers the fake provider's pending webhooks to the endpoint, signed, then lets the worker handle them. */
  async deliverWebhooks() {
    const events = this.fake.takeEvents();
    for (const event of events) {
      const { body, signature } = this.fake.sign(event);
      const res = await request(this.server())
        .post('/v1/payments/webhook')
        .set('content-type', 'application/json')
        .set('stripe-signature', signature)
        .send(body);
      if (res.status !== 200) {
        throw new Error(
          `Webhook ${event.type} answered ${res.status}, not 200: ${JSON.stringify(res.body)}`,
        );
      }
    }
    await this.relay();
    return events;
  }

  private signIns = 0;

  async person(name = 'Sam'): Promise<Person> {
    const email = `${randomUUID()}@example.com`;
    // Each sign-in from its own address, as in the other e2e files: a long file
    // signs in more people a minute than one address may (120).
    this.signIns += 1;
    const { body } = await request(this.server())
      .post('/local-auth/token')
      .set('x-forwarded-for', `198.19.${Math.floor(this.signIns / 250)}.${this.signIns % 250}`)
      .send({ email })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(this.server()).get('/v1/me').set(auth).expect(200);
    await request(this.server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1991-05-20' })
      .expect(200);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(this.server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username })
      .expect(200);
    const user = await this.prisma.user.findFirstOrThrow({ where: { email } });
    return { auth, id: user.id, username };
  }

  // -------------------------------------------------------------------------
  // Paid-event helpers. Arrow functions, so a spec can destructure them.
  // -------------------------------------------------------------------------

  api = () => request(this.server());

  /** A host whose payout account finished (fake) Connect onboarding. */
  host = async (name = 'Maya'): Promise<Person> => {
    const p = await this.person(name);
    await this.api().post('/v1/me/payout-account/onboarding').set(p.auth).expect(200);
    await this.api().post('/v1/payments/fake/complete-onboarding').set(p.auth).expect(200);
    return p;
  };

  /** Saves a card the way the web app does with Stripe.js, through the fake. */
  addCard = async (p: Person, card: Card = 'visa') => {
    const { body: setup } = await this.api()
      .post('/v1/me/payment-methods/setup')
      .set(p.auth)
      .expect(200);
    const { body } = await this.api()
      .post('/v1/payments/fake/confirm-setup')
      .set(p.auth)
      .send({ setupIntentId: setup.setupIntentId, card })
      .expect(200);
    return body as { id: string; last4: string; isDefault: boolean };
  };

  /** Someone with a saved card. */
  player = async (name: string, card: Card = 'visa') => {
    const p = await this.person(name);
    const c = await this.addCard(p, card);
    return { ...p, cardId: c.id };
  };

  paidBody = (startsInMs: number, overrides: Record<string, unknown> = {}) => ({
    title: 'Saturday futsal, paid court',
    description: 'Indoor court at the Genesis Centre. Price covers the court rental.',
    venueId: this.venueId,
    startsAt: new Date(Date.now() + startsInMs).toISOString(),
    durationMinutes: 90,
    minSpots: 2,
    maxSpots: 10,
    visibility: 'open',
    locationReveal: 'public',
    tagIds: [this.tagIds.soccer],
    repeat: 'none',
    priceCents: 1500,
    refundPolicy: 'full_until_48h',
    ...overrides,
  });

  /** A published paid event: $15.00, $16.50 all in with the 10% placeholder fee. */
  paidEvent = async (hostP: Person, startsInMs = 10 * DAY, overrides = {}) => {
    const { body: draft } = await this.api()
      .post('/v1/events')
      .set(hostP.auth)
      .send(this.paidBody(startsInMs, overrides))
      .expect(201);
    const { body } = await this.api()
      .post(`/v1/events/${draft.id}/publish`)
      .set(hostP.auth)
      .expect(200);
    return body as { id: string; slug: string; price: { allInCents: number; goNoGoAt: string } };
  };

  join = (p: Person, eventId: string, body: Record<string, unknown> = {}) =>
    this.api().post(`/v1/events/${eventId}/participation`).set(p.auth).send(body);

  leave = (p: Person, eventId: string) =>
    this.api().delete(`/v1/events/${eventId}/participation`).set(p.auth);

  part = (eventId: string, userId: string) =>
    this.prisma.participation.findUniqueOrThrow({
      where: { eventId_userId: { eventId, userId } },
      include: {
        payments: {
          orderBy: { attempt: 'asc' },
          include: { refunds: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
        },
      },
    });

  /** Runs one scheduled job as if its time had come, then drains the outbox. */
  runJob = async (kind: string, name: string) => {
    const job = await this.prisma.scheduledJob.findUniqueOrThrow({
      where: { scheduleName: `${kind}-${name}` },
    });
    const runner = await this.worker.resolve(JobRunner);
    await runner.run(job.id, job.runAt);
    await this.relay();
  };

  ledgerFor = (eventId: string) =>
    this.prisma.ledgerTransaction.findMany({
      where: { eventId },
      include: { entries: true },
      orderBy: { createdAt: 'asc' },
    });

  /** What the ledger says Outpost owes the host for an event (credits are negative). */
  payable = async (eventId: string) => {
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { account: ACCOUNTS.hostPayable(eventId) },
    });
    return rows.reduce((s, r) => s + r.amountCents, 0);
  };

  /** Moves an event (and its paid timeline) so that `startsAt` is the given time. */
  async moveEvent(eventId: string, startsAt: Date, goNoGoAt?: Date) {
    await this.prisma.event.update({
      where: { id: eventId },
      data: {
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * HOUR),
        ...(goNoGoAt && { goNoGoAt }),
      },
    });
  }
}
