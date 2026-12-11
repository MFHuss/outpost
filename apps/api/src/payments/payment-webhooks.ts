import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CardsService } from './cards.js';
import { PaymentEngine } from './engine.js';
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
  ) {}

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
