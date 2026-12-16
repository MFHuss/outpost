import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EventSummaryDto } from '../events/dto.js';
import { TagDto } from '../taxonomy/taxonomy.js';
import { PersonDto } from './person.js';

export class PersonDetailDto extends PersonDto {
  @ApiProperty({ format: 'uuid', description: 'For reports (POST /v1/reports).' }) id!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) bio!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) pronouns!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) neighbourhood!: string | null;
  @ApiProperty() newToCity!: boolean;
  @ApiProperty() verified!: boolean;
}

export class MetAtDto {
  @ApiProperty() eventSlug!: string;
  @ApiProperty() eventTitle!: string;
  @ApiProperty({ format: 'date-time' }) date!: string;
}

export class RelationshipDto {
  @ApiProperty() self!: boolean;
  @ApiProperty() friends!: boolean;
  @ApiProperty({ description: 'The viewer saved them.' }) saved!: boolean;
  @ApiProperty({ description: 'They saved the viewer.' }) savedMe!: boolean;
  @ApiProperty({ description: 'The viewer blocked them.' }) blocked!: boolean;
  @ApiProperty({ description: 'The viewer stopped invites from them.' }) invitesMuted!: boolean;
  @ApiPropertyOptional({ type: MetAtDto, nullable: true }) metAt!: MetAtDto | null;
}

export class CommunityLinkDto {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
}

export class OpenToPlansDto {
  @ApiProperty() text!: string;
  @ApiProperty({ format: 'date-time' }) until!: string;
}

/** Screen 7.1. */
export class PersonProfileDto {
  @ApiProperty({ type: PersonDetailDto }) person!: PersonDetailDto;
  @ApiProperty({ type: RelationshipDto }) relationship!: RelationshipDto;
  @ApiProperty({ type: [TagDto] }) interests!: TagDto[];
  @ApiProperty({ type: [CommunityLinkDto] }) communities!: CommunityLinkDto[];
  @ApiProperty({ type: [EventSummaryDto], description: 'Upcoming plans this viewer may see.' })
  plans!: EventSummaryDto[];
  @ApiPropertyOptional({ type: OpenToPlansDto, nullable: true, description: 'Friends only.' })
  openToPlans!: OpenToPlansDto | null;
}

export class SaveResultDto {
  @ApiProperty() saved!: boolean;
  @ApiProperty() friends!: boolean;
}

export class MetAtPersonDto {
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiPropertyOptional({ type: String, nullable: true }) eventSlug!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) eventTitle!: string | null;
}

/** Screen 7.3. */
export class MyPeopleDto {
  @ApiProperty({ type: [PersonDto] }) friends!: PersonDto[];
  @ApiProperty({ type: [MetAtPersonDto] }) metAt!: MetAtPersonDto[];
  @ApiProperty({
    type: [PersonDto],
    description: 'Saved the viewer; save them back to be friends.',
  })
  savedMe!: PersonDto[];
  @ApiProperty({
    type: [PersonDto],
    description: 'People blocked whose profile the viewer can open.',
  })
  blocked!: PersonDto[];
  @ApiProperty({
    type: [String],
    description:
      'Other blocked accounts (suspended, or not available to the viewer), as ids for ' +
      'DELETE /v1/me/blocks/{id}. Shown without a name, the same whatever the reason.',
  })
  blockedUnavailable!: string[];
  @ApiProperty() mutedInviters!: number;
}

export class CrewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: [PersonDto] }) members!: PersonDto[];
}

export class AtEventPersonDto {
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiProperty() saved!: boolean;
  @ApiProperty() friends!: boolean;
}

/** Screens 4.13 and 7.2. */
export class PeopleAtEventDto {
  @ApiProperty({ format: 'uuid' }) eventId!: string;
  @ApiProperty() ended!: boolean;
  @ApiProperty() feedbackGiven!: boolean;
  @ApiProperty({ type: [AtEventPersonDto] }) people!: AtEventPersonDto[];
}

export class PrivacyDto {
  @ApiProperty({ enum: ['friends', 'quiet', 'public'] })
  defaultAttendanceVisibility!: 'friends' | 'quiet' | 'public';
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'boolean' },
    description: 'Go quietly to events tagged in these categories, e.g. { "faith": true }.',
  })
  quietByTagCategory!: Record<string, boolean>;
}
