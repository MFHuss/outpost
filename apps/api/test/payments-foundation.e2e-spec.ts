// M3 foundation: the webhook endpoint (signatures, the inbox, duplicate
// deliveries) and the ledger's database guarantees (balanced transactions,
// append-only rows, one posting per idempotency key).
import request from 'supertest';
import { PaymentsHarness } from './support/payments-harness.js';

const { Ledger, capturePosting } = await import('../src/payments/ledger.js');
const { signPayload } = await import('../src/payments/provider/signature.js');

describe('M3 payments foundation (e2e)', () => {
  const h = new PaymentsHarness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const event = (id: string, type = 'account.updated') =>
    JSON.stringify({
      id,
      object: 'event',
      type,
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: 'acct_unknown', object: 'account' } },
    });

  const post = (body: string, signature?: string) => {
    const req = request(h.server())
      .post('/v1/payments/webhook')
      .set('content-type', 'application/json');
    if (signature) req.set('stripe-signature', signature);
    return req.send(body);
  };

  describe('webhooks', () => {
    it('stores a signed event once, answers 200, and the worker marks it processed', async () => {
      const id = `evt_${Date.now()}_a`;
      const body = event(id);
      const first = await post(body, signPayload(body, 'whsec_e2e_fake_secret')).expect(200);
      expect(first.body).toEqual({ received: true, duplicate: false });

      // Stripe retries, or delivers twice: same event id, a fresh signature.
      const second = await post(body, signPayload(body, 'whsec_e2e_fake_secret')).expect(200);
      expect(second.body).toEqual({ received: true, duplicate: true });

      const rows = await h.prisma.webhookInbox.findMany({ where: { externalEventId: id } });
      expect(rows).toHaveLength(1);
      await h.relay();
      const row = await h.prisma.webhookInbox.findUniqueOrThrow({ where: { id: rows[0]!.id } });
      expect(row.processedAt).not.toBeNull();
      // One outbox message for one event, however many deliveries.
      expect(
        await h.prisma.outboxMessage.count({
          where: { messageType: 'payments.webhook_received', aggregateId: row.id },
        }),
      ).toBe(1);
    });

    it.each([
      ['no signature', undefined],
      ['the wrong secret', (b: string) => signPayload(b, 'whsec_someone_else')],
      [
        'an old timestamp',
        (b: string) =>
          signPayload(b, 'whsec_e2e_fake_secret', Math.floor(Date.now() / 1000) - 3600),
      ],
    ])('refuses %s and stores nothing', async (_name, sign) => {
      const id = `evt_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const body = event(id);
      const res = await post(body, sign?.(body)).expect(400);
      expect(res.body.code).toBe('bad_signature');
      expect(await h.prisma.webhookInbox.count({ where: { externalEventId: id } })).toBe(0);
    });

    it('refuses a body changed after signing', async () => {
      const id = `evt_${Date.now()}_tampered`;
      const signature = signPayload(event(id), 'whsec_e2e_fake_secret');
      await post(event(id, 'payment_intent.succeeded'), signature).expect(400);
      expect(await h.prisma.webhookInbox.count({ where: { externalEventId: id } })).toBe(0);
    });
  });

  describe('ledger', () => {
    const ledger = new Ledger();

    it('posts once per idempotency key', async () => {
      const key = `test:capture:${Date.now()}`;
      const posting = {
        kind: 'capture' as const,
        idempotencyKey: key,
        occurredAt: new Date(),
        entries: capturePosting('0190f7a8-0000-7000-8000-00000000e2e0', 2200, 200),
      };
      expect(await h.prisma.$transaction((tx) => ledger.post(tx, posting))).toBe(true);
      expect(await h.prisma.$transaction((tx) => ledger.post(tx, posting))).toBe(false);
      const tx = await h.prisma.ledgerTransaction.findUniqueOrThrow({
        where: { idempotencyKey: key },
        include: { entries: true },
      });
      expect(tx.entries.reduce((s, e) => s + e.amountCents, 0)).toBe(0);
      expect(tx.entries).toHaveLength(3);
    });

    it('refuses a transaction whose entries do not balance, at commit', async () => {
      const key = `test:unbalanced:${Date.now()}`;
      await expect(
        h.prisma.$transaction(async (tx) => {
          const [row] = await tx.$queryRaw<{ id: string }[]>`
            INSERT INTO ledger_transactions (id, kind, idempotency_key, occurred_at)
            VALUES (gen_random_uuid(), 'adjustment', ${key}, now()) RETURNING id`;
          await tx.ledgerEntry.createMany({
            data: [
              { transactionId: row!.id, account: 'platform_clearing', amountCents: 100 },
              { transactionId: row!.id, account: 'revenue:service_fee', amountCents: -99 },
            ],
          });
        }),
      ).rejects.toThrow(/does not balance/);
      expect(await h.prisma.ledgerTransaction.count({ where: { idempotencyKey: key } })).toBe(0);
    });

    it('refuses to change or delete posted rows', async () => {
      const entry = await h.prisma.ledgerEntry.findFirstOrThrow();
      await expect(
        h.prisma.ledgerEntry.update({ where: { id: entry.id }, data: { amountCents: 1 } }),
      ).rejects.toThrow();
      await expect(h.prisma.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow();
      await expect(
        h.prisma.ledgerTransaction.delete({ where: { id: entry.transactionId } }),
      ).rejects.toThrow();
    });
  });
});
