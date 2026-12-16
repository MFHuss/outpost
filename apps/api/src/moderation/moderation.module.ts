import { LimitPerHour } from '../auth/throttle.js';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { singleLine, text } from '@outpost/validation';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { RecentSignIn } from '../auth/recent-sign-in.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { PersonDto } from '../social/person.js';
import { RecapModeration } from '../recaps/recap-moderation.js';
import { ModerationService } from './moderation.service.js';
import { Roles, RolesGuard } from './roles.guard.js';

const TARGETS = ['user', 'event', 'community', 'announcement', 'recap'] as const;
const REASONS = [
  'harassment',
  'hate',
  'spam',
  'fraud',
  'safety',
  'tag_misuse',
  'other',
  'photo_consent',
] as const;
const REPORT_STATUSES = ['open', 'in_review', 'actioned', 'dismissed'] as const;
const ACTIONS = ['dismiss', 'warn', 'remove_content', 'suspend', 'restore'] as const;
/**
 * Report actions that need no fresh sign-in. Everything else (removing content,
 * which cancels an event, and suspending) does, including any action added later.
 */
const ROUTINE_ACTIONS: readonly string[] = ['dismiss', 'warn', 'restore'];
const destructiveAction = (body: unknown) =>
  !ROUTINE_ACTIONS.includes(String((body as { action?: unknown } | null)?.action));
const CATEGORIES = [
  'activity',
  'culture_heritage',
  'faith',
  'language',
  'identity',
  'life_stage',
  'inclusion',
  'practice',
] as const;

