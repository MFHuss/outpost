import Stripe from 'stripe';
import { parseEvent } from './fake.js';
import {
  ProviderError,
  ProviderUnknownOutcome,
  WebhookSignatureError,
  type BalanceLine,
  type ConnectedAccount,
  type CustomerRef,
  type PaymentIntentResult,
  type PaymentProvider,
  type PaymentRequest,
  type ProviderEvent,
  type RefundResult,
  type SetupIntentResult,
  type TransferResult,
} from './types.js';

/**
 * Turns a Stripe SDK error into what the payment code acts on.
 * - A card error or an invalid request is a definite "no": `ProviderError`.
 * - "Another request with this key is in progress" is not. The other request
 *   may succeed, so reading it as a refusal would record a failure for a hold,
 *   a capture or a transfer that went through. It becomes
 *   `ProviderUnknownOutcome` and the queue retries under the same key, which
 *   replays the real answer. In stripe-node 23 (read from its source,
 *   2026-12-12) a 409 response is retried by the SDK and then thrown as
 *   `StripeAPIError` whatever the error's type; only a 400 or 404 of type
 *   `idempotency_error` becomes `StripeIdempotencyError`. Which status, type
 *   and code Stripe actually sends for a key in use is UNVERIFIED, so all of
 *   these count: a 409, the code `idempotency_key_in_use` on any error, and
 *   `StripeIdempotencyError`.
 * - `StripeIdempotencyError` is also what a key reused with other parameters
 *   gives (400). That is a bug in our keys; retrying it fails the same way
 *   until the message is dead-lettered, which is where a person should look.
 * - Anything else (connection errors, 5xx, rate limits) is left as it is: the
 *   caller retries.
 */
export function mapStripeError(error: unknown): unknown {
  if (error instanceof Stripe.errors.StripeCardError) {
    return new ProviderError(error.message, error.code ?? 'card_declined', true);
  }
  if (
    error instanceof Stripe.errors.StripeIdempotencyError ||
    (error instanceof Stripe.errors.StripeError &&
      (error.code === 'idempotency_key_in_use' || error.statusCode === 409))
  ) {
    return new ProviderUnknownOutcome(error.message);
  }
  if (error instanceof Stripe.errors.StripeInvalidRequestError) {
    return new ProviderError(error.message, error.code ?? error.type);
  }
  return error;
}

/**
 * Stripe (ADR 0005, ADR 0034). Request shapes follow stripe-node's types for API
 * version 2026-11-18; the stripe-mock contract test checks they are accepted.
 * Behaviour (hold windows, settlement, Connect in Canada) is UNVERIFIED against a
 * live account until one exists.
 */
