import { Global, Module } from '@nestjs/common';
import { JobScheduler } from './jobs.js';

@Global()
@Module({
  providers: [JobScheduler],
  exports: [JobScheduler],
})
export class PlatformModule {}
