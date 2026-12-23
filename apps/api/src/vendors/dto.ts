import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const BOOKING_STATUSES = [
  'requested',
  'held',
  'confirmed',
  'declined',
  'expired',
  'cancelled',
  'cancelled_by_venue',
] as const;
const DECLINE_REASONS = ['fully_booked', 'too_big', 'closed', 'other'] as const;
const LINK_STATES = [
  'open',
  'accepted',
  'declined',
  'withdrawable',
  'withdrawn',
  'changed',
  'expired',
  'closed',
  'moved',
] as const;
const LINK_ENDINGS = [
  'said_no',
  'flagged',
  'emails_stopped',
  'withdrew',
  'no_answer',
  'called_off',
] as const;
const CHECK_METHODS = ['phone_callback', 'in_person', 'published_email'] as const;

export class VenueBookingDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: BOOKING_STATUSES }) status!: (typeof BOOKING_STATUSES)[number];
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why it ended: host_withdrew, host_cancelled, removed_by_staff, host_suspended, account_deleted, not_happening, place_changed, changed_too_late, no_answer, not_sent, wrong_contact, vendor_suspended, not_asked, date_moved.',
  })
  endedReason!: string | null;
  @ApiProperty() venueName!: string;
  @ApiProperty({ format: 'date-time' }) askedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) sentAt!: string | null;
  @ApiProperty({ description: 'Sending failed and has not worked yet; the worker keeps trying.' })
  sendFailed!: boolean;
  @ApiProperty({ format: 'date-time' }) respondBy!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) answeredAt!: string | null;
  @ApiProperty({ enum: DECLINE_REASONS, nullable: true })
  declineReason!: (typeof DECLINE_REASONS)[number] | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Plain text. Never render links in it.',
  })
  venueNote!: string | null;
  @ApiProperty({ description: 'Hosts included.' }) partyMin!: number;
  @ApiProperty({ description: 'Hosts included.' }) partyMax!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty() revision!: number;
  @ApiProperty({ description: 'False when the venue has opted out or has no usable address.' })
  venueCanBeEmailed!: boolean;
}

export class ManageVenueBookingDto {
  @ApiProperty() canAsk!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'venue_requests_off, only_host_asks_venue, event_not_open, event_started, venue_already_asked, venue_not_available or too_late_to_ask.',
  })
  cannotAskReason!: string | null;
  @ApiProperty({ type: VenueBookingDto, nullable: true }) latest!: VenueBookingDto | null;
}

export class VenueBookingAskDto {
  @ApiPropertyOptional({ maxLength: 280, description: 'One line, no links.' }) note?: string;
  @ApiProperty({ default: false }) shareEmail!: boolean;
}

export class VenueBookingPreviewDto {
  @ApiProperty() subject!: string;
  @ApiProperty({ type: [String] }) lines!: string[];
  @ApiProperty({ format: 'date-time' }) respondBy!: string;
  @ApiProperty() venueName!: string;
  @ApiProperty({ type: [String], description: 'goes_ahead_without_venue for a paid event.' })
  warnings!: string[];
}

export class VenueLinkRequestDto {
  @ApiProperty({ description: 'Empty when staff removed the event: show "An event".' })
  title!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty() timezone!: string;
  @ApiProperty() partyMin!: number;
  @ApiProperty() partyMax!: number;
  @ApiProperty({ description: 'People in so far, hosts included. Never final.' })
  peopleSoFar!: number;
  @ApiProperty() hostName!: string;
  @ApiProperty({ type: String, nullable: true }) hostNote!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Only when the host shared it.' })
  hostEmail!: string | null;
  @ApiProperty() paid!: boolean;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When a paid event decides whether it goes ahead. Null when there is no such time.',
  })
  goNoGoAt!: string | null;
  @ApiProperty({ format: 'date-time' }) respondBy!: string;
}

export class VenueLinkViewDto {
  @ApiProperty({ enum: LINK_STATES }) state!: (typeof LINK_STATES)[number];
  @ApiProperty() venueName!: string;
  @ApiProperty({
    type: VenueLinkRequestDto,
    nullable: true,
    description: 'Only for open, accepted and withdrawable.',
  })
  request!: VenueLinkRequestDto | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) answeredAt!: string | null;
  @ApiProperty() canWithdraw!: boolean;
  @ApiProperty({
    enum: LINK_ENDINGS,
    nullable: true,
    description:
      "How the request ended, as the venue may know it. said_no: the venue said no. flagged: the venue said this request is not OK, or that it is not this venue. emails_stopped: the address asked for no more email, which closed the request. withdrew: the venue said it can't host after all. no_answer: the time to answer passed. called_off: it ended on Outpost's side (never says how). Null while it is still going, or for an older link.",
  })
  ended!: (typeof LINK_ENDINGS)[number] | null;
}

export class VenueLinkTokenDto {
  @ApiProperty({ pattern: '^[A-Za-z0-9_-]{43}$' }) token!: string;
}

export class VenueLinkAnswerDto extends VenueLinkTokenDto {
  @ApiProperty({ enum: ['yes', 'no'] }) answer!: 'yes' | 'no';
  @ApiPropertyOptional({ enum: DECLINE_REASONS }) reason?: (typeof DECLINE_REASONS)[number];
  @ApiPropertyOptional({ maxLength: 280 }) note?: string;
}

export class VenueLinkWithdrawDto extends VenueLinkTokenDto {
  @ApiPropertyOptional({ maxLength: 280 }) note?: string;
}

export class VenueLinkFlagDto extends VenueLinkTokenDto {
  @ApiProperty({ enum: ['not_us', 'bad_request', 'stop_emails'] })
  kind!: 'not_us' | 'bad_request' | 'stop_emails';
}

export class VendorVenueDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class VendorAdminDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['active', 'paused', 'suspended'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) contactEmail!: string | null;
  @ApiProperty({ enum: CHECK_METHODS }) checkMethod!: string;
  @ApiProperty() checkNote!: string;
  @ApiProperty({ format: 'date-time' }) checkedAt!: string;
  @ApiProperty({ type: [VendorVenueDto] }) venues!: VendorVenueDto[];
  @ApiProperty() flags!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastSendFailureAt!: string | null;
  @ApiProperty() optedOut!: boolean;
}

export class VendorPageDto {
  @ApiProperty({ type: [VendorAdminDto] }) items!: VendorAdminDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class VendorCreateDto {
  @ApiProperty({ maxLength: 120 }) name!: string;
  @ApiProperty({ type: [String] }) venueIds!: string[];
  @ApiProperty({ description: 'Checked by a route staff found themselves, never one a host gave.' })
  contactEmail!: string;
  @ApiProperty({ enum: CHECK_METHODS }) checkMethod!: (typeof CHECK_METHODS)[number];
  @ApiProperty({ maxLength: 500 }) checkNote!: string;
}

export class VendorUpdateDto {
  @ApiPropertyOptional({ maxLength: 120 }) name?: string;
  @ApiPropertyOptional({ type: [String] }) venueIds?: string[];
  @ApiPropertyOptional({ type: String, nullable: true }) contactEmail?: string | null;
  @ApiPropertyOptional({ enum: CHECK_METHODS }) checkMethod?: (typeof CHECK_METHODS)[number];
  @ApiPropertyOptional({ maxLength: 500 }) checkNote?: string;
  @ApiPropertyOptional({ enum: ['active', 'paused', 'suspended'] })
  status?: 'active' | 'paused' | 'suspended';
}
