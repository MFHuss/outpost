import { Module } from '@nestjs/common';
import { TaxonomyModule } from '../taxonomy/taxonomy.js';
import { PrivatePlacesModule } from './private-place.js';
import { VenuesModule } from '../venues/venues.js';
import { EventViews } from './event-views.js';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';
import { InvitesController, InvitesService } from './invites.js';
import { ParticipationService } from './participation.service.js';
import { SeriesMaterializer } from './series-materializer.js';

@Module({
  imports: [TaxonomyModule, VenuesModule, PrivatePlacesModule],
  controllers: [EventsController, InvitesController],
  providers: [EventsService, EventViews, ParticipationService, SeriesMaterializer, InvitesService],
  exports: [EventsService, EventViews, ParticipationService, SeriesMaterializer],
})
export class EventsModule {}
