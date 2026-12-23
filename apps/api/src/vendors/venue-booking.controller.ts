import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  vendorCreateSchema,
  vendorUpdateSchema,
  venueBookingAskSchema,
  venueLinkAnswerSchema,
  venueLinkFlagSchema,
  venueLinkViewSchema,
  singleLine,
  venueLinkWithdrawSchema,
  type VendorCreate,
  type VendorUpdate,
  type VenueBookingAsk,
  type VenueLinkAnswer,
  type VenueLinkFlag,
} from '@outpost/validation';
import { z } from 'zod';
import { CurrentUser, Public } from '../auth/decorators.js';
import { LimitPerMinute, LimitPerToken } from '../auth/throttle.js';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { Roles, RolesGuard } from '../moderation/roles.guard.js';
import {
  VendorAdminDto,
  VendorCreateDto,
  VendorPageDto,
  VendorUpdateDto,
  VenueBookingAskDto,
  VenueBookingDto,
  VenueBookingPreviewDto,
  VenueLinkAnswerDto,
  VenueLinkFlagDto,
  VenueLinkTokenDto,
  VenueLinkViewDto,
  VenueLinkWithdrawDto,
} from './dto.js';
import { VendorAdminService } from './vendor-admin.service.js';
import { VendorBookings } from './vendor-bookings.js';

/** Host side (ADR 0049): only the event's own host asks or withdraws. */
@ApiTags('venues')
@ApiBearerAuth()
@Controller('v1/events/:id/venue-booking')
export class VenueBookingController {
  constructor(private readonly bookings: VendorBookings) {}

  /** A POST so the note never sits in a URL. */
  @LimitPerMinute(30)
  @Post('preview')
  @HttpCode(200)
  @ApiOkResponse({ type: VenueBookingPreviewDto })
  preview(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(venueBookingAskSchema)) body: VenueBookingAskDto,
  ) {
    return this.bookings.preview(user, id, body as VenueBookingAsk);
  }

  @LimitPerMinute(10)
  @Post()
  @ApiCreatedResponse({ type: VenueBookingDto })
  ask(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(venueBookingAskSchema)) body: VenueBookingAskDto,
  ) {
    return this.bookings.ask(user, id, body as VenueBookingAsk);
  }

  @LimitPerMinute(10)
  @Delete()
  @HttpCode(204)
  @ApiNoContentResponse()
  async withdraw(@CurrentUser() user: User, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.bookings.hostWithdraw(user, id);
  }
}

/**
 * The venue's signed link. Public: the token is the credential. It comes in a
 * POST body from the web server, so it is never in an API access log.
 */
@ApiTags('venues')
@Public()
@Controller('v1/venue-links')
export class VenueLinksController {
  constructor(
    private readonly bookings: VendorBookings,
    private readonly securityEvents: SecurityEvents,
  ) {}

  private async refusedLogged<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HttpException) {
        const code = (error.getResponse() as { code?: string }).code;
        this.securityEvents.emit(SECURITY_EVENTS.vendorLinkRefused, { reason: code });
      }
      throw error;
    }
  }

  @LimitPerToken(10)
  @Post('view')
  @HttpCode(200)
  @ApiOkResponse({ type: VenueLinkViewDto })
  view(@Body(new ZodBody(venueLinkViewSchema)) body: VenueLinkTokenDto) {
    return this.refusedLogged(() => this.bookings.linkView(body.token));
  }

  @LimitPerToken(10)
  @Post('answer')
  @HttpCode(200)
  @ApiOkResponse({ type: VenueLinkViewDto })
  answer(@Body(new ZodBody(venueLinkAnswerSchema)) body: VenueLinkAnswerDto) {
    return this.refusedLogged(async () => {
      const { token, ...input } = body as VenueLinkAnswer;
      const r = await this.bookings.linkAnswer(token, input);
      if (r.changed) {
        this.securityEvents.emit(SECURITY_EVENTS.vendorBookingAnswered, {
          vendorId: r.vendorId,
          bookingId: r.bookingId,
          via: 'link',
        });
      }
      return this.bookings.linkView(token);
    });
  }

  @LimitPerToken(10)
  @Post('withdraw')
  @HttpCode(200)
  @ApiOkResponse({ type: VenueLinkViewDto })
  withdraw(@Body(new ZodBody(venueLinkWithdrawSchema)) body: VenueLinkWithdrawDto) {
    return this.refusedLogged(async () => {
      const r = await this.bookings.linkWithdraw(body.token, body.note);
      if (r.changed) {
        this.securityEvents.emit(SECURITY_EVENTS.vendorBookingAnswered, {
          vendorId: r.vendorId,
          bookingId: r.bookingId,
          via: 'link',
          change: 'withdrawn',
        });
      }
      return this.bookings.linkView(body.token);
    });
  }

  @LimitPerToken(10)
  @Post('flag')
  @HttpCode(200)
  @ApiOkResponse({ type: VenueLinkViewDto })
  flag(@Body(new ZodBody(venueLinkFlagSchema)) body: VenueLinkFlagDto) {
    return this.refusedLogged(async () => {
      const { token, kind } = body as VenueLinkFlag;
      const r = await this.bookings.linkFlag(token, kind);
      this.securityEvents.emit(SECURITY_EVENTS.vendorFlagged, {
        vendorId: r.vendorId,
        bookingId: r.bookingId,
        reason: kind,
      });
      return this.bookings.linkView(token);
    });
  }
}

const listQuery = z.object({
  q: z.string().overwrite(singleLine).max(120).optional(),
  cursor: z.uuid().optional(),
});

/** Staff: venue contacts, checked by a route staff found themselves. Staff never answer for a venue. */
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('admin')
@Controller('v1/admin/vendors')
export class VendorAdminController {
  constructor(
    private readonly admin: VendorAdminService,
    private readonly securityEvents: SecurityEvents,
  ) {}

  @Get()
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiOkResponse({ type: VendorPageDto })
  list(@Query() query: Record<string, string>) {
    const q = listQuery.parse(query);
    return this.admin.list(q.q, q.cursor);
  }

  @Post()
  @ApiCreatedResponse({ type: VendorAdminDto })
  async create(
    @CurrentUser() user: User,
    @Body(new ZodBody(vendorCreateSchema)) body: VendorCreateDto,
  ) {
    const v = await this.admin.create(user, body as VendorCreate);
    this.securityEvents.emit(SECURITY_EVENTS.vendorContactChanged, {
      userId: user.id,
      vendorId: v.id,
      change: 'set',
    });
    return v;
  }

  @Patch(':id')
  @ApiOkResponse({ type: VendorAdminDto })
  async update(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(vendorUpdateSchema)) body: VendorUpdateDto,
  ) {
    const r = await this.admin.update(user, id, body as VendorUpdate);
    if (r.contactChanged) {
      this.securityEvents.emit(SECURITY_EVENTS.vendorContactChanged, {
        userId: user.id,
        vendorId: id,
        change: 'changed',
      });
    }
    return r.vendor;
  }
}
