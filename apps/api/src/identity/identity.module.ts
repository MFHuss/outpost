import { Module } from '@nestjs/common';
import { AccountController, AccountService } from './account.js';
import { IdentityService } from './identity.service.js';
import { MeController } from './me.controller.js';
import { OnboardingController } from './onboarding.controller.js';

@Module({
  controllers: [MeController, OnboardingController, AccountController],
  providers: [IdentityService, AccountService],
  exports: [IdentityService],
})
export class IdentityModule {}
