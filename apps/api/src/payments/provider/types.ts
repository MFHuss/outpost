// The payment provider behind one interface plus a registry (the Taggr lesson,
// ADR 0034). Stripe in deployed environments; an in-memory fake for tests and a
// developer machine. Every call that moves money or creates something takes an
// idempotency key built from our own row id and the operation, never a random
// one, so a retry after a crash repeats the same call instead of making a second.

export type ProviderName = 'stripe' | 'fake';

export interface CustomerRef {
  /** Our user id, stored on the provider's object as metadata. */
  userId: string;
  email: string;
}

export interface SavedCard {
  providerPaymentMethodId: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface SetupIntentResult {
  id: string;
  /** Handed to Stripe.js in the browser, which confirms the card there. */
  clientSecret: string;
  status:
    | 'requires_payment_method'
    | 'requires_confirmation'
    | 'requires_action'
    | 'processing'
    | 'succeeded'
    | 'canceled';
  /** Set once the SetupIntent succeeded. */
  card?: SavedCard;
}

export interface PaymentRequest {
  customerId: string;
  paymentMethodId: string;
  amountCents: number;
  currency: string;
  /** `manual` places a hold; `automatic` charges now (joining after confirmation). */
  capture: 'manual' | 'automatic';
  /** Off-session: the person isn't there (the hold-window job). On-session: they are (short notice). */
  offSession: boolean;
  /** Groups an event's charges, so transfers can be linked to them. */
  transferGroup: string;
  /** Our ids, written onto the provider's object for support and reconciliation. */
  metadata: Record<string, string>;
  description: string;
}

export type PaymentIntentStatus =
  'requires_action' | 'requires_capture' | 'succeeded' | 'canceled' | 'failed' | 'processing';

export interface PaymentIntentResult {
  id: string;
  status: PaymentIntentStatus;
  amountCents: number;
  /** For requires_action: the browser finishes 3-D Secure with it. */
  clientSecret?: string;
  /** When a hold must be captured by (Stripe's capture_before). Never computed locally. */
  captureBefore?: Date;
  chargeId?: string;
  /** Stripe's processing fee, when the balance transaction is known. */
  feeCents?: number;
  /** Why a payment failed (card_declined, expired_card, ...). */
  failureCode?: string;
}

export interface RefundResult {
  id: string;
  status: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'requires_action';
  amountCents: number;
}

export interface ConnectedAccount {
  id: string;
  detailsSubmitted: boolean;
  payoutsEnabled: boolean;
  chargesEnabled: boolean;
  /** Requirements Stripe still needs before payouts can be enabled. */
  requirementsDue: string[];
}

export interface TransferResult {
  id: string;
  amountCents: number;
  reversedCents: number;
}

/** One line of the provider's balance history (reconciliation, ADR 0032). */
export interface BalanceLine {
  id: string;
  type:
    | 'charge'
    | 'payment'
    | 'refund'
    | 'payment_refund'
    | 'refund_failure'
    | 'transfer'
    | 'transfer_cancel'
    | 'transfer_refund'
    | 'stripe_fee'
    | 'adjustment'
    | 'other';
  /** Signed, from the platform's point of view: money in is positive. */
  amountCents: number;
  feeCents: number;
  currency: string;
  /** The PaymentIntent, refund or transfer this line belongs to, when known. */
  sourceId?: string;
  createdAt: Date;
}

/** A verified webhook, reduced to what the handlers read. */
export interface ProviderEvent {
  id: string;
  type: string;
  createdAt: Date;
  /** The event's object (a PaymentIntent, SetupIntent, Account, Charge, Dispute...). */
  object: Record<string, unknown>;
}

/**
 * The provider could not say what happened to a request: another request with
 * the same idempotency key is still in progress (two copies of one queue
 * message, say), or the key's earlier request cannot be replayed. The first
 * request may well have taken effect, so this is never a refusal. It is
 * deliberately not a `ProviderError`: callers let it through, and the queue
 * retries the message later under the same key, which then replays the
 * provider's real answer.
 */
export class ProviderUnknownOutcome extends Error {
  readonly code = 'idempotency_key_in_use';

