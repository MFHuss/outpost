import { Module } from '@nestjs/common';
import { PaymentsCoreModule } from './payments-core.module.js';
import { PaymentsController } from './payments.controller.js';
import { PayoutsController } from './payouts.controller.js';
import { WebhookInbox, WebhooksController } from './webhooks.js';

/** The API side of payments (M3). */
@Module({
  imports: [PaymentsCoreModule],
  controllers: [WebhooksController, PaymentsController, PayoutsController],
  providers: [WebhookInbox],
})
export class PaymentsModule {}
