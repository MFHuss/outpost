// Classes for the OpenAPI document. Input validation uses the Zod schemas in
// @outpost/validation (ZodBody); keep the two in step.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PersonDto } from '../social/person.js';
import { TagDto } from '../taxonomy/taxonomy.js';
import { ManageVenueBookingDto } from '../vendors/dto.js';
import { EventPhotosDto } from '../recaps/recaps.dto.js';

const STATUSES = [
  'draft',
  'open',
  'confirmed',
  'not_happening',
  'cancelled_by_host',
  'completed',
  'paid_out',
] as const;
const VISIBILITIES = ['open', 'approval', 'invite_link'] as const;
const REVEALS = ['public', 'after_approval'] as const;
const PARTICIPATION = [
  'requested',
  'going',
  'waitlisted',
  'declined',
  'cancelled',
  'attended',
] as const;

export type EventStatusValue = (typeof STATUSES)[number];
export type ViewerParticipationStatus = (typeof PARTICIPATION)[number];

export const PAYMENT_STATES = [
  'committed',
  'hold_pending',
  'held',
  'hold_failed',
  'captured',
  'released',
  'refund_pending',
  'refunded',
  'partially_refunded',
  'capture_failed',
] as const;
export type PaymentStateValue = (typeof PAYMENT_STATES)[number];

export class PrivatePlaceInputDto {
  @ApiProperty({ maxLength: 200, example: "(the host's street address)" }) address!: string;
  @ApiProperty({ maxLength: 80, example: 'Elbow Park' }) areaName!: string;
  @ApiProperty({ example: 51.01 }) lat!: number;
  @ApiProperty({ example: -114.09 }) lng!: number;
}

export class EventInputDto {
  @ApiProperty({ maxLength: 80 }) title!: string;
  @ApiProperty({ maxLength: 2000 }) description!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 80,
    description:
      "The host's note, one line, for everyone who can see the event. No links. Empty or null clears it.",
  })
  hostNote?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 280,
    description:
      'For people arriving, returned only where the exact place is. No links. Empty or null clears it.',
  })
  arrivalNote?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 400,
    description:
      'How the day goes: up to 6 lines of up to 60 characters, one step per line, for everyone who can see the event. No links. Empty or null clears it.',
  })
  dayPlan?: string | null;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A public venue. Send this or privatePlace, not both.',
  })
  venueId?: string;
  @ApiPropertyOptional({
    type: PrivatePlaceInputDto,
    description:
      'A private address instead of a venue. The street address is stored encrypted and shown only to hosts and people who are going.',
  })
  privatePlace?: PrivatePlaceInputDto;
  @ApiProperty({ format: 'date-time', example: '2026-10-08T18:30:00-06:00' }) startsAt!: string;
  @ApiProperty({ minimum: 15, maximum: 1440 }) durationMinutes!: number;
  @ApiProperty({ minimum: 1 }) minSpots!: number;
  @ApiProperty({ minimum: 1, maximum: 500 }) maxSpots!: number;
  @ApiProperty({ enum: VISIBILITIES }) visibility!: (typeof VISIBILITIES)[number];
  @ApiProperty({ enum: REVEALS }) locationReveal!: (typeof REVEALS)[number];
  @ApiProperty({ type: [String], format: 'uuid' }) tagIds!: string[];
  @ApiProperty({ enum: ['none', 'weekly', 'biweekly'] }) repeat!: 'none' | 'weekly' | 'biweekly';
  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String }) communityId?:
    string | null;
  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String }) coverMediaId?:
    string | null;
  @ApiPropertyOptional() guestsCanInvite?: boolean;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 300,
    example: 'https://chat.whatsapp.com/Fk3Lq9ZpX2r8',
    description:
      'After-event group chat link (ADR 0047): https on a WhatsApp, Discord, Telegram or Signal invite host. Empty or null clears it.',
  })
  chatLink?: string | null;
}

