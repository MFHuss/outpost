import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service.js';
import { CardsService } from './cards.js';
import { PaymentEngine } from './engine.js';
import { Payouts } from './payouts.js';
import { Refunds } from './refunds.js';
import type { PaymentIntentResult, ProviderEvent } from './provider/types.js';
import { WebhookProcessor } from './webhooks.js';

/** A webhook's PaymentIntent object, reduced to what `PaymentEngine.apply` reads. */
export function intentFromWebhook(type: string, o: Record<string, unknown>): PaymentIntentResult {
  const raw = String(o.status ?? '');
  const lastError = o.last_payment_error as { code?: string } | null | undefined;
  let status: PaymentIntentResult['status'];
  if (type === 'payment_intent.payment_failed') status = 'failed';
  else if (raw === 'requires_payment_method') status = lastError ? 'failed' : 'processing';
  else if (
    ['requires_action', 'requires_capture', 'succeeded', 'canceled', 'processing'].includes(raw)
  ) {
    status = raw as PaymentIntentResult['status'];
  } else status = 'processing';
  const charge = o.latest_charge;
  return {
    id: String(o.id),
    status,
    amountCents: Number(o.amount ?? 0),
    chargeId:
      typeof charge === 'string' ? charge : ((charge as { id?: string } | null)?.id ?? undefined),
    failureCode: lastError?.code ?? undefined,
  };
}

/**
 * Dispute events a person must see: one opened, the money left, one was decided.
 * An inquiry may open without taking money and turn into a dispute later (which
 * events report that is UNVERIFIED), so the money leaving alarms by itself. The
 * others (evidence updated, money returned) are only noted, unless the dispute
 * is waiting for a response: an appeal brings a new deadline in an `updated`.
 */
const DISPUTE_ALARMS = new Set([
  'charge.dispute.created',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.closed',
]);

/**
 * `needs_response`, `warning_needs_response` or `appeal_needs_response`
 * (https://docs.stripe.com/api/disputes/object, read 2026-12-22).
 */
const awaitsResponse = (status: unknown) =>
  typeof status === 'string' && status.endsWith('needs_response');

/** The id of something Stripe sends either as an id or as the whole object. */
function idOf(v: unknown): string | undefined {
  return typeof v === 'string' ? v : ((v as { id?: string } | null | undefined)?.id ?? undefined);
}

/**
 * Stripe's payment webhooks (payments.md, "Webhooks handled"). Each finds our
 * payments row (by PaymentIntent id, or by the payment_id in its metadata when
 * we crashed before storing the id) and records the status through the same
 * forward-only path as the worker, so a webhook that arrives before, after or
 * twice alongside the worker's own call changes things once.
 */
