import { FakePaymentProvider, SimulatedCrash } from './fake.js';
import { ProviderError } from './types.js';

describe('FakePaymentProvider', () => {
  const fake = new FakePaymentProvider('whsec_fake');
  beforeEach(() => fake.reset());

  async function cardOn(card: Parameters<FakePaymentProvider['confirmSetupIntent']>[1] = 'visa') {
    const { id: customerId } = await fake.createCustomer(
      { userId: 'u1', email: 'a@example.com' },
      'cus:u1',
    );
    const si = await fake.createSetupIntent(customerId, 'si:1');
    const confirmed = fake.confirmSetupIntent(si.id, card);
    return { customerId, pm: confirmed.card!.providerPaymentMethodId };
  }

  const hold = (customerId: string, pm: string, offSession = true) => ({
    customerId,
    paymentMethodId: pm,
    amountCents: 2200,
    currency: 'CAD',
    capture: 'manual' as const,
    offSession,
    transferGroup: 'event_1',
    metadata: { payment_id: 'p1' },
    description: 'Hold',
  });

  it('replays the first response for a repeated idempotency key', async () => {
    const { customerId, pm } = await cardOn();
    const a = await fake.createPayment(hold(customerId, pm), 'hold:p1');
    const b = await fake.createPayment(hold(customerId, pm), 'hold:p1');
    expect(b.id).toBe(a.id);
    expect(a.status).toBe('requires_capture');
    expect(a.captureBefore).toBeInstanceOf(Date);
  });

  it('refuses a key reused with different parameters', async () => {
    const { customerId, pm } = await cardOn();
    await fake.createPayment(hold(customerId, pm), 'hold:p1');
    await expect(
      fake.createPayment({ ...hold(customerId, pm), amountCents: 1 }, 'hold:p1'),
    ).rejects.toThrow(/same parameters/);
  });

  it('a crash after capture leaves the capture done, and the retry returns it', async () => {
    const { customerId, pm } = await cardOn();
    const pi = await fake.createPayment(hold(customerId, pm), 'hold:p1');
    fake.crashAfterNext('capturePayment');
    await expect(fake.capturePayment(pi.id, 'capture:p1')).rejects.toBeInstanceOf(SimulatedCrash);
    expect(fake.paymentIntent(pi.id).status).toBe('succeeded');
    const again = await fake.capturePayment(pi.id, 'capture:p1');
    expect(again.status).toBe('succeeded');
    expect(fake.calls().filter((c) => c.op === 'capturePayment')).toHaveLength(2);
    expect(
      (await fake.listBalance(new Date(0), new Date(Date.now() + 1000))).filter(
        (l) => l.type === 'payment',
      ),
    ).toHaveLength(1);
  });

  it('an expired hold cannot be captured', async () => {
    const { customerId, pm } = await cardOn();
    const pi = await fake.createPayment(hold(customerId, pm), 'hold:p1');
    fake.expireHold(pi.id);
    await expect(fake.capturePayment(pi.id, 'capture:p1')).rejects.toMatchObject({
      code: 'payment_intent_unexpected_state',
    });
  });

  it('declines and off-session authentication come back as failed payments', async () => {
    const declined = await cardOn('declined');
    expect(
      (await fake.createPayment(hold(declined.customerId, declined.pm), 'k1')).failureCode,
    ).toBe('card_declined');
    const auth = await cardOn('authentication_required');
    const off = await fake.createPayment(hold(auth.customerId, auth.pm, true), 'k2');
    expect(off).toMatchObject({ status: 'failed', failureCode: 'authentication_required' });
    const on = await fake.createPayment(hold(auth.customerId, auth.pm, false), 'k3');
    expect(on.status).toBe('requires_action');
    expect(fake.completeAction(on.id).status).toBe('requires_capture');
  });

  it('injected failures happen before the call takes effect', async () => {
    fake.failNext('createCustomer', new ProviderError('Rate limited', 'rate_limit'));
    await expect(fake.createCustomer({ userId: 'u', email: 'e@example.com' }, 'k')).rejects.toThrow(
      'Rate limited',
    );
    await expect(
      fake.createCustomer({ userId: 'u', email: 'e@example.com' }, 'k'),
    ).resolves.toHaveProperty('id');
  });

  it('signs webhooks it can verify', async () => {
    await cardOn();
    const [event] = fake.takeEvents();
    const { body, signature } = fake.sign(event!);
    expect(fake.verifyWebhook(Buffer.from(body), signature)).toMatchObject({
      id: event!.id,
      type: 'setup_intent.succeeded',
    });
  });

  it('refunds no more than was captured, and transfers only to onboarded accounts', async () => {
    const { customerId, pm } = await cardOn();
    const pi = await fake.createPayment(
      { ...hold(customerId, pm), capture: 'automatic' },
      'charge:p1',
    );
    await fake.refundPayment(pi.id, 2000, {}, 'refund:1');
    await expect(fake.refundPayment(pi.id, 300, {}, 'refund:2')).rejects.toMatchObject({
      code: 'amount_too_large',
    });
    const account = await fake.createConnectedAccount(
      { userId: 'h', email: 'h@example.com' },
      'acct:h',
    );
    const transfer = {
      destination: account.id,
      amountCents: 1000,
      currency: 'CAD',
      transferGroup: 'event_1',
      metadata: {},
    };
    await expect(fake.createTransfer(transfer, 'tr:1')).rejects.toMatchObject({
      code: 'account_invalid',
    });
    fake.completeOnboarding(account.id);
    const t = await fake.createTransfer(transfer, 'tr:2');
    expect((await fake.reverseTransfer(t.id, 400, 'rev:1')).reversedCents).toBe(400);
  });
});
