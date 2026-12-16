import { LimitPerHour, LimitPerMinute } from '../auth/throttle.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  announcementSchema,
  communityInputSchema,
  communityUpdateSchema,
  followSchema,
  type CommunityInput,
  type CommunityUpdate,
} from '@outpost/validation';
import { z } from 'zod';
import { CurrentUser, OptionalAuth, ProfileRequired, ViewerUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import {
  CommunityDetailDto,
  CommunityInputDto,
  CommunitySummaryDto,
  CommunityUpdateDto,
  CommunityViewerDto,
  MembersDto,
} from './communities.dto.js';
import { CommunitiesService } from './communities.service.js';

class FollowBody {
  @ApiPropertyOptional({ description: 'Hide this membership from everyone else.' })
  privateFollow?: boolean;
}
class AnnouncementBody {
  @ApiProperty({ maxLength: 500 }) body!: string;
}
class RoleBody {
  @ApiProperty({ enum: ['host', 'member'] }) role!: 'host' | 'member';
}
class HostedCommunityDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
}

@ApiTags('communities')
@Controller('v1/communities')
export class CommunitiesController {
  constructor(private readonly communities: CommunitiesService) {}

  @Get()
  @OptionalAuth()
  @ApiQuery({ name: 'tag', required: false, type: String })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiOkResponse({ type: [CommunitySummaryDto] })
  list(
    // Strings only: a repeated ?q= is an array and is a 400 (API-12).
    @Query(
      'tag',
      new ZodBody(
        z
          .string()
          .transform((s) => s.slice(0, 60))
          .optional(),
      ),
    )
    tag?: string,
    @Query(
      'q',
      new ZodBody(
        z
          .string()
          .transform((s) => s.slice(0, 100))
          .optional(),
      ),
    )
    q?: string,
    @ViewerUser() user?: User,
  ): Promise<CommunitySummaryDto[]> {
    return this.communities.list({ tag, q }, user);
  }

  @Get('mine')
  @ApiBearerAuth()
  @ApiOkResponse({ type: [CommunitySummaryDto] })
  mine(@CurrentUser() user: User): Promise<CommunitySummaryDto[]> {
    return this.communities.mine(user);
  }

  @Get('hosting')
  @ApiBearerAuth()
  @ApiOkResponse({ type: [HostedCommunityDto] })
  hosting(@CurrentUser() user: User): Promise<HostedCommunityDto[]> {
    return this.communities.hostedBy(user);
  }

  @LimitPerHour(10)
  @Post()
  @ProfileRequired()
  @ApiBearerAuth()
  @ApiOkResponse({ type: CommunityDetailDto })
  create(
    @CurrentUser() user: User,
    @Body(new ZodBody(communityInputSchema)) body: CommunityInputDto,
  ): Promise<CommunityDetailDto> {
    return this.communities.create(user, body as unknown as CommunityInput);
  }

  /** Screens 6.1 and 11.4. */
  @Get(':slug')
  @OptionalAuth()
  @ApiOkResponse({ type: CommunityDetailDto })
  detail(@Param('slug') slug: string, @ViewerUser() user?: User): Promise<CommunityDetailDto> {
    return this.communities.detail(slug, user);
  }

  @Patch(':slug')
  @ApiBearerAuth()
  @ApiOkResponse({ type: CommunityDetailDto })
  update(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Body(new ZodBody(communityUpdateSchema)) body: CommunityUpdateDto,
  ): Promise<CommunityDetailDto> {
    return this.communities.update(user, slug, body as unknown as CommunityUpdate);
  }

  @Get(':slug/related')
  @OptionalAuth()
  @ApiOkResponse({ type: [CommunitySummaryDto] })
  related(@Param('slug') slug: string, @ViewerUser() user?: User): Promise<CommunitySummaryDto[]> {
    return this.communities.related(slug, user);
  }

  @Get(':slug/members')
  @ApiBearerAuth()
  @ApiOkResponse({ type: MembersDto })
  members(@CurrentUser() user: User, @Param('slug') slug: string): Promise<MembersDto> {
    return this.communities.members(slug, user);
  }

  @LimitPerMinute(30)
  @Post(':slug/membership')
  @ProfileRequired()
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: CommunityViewerDto })
  follow(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Body(new ZodBody(followSchema)) body: FollowBody,
  ): Promise<CommunityViewerDto> {
    return this.communities.follow(user, slug, body.privateFollow ?? false);
  }

  @Delete(':slug/membership')
  @ApiBearerAuth()
  @ApiOkResponse({ type: CommunityViewerDto })
  leave(@CurrentUser() user: User, @Param('slug') slug: string): Promise<CommunityViewerDto> {
    return this.communities.leave(user, slug);
  }

  @Post(':slug/requests/:username/approve')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: MembersDto })
  approve(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Param('username') username: string,
  ) {
    return this.communities.decide(user, slug, username, true);
  }

  @Post(':slug/requests/:username/decline')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: MembersDto })
  decline(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Param('username') username: string,
  ) {
    return this.communities.decide(user, slug, username, false);
  }

  @Patch(':slug/members/:username')
  @ApiBearerAuth()
  @ApiOkResponse({ type: MembersDto })
  setRole(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Param('username') username: string,
    @Body(new ZodBody(z.object({ role: z.enum(['host', 'member']) }))) body: RoleBody,
  ) {
    return this.communities.setRole(user, slug, username, body.role);
  }

  @Delete(':slug/members/:username')
  @ApiBearerAuth()
  @ApiOkResponse({ type: MembersDto })
  remove(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Param('username') username: string,
  ) {
    return this.communities.remove(user, slug, username);
  }

  @LimitPerHour(20)
  @Post(':slug/announcements')
  @ApiBearerAuth()
  @ApiOkResponse({ type: CommunityDetailDto })
  announce(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Body(new ZodBody(announcementSchema)) body: AnnouncementBody,
  ): Promise<CommunityDetailDto> {
    return this.communities.announce(user, slug, body.body);
  }

  @Delete(':slug/announcements/:id')
  @ApiBearerAuth()
  @ApiOkResponse({ type: CommunityDetailDto })
  deleteAnnouncement(
    @CurrentUser() user: User,
    @Param('slug') slug: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CommunityDetailDto> {
    return this.communities.deleteAnnouncement(user, slug, id);
  }
}
