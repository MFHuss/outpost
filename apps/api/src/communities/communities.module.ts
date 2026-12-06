import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.js';
import { CommunitiesController } from './communities.controller.js';
import { CommunitiesService } from './communities.service.js';

@Module({
  imports: [EventsModule, TaxonomyModule],
  controllers: [CommunitiesController],
  providers: [CommunitiesService],
})
export class CommunitiesModule {}