export class EventUpdateDto {
  @ApiPropertyOptional({ maxLength: 80 }) title?: string;
  @ApiPropertyOptional({ maxLength: 2000 }) description?: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 80,
    description:
      "The host's note, one line, for everyone who can see the event. No links. Empty or null clears it.",
  })
  hostNote?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 280,
    description:
      'For people arriving, returned only where the exact place is. No links. Empty or null clears it. Left out of an edit that replaces a private place, or shows a hidden place to everyone, it is cleared.',
  })
  arrivalNote?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 400,
    description:
      'How the day goes: up to 6 lines of up to 60 characters, one step per line, for everyone who can see the event. No links. Empty or null clears it.',
  })
  dayPlan?: string | null;
  @ApiPropertyOptional({ format: 'uuid' }) venueId?: string;
  @ApiPropertyOptional({ type: PrivatePlaceInputDto }) privatePlace?: PrivatePlaceInputDto;
  @ApiPropertyOptional({ format: 'date-time' }) startsAt?: string;
  @ApiPropertyOptional() durationMinutes?: number;
  @ApiPropertyOptional() minSpots?: number;
  @ApiPropertyOptional() maxSpots?: number;
  @ApiPropertyOptional({ enum: VISIBILITIES }) visibility?: (typeof VISIBILITIES)[number];
  @ApiPropertyOptional({ enum: REVEALS }) locationReveal?: (typeof REVEALS)[number];
  @ApiPropertyOptional({ type: [String] }) tagIds?: string[];
  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String }) communityId?:
    string | null;
  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String }) coverMediaId?:
    string | null;
  @ApiPropertyOptional() guestsCanInvite?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 300 })
  chatLink?: string | null;
}

export class EventChatLinkDto {
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: 300,
    example: 'https://chat.whatsapp.com/Fk3Lq9ZpX2r8',
    description:
      'After-event group chat link (ADR 0047): https on a WhatsApp, Discord, Telegram or Signal invite host. Empty or null clears it.',
  })
  chatLink!: string | null;
}

export class CancelEventDto {
  @ApiPropertyOptional({ maxLength: 500 }) reason?: string;
  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Paid events, the host: the people refunded that the cancel sheet showed (cancel-impact). If cancelling now refunds other people or another amount, the cancel is refused with 409 `cancel_changed` and nothing happens. Send it with expectedRefundCents, or neither (older clients, not checked): one alone is 400 `cancel_expectation_incomplete`.',
  })
  expectedRefunded?: number;
  @ApiPropertyOptional({
    minimum: 0,
    description: 'Paid events, the host: the refund total the cancel sheet showed.',
  })
  expectedRefundCents?: number;
}

/** The 409 body when the host's cancel no longer matches what the sheet showed. */
export class CancelChangedDto {
  @ApiProperty({ enum: ['cancel_changed'] }) code!: 'cancel_changed';
  @ApiProperty({ description: 'People charged who would get everything back now.' })
  refunded!: number;
  @ApiProperty() refundCents!: number;
  @ApiProperty({ description: 'People with a hold or a commitment, released at no charge.' })
  released!: number;
}

/** The 409 body when giving up a paid spot no longer matches what the sheet showed. */
export class LeaveChangedDto {
  @ApiProperty({ enum: ['leave_changed'] }) code!: 'leave_changed';
  @ApiProperty({ description: 'What was charged (0 before go/no-go).' }) paidCents!: number;
  @ApiProperty({ description: 'Given back by the refund policy.' }) refundCents!: number;
  @ApiProperty({ description: 'Given back instead if the spot is refilled from the waitlist.' })
  ifRefilledCents!: number;
  @ApiProperty() waitsForRefill!: boolean;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  waitEndsAt!: Date | null;
}