export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe' as const;
  private readonly stripe: Stripe;

  constructor(
    secretKey: string,
    private readonly webhookSecret: string,
    /** stripe-mock in CI, e.g. http://localhost:12111. */
    apiBase?: string,
    /** Of the endpoint for connected accounts, which Stripe signs with its own secret. */
    private readonly connectWebhookSecret?: string,
  ) {
    const base = apiBase ? new URL(apiBase) : undefined;
    this.stripe = new Stripe(secretKey, {
      // Our own idempotency keys make retries safe; the SDK retries network errors with them.
      maxNetworkRetries: 2,
      timeout: 20_000,
      ...(base && {
        host: base.hostname,
        port: base.port || (base.protocol === 'https:' ? 443 : 80),
        protocol: base.protocol.replace(':', '') as 'http' | 'https',
      }),
    });
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw mapStripeError(error);
    }
  }

  private card(pm: Stripe.PaymentMethod | string | null | undefined) {
    if (!pm || typeof pm === 'string' || !pm.card) return undefined;
    return {
      providerPaymentMethodId: pm.id,
      brand: pm.card.brand,
      last4: pm.card.last4,
      expMonth: pm.card.exp_month,
      expYear: pm.card.exp_year,
    };
  }

  private setupView(si: Stripe.SetupIntent): SetupIntentResult {
    return {
      id: si.id,
      clientSecret: si.client_secret ?? '',
      status: si.status as SetupIntentResult['status'],
      card: si.status === 'succeeded' ? this.card(si.payment_method) : undefined,
    };
  }

  private paymentView(pi: Stripe.PaymentIntent): PaymentIntentResult {
    const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
    const bt =
      charge && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
    const captureBefore = charge?.payment_method_details?.card?.capture_before;
    const failed = pi.status === 'requires_payment_method' && pi.last_payment_error;
    let status: PaymentIntentResult['status'];
    switch (pi.status as string) {
      case 'requires_action':
      case 'requires_capture':
      case 'succeeded':
      case 'canceled':
      case 'processing':
        status = pi.status as PaymentIntentResult['status'];
        break;
      default:
        status = failed ? 'failed' : 'processing';
    }
    return {
      id: pi.id,
      status,
      amountCents: pi.amount,
      clientSecret: pi.status === 'requires_action' ? (pi.client_secret ?? undefined) : undefined,
      captureBefore: captureBefore ? new Date(captureBefore * 1000) : undefined,
      chargeId: charge?.id ?? (typeof pi.latest_charge === 'string' ? pi.latest_charge : undefined),
      feeCents: bt?.fee,
      failureCode: pi.last_payment_error?.code ?? undefined,
    };
  }

  /** The charge carries capture_before and the fee (its balance transaction). */
  private expand = ['latest_charge.balance_transaction'];

  async createCustomer(ref: CustomerRef, idempotencyKey: string) {
    const c = await this.call(() =>
      this.stripe.customers.create(
        { email: ref.email, metadata: { user_id: ref.userId } },
        { idempotencyKey },
      ),
    );
    return { id: c.id };
  }

  async createSetupIntent(customerId: string, idempotencyKey: string) {
    const si = await this.call(() =>
      this.stripe.setupIntents.create(
        { customer: customerId, usage: 'off_session' },
        { idempotencyKey },
      ),
    );
    return this.setupView(si);
  }

  async retrieveSetupIntent(id: string) {
    const si = await this.call(() =>
      this.stripe.setupIntents.retrieve(id, { expand: ['payment_method'] }),
    );
    return this.setupView(si);
  }

  async detachPaymentMethod(id: string) {
    try {
      await this.call(() => this.stripe.paymentMethods.detach(id));
    } catch (error) {
      // Refused. Which code Stripe gives for a card that is not attached is
      // UNVERIFIED, so the card itself is read rather than the code.
      if (!(error instanceof ProviderError) || (await this.attached(id))) throw error;
    }
  }

  private async attached(paymentMethodId: string) {
    try {
      const pm = await this.call(() => this.stripe.paymentMethods.retrieve(paymentMethodId));
      return pm.customer != null;
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'resource_missing') return false;
      throw error;
    }
  }

  async createPayment(r: PaymentRequest, idempotencyKey: string) {
    try {
      const pi = await this.call(() =>
        this.stripe.paymentIntents.create(
          {
            amount: r.amountCents,
            currency: r.currency.toLowerCase(),
            customer: r.customerId,
            payment_method: r.paymentMethodId,
            capture_method: r.capture,
            confirm: true,
            // Saved cards only, so no redirect-based methods and no return_url
            // (UNVERIFIED against Stripe's docs). On-session 3-D Secure is
            // finished in the browser with the client secret.
            automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
            ...(r.offSession && { off_session: true }),
            transfer_group: r.transferGroup,
            metadata: r.metadata,
            description: r.description,
            expand: this.expand,
          },
          { idempotencyKey },
        ),
      );
      return this.paymentView(pi);
    } catch (error) {
      // A decline is an answer, not an error: report it as a failed payment.
      if (error instanceof ProviderError && error.declined) {
        return {
          id: '',
          status: 'failed' as const,
          amountCents: r.amountCents,
          failureCode: error.code,
        };
      }
      throw error;
    }
  }

  async retrievePayment(id: string) {
    const pi = await this.call(() =>
      this.stripe.paymentIntents.retrieve(id, { expand: this.expand }),
    );
    return this.paymentView(pi);
  }

  /**
   * Lists the customer's PaymentIntents from just before the row was written.
   * The list endpoint, not search, whose index lags by design. UNVERIFIED: that
   * the list already includes an intent made a moment ago; the engine asks a
   * second time a day later (ADR 0048).
   */
  async findPayment(
    customerId: string,
    paymentId: string,
    since: Date,
  ): Promise<PaymentIntentResult | null> {
    const found = await this.call(async () => {
      const list = this.stripe.paymentIntents.list({
        customer: customerId,
        // Five minutes of slack for clocks that disagree.
        created: { gte: Math.floor(since.getTime() / 1000) - 300 },
        limit: 100,
      });
      for await (const pi of list) if (pi.metadata?.payment_id === paymentId) return pi.id;
      return null;
    });
    // Read by id for the charge and the fee, which a list does not expand.
    return found ? this.retrievePayment(found) : null;
  }

  async capturePayment(id: string, idempotencyKey: string) {
    const pi = await this.call(() =>
      this.stripe.paymentIntents.capture(id, { expand: this.expand }, { idempotencyKey }),
    );
    return this.paymentView(pi);
  }

  async cancelPayment(id: string, idempotencyKey: string) {
    const pi = await this.call(() => this.stripe.paymentIntents.cancel(id, {}, { idempotencyKey }));
    return this.paymentView(pi);
  }

  async refundPayment(
    paymentIntentId: string,
    amountCents: number,
    metadata: Record<string, string>,
    idempotencyKey: string,
  ): Promise<RefundResult> {
    const r = await this.call(() =>
      this.stripe.refunds.create(
        { payment_intent: paymentIntentId, amount: amountCents, metadata },
        { idempotencyKey },
      ),
    );
    return {
      id: r.id,
      status: (r.status ?? 'pending') as RefundResult['status'],
      amountCents: r.amount,
    };
  }

  async retrieveRefund(id: string): Promise<RefundResult> {
    const r = await this.call(() => this.stripe.refunds.retrieve(id));
    return {
      id: r.id,
      status: (r.status ?? 'pending') as RefundResult['status'],
      amountCents: r.amount,
    };
  }

  /**
   * Lists the payment's refunds (a payment has a handful at most) and matches
   * our row id in the metadata. UNVERIFIED: that the list already includes a
   * refund made a moment ago; staff only settle a refund whose last call is
   * more than `REFUND_RETRY_MS` old.
   */
  async findRefund(paymentIntentId: string, refundId: string): Promise<RefundResult | null> {
    return this.call(async () => {
      const list = this.stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
      for await (const r of list) {
        if (r.metadata?.refund_id !== refundId) continue;
        return {
          id: r.id,
          status: (r.status ?? 'pending') as RefundResult['status'],
          amountCents: r.amount,
        };
      }
      return null;
    });
  }

  private accountView(a: Stripe.Account): ConnectedAccount {
    return {
      id: a.id,
      detailsSubmitted: a.details_submitted ?? false,
      payoutsEnabled: a.payouts_enabled ?? false,
      chargesEnabled: a.charges_enabled ?? false,
      requirementsDue: a.requirements?.currently_due ?? [],
    };
  }

  async createConnectedAccount(ref: CustomerRef, idempotencyKey: string) {
    // Accounts in Canada with the Express dashboard and Stripe-hosted onboarding,
    // receiving transfers only (separate charges and transfers, ADR 0005). These
    // properties are Stripe's own mapping of `type: 'express'`, which is only for
    // platforms that already use it
    // (https://docs.stripe.com/connect/migrate-to-controller-properties, read
    // 2026-12-22). UNVERIFIED: Connect platform requirements in Canada.
    const a = await this.call(() =>
      this.stripe.accounts.create(
        {
          controller: {
            stripe_dashboard: { type: 'express' },
            fees: { payer: 'application' },
            losses: { payments: 'application' },
            requirement_collection: 'stripe',
          },
          country: 'CA',
          email: ref.email,
          capabilities: { transfers: { requested: true } },
          metadata: { user_id: ref.userId },
        },
        { idempotencyKey },
      ),
    );
    return this.accountView(a);
  }

  async retrieveConnectedAccount(id: string) {
    return this.accountView(await this.call(() => this.stripe.accounts.retrieve(id)));
  }

  async createOnboardingLink(accountId: string, returnUrl: string, refreshUrl: string) {
    const link = await this.call(() =>
      this.stripe.accountLinks.create({
        account: accountId,
        type: 'account_onboarding',
        return_url: returnUrl,
        refresh_url: refreshUrl,
      }),
    );
    return link.url;
  }

  async createTransfer(
    r: {
      destination: string;
      amountCents: number;
      currency: string;
      transferGroup: string;
      metadata: Record<string, string>;
    },
    idempotencyKey: string,
  ): Promise<TransferResult> {
    const t = await this.call(() =>
      this.stripe.transfers.create(
        {
          amount: r.amountCents,
          currency: r.currency.toLowerCase(),
          destination: r.destination,
          transfer_group: r.transferGroup,
          metadata: r.metadata,
        },
        { idempotencyKey },
      ),
    );
    return { id: t.id, amountCents: t.amount, reversedCents: t.amount_reversed };
  }

  async findTransfer(transferGroup: string, transferId: string): Promise<TransferResult | null> {
    // UNVERIFIED: that the list filters by transfer_group and already includes a
    // transfer made a moment ago. An event has two transfers at most.
    const list = await this.call(() =>
      this.stripe.transfers.list({ transfer_group: transferGroup, limit: 100 }),
    );
    const t = list.data.find((x) => x.metadata?.transfer_id === transferId);
    return t ? { id: t.id, amountCents: t.amount, reversedCents: t.amount_reversed } : null;
  }

  async reverseTransfer(transferId: string, amountCents: number, idempotencyKey: string) {
    await this.call(() =>
      this.stripe.transfers.createReversal(transferId, { amount: amountCents }, { idempotencyKey }),
    );
    const t = await this.call(() => this.stripe.transfers.retrieve(transferId));
    return { id: t.id, amountCents: t.amount, reversedCents: t.amount_reversed };
  }

  async listBalance(from: Date, to: Date): Promise<BalanceLine[]> {
    const lines: BalanceLine[] = [];
    const known = new Set<BalanceLine['type']>([
      'charge',
      'payment',
      'refund',
      'payment_refund',
      'refund_failure',
      'transfer',
      'transfer_cancel',
      'transfer_refund',
      'stripe_fee',
      'adjustment',
    ]);
    for await (const bt of this.stripe.balanceTransactions.list({
      created: { gte: Math.floor(from.getTime() / 1000), lt: Math.floor(to.getTime() / 1000) },
      limit: 100,
    })) {
      lines.push({
        id: bt.id,
        type: known.has(bt.type as BalanceLine['type'])
          ? (bt.type as BalanceLine['type'])
          : 'other',
        amountCents: bt.amount,
        feeCents: bt.fee,
        currency: bt.currency.toUpperCase(),
        sourceId: typeof bt.source === 'string' ? bt.source : (bt.source?.id ?? undefined),
        createdAt: new Date(bt.created * 1000),
      });
    }
    return lines;
  }

  verifyWebhook(rawBody: Buffer, header: string | undefined): ProviderEvent {
    if (!header) throw new WebhookSignatureError('Missing signature header');
    // Both endpoints point at the same URL, and nothing outside the signature can
    // be trusted to say which one sent this, so each secret is tried in full.
    const signed = [this.webhookSecret, this.connectWebhookSecret].some((secret) => {
      if (!secret) return false;
      try {
        this.stripe.webhooks.constructEvent(rawBody, header, secret);
        return true;
      } catch {
        return false;
      }
    });
    if (!signed) throw new WebhookSignatureError();
    return parseEvent(rawBody);
  }
}
