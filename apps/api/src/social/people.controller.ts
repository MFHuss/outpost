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
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { singleLine, text } from '@outpost/validation';
import { z } from 'zod';
import { CurrentUser, ProfileRequired } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import {
  CrewDto,
  MyPeopleDto,
  OpenToPlansDto,
  PeopleAtEventDto,
  PersonProfileDto,
  PrivacyDto,
  SaveResultDto,
} from './people.dto.js';
import { PeopleService } from './people.service.js';

const visibility = z.enum(['friends', 'quiet', 'public']);
const crewName = z.object({
  name: z
    .string()
    .overwrite(singleLine)
    .trim()
    .min(1, 'errors.crew.name')
    .max(40, 'errors.crew.name'),
});

class SaveBody {
  @ApiPropertyOptional({ format: 'uuid', description: 'Where you met (screen 7.2).' })
  metAtEventId?: string;
}
class CrewNameBody {
  @ApiProperty({ maxLength: 40 }) name!: string;
}
class CrewMemberBody {
  @ApiProperty() username!: string;
}
class OpenToPlansBody {
  @ApiProperty({ maxLength: 120 }) text!: string;
  @ApiProperty({ format: 'date-time', description: 'When it stops showing, up to 7 days ahead.' })
  until!: string;
}
class PrivacyBody {
  @ApiPropertyOptional({ enum: ['friends', 'quiet', 'public'] })
  defaultAttendanceVisibility?: 'friends' | 'quiet' | 'public';
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'boolean' } })
  quietByTagCategory?: Record<string, boolean>;
}
class VisibilityBody {
  @ApiProperty({ enum: ['friends', 'quiet', 'public'] }) attendanceVisibility!:
    'friends' | 'quiet' | 'public';
}
class FeedbackBody {
  @ApiProperty() wouldGoAgain!: boolean;
  @ApiPropertyOptional({ maxLength: 500 }) note?: string;
}
class FlagDto {
  @ApiProperty() value!: boolean;
}

@ApiTags('people')
@ApiBearerAuth()
@Controller('v1')
export class PeopleController {
  constructor(private readonly people: PeopleService) {}

  @Get('people/:username')
  @ApiOkResponse({ type: PersonProfileDto })
  profile(
    @CurrentUser() user: User,
    @Param('username') username: string,
  ): Promise<PersonProfileDto> {
    return this.people.profile(user, username);
  }

  @LimitPerMinute(30)
  @Post('people/:username/save')
  @ProfileRequired()
  @HttpCode(200)
  @ApiOkResponse({ type: SaveResultDto })
  save(
    @CurrentUser() user: User,
    @Param('username') username: string,
    @Body(new ZodBody(z.object({ metAtEventId: z.uuid().optional() }))) body: SaveBody,
  ): Promise<SaveResultDto> {
    return this.people.save(user, username, body.metAtEventId);
  }

  @Delete('people/:username/save')
  @ApiOkResponse({ type: SaveResultDto })
  unsave(@CurrentUser() user: User, @Param('username') username: string): Promise<SaveResultDto> {
    return this.people.unsave(user, username);
  }

  @Post('people/:username/block')
  @HttpCode(200)
  async block(@CurrentUser() user: User, @Param('username') username: string): Promise<FlagDto> {
    return { value: (await this.people.block(user, username)).blocked };
  }

  @Delete('people/:username/block')
  async unblock(@CurrentUser() user: User, @Param('username') username: string): Promise<FlagDto> {
    return { value: (await this.people.unblock(user, username)).blocked };
  }

  /** Unblock from a blocked-list entry shown without a name (MyPeopleDto.blockedUnavailable). */
  @Delete('me/blocks/:id')
  async unblockById(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<FlagDto> {
    return { value: (await this.people.unblockById(user, id)).blocked };
  }

  @Post('people/:username/mute-invites')
  @HttpCode(200)
  async mute(@CurrentUser() user: User, @Param('username') username: string): Promise<FlagDto> {
    return { value: (await this.people.muteInvites(user, username, true)).muted };
  }

  @Delete('people/:username/mute-invites')
  async unmute(@CurrentUser() user: User, @Param('username') username: string): Promise<FlagDto> {
    return { value: (await this.people.muteInvites(user, username, false)).muted };
  }

  @Get('me/people')
  @ApiOkResponse({ type: MyPeopleDto })
  myPeople(@CurrentUser() user: User): Promise<MyPeopleDto> {
    return this.people.myPeople(user);
  }

  // Crews -----------------------------------------------------------------------

  @Get('me/crews')
  @ApiOkResponse({ type: [CrewDto] })
  crews(@CurrentUser() user: User): Promise<CrewDto[]> {
    return this.people.crews(user);
  }

  @LimitPerHour(30)
  @Post('me/crews')
  @ApiOkResponse({ type: CrewDto })
  createCrew(
    @CurrentUser() user: User,
    @Body(new ZodBody(crewName)) body: CrewNameBody,
  ): Promise<CrewDto> {
    return this.people.createCrew(user, body.name);
  }

  @Patch('me/crews/:id')
  @ApiOkResponse({ type: CrewDto })
  renameCrew(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(crewName)) body: CrewNameBody,
  ): Promise<CrewDto> {
    return this.people.renameCrew(user, id, body.name);
  }

