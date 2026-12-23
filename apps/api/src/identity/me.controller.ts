import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  interestsSchema,
  notificationSettingsSchema,
  profileSetupSchema,
  profileUpdateSchema,
  type NotificationSettingsInput,
  type ProfileSetupInput,
  type ProfileUpdateInput,
} from '@outpost/validation';
import type { User } from '../generated/prisma/client.js';
import { AllowPendingOnboarding, CurrentUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import {
  InterestsDto,
  MeDto,
  NotificationSettingsDto,
  NotificationSettingsUpdateDto,
  ProfileDto,
  ProfileSetupDto,
  ProfileUpdateDto,
  toProfileDto,
} from './dto.js';
import { MediaUrls } from '../media/media.js';
import { IdentityService } from './identity.service.js';
import { PoliciesService } from './policies.service.js';

@ApiTags('me')
@ApiBearerAuth()
@Controller('v1/me')
export class MeController {
  constructor(
    private readonly identity: IdentityService,
    private readonly urls: MediaUrls,
    private readonly policies: PoliciesService,
  ) {}

  /** Clients call this after sign-in to learn which onboarding step comes next. */
  @Get()
  @AllowPendingOnboarding()
  @ApiOkResponse({ type: MeDto })
  async getMe(@CurrentUser() user: User): Promise<MeDto> {
    const me = await this.identity.getMe(user);
    return {
      id: me.id,
      email: me.email,
      status: me.status,
      locale: me.locale,
      profile: me.profile && toProfileDto(me.profile, this.urls),
      interestIds: me.interests.map((i) => i.tagId),
      roles: me.roles.map((r) => r.role),
      policies: await this.policies.statusFor(user.id),
    };
  }

  /** Screen 1.5. Only after the 18+ check, so no profile exists for an under-18 sign-up. */
  @Put('profile')
  @ApiOkResponse({ type: ProfileDto })
  async setupProfile(
    @CurrentUser() user: User,
    @Body(new ZodBody(profileSetupSchema)) dto: ProfileSetupDto,
  ): Promise<ProfileDto> {
    return toProfileDto(
      await this.identity.setupProfile(user, dto as ProfileSetupInput),
      this.urls,
    );
  }

  /** Screens 1.6 and 9.1. */
  @Patch('profile')
  @ApiOkResponse({ type: ProfileDto })
  async updateProfile(
    @CurrentUser() user: User,
    @Body(new ZodBody(profileUpdateSchema)) dto: ProfileUpdateDto,
  ): Promise<ProfileDto> {
    return toProfileDto(
      await this.identity.updateProfile(user, dto as ProfileUpdateInput),
      this.urls,
    );
  }

  /** Screen 1.7. Replaces the whole set. */
  @Put('interests')
  @ApiOkResponse({ type: InterestsDto })
  async setInterests(
    @CurrentUser() user: User,
    @Body(new ZodBody(interestsSchema)) dto: InterestsDto,
  ): Promise<InterestsDto> {
    return { tagIds: await this.identity.setInterests(user, dto.tagIds) };
  }

  /** Screen 9.3. */
  @Get('settings')
  @ApiOkResponse({ type: NotificationSettingsDto })
  settings(@CurrentUser() user: User): Promise<NotificationSettingsDto> {
    return this.identity.settings(user);
  }

  @Patch('settings')
  @ApiOkResponse({ type: NotificationSettingsDto })
  updateSettings(
    @CurrentUser() user: User,
    @Body(new ZodBody(notificationSettingsSchema)) dto: NotificationSettingsUpdateDto,
  ): Promise<NotificationSettingsDto> {
    return this.identity.updateSettings(user, dto as NotificationSettingsInput);
  }
}
