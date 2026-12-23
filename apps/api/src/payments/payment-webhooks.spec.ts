import { PaymentWebhooks } from './payment-webhooks.js';
import type { ProviderEvent } from './provider/types.js';
import { WebhookProcessor } from './webhooks.js';

// A dispute only tells a person: the alarm in infra/modules/environment/alarms.tf
// matches this message at error level (docs/operations/payments-alarms.md).
describe('dispute webhooks', () => {
  const row = { id: 'pay-1', eventId: 'event-1' };
  const object = {
    id: 'dp_1',
    object: 'dispute',
    charge: 'ch_1',
    payment_intent: 'pi_1',
    amount: 2200,
    currency: 'cad',
    status: 'needs_response',
    reason: 'fraudulent',
    evidence_details: { due_by: 1_800_000_000 },
    evidence: {
      customer_name: 'Dana Whitford',
      customer_email_address: 'dana@example.com',
      billing_address: '12 Memorial Dr NW, Calgary',
    },
  };

  /** Only reads are stubbed, so a write to the database would throw. */
  function setup(known: 'intent' | 'charge' | 'nothing' = 'intent') {
    const lines: { level: string; line: Record<string, unknown>; msg: string }[] = [];
    const log = (level: string) => (line: Record<string, unknown>, msg: string) =>
      void lines.push({ level, line, msg });
    const logger = { setContext: () => {}, info: log('info'), error: log('error') };
    const prisma = {
      payment: {
        findUnique: async () => (known === 'intent' ? row : null),
        findFirst: async () => (known === 'charge' ? row : null),
      },
    };
    const processor = new WebhookProcessor(prisma as never, logger as never);
    const none = {} as never;
    new PaymentWebhooks(
      prisma as never,
      processor,
      none,
      none,
      none,
      none,
      logger as never,
    ).onModuleInit();
    const send = (type: string, o: Record<string, unknown> = object) => {
      const event: ProviderEvent = { id: 'evt_1', type, createdAt: new Date(), object: o };
      return processor.handlerFor(type)!(event);
    };
    return { lines, send };
  }

  it.each(['created', 'funds_withdrawn', 'closed'])(
    'logs charge.dispute.%s as an error',
    async (step) => {
      const { lines, send } = setup();
      await send(`charge.dispute.${step}`);
      expect(lines).toEqual([
        {
          level: 'error',
          msg: 'payment_dispute',
          line: {
            type: `charge.dispute.${step}`,
            disputeId: 'dp_1',
            status: 'needs_response',
            reason: 'fraudulent',
            amountCents: 2200,
            currency: 'cad',
            respondBy: '2027-01-15T08:00:00.000Z',
            paymentId: 'pay-1',
            eventId: 'event-1',
            providerPaymentIntentId: 'pi_1',
          },
        },
      ]);
    },
  );

  it.each([
    ['updated', 'needs_response', 'error'],
    ['updated', 'warning_needs_response', 'error'],
    ['updated', 'appeal_needs_response', 'error'],
    ['updated', 'under_review', 'info'],
    ['updated', 'appeal_under_review', 'info'],
    ['funds_reinstated', 'won', 'info'],
  ])('logs charge.dispute.%s with status %s at %s level', async (step, status, level) => {
    const { lines, send } = setup();
    await send(`charge.dispute.${step}`, { ...object, status });
    expect(lines.map((l) => l.level)).toEqual([level]);
  });

  it('finds the payment by its charge when there is no payment intent', async () => {
    const { lines, send } = setup('charge');
    await send('charge.dispute.created', { ...object, payment_intent: null });
    expect(lines[0]!.line.paymentId).toBe('pay-1');
  });

  it('still alarms for a charge it does not know', async () => {
    const { lines, send } = setup('nothing');
    await send('charge.dispute.created');
    expect(lines[0]).toMatchObject({ level: 'error', line: { paymentId: null, eventId: null } });
  });
});
