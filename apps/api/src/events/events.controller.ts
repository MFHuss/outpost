import { LimitPerHour, LimitPerMinute } from '../auth/throttle.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  cancelEventSchema,
  eventChatLinkSchema,
  eventInputSchema,
  eventUpdateSchema,
  exploreQuerySchema,
  joinEventSchema,
  leaveEventSchema,
  seriesUpdateSchema,
  type SeriesUpdate,
  type EventInput,
  type EventUpdate,
  type ExploreQuery,
  type JoinEventInput,
  type LeaveEventInput,
} from '@outpost/validation';
import { z } from 'zod';
import { CurrentUser, OptionalAuth, ProfileRequired, ViewerUser } from '../auth/decorators.js';
import { buildIcs } from '../common/ics.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { ENV, type Env } from '../config/env.js';
import type { User } from '../generated/prisma/client.js';
import { Inject } from '@nestjs/common';
import {
  CancelChangedDto,
  CancelEventDto,
  EventChatLinkDto,
  EventDetailDto,
  EventInputDto,
  EventPageDto,
  EventSummaryDto,
  EventUpdateDto,
  JoinChangedDto,
  JoinEventDto,
  LeaveChangedDto,
  ManageEventDto,
  ParticipationResultDto,
  SeriesDto,
  SeriesUpdateDto,
} from './dto.js';
import { EventsService } from './events.service.js';
import { ParticipationService } from './participation.service.js';

const id = new ParseUUIDPipe();