@Injectable()
export class PaymentWebhooks implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly processor: WebhookProcessor,
    private readonly engine: PaymentEngine,
    private readonly cards: CardsService,
    private readonly refunds: Refunds,
    private readonly payouts: Payouts,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(PaymentWebhooks.name);
  }

  onModuleInit() {
    for (const type of [
      'payment_intent.amount_capturable_updated',
      'payment_intent.succeeded',
      'payment_intent.payment_failed',
      'payment_intent.canceled',
      'payment_intent.requires_action',
    ]) {
      this.processor.on(type, (e) => this.paymentIntent(e));
    }
    this.processor.on('setup_intent.succeeded', (e) => this.setupIntent(e));
    this.processor.on('charge.refunded', (e) => this.chargeRefunded(e));
    this.processor.on('account.updated', (e) => this.accountUpdated(e));
    // Stripe's refund events (UNVERIFIED which of them an account sends).
    this.processor.on('charge.refund.updated', (e) => this.refundObject(e.object));
    this.processor.on('refund.updated', (e) => this.refundObject(e.object));
    this.processor.on('refund.failed', (e) => this.refundObject(e.object));
    this.processor.on('charge.dispute.*', (e) => this.dispute(e));
  }

  /**
   * A cardholder disputed a charge with their bank. Nothing is moved or posted:
   * the line tells a person (docs/operations/payments-alarms.md#dispute). It
   * carries ids, amounts and Stripe's own codes, never the evidence, which holds
   * the cardholder's name, email and address.
   */
  private async dispute(event: ProviderEvent) {
    const o = event.object;
    const piId = idOf(o.payment_intent);
    const chargeId = idOf(o.charge);
    const payment =
      (piId
        ? await this.prisma.payment.findUnique({ where: { providerPaymentIntentId: piId } })
        : null) ??
      (chargeId
        ? await this.prisma.payment.findFirst({ where: { providerChargeId: chargeId } })
        : null);
    const dueBy = (o.evidence_details as { due_by?: number | null } | null | undefined)?.due_by;
    const line = {
      type: event.type,
      disputeId: idOf(o.id),
      status: o.status,
      reason: o.reason,
      amountCents: o.amount,
      currency: o.currency,
      respondBy: dueBy ? new Date(dueBy * 1000).toISOString() : undefined,
      // Null when the charge is not one of ours: the money is still taken from our balance.
      paymentId: payment?.id ?? null,
      eventId: payment?.eventId ?? null,
      providerPaymentIntentId: piId,
    };
    if (
      DISPUTE_ALARMS.has(event.type) ||
      (event.type === 'charge.dispute.updated' && awaitsResponse(o.status))
    ) {
      this.logger.error(line, 'payment_dispute');
    } else {
      this.logger.info(line, 'payment_dispute');
    }
  }

  private async paymentIntent(event: ProviderEvent) {
    const o = event.object;
    const piId = String(o.id);
    const metadata = (o.metadata ?? {}) as Record<string, string>;
    const payment =
      (await this.prisma.payment.findUnique({ where: { providerPaymentIntentId: piId } })) ??
      (metadata.payment_id
        ? await this.prisma.payment.findUnique({ where: { id: metadata.payment_id } })
        : null);
    if (!payment) return; // Not ours (another integration on the account), or a test event.
    await this.engine.apply(payment.id, intentFromWebhook(event.type, o));
  }

  /**
   * Connect: the host's payout account changed (onboarding finished, a new
   * requirement). Only a signal: events are queued, retried and may arrive out of
   * order, so the account is read from the provider, not from the event.
   */
  private async accountUpdated(event: ProviderEvent) {
    await this.payouts.syncAccount(String(event.object.id));
  }

  /** A charge's refunds, if the event lists them (UNVERIFIED for newer API versions). */
  private async chargeRefunded(event: ProviderEvent) {
    const refunds = (event.object.refunds as { data?: Record<string, unknown>[] } | undefined)
      ?.data;
    for (const r of refunds ?? []) await this.refundObject(r);
  }

  /** One refund object: ours when its metadata carries our refund id. */
  private async refundObject(o: Record<string, unknown>) {
    const metadata = (o.metadata ?? {}) as Record<string, string>;
    const id = String(o.id ?? '');
    const ours =
      (id ? await this.prisma.refund.findUnique({ where: { providerRefundId: id } }) : null) ??
      (metadata.refund_id
        ? await this.prisma.refund.findUnique({ where: { id: metadata.refund_id } })
        : null);
    if (!ours) return;
    const raw = String(o.status ?? 'pending');
    const known = ['pending', 'succeeded', 'failed', 'canceled', 'requires_action'] as const;
    const status = (known as readonly string[]).includes(raw)
      ? (raw as (typeof known)[number])
      : 'pending';
    await this.refunds.apply(ours.id, { id, status, amountCents: Number(o.amount ?? 0) });
  }

  private async setupIntent(event: ProviderEvent) {
    const o = event.object;
    const customer = typeof o.customer === 'string' ? o.customer : undefined;
    const pm = o.payment_method;
    if (!customer || !pm) return;
    // The event carries only the id; the card details come from the provider.
    const si = await this.engine.requireProvider().retrieveSetupIntent(String(o.id));
    await this.cards.saveFromWebhook(customer, si.card);
  }
}
