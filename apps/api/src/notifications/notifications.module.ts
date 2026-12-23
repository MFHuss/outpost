import { Body, Controller, Get, HttpCode, Module, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { VENUE_HOST_NOTICES, type VenueHostNotice } from '../outbox/messages.js';
import { NotificationsService, type NotificationKind } from './notifications.service.js';

const KINDS = [
  'join_request',
  'request_approved',
  'request_declined',
  'event_cancelled',
  'event_changed',
  'reminder',
  'saved_you',
  'new_friend',
  'invited',
  'community_event',
  'community_request',
  'community_approved',
  'after_event',
  'warning',
  'payment_hold_failed',
  'payment_spot_released',
  'payment_happening',
  'payment_charged',
  'payment_not_charged',
  'payment_not_happening',
  'payment_host_shortfall',
  'host_happening',
  'host_not_happening',
  'payment_refunded',
  'payment_refund_returned',
  'waitlist_offer',
  'waitlist_offer_expired',
  'data_export_ready',
  'venue_booking',
  'recap_photos',
  'recap_removed',
] as const satisfies readonly NotificationKind[];

class NotificationPayloadDto {
  @ApiPropertyOptional() eventSlug?: string;
  @ApiPropertyOptional() eventTitle?: string;
  @ApiPropertyOptional() personUsername?: string;
  @ApiPropertyOptional() communitySlug?: string;
  @ApiPropertyOptional() communityName?: string;
  @ApiPropertyOptional({ format: 'date-time' }) startsAt?: string;
  @ApiPropertyOptional() personName?: string;
  @ApiPropertyOptional({ enum: ['24h', '2h'] }) when?: '24h' | '2h';
  /** venue_booking only: the venue's name as staff saved it. Plain text. */
  @ApiPropertyOptional({ description: 'venue_booking only. Plain text.' }) venueName?: string;
  /** venue_booking only: what happened to the request. */
  @ApiPropertyOptional({ enum: VENUE_HOST_NOTICES, description: 'venue_booking only.' })
  venueNotice?: VenueHostNotice;
  /** The event was removed by Outpost (ADR 0056); the row has no title or link. */
  @ApiPropertyOptional() eventRemoved?: boolean;
  /** recap_removed only: who took the photo down. Never names the person. */
  @ApiPropertyOptional({ enum: ['host', 'person_in_photo', 'moderator'] })
  reason?: string;
  /**
   * A payment notice sent while its payment is being checked: the apps say
   * "we're still checking whether your payment went through" instead of
   * anything about money.
   */
  @ApiPropertyOptional() paymentChecking?: boolean;
  /**
   * The answer to a payment check: a hold landed on the card with no spot
   * behind it and is being cancelled. The apps say so instead of "it didn't go
   * through".
   */
  @ApiPropertyOptional() paymentHoldCancelled?: boolean;
  /**
   * payment_spot_released only: the card didn't go through, and nothing was held or
   * charged. The apps say so.
   */
  @ApiPropertyOptional() paymentDeclined?: boolean;
  /** host_happening only: how many people were in when it was decided. */
  @ApiPropertyOptional({ description: 'host_happening only.' }) peopleIn?: number;
}

class NotificationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: KINDS }) kind!: NotificationKind;
  @ApiProperty({ type: NotificationPayloadDto }) payload!: NotificationPayloadDto;
  @ApiProperty() read!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class NotificationPageDto {
  @ApiProperty({ type: [NotificationDto] }) items!: NotificationDto[];
  @ApiPropertyOptional({ type: String, nullable: true }) nextBefore!: string | null;
}

class UnreadCountDto {
  @ApiProperty() count!: number;
}

class MarkReadDto {
  @ApiPropertyOptional({ type: [String], description: 'Omit to mark everything read.' })
  ids?: string[];
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('v1/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** Screen 8.2. */
  @Get()
  @ApiQuery({ name: 'before', required: false, type: String })
  @ApiOkResponse({ type: NotificationPageDto })
  list(
    @CurrentUser() user: User,
    // A bad cursor is a 400, not an Invalid Date in the query (WRK-16).
    @Query('before', new ZodBody(z.iso.datetime({ offset: true }).optional())) before?: string,
  ): Promise<NotificationPageDto> {
    return this.notifications.list(user.id, before);
  }

  @Get('unread-count')
  @ApiOkResponse({ type: UnreadCountDto })
  async unread(@CurrentUser() user: User): Promise<UnreadCountDto> {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @Post('read')
  @HttpCode(204)
  async markRead(
    @CurrentUser() user: User,
    @Body(new ZodBody(z.object({ ids: z.array(z.uuid()).max(100).optional() }))) body: MarkReadDto,
  ): Promise<void> {
    await this.notifications.markRead(user.id, body.ids);
  }
}

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
