import { Module } from '@nestjs/common';
import { POLICY_VERSIONS } from '@outpost/validation';
import { AccountController, AccountService } from './account.js';
import { IdentityService } from './identity.service.js';
import { MeController } from './me.controller.js';
import { OnboardingController } from './onboarding.controller.js';
import { PoliciesController } from './policies.controller.js';
import { POLICY_REGISTRY, PoliciesService } from './policies.service.js';

@Module({
  controllers: [MeController, OnboardingController, AccountController, PoliciesController],
  providers: [
    IdentityService,
    AccountService,
    PoliciesService,
    { provide: POLICY_REGISTRY, useValue: POLICY_VERSIONS },
  ],
  exports: [IdentityService],
})
export class IdentityModule {}
