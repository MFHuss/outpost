import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { PeopleController } from './people.controller.js';
import { PeopleService } from './people.service.js';

@Module({
  imports: [EventsModule],
  controllers: [PeopleController],
  providers: [PeopleService],
})
export class PeopleModule {}
