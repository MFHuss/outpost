import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EventSummaryDto } from '../events/dto.js';
import { PersonDto } from '../social/person.js';
import { TagDto } from '../taxonomy/taxonomy.js';

const JOIN = ['open', 'request'] as const;
const LIST = ['public', 'members', 'hidden'] as const;

export class CommunityInputDto {
  @ApiProperty({ maxLength: 60 }) name!: string;
  @ApiProperty({ maxLength: 1000 }) description!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) neighbourhood?: string | null;
  @ApiProperty({ type: [String], format: 'uuid' }) tagIds!: string[];
  @ApiProperty({ enum: JOIN }) joinPolicy!: (typeof JOIN)[number];
  @ApiProperty({ enum: LIST }) memberListVisibility!: (typeof LIST)[number];
  @ApiPropertyOptional({ type: String, nullable: true }) chatLink?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'uuid' }) coverMediaId?:
    string | null;
}

export class CommunityUpdateDto {
  @ApiPropertyOptional({ maxLength: 60 }) name?: string;
  @ApiPropertyOptional({ maxLength: 1000 }) description?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) neighbourhood?: string | null;
  @ApiPropertyOptional({ type: [String] }) tagIds?: string[];
  @ApiPropertyOptional({ enum: JOIN }) joinPolicy?: (typeof JOIN)[number];
  @ApiPropertyOptional({ enum: LIST }) memberListVisibility?: (typeof LIST)[number];
  @ApiPropertyOptional({ type: String, nullable: true }) chatLink?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'uuid' }) coverMediaId?:
    string | null;
}

export class CommunityViewerDto {
  @ApiProperty({ enum: ['owner', 'host', 'member', 'pending', 'none'] })
  role!: 'owner' | 'host' | 'member' | 'pending' | 'none';
  @ApiProperty() privateFollow!: boolean;
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'A host declined the request: the viewer can ask again from then.',
  })
  askAgainFrom?: string;
}

export class CommunitySummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) neighbourhood!: string | null;
  @ApiProperty({ type: String, nullable: true }) coverUrl!: string | null;
  @ApiProperty({ type: [TagDto] }) tags!: TagDto[];
  @ApiProperty({ enum: JOIN }) joinPolicy!: (typeof JOIN)[number];
  @ApiProperty({ description: 'Active members, including private follows.' }) memberCount!: number;
  @ApiProperty({ type: [PersonDto], description: "The viewer's friends who are visible members." })
  friendsInIt!: PersonDto[];
  @ApiProperty({ type: CommunityViewerDto }) viewer!: CommunityViewerDto;
}

export class AnnouncementDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ type: PersonDto }) author!: PersonDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

/** Screen 6.1. */
export class CommunityDetailDto extends CommunitySummaryDto {
  @ApiProperty({ enum: LIST }) memberListVisibility!: (typeof LIST)[number];
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Members only, and only a link the registry accepts. Hosts get the stored link either way.',
  })
  chatLink!: string | null;
  @ApiProperty({
    description:
      'Hosts only: the stored chat link is on a host outside the registry, so members do not see it (ADR 0047).',
  })
  chatLinkHidden!: boolean;
  @ApiProperty({ type: [PersonDto] }) hosts!: PersonDto[];
  @ApiProperty({
    type: [PersonDto],
    description: 'People who came 3+ times, when the member list is visible.',
  })
  regulars!: PersonDto[];
  @ApiProperty({ type: [EventSummaryDto] }) upcoming!: EventSummaryDto[];
  @ApiProperty({ type: [AnnouncementDto] }) announcements!: AnnouncementDto[];
  @ApiProperty({ description: 'Hosts only: join requests waiting.' }) pendingRequests!: number;
  @ApiProperty({ enum: ['active', 'suspended', 'archived'] }) status!:
    'active' | 'suspended' | 'archived';
  @ApiPropertyOptional({ type: String, nullable: true, format: 'uuid', description: 'Hosts only.' })
  coverMediaId!: string | null;
}

export class MemberDto {
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiProperty({ enum: ['owner', 'host', 'member'] }) role!: 'owner' | 'host' | 'member';
  @ApiProperty() friend!: boolean;
}

/** Screen 6.2 (and 6.4 for hosts: pending requests). */
export class MembersDto {
  @ApiProperty({ description: 'False when the host hides the list from this viewer.' })
  visible!: boolean;
  @ApiProperty() count!: number;
  @ApiProperty({ type: [MemberDto] }) members!: MemberDto[];
  @ApiProperty({ type: [PersonDto], description: 'Hosts only.' }) pending!: PersonDto[];
  @ApiProperty({
    type: [PersonDto],
    description:
      'Hosts only: requests declined in the last 30 days, which a host can still approve.',
  })
  declined!: PersonDto[];
}

export class CommunityPageDto {
  @ApiProperty({ type: [CommunitySummaryDto] }) items!: CommunitySummaryDto[];
}
