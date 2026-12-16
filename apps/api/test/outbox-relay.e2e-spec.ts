import { Test } from '@nestjs/testing';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';

const { ConfigModule } = await import('../src/config/config.module.js');
const { PrismaModule } = await import('../src/prisma/prisma.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { OutboxRelay, MAX_ATTEMPTS } = await import('../src/worker/outbox-relay.js');
const { PUBLISHER } = await import('../src/worker/publisher.js');
import type { Envelope } from '../src/outbox/messages.js';

describe('OutboxRelay (e2e)', () => {
  const published: Envelope[] = [];
  let failNext = false;
  let duringPublish: ((e: Envelope) => Promise<void>) | undefined;
  let relay: InstanceType<typeof OutboxRelay>;
  let prisma: InstanceType<typeof PrismaService>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        PrismaModule,
        LoggerModule.forRoot({ pinoHttp: { level: 'silent' } }),
      ],
      providers: [
        OutboxRelay,
        {
          provide: PUBLISHER,
          useValue: {
            publish: async (e: Envelope) => {
              if (failNext) {
                failNext = false;
                throw new Error('queue unavailable');
              }
              await duringPublish?.(e);
              published.push(e);
            },
          },
        },
      ],
    }).compile();
    relay = await moduleRef.resolve(OutboxRelay);
    prisma = moduleRef.get(PrismaService);
    // Start from a clean slate so earlier suites' rows don't interfere.
    await prisma.outboxMessage.updateMany({
      where: { publishedAt: null },
      data: { publishedAt: new Date() },
    });
  });

  afterAll(() => prisma.$disconnect());

  async function addMessage() {
    return prisma.outboxMessage.create({
      data: {
        messageType: 'identity.user_rejected_underage',
        aggregateType: 'user',
        aggregateId: randomUUID(),
        payload: { userId: randomUUID(), cognitoUsername: 'someone' },
      },
    });
  }

  it('publishes pending rows once and marks them published', async () => {
    const row = await addMessage();
    expect(await relay.relayBatch()).toBe(1);
    expect(published.at(-1)).toMatchObject({ id: row.id, type: row.messageType });
    expect(await relay.relayBatch()).toBe(0);
    const after = await prisma.outboxMessage.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.publishedAt).not.toBeNull();
  });

  it('keeps a row for retry when publishing fails, after a backoff (B019)', async () => {
    const row = await addMessage();
    failNext = true;
    expect(await relay.relayBatch()).toBe(0);
    const failed = await prisma.outboxMessage.findUniqueOrThrow({ where: { id: row.id } });
    expect(failed).toMatchObject({
      publishedAt: null,
      attempts: 1,
      lastError: expect.stringContaining('queue unavailable'),
    });
    // Not tried again straight away: a short outage would use up every attempt.
    expect(failed.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await relay.relayBatch()).toBe(0);

    await prisma.outboxMessage.update({
      where: { id: row.id },
      data: { lockedUntil: new Date(Date.now() - 1_000) },
    });
    expect(await relay.relayBatch()).toBe(1);
  });

  it('publishes outside a transaction, so the row is not locked while it is sent (WRK-2)', async () => {
    const row = await addMessage();
    // Another connection can lock the row during the send: nothing holds it.
    duringPublish = async (e) => {
      await prisma.$queryRaw`SELECT id FROM outbox_messages WHERE id = ${e.id}::uuid FOR UPDATE NOWAIT`;
    };
    try {
      expect(await relay.relayBatch()).toBe(1);
    } finally {
      duringPublish = undefined;
    }
    const after = await prisma.outboxMessage.findUniqueOrThrow({ where: { id: row.id } });
    expect(after).toMatchObject({ attempts: 1, lockedUntil: null });
    expect(after.publishedAt).not.toBeNull();
  });

  it('leaves a row another relay has leased, and takes it once the lease runs out (WRK-2)', async () => {
    const row = await addMessage();
    await prisma.outboxMessage.update({
      where: { id: row.id },
      data: { lockedUntil: new Date(Date.now() + 60_000) },
    });
    expect(await relay.relayBatch()).toBe(0);
    await prisma.outboxMessage.update({
      where: { id: row.id },
      data: { lockedUntil: new Date(Date.now() - 1_000) },
    });
    expect(await relay.relayBatch()).toBe(1);
    expect(published.at(-1)?.id).toBe(row.id);
  });

  it('stops retrying after the attempt limit', async () => {
    const row = await addMessage();
    await prisma.outboxMessage.update({ where: { id: row.id }, data: { attempts: MAX_ATTEMPTS } });
    expect(await relay.relayBatch()).toBe(0);
  });
});