@ApiTags('events')
@Controller('v1')
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly participation: ParticipationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // Discovery -----------------------------------------------------------------

  @Get('explore')
  @OptionalAuth()
  @ApiOkResponse({ type: EventPageDto })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiQuery({ name: 'tag', required: false, type: String })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'lat', required: false, type: Number })
  @ApiQuery({ name: 'lng', required: false, type: Number })
  @ApiQuery({ name: 'radiusKm', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  explore(
    @Query(new ZodBody(exploreQuerySchema)) query: ExploreQuery,
    @ViewerUser() user?: User,
  ): Promise<EventPageDto> {
    return this.events.explore(query, user);
  }

  /** Screens 4.1 and 11.2. Works signed out; says more when you're signed in. */
  @Get('events/by-slug/:slug')
  @OptionalAuth()
  @ApiOkResponse({ type: EventDetailDto })
  @ApiQuery({ name: 'invite', required: false, type: String })
  bySlug(
    @Param('slug') slug: string,
    @Query('invite') invite?: string,
    @ViewerUser() user?: User,
  ): Promise<EventDetailDto> {
    return this.events.detailBySlug(slug, user, invite);
  }

  /** "Add to calendar". The place is included only for people allowed to see it. */
  @Get('events/by-slug/:slug/calendar.ics')
  @OptionalAuth()
  @ApiProduces('text/calendar')
  @Header('content-type', 'text/calendar; charset=utf-8')
  @ApiQuery({ name: 'invite', required: false, type: String })
  async calendar(
    @Param('slug') slug: string,
    @Query('invite') invite?: string,
    @ViewerUser() user?: User,
  ): Promise<string> {
    const e = await this.events.detailBySlug(slug, user, invite);
    return buildIcs({
      uid: `${e.id}@outpost`,
      title: e.title,
      startsAt: new Date(e.startsAt),
      endsAt: new Date(e.endsAt),
      location: e.place
        ? e.placePrivate
          ? e.place.address
          : `${e.place.name}, ${e.place.address}`
        : e.cityName,
      url: new URL(`/e/${e.slug}`, this.env.APP_URL).toString(),
      cancelled: e.status === 'cancelled_by_host',
      sequence: await this.events.calendarSequence(e.id),
    });
  }

  @Get('me/plans')
  @ApiBearerAuth()
  @ApiQuery({ name: 'tab', enum: ['going', 'hosting', 'past'] })
  @ApiOkResponse({ type: [EventSummaryDto] })
  plans(
    @CurrentUser() user: User,
    @Query('tab', new ZodBody(z.enum(['going', 'hosting', 'past']).default('going')))
    tab: 'going' | 'hosting' | 'past',
  ): Promise<EventSummaryDto[]> {
    return this.events.plans(user, tab);
  }

  // Hosting -------------------------------------------------------------------

  @LimitPerHour(30)
  @Post('events')
  @ProfileRequired()
  @ApiBearerAuth()
  @ApiOkResponse({ type: EventDetailDto })
  create(
    @CurrentUser() user: User,
    @Body(new ZodBody(eventInputSchema)) body: EventInputDto,
  ): Promise<EventDetailDto> {
    return this.events.create(user, body as EventInput);
  }

  @Patch('events/:id')
  @ApiBearerAuth()
  @ApiOkResponse({ type: EventDetailDto })
  update(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Body(new ZodBody(eventUpdateSchema)) body: EventUpdateDto,
  ): Promise<EventDetailDto> {
    return this.events.update(user, eventId, body as EventUpdate);
  }

  @Post('events/:id/publish')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: EventDetailDto })
  publish(@CurrentUser() user: User, @Param('id', id) eventId: string): Promise<EventDetailDto> {
    return this.events.publish(user, eventId);
  }

  @Post('events/:id/cancel')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: EventDetailDto })
  @ApiConflictResponse({
    type: CancelChangedDto,
    description:
      'Paid events: cancelling now would refund other people or another amount than expectedRefunded / expectedRefundCents. Nothing changed; show these figures and ask again. Other 409 codes use the usual error body.',
  })
  cancel(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Body(new ZodBody(cancelEventSchema)) body: CancelEventDto,
  ): Promise<EventDetailDto> {
    return this.events.cancel(user, eventId, body.reason, body);
  }

  @Post('events/:id/invite-link')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: EventDetailDto })
  rotateInvite(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
  ): Promise<EventDetailDto> {
    return this.events.rotateInviteLink(user, eventId);
  }

  /** ADR 0047: the after-event group chat link. Hosts and co-hosts, before or after the event. */
  @Put('events/:id/chat-link')
  @ApiBearerAuth()
  @ApiOkResponse({ type: EventDetailDto })
  setChatLink(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Body(new ZodBody(eventChatLinkSchema)) body: EventChatLinkDto,
  ): Promise<EventDetailDto> {
    return this.events.setChatLink(user, eventId, body.chatLink ?? null);
  }

  @Get('events/:id/manage')
  @ApiBearerAuth()
  @ApiOkResponse({ type: ManageEventDto })
  manage(@CurrentUser() user: User, @Param('id', id) eventId: string): Promise<ManageEventDto> {
    return this.events.manage(user, eventId);
  }

  @Post('events/:id/requests/:participationId/approve')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: ParticipationResultDto })
  approve(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Param('participationId', id) participationId: string,
  ): Promise<ParticipationResultDto> {
    return this.participation.decide(user, eventId, participationId, true);
  }

  @Post('events/:id/requests/:participationId/decline')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: ParticipationResultDto })
  decline(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Param('participationId', id) participationId: string,
  ): Promise<ParticipationResultDto> {
    return this.participation.decide(user, eventId, participationId, false);
  }

  // Joining -------------------------------------------------------------------

  @LimitPerMinute(30)
  @Post('events/:id/participation')
  @ProfileRequired()
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: ParticipationResultDto })
  @ApiConflictResponse({
    type: JoinChangedDto,
    description:
      'Paid events: joining no longer matches expectWaitlist / expectedAmountCents. Nothing was charged; show what is true now and ask again. Other 409 codes use the usual error body.',
  })
  join(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Body(new ZodBody(joinEventSchema)) body: JoinEventDto,
  ): Promise<ParticipationResultDto> {
    return this.participation.join(user, eventId, body as JoinEventInput);
  }

  @LimitPerMinute(30)
  @Delete('events/:id/participation')
  @ApiBearerAuth()
  @ApiOkResponse({ type: ParticipationResultDto })
  @ApiQuery({
    name: 'expectedPaidCents',
    required: false,
    type: Number,
    description:
      'Paid events: what the leave sheet (cancel-preview) said was paid. Send the three expected* fields together, or none (older clients, not checked); some alone is 400 `leave_expectation_incomplete`.',
  })
  @ApiQuery({
    name: 'expectedRefundCents',
    required: false,
    type: Number,
    description: 'Paid events: the refund the leave sheet showed.',
  })
  @ApiQuery({
    name: 'expectedIfRefilledCents',
    required: false,
    type: Number,
    description: 'Paid events: the refund if the spot is refilled, as the leave sheet showed.',
  })
  @ApiConflictResponse({
    type: LeaveChangedDto,
    description:
      'Paid events: leaving now would charge or give back something other than the expected* figures. Nothing changed; show these figures and ask again. Other 409 codes (payment_in_progress) use the usual error body.',
  })
  leave(
    @CurrentUser() user: User,
    @Param('id', id) eventId: string,
    @Query(new ZodBody(leaveEventSchema)) query: LeaveEventInput,
  ): Promise<ParticipationResultDto> {
    return this.participation.leave(user, eventId, query);
  }

  // Series --------------------------------------------------------------------

  @Get('series/:id')
  @ApiBearerAuth()
  @ApiOkResponse({ type: SeriesDto })
  series(@CurrentUser() user: User, @Param('id', id) seriesId: string): Promise<SeriesDto> {
    return this.events.series(user, seriesId);
  }

  @Patch('series/:id')
  @ApiBearerAuth()
  @ApiOkResponse({ type: SeriesDto })
  updateSeries(
    @CurrentUser() user: User,
    @Param('id', id) seriesId: string,
    @Body(new ZodBody(seriesUpdateSchema)) body: SeriesUpdateDto,
  ): Promise<SeriesDto> {
    return this.events.updateSeries(user, seriesId, body as SeriesUpdate);
  }

  @Post('series/:id/pause')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: SeriesDto })
  pause(@CurrentUser() user: User, @Param('id', id) seriesId: string): Promise<SeriesDto> {
    return this.events.setSeriesPaused(user, seriesId, true);
  }

  @Post('series/:id/resume')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: SeriesDto })
  resume(@CurrentUser() user: User, @Param('id', id) seriesId: string): Promise<SeriesDto> {
    return this.events.setSeriesPaused(user, seriesId, false);
  }
}
