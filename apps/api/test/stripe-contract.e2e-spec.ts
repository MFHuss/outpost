// Contract test for the Stripe provider against stripe-mock (ADR 0034). stripe-mock
// is stateless: it checks that each request matches Stripe's OpenAPI description
// and answers with a fixture, so this proves request shapes, not behaviour. The
// payment flows themselves are tested on the fake provider. Runs when
// STRIPE_MOCK_URL is set (the CI service); skipped otherwise.
import Stripe from 'stripe';

const { StripePaymentProvider } = await import('../src/payments/provider/stripe.js');
const { WebhookSignatureError } = await import('../src/payments/provider/types.js');

const url = process.env.STRIPE_MOCK_URL;

describe.skipIf(!url)('Stripe provider against stripe-mock', () => {
  const secret = 'whsec_contract';
  const stripe = new StripePaymentProvider('sk_test_123', secret, url);
  const ref = { userId: '0190f7a8-0000-7000-8000-000000000001', email: 'maya@example.com' };

  it('creates a customer and a SetupIntent', async () => {
    const customer = await stripe.createCustomer(ref, 'customer:1');
    expect(customer.id).toMatch(/^cus_/);
    const si = await stripe.createSetupIntent(customer.id, 'setup:1');
    expect(si.id).toMatch(/^seti_/);
    expect(typeof si.clientSecret).toBe('string');
    const again = await stripe.retrieveSetupIntent(si.id);
    expect(again.id).toMatch(/^seti_/);
    await stripe.detachPaymentMethod('pm_123');
  });

  it('places, captures and cancels holds, and refunds', async () => {
    const request = {
      customerId: 'cus_123',
      paymentMethodId: 'pm_card_visa',
      amountCents: 2200,
      currency: 'CAD',
      capture: 'manual' as const,
      offSession: true,
      transferGroup: 'event_0190f7a8',
      metadata: { payment_id: 'p1', event_id: 'e1' },
      description: 'Thursday pickup soccer',
    };
    const held = await stripe.createPayment(request, 'hold:1');
    expect(held.id).toMatch(/^pi_/);
    const onSession = await stripe.createPayment({ ...request, offSession: false }, 'hold:2');
    expect(onSession.id).toMatch(/^pi_/);
    expect((await stripe.capturePayment(held.id, 'capture:1')).id).toMatch(/^pi_/);
    expect((await stripe.cancelPayment(held.id, 'cancel:1')).id).toMatch(/^pi_/);
    expect((await stripe.retrievePayment(held.id)).id).toMatch(/^pi_/);
    const refund = await stripe.refundPayment(held.id, 1000, { refund_id: 'r1' }, 'refund:1');
    expect(refund.id).toMatch(/^re_/);
  });

  it('creates Connect accounts, onboarding links, transfers and reversals', async () => {
    const account = await stripe.createConnectedAccount(ref, 'account:1');
    expect(account.id).toMatch(/^acct_/);
    expect((await stripe.retrieveConnectedAccount(account.id)).id).toMatch(/^acct_/);
    const link = await stripe.createOnboardingLink(
      account.id,
      'http://localhost:3000/settings/payouts',
      'http://localhost:3000/settings/payouts?refresh=1',
    );
    expect(link).toMatch(/^https?:\/\//);
    const transfer = await stripe.createTransfer(
      {
        destination: account.id,
        amountCents: 1000,
        currency: 'CAD',
        transferGroup: 'event_1',
        metadata: { part: 'early' },
      },
      'transfer:1',
    );
    expect(transfer.id).toMatch(/^tr_/);
    expect((await stripe.reverseTransfer(transfer.id, 500, 'reversal:1')).id).toMatch(/^tr_/);
    // The mock checks the list parameters against Stripe's API description; its
    // fixture transfer carries none of our metadata.
    expect(await stripe.findTransfer('event_1', 'no-such-row')).toBeNull();
  });

  it('lists balance transactions', async () => {
    const lines = await stripe.listBalance(new Date(Date.now() - 86_400_000), new Date());
    expect(Array.isArray(lines)).toBe(true);
  });

  it('checks webhook signatures with the SDK', () => {
    const body = JSON.stringify({
      id: 'evt_1',
      object: 'event',
      type: 'account.updated',
      created: 1,
      data: { object: { id: 'acct_1' } },
    });
    const header = new Stripe('sk_test_123').webhooks.generateTestHeaderString({
      payload: body,
      secret,
    });
    expect(stripe.verifyWebhook(Buffer.from(body), header).type).toBe('account.updated');
    expect(() =>
      stripe.verifyWebhook(
        Buffer.from(body),
        header.replace(/v1=[0-9a-f]+/, `v1=${'0'.repeat(64)}`),
      ),
    ).toThrow(WebhookSignatureError);
  });
});