export class JoinEventDto {
  @ApiPropertyOptional({ maxLength: 280 }) note?: string;
  @ApiPropertyOptional({ description: 'Invite-link token, for invite-link events.' })
  invite?: string;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Paid events: the saved card to use. Omitted: the default card.',
  })
  paymentMethodId?: string;
  @ApiPropertyOptional({
    description:
      'Paid events: whether the screen showed "Join the waitlist". If that is no longer true, the join is refused with 409 `join_changed` and nothing is charged. Send it with expectedAmountCents, or neither (older clients): one alone is 400 `join_expectation_incomplete`.',
  })
  expectWaitlist?: boolean;
  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Paid events: the amount the screen showed. If joining would now charge another amount, the join is refused with 409 `join_changed` and nothing is charged. Send it with expectWaitlist, or neither: one alone is 400 `join_expectation_incomplete`.',
  })
  expectedAmountCents?: number;
}

/** The 409 body when a paid join no longer matches what the screen showed. */
export class JoinChangedDto {
  @ApiProperty({ enum: ['join_changed'] }) code!: 'join_changed';
  @ApiProperty({ description: 'Joining now would put the person on the waitlist.' })
  waitlist!: boolean;
  @ApiProperty({ description: 'What joining charges now (the same as joinPriceCents).' })
  amountCents!: number;
}

export { PersonDto };

export class CommunityRefDto {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
}

export class LatLngDto {
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
}

export class SpotsDto {
  @ApiProperty({ description: 'Spots people hold (committed).' }) taken!: number;
  @ApiProperty() min!: number;
  @ApiProperty() max!: number;
  @ApiProperty({
    description:
      'Spots this viewer could take now: max minus taken minus offers held for other people. 0 means joining puts them on the waitlist (paid) or the event is full (free). The same rule the join uses.',
  })
  open!: number;
}

/** Paid events only (M3). One all-in price; the fee is never added later (payments.md). */
export class PriceDto {
  @ApiProperty({ description: 'What a person pays, fee included, in cents.' }) allInCents!: number;
  @ApiProperty({ description: "The host's part, in cents." }) priceCents!: number;
  @ApiProperty({ description: "Outpost's fee, in cents. Never refunded." })
  serviceFeeCents!: number;
  @ApiProperty({ enum: ['none', 'half', 'full_until_48h'] })
  refundPolicy!: 'none' | 'half' | 'full_until_48h';
  @ApiProperty({ example: 'CAD' }) currency!: string;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When it is decided whether the event happens; nobody is charged before.',
  })
  goNoGoAt!: string | null;
}

export class EventPlaceDto {
  @ApiProperty() name!: string;
  @ApiProperty() address!: string;
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
}

export class ViewerDto {
  @ApiProperty({ enum: ['host', 'participant', 'none'] }) role!: 'host' | 'participant' | 'none';
  @ApiPropertyOptional({ enum: PARTICIPATION, nullable: true, type: String })
  participationStatus!: ViewerParticipationStatus | null;
  @ApiProperty({
    description:
      'The event has ended and the viewer was there: attended a free event, or held a spot on a paid one whose payment was captured (OQ-21). Opens the after-event panel. Always false for hosts, who go by role.',
  })
  wasThere!: boolean;
  @ApiProperty({
    description:
      "The viewer is the event's own host, not a co-host: the person paid for a paid event, and the only one who sees its money (cancel impact, payouts, payment states).",
  })
  primaryHost!: boolean;
  @ApiProperty({
    enum: PAYMENT_STATES,
    nullable: true,
    type: String,
    description:
      "Paid events: the viewer's own payment state on their spot, for their plans and cards. Null for hosts, free events and people with no spot.",
  })
  paymentState!: PaymentStateValue | null;
  @ApiPropertyOptional({
    description:
      'True while a payment of the viewer\'s that ended without an answer is being checked again: say so instead of "not charged". Left out otherwise.',
  })
  paymentChecking?: boolean;
}

