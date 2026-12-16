import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PersonDto } from '../social/person.js';

export const RECAP_STATES = ['removed', 'checking', 'rejected', 'held', 'visible'] as const;
export const RECAP_AUDIENCES = ['guests', 'community'] as const;
export const RECAP_REMOVED_REASONS = ['uploader', 'host', 'person_in_photo', 'moderator'] as const;

export class RecapCommunityDto {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
}

export class RecapEventRefDto {
  @ApiProperty() title!: string;
  @ApiProperty() slug!: string;
}

/** One photo, as this viewer may see it (ADR 0050). */
export class RecapDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    enum: RECAP_STATES,
    description: "Always `visible` on someone else's photo: other states reach the uploader only.",
  })
  state!: (typeof RECAP_STATES)[number];
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'A signed link valid for up to 15 minutes. Fetch the gallery again for a new one. Never log it.',
  })
  url!: string | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) width!: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) height!: number | null;
  @ApiPropertyOptional({
    type: PersonDto,
    nullable: true,
    description: 'Null when this viewer may not see who posted it: show "Someone who was there".',
  })
  uploader!: PersonDto | null;
  @ApiProperty() mine!: boolean;
  @ApiProperty({
    description:
      'The uploader can delete it; a host or co-host can remove it. False once the uploader deleted it.',
  })
  canRemove!: boolean;
  @ApiPropertyOptional({
    enum: ['now', 'review'],
    nullable: true,
    description:
      '"I\'m in this photo": `now` takes it down or hides it at once; `review` (a moderator kept it before) only asks for another look. Null on your own photo.',
  })
  takeDown!: 'now' | 'review' | null;
  @ApiProperty() canReport!: boolean;
  @ApiPropertyOptional({
    enum: RECAP_AUDIENCES,
    nullable: true,
    description: 'For the uploader and the hosts only.',
  })
  audience!: (typeof RECAP_AUDIENCES)[number] | null;
  @ApiPropertyOptional({
    type: RecapCommunityDto,
    nullable: true,
    description:
      'The community a shared photo is shown to, while sharing is allowed. Uploader and hosts only.',
  })
  communityFrom!: RecapCommunityDto | null;
  @ApiPropertyOptional({
    enum: RECAP_REMOVED_REASONS,
    nullable: true,
    description: 'For the uploader only.',
  })
  removedReason!: (typeof RECAP_REMOVED_REASONS)[number] | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class RecapGalleryDto {
  @ApiProperty({ description: 'The event is over, photos are on and a host is active.' })
  open!: boolean;
  @ApiProperty({ type: [RecapDto], description: 'Newest first. Your own photos in any state.' })
  items!: RecapDto[];
  @ApiPropertyOptional({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty() canAdd!: boolean;
  @ApiProperty({ format: 'date-time' }) addClosesAt!: string;
  @ApiProperty({ description: 'Photos you can still add to this event.' }) remaining!: number;
  @ApiProperty() communityAudienceAllowed!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) communityName!: string | null;
  @ApiProperty({
    description: 'You went quietly: other guests do not see your name on your photos.',
  })
  viewerIsQuiet!: boolean;
}

export class MyRecapDto extends RecapDto {
  @ApiPropertyOptional({
    type: RecapEventRefDto,
    nullable: true,
    description: 'Null when Outpost removed the event.',
  })
  event!: RecapEventRefDto | null;
}

export class MyRecapsDto {
  @ApiProperty({ type: [MyRecapDto] }) items!: MyRecapDto[];
  @ApiPropertyOptional({ type: String, nullable: true }) nextCursor!: string | null;
}

export class CommunityRecapDto extends RecapDto {
  @ApiProperty({ type: RecapEventRefDto }) event!: RecapEventRefDto;
}

export class CommunityRecapsDto {
  @ApiProperty({ type: [CommunityRecapDto] }) items!: CommunityRecapDto[];
}

export class AddRecapBody {
  @ApiProperty({ format: 'uuid' }) mediaId!: string;
  @ApiPropertyOptional({ enum: RECAP_AUDIENCES, default: 'guests' })
  audience?: (typeof RECAP_AUDIENCES)[number];
}

export class TakeDownResultDto {
  @ApiProperty({ enum: ['removed', 'held', 'reported'] }) result!: 'removed' | 'held' | 'reported';
}

export class PhotosSwitchBody {
  @ApiProperty() allowed!: boolean;
}

export class StaffPhotoDto {
  @ApiProperty({ description: 'A signed link valid for up to 15 minutes.' }) url!: string;
}

/** On the event page (EventDetailDto.photos). */
export class EventPhotosDto {
  @ApiProperty({ description: 'This viewer can open the gallery.' }) canSee!: boolean;
  @ApiProperty() canAdd!: boolean;
  @ApiPropertyOptional({
    type: Boolean,
    nullable: true,
    description: 'The host switch as it stands. Null for anyone but the hosts.',
  })
  allowed!: boolean | null;
  @ApiProperty({ description: 'False for all-ages events and events Outpost blocked.' })
  available!: boolean;
}