class ReportBody {
  @ApiProperty({ enum: TARGETS }) targetType!: (typeof TARGETS)[number];
  @ApiProperty({ format: 'uuid' }) targetId!: string;
  @ApiProperty({ enum: REASONS }) reason!: (typeof REASONS)[number];
  @ApiPropertyOptional({ maxLength: 1000 }) details?: string;
}
class IdDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
}
class ReportTargetDto {
  @ApiProperty() label!: string;
  @ApiProperty() status!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) link!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Events only: the group chat link, for moderators handling a report about it (ADR 0047). Not shown anywhere else outside the attendee rule.',
  })
  chatLink?: string | null;
  @ApiPropertyOptional({
    description:
      'Recap photos only: the file exists, so "Show photo" can fetch it through GET /v1/admin/recaps/{id}/photo.',
  })
  hasPhoto?: boolean;
}
class TakenDownDto {
  @ApiProperty({ format: 'uuid' }) recapId!: string;
  @ApiProperty({ description: 'The photo’s state now, as in the report target.' }) status!: string;
  @ApiProperty({ description: 'The file exists, so "Show photo" can fetch it.' })
  hasPhoto!: boolean;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When staff acted on this photo; null while it still needs a look. The report stays open until every photo has one, or staff act on the report without `recapId`.',
  })
  handledAt!: string | null;
}
class ReportItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: TARGETS }) targetType!: (typeof TARGETS)[number];
  @ApiProperty({ format: 'uuid' }) targetId!: string;
  @ApiProperty({ type: ReportTargetDto }) target!: ReportTargetDto;
  @ApiProperty({ enum: REASONS }) reason!: (typeof REASONS)[number];
  @ApiPropertyOptional({ type: String, nullable: true }) details!: string | null;
  @ApiProperty() priority!: number;
  @ApiProperty() status!: string;
  @ApiProperty() reportsOnTarget!: number;
  @ApiProperty({ type: PersonDto }) reporter!: PersonDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({
    type: [TakenDownDto],
    description:
      'A report covering the reporter’s instant take-downs on one event (ADR 0050): every photo they took down there. Empty for other reports.',
  })
  takenDown!: TakenDownDto[];
}
class ActionBody {
  @ApiProperty({ enum: ACTIONS }) action!: (typeof ACTIONS)[number];
  @ApiProperty({ maxLength: 1000, description: 'Kept in the audit log.' }) reason!: string;
  @ApiPropertyOptional({
    description:
      'Restore of a recap photo someone in it asked to take down: confirms the request was abuse. Recorded in the audit log.',
  })
  confirmAbuse?: boolean;
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'A report covering instant take-downs: the photo to act on, one of its `takenDown` (the report target included). The report stays open until every photo it lists has been acted on. Without it the action is on the report target and closes the report.',
  })
  recapId?: string;
}
class StaffPhotoDto {
  @ApiProperty({ description: 'A signed link valid for up to 15 minutes. Never log it.' })
  url!: string;
}
class DoneDto {
  @ApiProperty() done!: boolean;
}
class AdminUserDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: [String] }) roles!: string[];
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty() hosted!: number;
  @ApiProperty() reportsAgainst!: number;
}
class StatusBody {
  @ApiProperty({ maxLength: 1000 }) reason!: string;
}
class UserStatusDto {
  @ApiProperty() status!: string;
}
class TagRequestBody {
  @ApiProperty({ maxLength: 60 }) label!: string;
  @ApiProperty({ enum: CATEGORIES }) category!: (typeof CATEGORIES)[number];
  @ApiPropertyOptional({ maxLength: 500 }) reason?: string;
}
class TagRequestDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ enum: CATEGORIES }) category!: (typeof CATEGORIES)[number];
  @ApiPropertyOptional({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}
class TagDecisionBody {
  @ApiProperty() approve!: boolean;
  @ApiPropertyOptional({ description: 'URL-safe slug; defaults from the label.' }) slug?: string;
}

const reasonText = text().trim().min(3, 'errors.moderation.reason').max(1000);

/** Screen 10.1, and tag requests from hosts. */
@ApiTags('safety')
@ApiBearerAuth()
@Controller('v1')
export class SafetyController {
  constructor(private readonly moderation: ModerationService) {}

  @LimitPerHour(30)
  @Post('reports')
  @ApiOkResponse({ type: IdDto })
  report(
    @CurrentUser() user: User,
    @Body(
      new ZodBody(
        z.object({
          targetType: z.enum(TARGETS),
          targetId: z.uuid(),
          reason: z.enum(REASONS),
          details: text().trim().max(1000, 'errors.report.detailsLong').optional(),
        }),
      ),
    )
    body: ReportBody,
  ): Promise<IdDto> {
    return this.moderation.report(user, body);
  }

  @LimitPerHour(10)
  @Post('tag-requests')
  @ApiOkResponse({ type: IdDto })
  requestTag(
    @CurrentUser() user: User,
    @Body(
      new ZodBody(
        z.object({
          label: z.string().overwrite(singleLine).trim().min(2).max(60),
          category: z.enum(CATEGORIES),
          reason: text().trim().max(500).optional(),
        }),
      ),
    )
    body: TagRequestBody,
  ): Promise<IdDto> {
    return this.moderation.requestTag(user, body);
  }
}

/** Screen 11.6. Moderators and admins only; every action is audit-logged. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('v1/admin')
@UseGuards(RolesGuard)
@Roles('moderator')
export class AdminController {
  constructor(
    private readonly moderation: ModerationService,
    private readonly recaps: RecapModeration,
  ) {}

  @Get('reports')
  @ApiQuery({
    name: 'status',
    required: false,
    enum: REPORT_STATUSES,
  })
  @ApiOkResponse({ type: [ReportItemDto] })
  queue(
    // Validated, so an unknown status is a 400 and not a database error (API-12).
    @Query('status', new ZodBody(z.enum(REPORT_STATUSES).optional()))
    status?: (typeof REPORT_STATUSES)[number],
  ): Promise<ReportItemDto[]> {
    return this.moderation.queue(status);
  }

  @Post('reports/:id/actions')
  @HttpCode(200)
  @RecentSignIn(destructiveAction)
  @ApiOkResponse({ type: DoneDto })
  act(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(
      new ZodBody(
        z.object({
          action: z.enum(ACTIONS),
          reason: reasonText,
          confirmAbuse: z.boolean().optional(),
          recapId: z.uuid().optional(),
        }),
      ),
    )
    body: ActionBody,
  ): Promise<DoneDto> {
    return this.moderation.act(user, id, body);
  }

  /**
   * A reported recap photo, on request ("Show photo"). Audited as admin.recap_viewed.
   * The link is signed and short-lived: never cached (ADR 0050).
   */
  @Get('recaps/:id/photo')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StaffPhotoDto })
  recapPhoto(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StaffPhotoDto> {
    return this.recaps.staffPhoto(user, id);
  }

  @Get('users')
  @ApiQuery({ name: 'q', required: true, type: String })
  @ApiOkResponse({ type: [AdminUserDto] })
  lookup(@CurrentUser() user: User, @Query('q') q = ''): Promise<AdminUserDto[]> {
    return this.moderation.lookup(user, q.trim().slice(0, 200));
  }

  @Post('users/:id/suspend')
  @HttpCode(200)
  @RecentSignIn()
  @ApiOkResponse({ type: UserStatusDto })
  suspend(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(z.object({ reason: reasonText }))) body: StatusBody,
  ): Promise<UserStatusDto> {
    return this.moderation.setUserStatus(user, id, true, body.reason);
  }

  @Post('users/:id/restore')
  @HttpCode(200)
  @ApiOkResponse({ type: UserStatusDto })
  restore(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(z.object({ reason: reasonText }))) body: StatusBody,
  ): Promise<UserStatusDto> {
    return this.moderation.setUserStatus(user, id, false, body.reason);
  }

  @Get('tag-requests')
  @ApiOkResponse({ type: [TagRequestDto] })
  tagRequests(): Promise<TagRequestDto[]> {
    return this.moderation.tagRequests();
  }

  @Post('tag-requests/:id')
  @HttpCode(200)
  @Roles('admin')
  @ApiOkResponse({ type: DoneDto })
  decideTag(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(z.object({ approve: z.boolean(), slug: z.string().max(60).optional() })))
    body: TagDecisionBody,
  ): Promise<DoneDto> {
    return this.moderation.decideTag(user, id, body.approve, body.slug);
  }
}

@Module({
  controllers: [SafetyController, AdminController],
  providers: [ModerationService, RolesGuard],
})
export class ModerationModule {}