export class EventSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({
    format: 'date-time',
    example: '2026-12-03T18:30:00-06:00',
    description:
      "startsAt as the event's own wall clock, with its UTC offset. Show this one: it stays right on devices with old time zone data.",
  })
  startsAtLocal!: string;
  @ApiProperty({
    format: 'date-time',
    example: '2026-12-03T20:00:00-06:00',
    description: 'endsAt, the same way.',
  })
  endsAtLocal!: string;
  @ApiProperty() timezone!: string;
  @ApiProperty({ enum: STATUSES }) status!: EventStatusValue;
  @ApiProperty({ enum: VISIBILITIES }) visibility!: (typeof VISIBILITIES)[number];
  @ApiProperty({
    description:
      'The venue name, or null while the location is hidden. For a private place it is "Near <neighbourhood>" for everyone.',
    type: String,
    nullable: true,
  })
  placeName!: string | null;
  @ApiProperty({
    description:
      'Held at a private address. The map point is then rounded to about 1 km, for every viewer.',
  })
  placePrivate!: boolean;
  @ApiProperty() cityName!: string;
  @ApiProperty({ type: SpotsDto }) spots!: SpotsDto;
  @ApiProperty({ type: PriceDto, nullable: true, description: 'Null for a free event.' })
  price!: PriceDto | null;
  @ApiProperty({ type: [TagDto] }) tags!: TagDto[];
  @ApiProperty({ type: PersonDto }) host!: PersonDto;
  @ApiProperty({ type: CommunityRefDto, nullable: true }) community!: CommunityRefDto | null;
  @ApiProperty({ type: String, nullable: true }) coverUrl!: string | null;
  @ApiProperty({
    type: LatLngDto,
    nullable: true,
    description: 'For the map; null while the place is hidden.',
  })
  location!: LatLngDto | null;
  @ApiProperty({
    type: [PersonDto],
    description: 'Friends of the viewer who are going and let friends see it.',
  })
  friendsGoing!: PersonDto[];
  @ApiProperty({ description: 'Part of a recurring series.' }) recurring!: boolean;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      "The host's note: one line in their own words, as public as the title (ADR 0062). Null when there is none. Added in December 2026: older apps ignore it.",
  })
  hostNote?: string | null;
  @ApiProperty({ type: ViewerDto }) viewer!: ViewerDto;
}

export class GoingDto {
  @ApiProperty({ description: 'Everyone going, including people who go quietly.' }) count!: number;
  @ApiProperty({
    type: [PersonDto],
    description:
      'People this viewer may see: public attendance, friends who share with friends, never quiet.',
  })
  named!: PersonDto[];
  @ApiProperty({
    description:
      'How many people the list leaves out because it stops at 30 (count minus the named people, ' +
      'quiet or not), or 0 when the list is not cut short. Show "N more" for these; only when this ' +
      'is 0 are the people missing from the list the ones going quietly. Added in December 2026: ' +
      'older apps ignore it.',
  })
  more!: number;
}

