import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import { Public } from '../auth/decorators.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PAYMENT_PROVIDER,
  WebhookSignatureError,
  type PaymentProvider,
  type ProviderEvent,
} from './provider/types.js';

/**
 * Stores a verified webhook once and queues it for the worker, in one
 * transaction. A second delivery of the same event id (Stripe retries, or sends
 * twice) finds the row and does nothing.
 */
@Injectable()
export class WebhookInbox {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  /** Returns true when the event was new. */
  async record(provider: string, event: ProviderEvent): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const id = uuidv7();
      const inserted = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO webhook_inbox (id, provider, external_event_id, event_type, payload, received_at)
        VALUES (${id}::uuid, ${provider}, ${event.id}, ${event.type},
                ${JSON.stringify(event)}::jsonb, now())
        ON CONFLICT (provider, external_event_id) DO NOTHING
        RETURNING id`;
      if (!inserted.length) return false;
      await this.outbox.add(
        tx,
        'payments.webhook_received',
        { type: 'webhook', id },
        { inboxId: id },
      );
      return true;
    });
  }
}

/**
 * Stripe's webhook endpoint (payments.md, "Webhooks handled"): checks the
 * signature against the raw body, stores the event and answers 200. Nothing
 * else happens on the request; the worker handles the event.
 */
@Controller('v1/payments')
export class WebhooksController {
  constructor(
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
    private readonly inbox: WebhookInbox,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(WebhooksController.name);
  }

  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @Post('webhook')
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true; duplicate: boolean }> {
    if (!this.provider) throw new NotFoundException({ code: 'payments_off' });
    if (!req.rawBody) throw new BadRequestException({ code: 'raw_body_missing' });
    let event: ProviderEvent;
    try {
      event = this.provider.verifyWebhook(req.rawBody, signature);
    } catch (error) {
      if (error instanceof WebhookSignatureError) {
        this.logger.warn({ reason: error.message }, 'Webhook refused');
        throw new BadRequestException({ code: 'bad_signature' });
      }
      throw new BadRequestException({ code: 'bad_payload' });
    }
    const fresh = await this.inbox.record(this.provider.name, event);
    return { received: true, duplicate: !fresh };
  }
}

export type WebhookHandler = (event: ProviderEvent) => Promise<void>;

/**
 * Worker side: runs the handler registered for an inbox row's event type and
 * marks the row processed. Handlers must be safe to repeat (SQS delivers at
 * least once); event types nobody handles are marked processed and kept.
 */
@Injectable()
export class WebhookProcessor {
  private readonly handlers = new Map<string, WebhookHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(WebhookProcessor.name);
  }

  on(type: string, handler: WebhookHandler) {
    this.handlers.set(type, handler);
  }

  handlerFor(type: string): WebhookHandler | undefined {
    if (this.handlers.has(type)) return this.handlers.get(type);
    // charge.dispute.* and identity.verification_session.* are handled as families.
    const family = type.slice(0, type.lastIndexOf('.')) + '.*';
    return this.handlers.get(family);
  }

  async process(inboxId: string): Promise<'processed' | 'skipped'> {
    const row = await this.prisma.webhookInbox.findUnique({ where: { id: inboxId } });
    if (!row || row.processedAt) return 'skipped';
    const event = row.payload as unknown as ProviderEvent;
    const handler = this.handlerFor(row.eventType);
    try {
      if (handler) await handler({ ...event, createdAt: new Date(event.createdAt) });
    } catch (error) {
      await this.prisma.webhookInbox.update({
        where: { id: inboxId },
        data: { attempts: { increment: 1 }, error: String(error).slice(0, 1000) },
      });
      this.logger.warn({ err: error, inboxId, type: row.eventType }, 'Webhook handler failed');
      throw error;
    }
    await this.prisma.webhookInbox.update({
      where: { id: inboxId },
      data: { processedAt: new Date(), attempts: { increment: 1 }, error: null },
    });
    return 'processed';
  }
}
