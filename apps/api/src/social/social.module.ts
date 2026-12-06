import { Global, Module } from '@nestjs/common';
import { MediaModule } from '../media/media.js';
import { SocialGraph } from './graph.js';

/** Read-side social rules, shared by events, communities and people. */
@Global()
@Module({
  imports: [MediaModule],
  providers: [SocialGraph],
  exports: [SocialGraph, MediaModule],
})
export class SocialGraphModule {}