export class EventDetailDto extends EventSummaryDto {
  @ApiProperty() description!: string;
  @ApiPropertyOptional({
    type: [String],
    description:
      'How the day goes, one step per item, up to 6; empty when the host wrote none (ADR 0062). Added in December 2026: older apps ignore it.',
  })
  dayPlan?: string[];
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      "The host's note for people arriving (ADR 0062). It may describe a private place, so it is returned only where `place` is: to everyone for a venue shown publicly, otherwise to hosts and people who are going. Staff also get it on a reported or removed event. Null for everyone else, and when there is none; the two look the same.",
  })
  arrivalNote?: string | null;
  @ApiProperty({
    type: EventPlaceDto,
    nullable: true,
    description:
      'The exact place. For a private place only hosts and people who are going get it (the address is the street address; lat and lng stay the rounded area point).',
  })
  place!: EventPlaceDto | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Host only: the neighbourhood saved with a private place, for the edit form.',
  })
  privateAreaName!: string | null;
  @ApiProperty({ enum: REVEALS }) locationReveal!: (typeof REVEALS)[number];
  @ApiProperty({ type: GoingDto }) going!: GoingDto;
  @ApiPropertyOptional({ type: String, nullable: true }) cancelReason!: string | null;
  @ApiProperty({ description: 'Host and co-hosts only.', type: String, nullable: true })
  inviteLinkToken!: string | null;
  @ApiProperty({ description: 'Host only: requests waiting for a decision.' })
  pendingRequests!: number;
  @ApiProperty({
    description: 'Host only, for the edit form.',
    type: String,
    nullable: true,
    format: 'uuid',
  })
  venueId!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Host only.' })
  communityId!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Host only.' })
  coverMediaId!: string | null;
  @ApiProperty() guestsCanInvite!: boolean;
  @ApiProperty({
    description:
      'True when this viewer may read an invite-only event (to see what happened to ' +
      'their payment) but may not join it again without the invite link or an invite. ' +
      'Clients hide the join controls then.',
  })
  joinNeedsInvite!: boolean;
  @ApiProperty({
    enum: ['friends', 'quiet', 'public'],
    nullable: true,
    description: "The viewer's own attendance visibility for this event, if they're on the list.",
  })
  attendanceVisibility!: 'friends' | 'quiet' | 'public' | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'uuid' }) seriesId!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The after-event group chat link (ADR 0047). Null unless the viewer is a host, or attended and the event has ended.',
  })
  chatLink!: string | null;
  @ApiProperty({
    type: PersonDto,
    nullable: true,
    description:
      'Hosts and co-hosts only: who set the chat link (the person who saved the current link; re-saving the same link keeps them). Null for everyone else, when there is no link, or when the setter is not recorded.',
  })
  chatLinkSetBy!: PersonDto | null;
  @ApiProperty({ enum: ['none', 'weekly', 'biweekly'] }) repeat!: 'none' | 'weekly' | 'biweekly';
  @ApiProperty({
    description:
      'The venue confirmed a booking for this event (ADR 0049). False unless the viewer can see the place.',
  })
  venueConfirmed!: boolean;
  @ApiProperty({
    type: EventPhotosDto,
    description:
      'Recap photos for this viewer (ADR 0050): the gallery, adding, and the host switch.',
  })
  photos!: EventPhotosDto;
}

export class EventPageDto {
  @ApiProperty({ type: [EventSummaryDto] }) items!: EventSummaryDto[];
  @ApiPropertyOptional({ type: String, nullable: true }) nextCursor!: string | null;
}

