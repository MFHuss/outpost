import { Module } from '@nestjs/common';
import { PaymentsCoreModule } from './payments-core.module.js';
import { WebhookInbox, WebhooksController } from './webhooks.js';

/** The API side of payments (M3). */
@Module({
  imports: [PaymentsCoreModule],
  controllers: [WebhooksController],
  providers: [WebhookInbox],
})
export class PaymentsModule {}