  @Delete('me/crews/:id')
  @HttpCode(204)
  async deleteCrew(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.people.deleteCrew(user, id);
  }

  @Post('me/crews/:id/members')
  @ApiOkResponse({ type: CrewDto })
  addMember(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(z.object({ username: z.string().min(1).max(40) }))) body: CrewMemberBody,
  ): Promise<CrewDto> {
    return this.people.addCrewMember(user, id, body.username);
  }

  @Delete('me/crews/:id/members/:username')
  @ApiOkResponse({ type: CrewDto })
  removeMember(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('username') username: string,
  ): Promise<CrewDto> {
    return this.people.removeCrewMember(user, id, username);
  }

  // Open to plans, privacy ----------------------------------------------------

  @Put('me/open-to-plans')
  @ApiOkResponse({ type: OpenToPlansDto })
  async openToPlans(
    @CurrentUser() user: User,
    @Body(
      new ZodBody(
        z.object({
          text: z
            .string()
            .trim()
            .min(1, 'errors.openToPlans.text')
            .max(120, 'errors.openToPlans.text'),
          until: z.iso.datetime({ offset: true }).refine((v) => {
            const t = Date.parse(v);
            return t > Date.now() && t <= Date.now() + 7 * 86_400_000;
          }, 'errors.openToPlans.until'),
        }),
      ),
    )
    body: OpenToPlansBody,
  ): Promise<OpenToPlansDto> {
    const r = await this.people.setOpenToPlans(user, body.text, new Date(body.until));
    return { text: r.text!, until: r.until! };
  }

  @Delete('me/open-to-plans')
  @HttpCode(204)
  async clearOpenToPlans(@CurrentUser() user: User): Promise<void> {
    await this.people.setOpenToPlans(user, null, null);
  }

  @Get('me/privacy')
  @ApiOkResponse({ type: PrivacyDto })
  privacy(@CurrentUser() user: User): Promise<PrivacyDto> {
    return this.people.privacy(user);
  }

  @Patch('me/privacy')
  @ApiOkResponse({ type: PrivacyDto })
  setPrivacy(
    @CurrentUser() user: User,
    @Body(
      new ZodBody(
        z.object({
          defaultAttendanceVisibility: visibility.optional(),
          quietByTagCategory: z
            .partialRecord(
              z.enum(['culture_heritage', 'faith', 'language', 'identity', 'life_stage']),
              z.boolean(),
            )
            .optional(),
        }),
      ),
    )
    body: PrivacyBody,
  ): Promise<PrivacyDto> {
    return this.people.setPrivacy(user, body);
  }

  @Patch('events/:id/participation')
  @ApiOkResponse({ type: VisibilityBody })
  setVisibility(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(z.object({ attendanceVisibility: visibility }))) body: VisibilityBody,
  ): Promise<VisibilityBody> {
    return this.people.setAttendanceVisibility(user, id, body.attendanceVisibility);
  }

  // After the event -----------------------------------------------------------

  @Get('events/:id/people')
  @ApiOkResponse({ type: PeopleAtEventDto })
  peopleAtEvent(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PeopleAtEventDto> {
    return this.people.peopleAtEvent(user, id);
  }

  @Put('events/:id/feedback')
  @ApiOkResponse({ type: FlagDto })
  async feedback(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(
      new ZodBody(z.object({ wouldGoAgain: z.boolean(), note: text().trim().max(500).optional() })),
    )
    body: FeedbackBody,
  ): Promise<FlagDto> {
    return { value: (await this.people.feedback(user, id, body.wouldGoAgain, body.note)).saved };
  }
}
