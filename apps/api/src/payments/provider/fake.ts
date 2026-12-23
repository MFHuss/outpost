import { createHash, randomBytes } from 'node:crypto';
import { signPayload, verifySignature } from './signature.js';
import {
  ProviderError,
  type ProviderUnknownOutcome,
  type BalanceLine,
  type ConnectedAccount,
  type CustomerRef,
  type PaymentIntentResult,
  type PaymentProvider,
  type PaymentRequest,
  type ProviderEvent,
  type RefundResult,
  type SavedCard,
  type SetupIntentResult,
  type TransferResult,
} from './types.js';

/**
 * Test cards for the fake, named after Stripe's test payment methods. The
 * behaviour is carried in the payment method id, so it survives a restart of
 * nothing (the fake lives in memory) but is readable in a failing test.
 */
export type FakeCard = 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';

const CARD_DETAILS: Record<FakeCard, Omit<SavedCard, 'providerPaymentMethodId'>> = {
  visa: { brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 },
  declined: { brand: 'visa', last4: '0002', expMonth: 12, expYear: 2030 },
  insufficient_funds: { brand: 'visa', last4: '9995', expMonth: 12, expYear: 2030 },
  authentication_required: { brand: 'visa', last4: '3184', expMonth: 12, expYear: 2030 },
};

/** Calls the fake can be told to fail or "crash" on. */
export type FakeOperation =
  | 'createCustomer'
  | 'createSetupIntent'
  | 'detachPaymentMethod'
  | 'createPayment'
  | 'capturePayment'
  | 'cancelPayment'
  | 'refundPayment'
  | 'createConnectedAccount'
  | 'createTransfer'
  | 'reverseTransfer';

interface FakePaymentIntent {
  id: string;
  customerId: string;
  paymentMethodId: string;
  amountCents: number;
  amountRefunded: number;
  currency: string;
  status: PaymentIntentResult['status'];
  captureMethod: 'manual' | 'automatic';
  captureBefore: Date;
  chargeId: string;
  feeCents: number;
  failureCode?: string;
  transferGroup: string;
  metadata: Record<string, string>;
}

interface FakeState {
  /**
   * Makes ids unique across runs: the DB outlives the fake (CI runs the e2e
   * suites twice on one database), and ids like pm_fake_1 must not repeat.
   */
  run: string;
  seq: number;
  customers: Map<string, CustomerRef>;
  setupIntents: Map<string, SetupIntentResult & { customerId: string }>;
  paymentMethods: Map<string, SavedCard & { card: FakeCard; customerId?: string }>;
  paymentIntents: Map<string, FakePaymentIntent>;
  refunds: Map<string, RefundResult & { paymentIntentId: string; refundId?: string }>;
  accounts: Map<string, ConnectedAccount & { ref: CustomerRef }>;
  transfers: Map<
    string,
    TransferResult & { destination: string; transferGroup: string; transferId?: string }
  >;
  balance: BalanceLine[];
  /** Idempotency: key -> fingerprint of the request and the stored response. */
  idempotency: Map<string, { fingerprint: string; response: unknown }>;
  /** Webhook events not yet delivered. */
  outbox: ProviderEvent[];
  failures: Map<FakeOperation, (ProviderError | ProviderUnknownOutcome)[]>;
  crashes: Map<FakeOperation, number>;
  /** Test code to run just before the next call to an operation takes effect. */
  before: Map<FakeOperation, (() => Promise<void>)[]>;
  calls: { op: FakeOperation; idempotencyKey: string }[];
}

function freshState(): FakeState {
  return {
    run: randomBytes(4).toString('hex'),
    seq: 0,
    customers: new Map(),
    setupIntents: new Map(),
    paymentMethods: new Map(),
    paymentIntents: new Map(),
    refunds: new Map(),
    accounts: new Map(),
    transfers: new Map(),
    balance: [],
    idempotency: new Map(),
    outbox: [],
    failures: new Map(),
    crashes: new Map(),
    before: new Map(),
    calls: [],
  };
}

