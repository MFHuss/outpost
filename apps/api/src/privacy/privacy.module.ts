import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { createFieldCipher, FIELD_CIPHER } from './field-cipher.js';
import { SensitiveInterestsController, SensitiveInterestsService } from './sensitive-interests.js';

@Module({
  controllers: [SensitiveInterestsController],
  providers: [
    SensitiveInterestsService,
    { provide: FIELD_CIPHER, inject: [ENV], useFactory: (env: Env) => createFieldCipher(env) },
  ],
  exports: [SensitiveInterestsService],
})
export class PrivacyModule {}
