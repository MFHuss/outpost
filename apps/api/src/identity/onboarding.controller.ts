import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  ageWaitlistSchema,
  dateOfBirthSchema,
  type AgeWaitlistInput,
  type DateOfBirthInput,
} from '@outpost/validation';
import type { User } from '../generated/prisma/client.js';
import {
  AllowPendingOnboarding,
  CurrentIdentity,
  CurrentUser,
  Public,
} from '../auth/decorators.js';
import type { VerifiedIdentity } from '../auth/token-verifier.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { AgeWaitlistDto, DateOfBirthDto, DateOfBirthResultDto } from './dto.js';
import { IdentityService } from './identity.service.js';

@ApiTags('onboarding')
@Controller('v1/onboarding')
export class OnboardingController {
  constructor(private readonly identity: IdentityService) {}

  /** Screen 1.4. Passing moves the user to active; failing removes the account. */
  @Post('date-of-birth')
  @HttpCode(200)
  @AllowPendingOnboarding()
  @ApiBearerAuth()
  @ApiOkResponse({ type: DateOfBirthResultDto })
  submitDateOfBirth(
    @CurrentUser() user: User,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body(new ZodBody(dateOfBirthSchema)) dto: DateOfBirthDto,
  ): Promise<DateOfBirthResultDto> {
    const body = dto as DateOfBirthInput;
    return this.identity.submitDateOfBirth(
      user,
      identity,
      body.dateOfBirth,
      undefined,
      body.acceptedPolicies,
    );
  }

  /** Screen 1.4, "not yet" branch. Public: the account no longer exists. */
  @Post('age-waitlist')
  @HttpCode(204)
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async joinAgeWaitlist(@Body(new ZodBody(ageWaitlistSchema)) dto: AgeWaitlistDto): Promise<void> {
    await this.identity.joinAgeWaitlist((dto as AgeWaitlistInput).email);
  }
}