  constructor(message: string) {
    super(message);
    this.name = 'ProviderUnknownOutcome';
  }
}

/** A failure the provider reported about the request itself, not a crash or timeout. */
export class ProviderError extends Error {
  constructor(
    message: string,
    /** card_declined, authentication_required, resource_missing, ... */
    readonly code: string,
    /** True for a card the bank turned down: retrying the same card won't help. */
    readonly declined = false,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export class WebhookSignatureError extends Error {
  constructor(message = 'Webhook signature check failed') {
    super(message);
    this.name = 'WebhookSignatureError';
  }
}

export interface PaymentProvider {
  readonly name: ProviderName;

  // Customers and saved cards (screen 9.4) -----------------------------------
  createCustomer(ref: CustomerRef, idempotencyKey: string): Promise<{ id: string }>;
  createSetupIntent(customerId: string, idempotencyKey: string): Promise<SetupIntentResult>;
  retrieveSetupIntent(id: string): Promise<SetupIntentResult>;
  /** Resolves when the card is no longer on the customer, one already gone included. */
  detachPaymentMethod(providerPaymentMethodId: string): Promise<void>;

  // Holds, charges, capture and release ---------------------------------------
  createPayment(request: PaymentRequest, idempotencyKey: string): Promise<PaymentIntentResult>;
  retrievePayment(id: string): Promise<PaymentIntentResult>;
  /**
   * The payment made for one of our payment rows (`metadata.payment_id`), or
   * null when no call for it reached the provider. Settles a row whose answer
   * was lost without placing it again. `since` is when the row was written.
   */
  findPayment(
    customerId: string,
    paymentId: string,
    since: Date,
  ): Promise<PaymentIntentResult | null>;
  capturePayment(id: string, idempotencyKey: string): Promise<PaymentIntentResult>;
  cancelPayment(id: string, idempotencyKey: string): Promise<PaymentIntentResult>;
  refundPayment(
    paymentIntentId: string,
    amountCents: number,
    metadata: Record<string, string>,
    idempotencyKey: string,
  ): Promise<RefundResult>;
  /** A refund as the provider has it now, whatever the webhooks said. */
  retrieveRefund(id: string): Promise<RefundResult>;
  /**
   * The refund made for our refund row (metadata `refund_id`) on this payment,
   * or null when no call for it reached the provider. Lets staff settle a
   * refund the app gave up on without paying it twice (`settleRefundOutside`).
   */
  findRefund(paymentIntentId: string, refundId: string): Promise<RefundResult | null>;

  // Connect (screen 9.6) and payouts (ADR 0014) --------------------------------
  createConnectedAccount(ref: CustomerRef, idempotencyKey: string): Promise<ConnectedAccount>;
  retrieveConnectedAccount(id: string): Promise<ConnectedAccount>;
  /** A one-time onboarding link. */
  createOnboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<string>;
  createTransfer(
    request: {
      destination: string;
      amountCents: number;
      currency: string;
      transferGroup: string;
      metadata: Record<string, string>;
    },
    idempotencyKey: string,
  ): Promise<TransferResult>;
  /**
   * The transfer made for one of our transfer rows (`metadata.transfer_id`), or
   * null when no call for it reached the provider. Settles a transfer whose
   * result was never recorded without sending it again.
   */
  findTransfer(transferGroup: string, transferId: string): Promise<TransferResult | null>;
  /** Takes back part or all of a transfer (a host cancelled after an early payout). */
  reverseTransfer(
    transferId: string,
    amountCents: number,
    idempotencyKey: string,
  ): Promise<TransferResult>;

  // Reconciliation (ADR 0032) -------------------------------------------------
  listBalance(from: Date, to: Date): Promise<BalanceLine[]>;

  // Webhooks -----------------------------------------------------------------
  /** Checks the signature against the raw body and returns the event, or throws WebhookSignatureError. */
  verifyWebhook(rawBody: Buffer, signatureHeader: string | undefined): ProviderEvent;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
