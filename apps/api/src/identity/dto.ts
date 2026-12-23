// Classes for the OpenAPI document. Validation uses the Zod schemas in
// @outpost/validation (see ZodBody); keep the two in step.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Media } from '../generated/prisma/client.js';
import type { MediaUrls } from '../media/media.js';

export class PolicyAcceptanceDto {
  @ApiProperty({ enum: ['terms', 'privacy_notice'] })
  document!: 'terms' | 'privacy_notice';

  @ApiProperty({ example: '2027-01-15' })
  version!: string;
}

export class PolicyStatusDto extends PolicyAcceptanceDto {
  @ApiProperty({ description: 'What changed; empty for the first version.' })
  summary!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Newest version agreed to.' })
  acceptedVersion!: string | null;
}

export class PolicyHistoryDto extends PolicyAcceptanceDto {
  @ApiProperty({ format: 'date-time' })
  acceptedAt!: string;
}

export class PoliciesOverviewDto {
  @ApiProperty({ type: [PolicyStatusDto], description: 'Empty while nothing is published.' })
  current!: PolicyStatusDto[];

  @ApiProperty({ type: [PolicyHistoryDto], description: 'Newest first.' })
  history!: PolicyHistoryDto[];
}

export class AcceptPoliciesDto {
  @ApiProperty({ type: [PolicyAcceptanceDto], minItems: 1, maxItems: 2 })
  accept!: PolicyAcceptanceDto[];
}

export class DateOfBirthDto {
  @ApiProperty({ example: '1994-07-08', format: 'date' })
  dateOfBirth!: string;

  @ApiPropertyOptional({
    type: [PolicyAcceptanceDto],
    maxItems: 2,
    description:
      'The current version of every published policy (GET /v1/me, policies). Required only once one is published.',
  })
  acceptedPolicies?: PolicyAcceptanceDto[];
}

export class DateOfBirthResultDto {
  @ApiProperty({
    enum: ['active', 'not_yet'],
    description: 'not_yet: under 18. The account has been removed.',
  })
  status!: 'active' | 'not_yet';
}

export class AgeWaitlistDto {
  @ApiProperty({ example: 'jordan@example.com' })
  email!: string;

  @ApiProperty({ enum: [true] })
  consent!: true;
}

export class ProfileSetupDto {
  @ApiProperty({ example: 'Amara', maxLength: 40 })
  displayName!: string;

  @ApiProperty({ example: 'amara_o', minLength: 3, maxLength: 24 })
  username!: string;
}

export class ProfileDto {
  @ApiProperty()
  username!: string;

  @ApiProperty()
  displayName!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  neighbourhood!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  bio!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  pronouns!: string | null;

  @ApiProperty({ description: 'Shows the "New to Calgary" badge (first 12 months).' })
  newToCity!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Once the photo is approved.' })
  avatarUrl!: string | null;

  @ApiPropertyOptional({
    enum: ['pending', 'approved', 'rejected'],
    nullable: true,
    description: 'Own profile only: where the latest photo is in moderation.',
  })
  avatarStatus!: 'pending' | 'approved' | 'rejected' | null;

  @ApiProperty({ enum: ['none', 'pending', 'verified', 'failed'] })
  verificationStatus!: 'none' | 'pending' | 'verified' | 'failed';
}

const NEW_TO_CITY_MS = 365 * 24 * 3600_000;

export function toProfileDto(
  p: {
    username: string;
    displayName: string;
    neighbourhood: string | null;
    bio: string | null;
    pronouns: string | null;
    newToCitySince: Date | null;
    verificationStatus: ProfileDto['verificationStatus'];
    avatarMedia?: Pick<Media, 'id' | 'mime' | 'moderationStatus'> | null;
  },
  urls: MediaUrls,
): ProfileDto {
  const status = p.avatarMedia?.moderationStatus;
  return {
    avatarUrl: urls.url(p.avatarMedia),
    avatarStatus:
      status === 'pending' || status === 'approved' || status === 'rejected' ? status : null,
    username: p.username,
    displayName: p.displayName,
    neighbourhood: p.neighbourhood,
    bio: p.bio,
    pronouns: p.pronouns,
    newToCity: !!p.newToCitySince && Date.now() - p.newToCitySince.getTime() < NEW_TO_CITY_MS,
    verificationStatus: p.verificationStatus,
  };
}

export class ProfileUpdateDto {
  @ApiPropertyOptional({ maxLength: 40 }) displayName?: string;
  @ApiPropertyOptional({ maxLength: 200 }) bio?: string;
  @ApiPropertyOptional({ description: 'From the Calgary list, or empty to clear.' })
  neighbourhood?: string;
  @ApiPropertyOptional({ maxLength: 30 }) pronouns?: string;
  @ApiPropertyOptional() newToCity?: boolean;
}

export class InterestsDto {
  @ApiProperty({ type: [String], format: 'uuid' }) tagIds!: string[];
}

export class NotificationSettingsDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'boolean' },
    description: 'Email toggles by kind. Missing keys mean on.',
    example: { join_requests: true, request_results: true, event_changes: true, reminders: false },
  })
  notificationPrefs!: Record<string, boolean>;

  @ApiProperty() weeklyDigestOptIn!: boolean;
}

export class NotificationSettingsUpdateDto {
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'boolean' } })
  notificationPrefs?: Record<string, boolean>;
  @ApiPropertyOptional() weeklyDigestOptIn?: boolean;
}

export class MeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ enum: ['pending_onboarding', 'active', 'suspended', 'deleted'] })
  status!: 'pending_onboarding' | 'active' | 'suspended' | 'deleted';

  @ApiProperty()
  locale!: string;

  @ApiPropertyOptional({ type: ProfileDto, nullable: true })
  profile!: ProfileDto | null;

  @ApiProperty({ type: [String], format: 'uuid', description: 'Public interests (screen 1.7).' })
  interestIds!: string[];

  @ApiProperty({ type: [String], enum: ['moderator', 'admin'], isArray: true })
  roles!: ('moderator' | 'admin')[];

  @ApiProperty({
    type: [PolicyStatusDto],
    description: 'One per published policy (ADR 0052); empty while nothing is published.',
  })
  policies!: PolicyStatusDto[];
}