export class JoinRequestDto {
  @ApiProperty({ format: 'uuid' }) participationId!: string;
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiPropertyOptional({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
}

export class AttendeeDto {
  @ApiProperty({ format: 'uuid' }) participationId!: string;
  @ApiProperty({ type: PersonDto }) person!: PersonDto;
  @ApiProperty({ format: 'date-time' }) joinedAt!: string;
  @ApiPropertyOptional({
    type: PersonDto,
    nullable: true,
    description: 'Who invited them (social-model.md).',
  })
  invitedBy!: PersonDto | null;
  @ApiProperty({
    enum: PAYMENT_STATES,
    nullable: true,
    type: String,
    description:
      "Paid events, the event's own host only (viewer.primaryHost): where this person's payment stands. No card details and no decline reason. Null for co-hosts and on free events.",
  })
  paymentState!: PaymentStateValue | null;
  @ApiPropertyOptional({
    description:
      'The event\'s own host only: true while a payment of this person\'s that ended without an answer is being checked again, so nobody knows yet whether they were charged. Say so instead of "not charged". Left out otherwise.',
  })
  paymentChecking?: boolean;
}

export class ManageEventDto {
  @ApiProperty({ type: EventDetailDto }) event!: EventDetailDto;
  @ApiProperty({ type: [JoinRequestDto] }) requests!: JoinRequestDto[];
  @ApiProperty({
    type: [AttendeeDto],
    description:
      'After a paid event ends, for its own host, attendees holds only the people who paid (captured). Everyone who held a spot at the end is in exactly one of attendees, unpaid, pending and refunded.',
  })
  attendees!: AttendeeDto[];
  @ApiProperty({
    type: [AttendeeDto],
    description:
      "Didn't pay: after a paid event ends, the people who held a spot and whose payment is known not to have gone through (capture_failed, hold_failed, released, committed), except while it is still being checked (paymentChecking), when they are in pending. The event's own host only; empty for co-hosts, before the end and on free events.",
  })
  unpaid!: AttendeeDto[];
  @ApiProperty({
    type: [AttendeeDto],
    description:
      'After a paid event ends, the people whose payment is still open (held, hold_pending) and can still be charged, or is still being checked (paymentChecking). Never counted as unpaid. Same audience as unpaid.',
  })
  pending!: AttendeeDto[];
  @ApiProperty({
    type: [AttendeeDto],
    description:
      'After a paid event ends, the people who paid and were then refunded in full or in part, or whose refund is on its way (refunded, partially_refunded, refund_pending). Same audience as unpaid.',
  })
  refunded!: AttendeeDto[];
  @ApiProperty({
    description: 'Fields that can no longer change because people have joined.',
    type: [String],
  })
  lockedFields!: string[];
  @ApiPropertyOptional({
    type: ManageVenueBookingDto,
    nullable: true,
    description: 'Asking the venue (ADR 0049). Null for private places and drafts.',
  })
  venueBooking!: ManageVenueBookingDto | null;
}

export class PaymentActionDto {
  @ApiProperty({ format: 'uuid' }) paymentId!: string;
  @ApiProperty({ description: 'For Stripe.js to finish 3-D Secure in the browser.' })
  clientSecret!: string;
}

export class ParticipationResultDto {
  @ApiProperty({ enum: PARTICIPATION }) status!: ViewerParticipationStatus;
  @ApiPropertyOptional({ enum: PAYMENT_STATES, description: 'Paid events only.' })
  paymentState?: (typeof PAYMENT_STATES)[number];
  @ApiPropertyOptional({
    type: PaymentActionDto,
    description: 'The card needs 3-D Secure; finish it, then refresh the payment.',
  })
  action?: PaymentActionDto;
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description:
      'Paid events, `waitlisted` only: a spot was offered to this person in the same request, and is theirs to take until then (screen 4.8). Nothing was charged.',
  })
  offerExpiresAt?: Date;
}

export class SeriesDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['weekly', 'biweekly'] }) repeat!: 'weekly' | 'biweekly';
  @ApiProperty() paused!: boolean;
  @ApiProperty({ type: [EventSummaryDto] }) upcoming!: EventSummaryDto[];
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'After a series edit only: dates that kept their start time because the new time would start them too soon (in under 15 minutes, or already past). Every other change was applied to them.',
  })
  startTimeKept?: string[];
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'After a series edit only: dates that did not take the new arrival note, because the series hides its place and that date shows it to everyone. Every other change was applied to them. Added in December 2026: older apps ignore it.',
  })
  arrivalNoteKept?: string[];
}

export class SeriesUpdateDto {
  @ApiPropertyOptional({ maxLength: 80 }) title?: string;
  @ApiPropertyOptional({ maxLength: 2000 }) description?: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 80,
    description:
      "The host's note, one line, for everyone who can see the event. No links. Empty or null clears it.",
  })
  hostNote?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 280,
    description:
      'For people arriving, returned only where the exact place is. No links. Empty or null clears it.',
  })
  arrivalNote?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 400,
    description:
      'How the day goes: up to 6 lines of up to 60 characters, one step per line, for everyone who can see the event. No links. Empty or null clears it.',
  })
  dayPlan?: string | null;
  @ApiPropertyOptional({ format: 'uuid' }) venueId?: string;
  @ApiPropertyOptional({
    example: '18:30',
    description: '24-hour local time for every upcoming date.',
  })
  startTime?: string;
  @ApiPropertyOptional() durationMinutes?: number;
  @ApiPropertyOptional() minSpots?: number;
  @ApiPropertyOptional() maxSpots?: number;
  @ApiPropertyOptional({ type: [String] }) tagIds?: string[];
}
