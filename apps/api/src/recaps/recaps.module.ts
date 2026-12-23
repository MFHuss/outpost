import { Global, Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { RecapAccess } from './recap-access.js';
import { RecapModeration } from './recap-moderation.js';
import { RecapsController } from './recaps.controller.js';
import { RecapsService } from './recaps.service.js';

/**
 * What the API and the worker share (ADR 0050): the access loader and the
 * moderation side. Global, like VendorsCoreModule, so ModerationModule, the event
 * page and the notifier use it without importing the routes module.
 */
@Global()
@Module({
  providers: [RecapAccess, RecapModeration],
  exports: [RecapAccess, RecapModeration],
})
export class RecapsCoreModule {}

/** The member routes. */
@Module({
  imports: [RecapsCoreModule, EventsModule],
  controllers: [RecapsController],
  providers: [RecapsService],
})
export class RecapsModule {}