/**
 * One state for the whole process. The API and the worker are separate Nest
 * containers in the e2e tests (and in `pnpm dev` they are separate processes,
 * where webhooks are the only link, as with Stripe).
 */
const shared: FakeState = freshState();

/** Thrown by an injected crash: the call took effect at the "provider", then the caller died. */
export class SimulatedCrash extends Error {
  constructor(op: string) {
    super(`Simulated crash after ${op}`);
    this.name = 'SimulatedCrash';
  }
}

/**
 * An in-memory payment provider with failure injection (ADR 0034). It mimics
 * the Stripe behaviour the flows rely on: idempotency keys that replay the first
 * response, holds that expire, off-session 3-D Secure failures, declines,
 * refunds, Connect accounts and transfers, a balance history, and signed
 * webhooks. Allowed only when APP_ENV=local.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  /** Fake processing fee, roughly Stripe's card pricing (UNVERIFIED; only the fake uses it). */
  static fee(amountCents: number) {
    return Math.round(amountCents * 0.029) + 30;
  }

  constructor(private readonly webhookSecret: string) {}

  private get s() {
    return shared;
  }

  // -------------------------------------------------------------------------
  // Test controls
  // -------------------------------------------------------------------------

  /** Forget everything (between test files). */
  reset() {
    Object.assign(shared, freshState());
  }

  /**
   * The next call to `op` fails with this error, before taking effect. A
   * `ProviderUnknownOutcome` stands for Stripe's "a request with this key is in
   * progress": like Stripe, the fake does not store it against the key.
   */
  failNext(op: FakeOperation, error: ProviderError | ProviderUnknownOutcome) {
    const list = this.s.failures.get(op) ?? [];
    list.push(error);
    this.s.failures.set(op, list);
  }

  /** The next call to `op` takes effect, then throws, as if the worker was killed mid-call. */
  crashAfterNext(op: FakeOperation) {
    this.s.crashes.set(op, (this.s.crashes.get(op) ?? 0) + 1);
  }

  /**
   * Runs `fn` while the next call to `op` is on its way: after it was sent,
   * before it takes effect. For races with work done in the meantime.
   */
  beforeNext(op: FakeOperation, fn: () => Promise<void>) {
    this.s.before.set(op, [...(this.s.before.get(op) ?? []), fn]);
  }

  /** What the "browser" does with Stripe.js: confirm a SetupIntent with a test card. */
  confirmSetupIntent(setupIntentId: string, card: FakeCard = 'visa'): SetupIntentResult {
    const si = this.s.setupIntents.get(setupIntentId);
    if (!si) throw new ProviderError('No such setup intent', 'resource_missing');
    const pmId = `pm_fake_${this.s.run}${++this.s.seq}_${card}`;
    const saved: SavedCard = { providerPaymentMethodId: pmId, ...CARD_DETAILS[card] };
    this.s.paymentMethods.set(pmId, { ...saved, card, customerId: si.customerId });
    si.status = 'succeeded';
    si.card = saved;
    this.emit('setup_intent.succeeded', {
      id: si.id,
      object: 'setup_intent',
      customer: si.customerId,
      payment_method: pmId,
      status: 'succeeded',
    });
    return { ...si };
  }

  /** Finishes 3-D Secure in the "browser". */
  completeAction(paymentIntentId: string): PaymentIntentResult {
    const pi = this.pi(paymentIntentId);
    if (pi.status !== 'requires_action') return this.view(pi);
    if (pi.captureMethod === 'manual') {
      pi.status = 'requires_capture';
      this.emit('payment_intent.amount_capturable_updated', this.piObject(pi));
    } else {
      this.settle(pi);
    }
    return this.view(pi);
  }

  /**
   * Fails 3-D Secure in the "browser": the PaymentIntent goes back to needing a
   * payment method and the failure event is sent (Stripe's code for this,
   * `payment_intent_authentication_failure`, UNVERIFIED).
   */
  failAction(paymentIntentId: string): PaymentIntentResult {
    const pi = this.pi(paymentIntentId);
    if (pi.status !== 'requires_action') return this.view(pi);
    pi.status = 'failed';
    pi.failureCode = 'payment_intent_authentication_failure';
    this.emit('payment_intent.payment_failed', this.piObject(pi));
    return this.view(pi);
  }

  /**
   * The intent goes through after we had given up on it: confirmed again from
   * the client after it failed, or a success the provider reports for an
   * intent we cancelled. Whether Stripe allows either is UNVERIFIED; the
   * engine must be safe both ways. A hold waits for capture, a charge settles.
   */
  confirmAgain(paymentIntentId: string): PaymentIntentResult {
    const pi = this.pi(paymentIntentId);
    pi.failureCode = undefined;
    if (pi.captureMethod === 'manual') {
      pi.status = 'requires_capture';
      this.emit('payment_intent.amount_capturable_updated', this.piObject(pi));
    } else {
      this.settle(pi);
    }
    return this.view(pi);
  }

  /**
   * Moves an unfinished intent without an event: to `processing` (the bank is
   * still deciding) or back to `requires_action` (it asks the person again).
   */
  moveTo(paymentIntentId: string, status: 'processing' | 'requires_action') {
    this.pi(paymentIntentId).status = status;
  }

  /** The bank turns down a refund that had succeeded: the money is back on the balance. */
  returnRefund(refundId: string) {
    const r = this.s.refunds.get(refundId);
    if (!r) throw new ProviderError('No such refund', 'resource_missing');
    const pi = this.pi(r.paymentIntentId);
    r.status = 'failed';
    pi.amountRefunded -= r.amountCents;
    this.s.balance.push({
      id: this.id('txn'),
      type: 'refund_failure',
      amountCents: r.amountCents,
      feeCents: 0,
      currency: pi.currency,
      sourceId: r.id,
      createdAt: new Date(),
    });
    this.emit('refund.failed', {
      id: r.id,
      object: 'refund',
      amount: r.amountCents,
      payment_intent: pi.id,
      status: 'failed',
      failure_reason: 'expired_or_canceled_card',
    });
  }

  /** Lets a hold lapse, as Stripe does after capture_before. */
  expireHold(paymentIntentId: string) {
    const pi = this.pi(paymentIntentId);
    if (pi.status !== 'requires_capture') return;
    pi.status = 'canceled';
    this.emit('payment_intent.canceled', {
      ...this.piObject(pi),
      cancellation_reason: 'automatic',
    });
  }

  /** Stripe finishes Connect onboarding (the host filled in the hosted form). */
  completeOnboarding(accountId: string, payoutsEnabled = true) {
    const a = this.s.accounts.get(accountId);
    if (!a) throw new ProviderError('No such account', 'resource_missing');
    a.detailsSubmitted = true;
    a.payoutsEnabled = payoutsEnabled;
    a.chargesEnabled = payoutsEnabled;
    a.requirementsDue = payoutsEnabled ? [] : ['external_account'];
    this.emit('account.updated', {
      id: a.id,
      object: 'account',
      details_submitted: a.detailsSubmitted,
      payouts_enabled: a.payoutsEnabled,
      charges_enabled: a.chargesEnabled,
      requirements: { currently_due: a.requirementsDue },
    });
  }

  /** A cardholder disputes a charge. */
  openDispute(paymentIntentId: string, amountCents?: number) {
    const pi = this.pi(paymentIntentId);
    this.emit('charge.dispute.created', {
      id: `dp_fake_${this.s.run}${++this.s.seq}`,
      object: 'dispute',
      charge: pi.chargeId,
      payment_intent: pi.id,
      amount: amountCents ?? pi.amountCents,
      status: 'needs_response',
      reason: 'fraudulent',
      evidence_details: { due_by: Math.floor(Date.now() / 1000) + 7 * 86400 },
    });
  }

  /** Webhooks waiting to be delivered, oldest first. */
  takeEvents(): ProviderEvent[] {
    return this.s.outbox.splice(0, this.s.outbox.length);
  }

  /** Signs an event the way the webhook endpoint expects. */
  sign(event: ProviderEvent): { body: string; signature: string } {
    const body = JSON.stringify({
      id: event.id,
      object: 'event',
      type: event.type,
      created: Math.floor(event.createdAt.getTime() / 1000),
      data: { object: event.object },
    });
    return { body, signature: signPayload(body, this.webhookSecret) };
  }

  /** Every provider call so far, for assertions about idempotency keys. */
  calls() {
    return [...this.s.calls];
  }

  paymentIntent(id: string) {
    return { ...this.pi(id) };
  }

  /** The customer a card is attached to, if any. */
  cardCustomer(paymentMethodId: string) {
    return this.s.paymentMethods.get(paymentMethodId)?.customerId;
  }

  /** PaymentIntents that are captured, for checking nobody was charged twice. */
  capturedFor(metadataKey: string, value: string) {
    return [...this.s.paymentIntents.values()].filter(
      (p) => p.metadata[metadataKey] === value && p.status === 'succeeded',
    );
  }

  transfersTo(destination: string) {
    return [...this.s.transfers.values()].filter((t) => t.destination === destination);
  }

  /** Adds a balance line the ledger knows nothing about (reconciliation tests). */
  injectBalanceLine(line: Omit<BalanceLine, 'id' | 'createdAt'> & { createdAt?: Date }) {
    this.s.balance.push({
      id: `txn_fake_${this.s.run}${++this.s.seq}`,
      createdAt: new Date(),
      ...line,
    });
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private id(prefix: string) {
    return `${prefix}_fake_${this.s.run}${++this.s.seq}`;
  }

  private emit(type: string, object: Record<string, unknown>) {
    this.s.outbox.push({ id: this.id('evt'), type, createdAt: new Date(), object });
  }

  /**
   * Runs `effect` once per idempotency key. A repeat with the same request
   * returns the first response; a repeat with a different request is an error,
   * as with Stripe (idempotency_key_in_use / mismatched parameters).
   */
  private async once<T>(
    op: FakeOperation,
    key: string,
    request: unknown,
    effect: () => T,
  ): Promise<T> {
    this.s.calls.push({ op, idempotencyKey: key });
    const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const seen = this.s.idempotency.get(key);
    if (seen) {
      if (seen.fingerprint !== fingerprint) {
        throw new ProviderError(
          'Keys for idempotent requests can only be used with the same parameters',
          'idempotency_error',
        );
      }
      if (seen.response instanceof ProviderError) throw seen.response;
      return structuredClone(seen.response) as T;
    }
    const failure = this.s.failures.get(op)?.shift();
    if (failure) throw failure;
    const before = this.s.before.get(op)?.shift();
    if (before) await before();
    let response: T;
    try {
      response = effect();
    } catch (error) {
      // Stripe stores errors that came from processing too (a decline replays as a decline).
      if (error instanceof ProviderError)
        this.s.idempotency.set(key, { fingerprint, response: error });
      throw error;
    }
    this.s.idempotency.set(key, { fingerprint, response });
    const crashes = this.s.crashes.get(op) ?? 0;
    if (crashes > 0) {
      this.s.crashes.set(op, crashes - 1);
      throw new SimulatedCrash(op);
    }
    return structuredClone(response);
  }

  private pi(id: string) {
    const pi = this.s.paymentIntents.get(id);
    if (!pi) throw new ProviderError(`No such payment_intent: ${id}`, 'resource_missing');
    return pi;
  }

  private view(pi: FakePaymentIntent): PaymentIntentResult {
    return {
      id: pi.id,
      status: pi.status,
      amountCents: pi.amountCents,
      clientSecret: pi.status === 'requires_action' ? `${pi.id}_secret_fake` : undefined,
      // Only a hold has a capture deadline: a declined card or an unfinished 3-D Secure step has none.
      captureBefore: pi.status === 'requires_capture' ? pi.captureBefore : undefined,
      chargeId:
        pi.status === 'succeeded' || pi.status === 'requires_capture' ? pi.chargeId : undefined,
      feeCents: pi.status === 'succeeded' ? pi.feeCents : undefined,
      failureCode: pi.failureCode,
    };
  }

  private piObject(pi: FakePaymentIntent): Record<string, unknown> {
    return {
      id: pi.id,
      object: 'payment_intent',
      amount: pi.amountCents,
      amount_received: pi.status === 'succeeded' ? pi.amountCents : 0,
      currency: pi.currency.toLowerCase(),
      status: pi.status,
      capture_method: pi.captureMethod,
      latest_charge: pi.chargeId,
      metadata: pi.metadata,
      last_payment_error: pi.failureCode ? { code: pi.failureCode } : null,
    };
  }

  private settle(pi: FakePaymentIntent) {
    pi.status = 'succeeded';
    pi.feeCents = FakePaymentProvider.fee(pi.amountCents);
    this.s.balance.push({
      id: this.id('txn'),
      type: 'payment',
      amountCents: pi.amountCents,
      feeCents: pi.feeCents,
      currency: pi.currency,
      sourceId: pi.chargeId,
      createdAt: new Date(),
    });
    this.emit('payment_intent.succeeded', this.piObject(pi));
  }

  // -------------------------------------------------------------------------
  // PaymentProvider
  // -------------------------------------------------------------------------

  createCustomer(ref: CustomerRef, key: string) {
    return this.once('createCustomer', key, ref, () => {
      const id = this.id('cus');
      this.s.customers.set(id, ref);
      return { id };
    });
  }

  createSetupIntent(customerId: string, key: string) {
    return this.once('createSetupIntent', key, { customerId }, () => {
      const id = this.id('seti');
      const si = {
        id,
        customerId,
        clientSecret: `${id}_secret_fake`,
        status: 'requires_payment_method' as const,
      };
      this.s.setupIntents.set(id, si);
      return { id, clientSecret: si.clientSecret, status: si.status };
    });
  }

  async retrieveSetupIntent(id: string): Promise<SetupIntentResult> {
    const si = this.s.setupIntents.get(id);
    if (!si) throw new ProviderError('No such setup intent', 'resource_missing');
    return { id: si.id, clientSecret: si.clientSecret, status: si.status, card: si.card };
  }

  async detachPaymentMethod(pmId: string) {
    const failure = this.s.failures.get('detachPaymentMethod')?.shift();
    if (failure) throw failure;
    const pm = this.s.paymentMethods.get(pmId);
    if (pm) pm.customerId = undefined;
  }

  createPayment(request: PaymentRequest, key: string) {
    return this.once('createPayment', key, request, () => {
      const pm = this.s.paymentMethods.get(request.paymentMethodId);
      if (!pm || pm.customerId !== request.customerId) {
        throw new ProviderError('No such payment method for this customer', 'resource_missing');
      }
      const id = this.id('pi');
      const pi: FakePaymentIntent = {
        id,
        customerId: request.customerId,
        paymentMethodId: request.paymentMethodId,
        amountCents: request.amountCents,
        amountRefunded: 0,
        currency: request.currency,
        status: 'processing',
        captureMethod: request.capture,
        // Seven days, Stripe's window for most cards (payments.md; Visa MIT is shorter).
        captureBefore: new Date(Date.now() + 7 * 86_400_000),
        chargeId: this.id('ch'),
        feeCents: 0,
        transferGroup: request.transferGroup,
        metadata: request.metadata,
      };
      this.s.paymentIntents.set(id, pi);

      if (pm.card === 'declined' || pm.card === 'insufficient_funds') {
        pi.status = 'failed';
        pi.failureCode = pm.card === 'declined' ? 'card_declined' : 'insufficient_funds';
        this.emit('payment_intent.payment_failed', this.piObject(pi));
        return this.view(pi);
      }
      if (pm.card === 'authentication_required') {
        if (request.offSession) {
          pi.status = 'failed';
          pi.failureCode = 'authentication_required';
          this.emit('payment_intent.payment_failed', this.piObject(pi));
          return this.view(pi);
        }
        pi.status = 'requires_action';
        return this.view(pi);
      }
      if (request.capture === 'manual') {
        pi.status = 'requires_capture';
        this.emit('payment_intent.amount_capturable_updated', this.piObject(pi));
      } else {
        this.settle(pi);
      }
      return this.view(pi);
    });
  }

  async retrievePayment(id: string) {
    return this.view(this.pi(id));
  }

  async findPayment(customerId: string, paymentId: string, _since: Date) {
    const pi = [...this.s.paymentIntents.values()].find(
      (x) => x.customerId === customerId && x.metadata.payment_id === paymentId,
    );
    return pi ? this.view(pi) : null;
  }

  capturePayment(id: string, key: string) {
    return this.once('capturePayment', key, { id }, () => {
      const pi = this.pi(id);
      if (pi.status === 'succeeded') return this.view(pi);
      if (pi.status !== 'requires_capture') {
        throw new ProviderError(
          `This PaymentIntent could not be captured because it has a status of ${pi.status}.`,
          'payment_intent_unexpected_state',
        );
      }
      this.settle(pi);
      return this.view(pi);
    });
  }

  cancelPayment(id: string, key: string) {
    return this.once('cancelPayment', key, { id }, () => {
      const pi = this.pi(id);
      if (pi.status === 'canceled') return this.view(pi);
      // Refused while processing too (Stripe allows it only in rare cases, UNVERIFIED).
      if (pi.status === 'succeeded' || pi.status === 'processing') {
        throw new ProviderError(
          `A PaymentIntent with a status of ${pi.status} cannot be canceled`,
          'payment_intent_unexpected_state',
        );
      }
      pi.status = 'canceled';
      this.emit('payment_intent.canceled', this.piObject(pi));
      return this.view(pi);
    });
  }

  refundPayment(
    paymentIntentId: string,
    amountCents: number,
    metadata: Record<string, string>,
    key: string,
  ) {
    return this.once('refundPayment', key, { paymentIntentId, amountCents, metadata }, () => {
      const pi = this.pi(paymentIntentId);
      if (pi.status !== 'succeeded') {
        throw new ProviderError(
          'This PaymentIntent has no successful charge to refund',
          'charge_not_refundable',
        );
      }
      if (amountCents <= 0 || pi.amountRefunded + amountCents > pi.amountCents) {
        throw new ProviderError(
          'Refund amount is greater than the unrefunded amount',
          'amount_too_large',
        );
      }
      pi.amountRefunded += amountCents;
      const id = this.id('re');
      const refund = {
        id,
        status: 'succeeded' as const,
        amountCents,
        paymentIntentId,
        refundId: metadata.refund_id,
      };
      this.s.refunds.set(id, refund);
      this.s.balance.push({
        id: this.id('txn'),
        type: 'payment_refund',
        amountCents: -amountCents,
        feeCents: 0,
        currency: pi.currency,
        sourceId: id,
        createdAt: new Date(),
      });
      this.emit('charge.refunded', {
        id: pi.chargeId,
        object: 'charge',
        payment_intent: pi.id,
        amount_refunded: pi.amountRefunded,
        refunds: { data: [{ id, amount: amountCents, status: 'succeeded', metadata }] },
      });
      return { id, status: refund.status, amountCents };
    });
  }

  async retrieveRefund(id: string): Promise<RefundResult> {
    const r = this.s.refunds.get(id);
    if (!r) throw new ProviderError('No such refund', 'resource_missing');
    return { id: r.id, status: r.status, amountCents: r.amountCents };
  }

  async findRefund(paymentIntentId: string, refundId: string): Promise<RefundResult | null> {
    for (const r of this.s.refunds.values()) {
      if (r.paymentIntentId === paymentIntentId && r.refundId === refundId) {
        return { id: r.id, status: r.status, amountCents: r.amountCents };
      }
    }
    return null;
  }

  createConnectedAccount(ref: CustomerRef, key: string) {
    return this.once('createConnectedAccount', key, ref, () => {
      const account = {
        id: this.id('acct'),
        ref,
        detailsSubmitted: false,
        payoutsEnabled: false,
        chargesEnabled: false,
        requirementsDue: ['individual.verification.document', 'external_account'],
      };
      this.s.accounts.set(account.id, account);
      const { ref: _ref, ...view } = account;
      return view;
    });
  }

  async retrieveConnectedAccount(id: string) {
    const a = this.s.accounts.get(id);
    if (!a) throw new ProviderError('No such account', 'resource_missing');
    const { ref: _ref, ...view } = a;
    return { ...view, requirementsDue: [...view.requirementsDue] };
  }

  async createOnboardingLink(accountId: string, returnUrl: string) {
    if (!this.s.accounts.has(accountId))
      throw new ProviderError('No such account', 'resource_missing');
    // No hosted form here: the return page finishes onboarding through the
    // local-only fake endpoint (see FakePaymentsController).
    const url = new URL(returnUrl);
    url.searchParams.set('fake_onboarding', accountId);
    return url.toString();
  }

  createTransfer(
    request: {
      destination: string;
      amountCents: number;
      currency: string;
      transferGroup: string;
      metadata: Record<string, string>;
    },
    key: string,
  ) {
    return this.once('createTransfer', key, request, () => {
      const account = this.s.accounts.get(request.destination);
      if (!account?.payoutsEnabled) {
        throw new ProviderError(
          'The destination account cannot receive transfers',
          'account_invalid',
        );
      }
      const id = this.id('tr');
      const transfer = {
        id,
        amountCents: request.amountCents,
        reversedCents: 0,
        destination: request.destination,
        transferGroup: request.transferGroup,
        transferId: request.metadata.transfer_id,
      };
      this.s.transfers.set(id, transfer);
      this.s.balance.push({
        id: this.id('txn'),
        type: 'transfer',
        amountCents: -request.amountCents,
        feeCents: 0,
        currency: request.currency,
        sourceId: id,
        createdAt: new Date(),
      });
      return { id, amountCents: transfer.amountCents, reversedCents: 0 };
    });
  }

  async findTransfer(transferGroup: string, transferId: string) {
    const t = [...this.s.transfers.values()].find(
      (x) => x.transferGroup === transferGroup && x.transferId === transferId,
    );
    return t ? { id: t.id, amountCents: t.amountCents, reversedCents: t.reversedCents } : null;
  }

  reverseTransfer(transferId: string, amountCents: number, key: string) {
    return this.once('reverseTransfer', key, { transferId, amountCents }, () => {
      const t = this.s.transfers.get(transferId);
      if (!t) throw new ProviderError('No such transfer', 'resource_missing');
      if (t.reversedCents + amountCents > t.amountCents) {
        throw new ProviderError('Reversal is greater than the transfer', 'amount_too_large');
      }
      t.reversedCents += amountCents;
      this.s.balance.push({
        id: this.id('txn'),
        type: 'transfer_refund',
        amountCents,
        feeCents: 0,
        currency: 'CAD',
        sourceId: transferId,
        createdAt: new Date(),
      });
      return { id: t.id, amountCents: t.amountCents, reversedCents: t.reversedCents };
    });
  }

  async listBalance(from: Date, to: Date) {
    return this.s.balance
      .filter((l) => l.createdAt >= from && l.createdAt < to)
      .map((l) => ({ ...l }));
  }

  verifyWebhook(rawBody: Buffer, header: string | undefined): ProviderEvent {
    verifySignature(rawBody, header, this.webhookSecret);
    return parseEvent(rawBody);
  }
}

/** Parses a Stripe-shaped event body (already verified). */
export function parseEvent(rawBody: Buffer): ProviderEvent {
  const body = JSON.parse(rawBody.toString('utf8')) as {
    id: string;
    type: string;
    created: number;
    data: { object: Record<string, unknown> };
  };
  return {
    id: body.id,
    type: body.type,
    createdAt: new Date(body.created * 1000),
    object: body.data.object,
  };
}
