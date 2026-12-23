import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { lockEvents } from '../events/event-locks.js';
import type { User, Vendor, VendorBooking } from '../generated/prisma/client.js';
import { emailHash } from '../identity/email-hash.js';
import type { VenueHostNotice } from '../outbox/messages.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { JOB_EARLY_MS } from '../payments/payment-jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import {
  ACTIVE_STATUSES,
  answerBy,
  answerOutcome,
  changeEffect,
  cohostEndedReason,
  COUNT_BEFORE_START_MS,
  goNoGoFor,
  isActive,
  isPaidAndOpen,
  isPast,
  LIMITS,
  movedToAnotherDate,
  hostEndedReason,
  linkEnding,
  linkState,
  partySize,
  reaskPlan,
  STATES_WITH_DETAILS,
  withdrawOutcome,
  type Answer,
  type BookingStatus,
  type EndedReason,
  type EventEnding,
  type LinkEnding,
  type LinkState,
} from './booking-rules.js';
import type { VenueNotice } from './connectors/types.js';
import { requestText, shownTitle, titleHash } from './request-text.js';
import { RENAME_DELAY_MS, VendorJobs } from './vendor-jobs.js';
import { VendorLinks } from './vendor-links.js';

const DAY = 24 * 3600_000;

type DeclineReason = 'fully_booked' | 'too_big' | 'closed' | 'other';

export type BookingChange =
  | {
      kind: 'answer';
      answer: Answer;
      reason?: DeclineReason;
      note?: string;
      via: 'link';
      /** A no that came from "Something wrong?", not from the no button. */
      flag?: 'bad_request' | 'stop_emails';
    }
  | { kind: 'venue_withdraw'; note?: string }
  | { kind: 'go' }
  | {
      kind: 'end';
      reason: EndedReason;
      tellVenue: boolean;
      hostNotice?: VenueHostNotice;
      /**
       * Ends a booking whose agreed start has passed while its event has not
       * started: the host moved a running event a little later the same evening.
       */
      evenIfPast?: boolean;
    }
  | { kind: 'expire' };

/** How a decline made by a flag is stored (see linkEnding). */
const FLAG_ENDINGS = {
  bad_request: 'venue_flagged',
  stop_emails: 'venue_stopped_emails',
} as const satisfies Record<string, EndedReason>;

/** The one refusal a host sees for every reason a venue can't be asked (never says which). */
export const notAvailable = () => new ConflictException({ code: 'venue_not_available' });
const tooMany = () =>
  new HttpException({ code: 'too_many_venue_requests' }, HttpStatus.TOO_MANY_REQUESTS);

type BookingWithVendor = VendorBooking & { vendor: Vendor };

export interface VenueBookingView {
  id: string;
  status: BookingStatus;
  endedReason: string | null;
  venueName: string;
  askedAt: string;
  sentAt: string | null;
  sendFailed: boolean;
  respondBy: string;
  answeredAt: string | null;
  declineReason: DeclineReason | null;
  venueNote: string | null;
  partyMin: number;
  partyMax: number;
  startsAt: string;
  revision: number;
  venueCanBeEmailed: boolean;
}

export interface VenueLinkView {
  state: LinkState;
  venueName: string;
  answeredAt: string | null;
  canWithdraw: boolean;
  request: {
    title: string;
    startsAt: string;
    endsAt: string;
    timezone: string;
    partyMin: number;
    partyMax: number;
    peopleSoFar: number;
    hostName: string;
    hostNote: string | null;
    hostEmail: string | null;
    paid: boolean;
    goNoGoAt: string | null;
    respondBy: string;
  } | null;
  ended: LinkEnding | null;
}

/**
 * Venue requests (ADR 0049). Shared by the API and the worker. Every answer and
 * ending goes through `apply`. Lock order: event rows (by id), then the host's
 * user row, then the vendor row, then the booking row, all FOR UPDATE.
 */
@Injectable()
export class VendorBookings {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly links: VendorLinks,
    private readonly jobs: VendorJobs,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Read on every request, so a test (or a later config reload) can flip it. */
  enabled(): boolean {
    return this.env.VENUE_REQUESTS === 'on';
  }

  // -------------------------------------------------------------------------
  // Locks and reads
  // -------------------------------------------------------------------------

  private async lockEvent(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
  }

  async lockBooking(tx: Tx, id: string): Promise<BookingWithVendor | null> {
    await tx.$queryRaw`SELECT id FROM vendor_bookings WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.vendorBooking.findUnique({ where: { id }, include: { vendor: true } });
  }

  /** The event's active booking, locked. The caller holds the event lock. */
  private async activeFor(tx: Tx, eventId: string) {
    const row = await tx.vendorBooking.findFirst({
      where: { eventId, status: { in: [...ACTIVE_STATUSES] } },
      select: { id: true },
    });
    return row ? this.lockBooking(tx, row.id) : null;
  }

  /** An address Outpost may email: present, not opted out, the vendor not suspended. */
  async contactUsable(client: Tx | PrismaService, vendor: Vendor): Promise<boolean> {
    if (!vendor.contactEmail || vendor.status === 'suspended') return false;
    const out = await client.vendorEmailOptOut.findUnique({
      where: { emailHash: emailHash(vendor.contactEmail) },
    });
    return !out;
  }

  private hostNotice(tx: Tx, bookingId: string, notice: VenueHostNotice) {
    return this.outbox.add(
      tx,
      'notifications.venue_booking',
      { type: 'vendor_booking', id: bookingId },
      { bookingId, notice },
    );
  }

  private venueNotice(tx: Tx, b: { id: string; revision: number }, notice: VenueNotice) {
    return this.outbox.add(
      tx,
      'vendors.send_notice',
      { type: 'vendor_booking', id: b.id },
      { bookingId: b.id, revision: b.revision, notice },
    );
  }

  // -------------------------------------------------------------------------
  // The one transition function
  // -------------------------------------------------------------------------

  /**
   * Applies a change to a booking the caller has locked (with its event locked
   * first). Refusals throw 409 with the code. Returns the booking after.
   */
  async apply(tx: Tx, b: BookingWithVendor, change: BookingChange, now = new Date()) {
    const event = await tx.event.findUniqueOrThrow({ where: { id: b.eventId } });
    const end = async (
      status: 'cancelled' | 'expired' | 'cancelled_by_venue' | 'declined' | 'held' | 'confirmed',
      data: Partial<VendorBooking>,
    ) => {
      await this.links.revokeAll(tx, b.id, now);
      await this.jobs.cancelAll(tx, b.id);
      return tx.vendorBooking.update({
        where: { id: b.id },
        data: { ...data, status },
        include: { vendor: true },
      });
    };

    switch (change.kind) {
      case 'answer': {
        const outcome = answerOutcome(b, change.answer, isPaidAndOpen(event), now);
        if (outcome.kind === 'refuse') throw new ConflictException({ code: outcome.code });
        if (outcome.kind === 'same') return b;
        const after = await end(outcome.to, {
          answeredAt: now,
          answeredVia: change.via,
          declineReason: outcome.to === 'declined' ? (change.reason ?? null) : null,
          venueNote: change.note || null,
          endedReason: outcome.to === 'declined' && change.flag ? FLAG_ENDINGS[change.flag] : null,
        });
        // A no that came from a flag gets no "you said no" receipt: nobody pressed
        // no, and the flag page has already said what happens.
        if (!change.flag) {
          await this.venueNotice(
            tx,
            after,
            outcome.to === 'declined' ? 'receipt_no' : 'receipt_yes',
          );
        }
        await this.hostNotice(tx, b.id, outcome.to === 'declined' ? 'no' : 'yes');
        if (outcome.to === 'confirmed') await this.scheduleCount(tx, after, now);
        // Renamed since the venue was last told (request or reminder): it hears the
        // latest name once, after a yes (the receipt carries no name).
        if (
          outcome.to !== 'declined' &&
          after.eventTitle.trim() &&
          after.toldTitleHash !== titleHash(after.eventTitle)
        ) {
          await this.scheduleRename(tx, after, now);
        }
        return after;
      }
      case 'venue_withdraw': {
        const outcome = withdrawOutcome(b, now);
        if (outcome.kind === 'refuse') throw new ConflictException({ code: outcome.code });
        if (outcome.kind === 'same') return b;
        const after = await end('cancelled_by_venue', {
          venueNote: change.note || b.venueNote,
          answeredAt: now,
        });
        await this.venueNotice(tx, after, 'receipt_withdrawn');
        await this.hostNotice(tx, b.id, 'withdrawn');
        return after;
      }
      case 'go': {
        if (b.status !== 'held') return b;
        const after = await tx.vendorBooking.update({
          where: { id: b.id },
          data: { status: 'confirmed' },
          include: { vendor: true },
        });
        await this.venueNotice(tx, after, 'go');
        return after;
      }
      case 'end': {
        // A past booking happened as agreed: whatever asks to end it now, it stays,
        // and neither the venue nor the host hears about it.
        if (!isActive(b.status) || (isPast(b, now) && !change.evenIfPast)) return b;
        const agreed = b.status === 'held' || b.status === 'confirmed';
        const after = await end('cancelled', { endedReason: change.reason });
        if (change.tellVenue) {
          await this.venueNotice(
            tx,
            after,
            agreed && change.reason === 'changed_too_late' ? 'lapsed' : 'cancelled',
          );
        }
        if (change.hostNotice) await this.hostNotice(tx, b.id, change.hostNotice);
        return after;
      }
      case 'expire': {
        if (b.status !== 'requested' || now.getTime() < b.respondBy.getTime()) return b;
        const after = await end('expired', { endedReason: b.sentAt ? 'no_answer' : 'not_sent' });
        await this.hostNotice(tx, b.id, b.sentAt ? 'expired' : 'not_sent');
        return after;
      }
    }
  }

  /**
   * Takes a past booking off its event without telling anyone, for the two cases
   * where it can't stand: the event moved to a later date after it started, or a
   * paid event got no-go after its start. The caller holds the locks.
   */
  private async retirePast(tx: Tx, b: VendorBooking, reason: EndedReason, now: Date) {
    if (!isActive(b.status) || !isPast(b, now)) return;
    await this.links.revokeAll(tx, b.id, now);
    await this.jobs.cancelAll(tx, b.id);
    await tx.vendorBooking.update({
      where: { id: b.id },
      data: { status: 'cancelled', endedReason: reason },
    });
  }

  /** Free events confirmed more than a day out get a head count the day before. */
  private async scheduleCount(tx: Tx, b: VendorBooking, now: Date) {
    const at = new Date(b.startsAt.getTime() - COUNT_BEFORE_START_MS);
    if (at.getTime() > now.getTime()) await this.jobs.schedule(tx, 'vendor_count', b, at);
  }

  // -------------------------------------------------------------------------
  // Host: ask, preview, withdraw
  // -------------------------------------------------------------------------

  private async loadForAsk(tx: Tx | PrismaService, user: User, eventId: string, now: Date) {
    const event = await tx.event.findUnique({
      where: { id: eventId },
      include: { cohosts: true, venue: { include: { vendor: true } } },
    });
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    if (event.hostUserId !== user.id) {
      if (event.cohosts.some((c) => c.userId === user.id)) {
        throw new ForbiddenException({ code: 'only_host_asks_venue' });
      }
      throw new ForbiddenException({ code: 'not_event_host' });
    }
    if (!['open', 'confirmed'].includes(event.status)) {
      throw new ConflictException({ code: 'event_not_open' });
    }
    if (event.startsAt.getTime() <= now.getTime()) {
      throw new ConflictException({ code: 'event_started' });
    }
    return event;
  }

  /** Every check that needs no counting. Throws the neutral refusal. */
  /**
   * For a re-ask to a new contact: the checks `ask` made against the old one that
   * depend on the address or the host. The host may be muted for this vendor, and
   * the new contact may be the host's or a co-host's own address.
   */
  async hostMayAskAgain(tx: Tx, b: BookingWithVendor): Promise<boolean> {
    const event = await tx.event.findUniqueOrThrow({
      where: { id: b.eventId },
      select: { hostUserId: true, cohosts: { select: { userId: true } } },
    });
    try {
      await this.assertVendorAskable(
        tx,
        { ...b.vendor, status: 'active' },
        [event.hostUserId, ...event.cohosts.map((c) => c.userId)],
        event.hostUserId,
      );
      return true;
    } catch {
      return false;
    }
  }

  private async assertVendorAskable(
    client: Tx | PrismaService,
    vendor: Vendor | null | undefined,
    managerIds: string[],
    hostId: string,
  ): Promise<Vendor> {
    if (!vendor || vendor.status !== 'active' || !(await this.contactUsable(client, vendor))) {
      throw notAvailable();
    }
    const muted = await client.vendorMutedHost.findUnique({
      where: { vendorId_userId: { vendorId: vendor.id, userId: hostId } },
    });
    if (muted) throw notAvailable();
    const managers = await client.user.findMany({
      where: { id: { in: managerIds } },
      select: { email: true },
    });
    const contact = vendor.contactEmail!.toLowerCase();
    if (managers.some((m) => m.email.toLowerCase() === contact)) throw notAvailable();
    return vendor;
  }

  /** POST /v1/events/:id/venue-booking. */
  async ask(
    user: User,
    eventId: string,
    input: { note?: string; shareEmail: boolean },
    now = new Date(),
  ): Promise<VenueBookingView> {
    if (!this.enabled()) throw new ServiceUnavailableException({ code: 'venue_requests_off' });
    const booking = await this.prisma.$transaction(async (tx) => {
      await this.lockEvent(tx, eventId);
      const event = await this.loadForAsk(tx, user, eventId, now);
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      const venue = event.venue?.isPublicPlace ? event.venue : null;
      if (!venue?.vendorId) throw notAvailable();
      await tx.$queryRaw`SELECT id FROM vendors WHERE id = ${venue.vendorId}::uuid FOR UPDATE`;
      const vendor = await this.assertVendorAskable(
        tx,
        await tx.vendor.findUnique({ where: { id: venue.vendorId } }),
        [event.hostUserId, ...event.cohosts.map((c) => c.userId)],
        user.id,
      );

      const active = { in: [...ACTIVE_STATUSES] };
      if (await tx.vendorBooking.count({ where: { eventId, status: active } })) {
        throw new ConflictException({ code: 'venue_already_asked' });
      }
      const sinceDay = new Date(now.getTime() - DAY);
      const hosted = { event: { hostUserId: user.id } };
      const [forEvent, open, hostDay, hostVendorDay, vendorDay] = await Promise.all([
        tx.vendorBooking.count({ where: { eventId, vendorId: vendor.id } }),
        tx.vendorBooking.count({ where: { ...hosted, status: 'requested' } }),
        tx.vendorBooking.count({ where: { ...hosted, createdAt: { gt: sinceDay } } }),
        tx.vendorBooking.count({
          where: { ...hosted, vendorId: vendor.id, createdAt: { gt: sinceDay } },
        }),
        tx.vendorBooking.count({ where: { vendorId: vendor.id, createdAt: { gt: sinceDay } } }),
      ]);
      if (forEvent >= LIMITS.perEventAndVendor) {
        throw new ConflictException({ code: 'venue_already_asked_twice' });
      }
      if (
        open >= LIMITS.openPerHost ||
        hostDay >= LIMITS.newPerHostPerDay ||
        hostVendorDay >= LIMITS.perHostAndVendorPerDay
      ) {
        throw tooMany();
      }
      if (vendorDay >= LIMITS.newPerVendorPerDay) throw notAvailable();

      const respondBy = answerBy(now, event.startsAt, goNoGoFor(event));
      if (!respondBy) throw new ConflictException({ code: 'too_late_to_ask' });
      const party = partySize(event, event.cohosts.length);
      const created = await tx.vendorBooking.create({
        data: {
          eventId,
          vendorId: vendor.id,
          venueId: venue.id,
          eventTitle: event.title,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          partyMin: party.partyMin,
          partyMax: party.partyMax,
          hostNote: input.note || null,
          shareHostEmail: input.shareEmail,
          askAt: now,
          respondBy,
        },
        include: { vendor: true },
      });
      // An unsent request still ends on time.
      await this.jobs.schedule(
        tx,
        'vendor_request_expire',
        created,
        new Date(respondBy.getTime() + JOB_EARLY_MS),
      );
      await this.outbox.add(
        tx,
        'vendors.send_request',
        { type: 'vendor_booking', id: created.id },
        { bookingId: created.id, revision: created.revision },
      );
      return created;
    });
    return this.view(booking);
  }

  /** What the venue would get, with nothing written. */
  async preview(user: User, eventId: string, input: { note?: string; shareEmail: boolean }) {
    if (!this.enabled()) throw new ServiceUnavailableException({ code: 'venue_requests_off' });
    const now = new Date();
    const event = await this.loadForAsk(this.prisma, user, eventId, now);
    const venue = event.venue?.isPublicPlace ? event.venue : null;
    const vendor = await this.assertVendorAskable(
      this.prisma,
      venue?.vendor,
      [event.hostUserId, ...event.cohosts.map((c) => c.userId)],
      user.id,
    );
    const respondBy = answerBy(now, event.startsAt, goNoGoFor(event));
    if (!respondBy) throw new ConflictException({ code: 'too_late_to_ask' });
    const party = partySize(event, event.cohosts.length);
    const host = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { profile: true },
    });
    const text = requestText({
      venueName: vendor.name,
      hostName: host.profile?.displayName ?? '',
      eventTitle: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timezone: event.timezone,
      partyMin: party.partyMin,
      partyMax: party.partyMax,
      peopleSoFar: event.committedCount + party.hosts,
      hostNote: input.note || null,
      hostEmail: input.shareEmail ? host.email : null,
      respondBy,
      goNoGoAt: goNoGoFor(event),
      revision: 1,
    });
    return {
      subject: text.subject,
      lines: [...text.body, ...text.tail],
      respondBy: respondBy.toISOString(),
      venueName: vendor.name,
      warnings: isPaidAndOpen(event) ? ['goes_ahead_without_venue'] : [],
    };
  }

  /** DELETE /v1/events/:id/venue-booking. Works with the setting off, so nothing hangs. */
  async hostWithdraw(user: User, eventId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockEvent(tx, eventId);
      const event = await tx.event.findUnique({
        where: { id: eventId },
        include: { cohosts: true },
      });
      if (!event) throw new NotFoundException({ code: 'event_not_found' });
      if (event.hostUserId !== user.id) {
        throw new ForbiddenException({
          code: event.cohosts.some((c) => c.userId === user.id)
            ? 'only_host_asks_venue'
            : 'not_event_host',
        });
      }
      const b = await this.activeFor(tx, eventId);
      if (!b) throw new NotFoundException({ code: 'no_venue_booking' });
      const now = new Date();
      // The event's own start decides: after a small move of a running event the
      // booking's agreed start has passed but the event has not started.
      if (isPast(b, now) && isPast(event, now)) {
        throw new ConflictException({ code: 'event_started' });
      }
      await this.apply(
        tx,
        b,
        { kind: 'end', reason: 'host_withdrew', tellVenue: true, evenIfPast: true },
        now,
      );
    });
  }

  // -------------------------------------------------------------------------
  // Hooks from events, payments, moderation and accounts (caller holds the event lock)
  // -------------------------------------------------------------------------

  async onEventEnded(tx: Tx, eventId: string, reason: EventEnding, now = new Date()) {
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { startsAt: true } });
    // A date that has started happened as booked: the booking stands and the venue
    // is not told the group "isn't coming". Only what was written goes (below).
    const started = !event || event.startsAt.getTime() <= now.getTime();
    const b = started ? null : await this.activeFor(tx, eventId);
    // The event's start decides here (a running event moved a little later still ends).
    if (b) await this.apply(tx, b, { kind: 'end', reason, tellVenue: true, evenIfPast: true }, now);
    if (reason === 'removed_by_staff' || reason === 'host_suspended') {
      // Pages then say "An event"; the venue's cancel email never has a title anyway.
      await tx.vendorBooking.updateMany({
        where: { eventId },
        data: { eventTitle: '', hostNote: null },
      });
    }
  }

  /** Go/no-go is never blocked by the venue. A `requested` booking is left for its deadline. */
  async onGoNoGo(tx: Tx, eventId: string, outcome: 'go' | 'no_go', now = new Date()) {
    const b = await this.activeFor(tx, eventId);
    if (!b) return;
    if (outcome === 'go') await this.apply(tx, b, { kind: 'go' });
    // A no-go decided after the start: the booking can't stand as held, but the
    // date is over, so nobody is sent anything about it.
    else if (isPast(b, now)) await this.retirePast(tx, b, 'not_happening', now);
    else await this.apply(tx, b, { kind: 'end', reason: 'not_happening', tellVenue: true }, now);
  }

  /** After a published event's edit is written. Drafts are ignored; see below for started events. */
  async onEventChanged(
    tx: Tx,
    before: { id: string; status: string; startsAt: Date },
    now = new Date(),
  ) {
    if (before.status === 'draft') return;
    if (before.startsAt.getTime() <= now.getTime()) {
      // An edit to a started event. Only a move to a later start matters.
      const started = await this.activeFor(tx, before.id);
      const ev = await tx.event.findUniqueOrThrow({ where: { id: before.id } });
      if (!started || isPast(ev, now)) return;
      if (movedToAnotherDate(started, ev)) {
        // The agreed date is over and the venue was never asked about the new one.
        // The old booking comes off the event quietly, so the host can ask again.
        await this.retirePast(tx, started, 'date_moved', now);
      } else if (ev.venueId !== started.venueId) {
        // Moved a little later the same evening, and to another place: the venue
        // hears the group isn't coming.
        await this.apply(
          tx,
          started,
          { kind: 'end', reason: 'place_changed', tellVenue: true, evenIfPast: true },
          now,
        );
      }
      // Moved a little later the same evening, same place: the booking stands.
      return;
    }
    const b = await this.activeFor(tx, before.id);
    if (!b) return;
    const ev = await tx.event.findUniqueOrThrow({
      where: { id: before.id },
      include: { cohosts: true },
    });
    const effect = changeEffect(b, {
      title: ev.title,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      venueId: ev.venueId,
      minSpots: ev.minSpots,
      maxSpots: ev.maxSpots,
      hosts: 1 + ev.cohosts.length,
    });
    if (effect.kind === 'none') return;
    if (effect.kind === 'place_changed') {
      // evenIfPast: the event has not started, so a booking whose agreed start has
      // passed (a running event moved a little later) still ends.
      await this.apply(
        tx,
        b,
        { kind: 'end', reason: 'place_changed', tellVenue: true, evenIfPast: true },
        now,
      );
      return;
    }
    if (effect.kind === 'update') {
      const after = await tx.vendorBooking.update({
        where: { id: b.id },
        data: { eventTitle: effect.eventTitle, partyMin: effect.partyMin },
      });
      // While the request is unanswered no job is needed: a reminder carries the
      // new name, and a yes schedules one if the venue was told a different name.
      if (effect.renamed && (b.status === 'held' || b.status === 'confirmed')) {
        await this.scheduleRename(tx, after, now);
      }
      return;
    }
    // Asking again is a new ask: the same vendor checks as the first one (not
    // paused, address usable, host not muted, not the host's own address).
    const allowed = b.vendor.status === 'active' && (await this.hostMayAskAgain(tx, b));
    const plan = reaskPlan(b, { startsAt: ev.startsAt, goNoGoAt: goNoGoFor(ev) }, allowed, now);
    if (!plan) {
      // Out of time or revisions: the venue hears it lapsed. Refused by the vendor
      // checks: a neutral ending, the venue hears nothing and the host gets no reason.
      await this.apply(
        tx,
        b,
        allowed
          ? { kind: 'end', reason: 'changed_too_late', tellVenue: true, hostNotice: 'cannot_reask' }
          : {
              kind: 'end',
              reason: 'not_asked',
              // A venue that agreed and is still active is keeping the space: it gets
              // the plain "isn't coming" email (no reason). A paused vendor's address
              // gets nothing, and an opted-out one is skipped by the worker.
              tellVenue: b.status !== 'requested' && b.vendor.status === 'active',
              hostNotice: 'not_asked',
            },
        now,
      );
      return;
    }
    await this.reask(tx, b, {
      ...plan,
      eventTitle: effect.eventTitle,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      partyMin: effect.partyMin,
      partyMax: effect.partyMax,
    });
  }

  /**
   * One delayed rename job per booking: later renames ride on it, so a host
   * flipping between names sends at most one email per delay (and the daily caps).
   * The job row is locked first, so a job being picked up now either has already
   * been marked done (and a new one is made) or waits for this transaction and
   * reads the new name. The caller holds the booking lock.
   */
  private async scheduleRename(tx: Tx, b: VendorBooking, now: Date) {
    const scheduleName = `vendor_rename-${b.id}`;
    await tx.$queryRaw`SELECT id FROM scheduled_jobs WHERE schedule_name = ${scheduleName} FOR UPDATE`;
    const pending = await tx.scheduledJob.findUnique({ where: { scheduleName } });
    if (pending?.status !== 'scheduled') {
      await this.jobs.schedule(tx, 'vendor_rename', b, new Date(now.getTime() + RENAME_DELAY_MS));
    }
  }

  /** Back to `requested` with fresh values; the old links and jobs go. */
  async reask(
    tx: Tx,
    b: VendorBooking,
    next: Partial<VendorBooking> & { revision: number; askAt: Date; respondBy: Date },
  ) {
    await this.links.revokeAll(tx, b.id);
    await this.jobs.cancelAll(tx, b.id);
    const after = await tx.vendorBooking.update({
      where: { id: b.id },
      data: {
        ...next,
        status: 'requested',
        sentAt: null,
        sendFailedAt: null,
        answeredAt: null,
        answeredVia: null,
        declineReason: null,
        venueNote: null,
      },
    });
    await this.jobs.schedule(tx, 'vendor_send_request', after, next.askAt);
    await this.jobs.schedule(
      tx,
      'vendor_request_expire',
      after,
      new Date(next.respondBy.getTime() + JOB_EARLY_MS),
    );
  }

  /** Account deletion: what the person wrote to venues goes, and their mutes of nobody remain. */
  async onAccountDeleted(tx: Tx, userId: string) {
    await tx.vendorBooking.updateMany({
      where: { event: { hostUserId: userId } },
      data: { hostNote: null },
    });
    await tx.vendorMutedHost.deleteMany({ where: { userId } });
  }

  // -------------------------------------------------------------------------
  // The venue's link
  // -------------------------------------------------------------------------

  private linkOrThrow = async (token: unknown) => {
    const link = await this.links.find(token);
    if (!link) throw new NotFoundException({ code: 'link_not_valid' });
    return link;
  };

  /** Opening a link changes nothing: mail scanners open links too. */
  async linkView(token: unknown, now = new Date()): Promise<VenueLinkView> {
    const link = await this.linkOrThrow(token);
    const b = await this.prisma.vendorBooking.findUniqueOrThrow({
      where: { id: link.bookingId },
      include: {
        vendor: true,
        event: { include: { host: { include: { profile: true } }, cohosts: true } },
      },
    });
    let state = linkState(link, b, now);
    // A link to an address staff have since replaced shows nothing of a booking
    // that is still going: the host's details are for the venue's current contact.
    const atCurrentAddress =
      !!b.vendor.contactEmail && emailHash(b.vendor.contactEmail) === link.contactHash;
    if (isActive(b.status) && !atCurrentAddress) state = 'moved';
    if (now.getTime() >= link.expiresAt.getTime()) {
      if (state === 'open') state = 'expired';
      if (state === 'withdrawable') state = 'closed';
    }
    // Once the event is over the page keeps only the state: who came and the note
    // are not the venue's to keep reading.
    // Nor while the vendor is paused ("not us" from its address) or suspended: the
    // address may not be the venue's.
    const details =
      STATES_WITH_DETAILS.includes(state) &&
      now.getTime() < b.endsAt.getTime() &&
      b.vendor.status === 'active';
    const goNoGoAt = goNoGoFor(b.event);
    return {
      state,
      venueName: b.vendor.name,
      answeredAt:
        b.answeredAt && state !== 'changed' && state !== 'moved'
          ? b.answeredAt.toISOString()
          : null,
      canWithdraw: state === 'withdrawable',
      request: details
        ? {
            // The same rule as the email: a title that looks like a link is "an event".
            title: shownTitle(b.eventTitle),
            startsAt: b.startsAt.toISOString(),
            endsAt: b.endsAt.toISOString(),
            timezone: b.event.timezone,
            partyMin: b.partyMin,
            partyMax: b.partyMax,
            peopleSoFar: b.event.committedCount + 1 + b.event.cohosts.length,
            hostName: b.event.host.profile?.displayName ?? '',
            hostNote: b.hostNote,
            hostEmail: b.shareHostEmail ? b.event.host.email : null,
            paid: !!goNoGoAt,
            goNoGoAt: goNoGoAt?.toISOString() ?? null,
            respondBy: b.respondBy.toISOString(),
          }
        : null,
      ended: linkEnding(state, b),
    };
  }

  /** Runs `fn` with the link's event and booking locked, in that order. */
  private async underLock<T>(
    link: { bookingId: string },
    fn: (tx: Tx, b: BookingWithVendor) => Promise<T>,
  ): Promise<T> {
    const ref = await this.prisma.vendorBooking.findUniqueOrThrow({
      where: { id: link.bookingId },
      select: { eventId: true },
    });
    return this.prisma.$transaction(async (tx) => {
      await this.lockEvent(tx, ref.eventId);
      const b = await this.lockBooking(tx, link.bookingId);
      if (!b) throw new NotFoundException({ code: 'link_not_valid' });
      return fn(tx, b);
    });
  }

  async linkAnswer(
    token: string,
    input: { answer: Answer; reason?: DeclineReason; note?: string },
    now = new Date(),
  ): Promise<{ bookingId: string; vendorId: string; changed: boolean }> {
    const link = await this.linkOrThrow(token);
    if (link.purpose !== 'answer') throw new NotFoundException({ code: 'link_not_valid' });
    return this.underLock(link, async (tx, b) => {
      if (link.revision < b.revision) throw new ConflictException({ code: 'request_changed' });
      const event = await tx.event.findUniqueOrThrow({ where: { id: b.eventId } });
      const outcome = answerOutcome(b, input.answer, isPaidAndOpen(event), now);
      if (outcome.kind === 'same') return { bookingId: b.id, vendorId: b.vendorId, changed: false };
      if (outcome.kind === 'move') {
        if (link.revokedAt) throw new ConflictException({ code: 'request_changed' });
        if (now.getTime() >= link.expiresAt.getTime()) {
          throw new ConflictException({ code: 'answer_too_late' });
        }
      }
      await this.apply(tx, b, { kind: 'answer', via: 'link', ...input }, now);
      await tx.vendorBookingLink.update({ where: { id: link.id }, data: { usedAt: now } });
      return { bookingId: b.id, vendorId: b.vendorId, changed: true };
    });
  }

  async linkWithdraw(token: string, note: string | undefined, now = new Date()) {
    const link = await this.linkOrThrow(token);
    if (link.purpose !== 'withdraw') throw new NotFoundException({ code: 'link_not_valid' });
    return this.underLock(link, async (tx, b) => {
      if (link.revision < b.revision) throw new ConflictException({ code: 'request_changed' });
      const outcome = withdrawOutcome(b, now);
      if (outcome.kind === 'same') return { bookingId: b.id, vendorId: b.vendorId, changed: false };
      if (outcome.kind === 'move' && link.revokedAt) {
        throw new ConflictException({ code: 'request_closed' });
      }
      await this.apply(tx, b, { kind: 'venue_withdraw', note }, now);
      await tx.vendorBookingLink.update({ where: { id: link.id }, data: { usedAt: now } });
      return { bookingId: b.id, vendorId: b.vendorId, changed: true };
    });
  }

  /**
   * The three "Something wrong?" choices. They work for as long as the link row
   * exists, expired or revoked.
   * - `stop_emails` adds the address to the opt-out list in the same transaction,
   *   so nothing queued here or later reaches it, and declines every request still
   *   waiting at that address, under any vendor that uses it.
   * - `not_us` pauses that vendor and tells staff. The flagged booking and the
   *   vendor's other open requests close, and each host is told. Nothing is opted
   *   out: staff check the contact and fix it.
   * - `bad_request` mutes the host for that venue and declines or withdraws.
   */
  async linkFlag(token: string, kind: 'not_us' | 'bad_request' | 'stop_emails', now = new Date()) {
    const link = await this.linkOrThrow(token);
    const first = await this.prisma.vendorBooking.findUniqueOrThrow({
      where: { id: link.bookingId },
      include: { vendor: true, event: { select: { hostUserId: true } } },
    });
    const vendor = first.vendor;
    /** Vendors whose contact is the address this link's email went to. */
    const atLinkAddress = async (client: Tx) =>
      (
        await client.vendor.findMany({
          where: { contactEmail: { not: null } },
          select: { id: true, contactEmail: true },
        })
      )
        .filter((v) => emailHash(v.contactEmail!) === link.contactHash)
        .map((v) => v.id);

    await this.prisma.$transaction(async (tx) => {
      // "Stop emails" opts out the address the email reached. Requests still waiting
      // under any vendor with that address would otherwise hang until they expire,
      // so they end here too. "Not us" closes only this vendor's own.
      const vendorIds =
        kind === 'stop_emails' ? await atLinkAddress(tx) : kind === 'not_us' ? [vendor.id] : [];
      const open = vendorIds.length
        ? await tx.vendorBooking.findMany({
            where: { vendorId: { in: vendorIds }, status: 'requested', id: { not: first.id } },
            select: { id: true, eventId: true },
          })
        : [];
      // The one lock order: event rows, then vendor rows, then booking rows, each by id.
      await lockEvents(tx, [first.eventId, ...open.map((o) => o.eventId)]);
      for (const id of [...new Set([vendor.id, ...vendorIds])].sort()) {
        await tx.$queryRaw`SELECT id FROM vendors WHERE id = ${id}::uuid FOR UPDATE`;
      }
      const locked = new Map<string, BookingWithVendor>();
      for (const id of [first.id, ...open.map((o) => o.id)].sort()) {
        const row = await this.lockBooking(tx, id);
        if (row) locked.set(id, row);
      }
      const b = locked.get(first.id);
      if (!b) throw new NotFoundException({ code: 'link_not_valid' });
      // Each choice acts, and emails staff, once per link. Read under the booking
      // lock, so two clicks at once still count as one.
      const raised = await tx.vendorBookingLink.findUniqueOrThrow({ where: { id: link.id } });
      if (raised.flaggedKinds.includes(kind)) return;
      await tx.vendorBookingLink.update({
        where: { id: link.id },
        data: { flaggedKinds: { push: kind } },
      });
      // Read under the vendor lock: did staff change the contact since this email
      // went out? Then the flag must not act on the current, checked address.
      const current = await tx.vendor.findUniqueOrThrow({ where: { id: vendor.id } });
      const stale = !current.contactEmail || emailHash(current.contactEmail) !== link.contactHash;
      // Re-checked under the locks: something may have answered or ended them, or a
      // contact may have moved, meanwhile.
      const stillThere = new Set(kind === 'stop_emails' ? await atLinkAddress(tx) : vendorIds);
      const others = [...locked.values()].filter(
        (o) => o.id !== first.id && o.status === 'requested' && stillThere.has(o.vendorId),
      );

      if (kind === 'stop_emails') {
        await tx.vendorEmailOptOut.createMany({
          data: [{ emailHash: link.contactHash }],
          skipDuplicates: true,
        });
        // Every request still waiting at this address is declined. Agreed bookings
        // stand. A request since moved to a new address is left to it.
        for (const o of stale ? others : [b, ...others]) {
          if (o.status === 'requested' && now.getTime() < o.respondBy.getTime()) {
            await this.apply(
              tx,
              o,
              { kind: 'answer', answer: 'no', via: 'link', flag: 'stop_emails' },
              now,
            );
          }
        }
        return;
      }
      if (stale) {
        // Nothing changes at the current address; staff are told and decide.
        await tx.vendorBooking.update({ where: { id: b.id }, data: { flaggedAt: now } });
        await this.outbox.add(
          tx,
          'notifications.venue_flagged',
          { type: 'vendor_booking', id: b.id },
          { bookingId: b.id, kind },
        );
        return;
      }

      if (kind === 'not_us') {
        await tx.vendor.update({ where: { id: vendor.id }, data: { status: 'paused' } });
        const closed: BookingChange = {
          kind: 'end',
          reason: 'wrong_contact',
          tellVenue: false,
          hostNotice: 'closed_by_staff',
        };
        for (const o of [b, ...others]) await this.apply(tx, o, closed, now);
      } else {
        await tx.vendorMutedHost.createMany({
          data: [{ vendorId: vendor.id, userId: first.event.hostUserId }],
          skipDuplicates: true,
        });
        if (b.status === 'requested' && now.getTime() < b.respondBy.getTime()) {
          await this.apply(
            tx,
            b,
            { kind: 'answer', answer: 'no', via: 'link', flag: 'bad_request' },
            now,
          );
        } else if (b.status === 'held' || b.status === 'confirmed') {
          if (now.getTime() < b.startsAt.getTime()) {
            await this.apply(tx, b, { kind: 'venue_withdraw' }, now);
          }
        }
      }
      await tx.vendorBooking.update({ where: { id: b.id }, data: { flaggedAt: now } });
      await this.outbox.add(
        tx,
        'notifications.venue_flagged',
        { type: 'vendor_booking', id: b.id },
        { bookingId: b.id, kind },
      );
    });
    return { bookingId: first.id, vendorId: vendor.id };
  }

  // -------------------------------------------------------------------------
  // Views for the host's pages
  // -------------------------------------------------------------------------

  async view(b: BookingWithVendor, forHost = true): Promise<VenueBookingView> {
    return {
      id: b.id,
      status: b.status,
      endedReason: forHost ? hostEndedReason(b) : cohostEndedReason(b),
      venueName: b.vendor.name,
      askedAt: b.askAt.toISOString(),
      sentAt: b.sentAt?.toISOString() ?? null,
      sendFailed: !!b.sendFailedAt && !b.sentAt,
      respondBy: b.respondBy.toISOString(),
      answeredAt: b.answeredAt?.toISOString() ?? null,
      declineReason: b.declineReason,
      venueNote: b.venueNote,
      partyMin: b.partyMin,
      partyMax: b.partyMax,
      startsAt: b.startsAt.toISOString(),
      revision: b.revision,
      venueCanBeEmailed: await this.contactUsable(this.prisma, b.vendor),
    };
  }

  /**
   * ManageEventDto.venueBooking: null for private places and drafts. `canAsk`
   * covers the checks that need no counting; limits are checked on POST.
   */
  async manageView(eventId: string, user: User) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: { cohosts: true, venue: { include: { vendor: true } } },
    });
    if (!event || event.status === 'draft') return null;
    const latestRow = await this.prisma.vendorBooking.findFirst({
      where: { eventId },
      orderBy: { createdAt: 'desc' },
      include: { vendor: true },
    });
    // A private place has nobody to ask; a booking from before a place change still shows.
    if (!event.venue?.isPublicPlace && !latestRow) return null;
    const latest = latestRow ? await this.view(latestRow, event.hostUserId === user.id) : null;
    const reason = await this.cannotAskReason(event, user, latestRow);
    return { canAsk: reason === null, cannotAskReason: reason, latest };
  }

  private async cannotAskReason(
    event: NonNullable<Awaited<ReturnType<VendorBookings['loadEventForView']>>>,
    user: User,
    latest: VendorBooking | null,
  ): Promise<string | null> {
    if (!this.enabled()) return 'venue_requests_off';
    if (event.hostUserId !== user.id) return 'only_host_asks_venue';
    if (!['open', 'confirmed'].includes(event.status)) return 'event_not_open';
    if (event.startsAt.getTime() <= Date.now()) return 'event_started';
    if (latest && isActive(latest.status)) return 'venue_already_asked';
    try {
      await this.assertVendorAskable(
        this.prisma,
        event.venue?.isPublicPlace ? event.venue.vendor : null,
        [event.hostUserId, ...event.cohosts.map((c) => c.userId)],
        user.id,
      );
    } catch {
      return 'venue_not_available';
    }
    return answerBy(new Date(), event.startsAt, goNoGoFor(event)) ? null : 'too_late_to_ask';
  }

  private loadEventForView(eventId: string) {
    return this.prisma.event.findUnique({
      where: { id: eventId },
      include: { cohosts: true, venue: { include: { vendor: true } } },
    });
  }

  /** EventDetailDto.venueConfirmed: only a confirmed booking at an active vendor, for viewers who see the place. */
  async venueConfirmed(eventId: string, viewerSeesPlace: boolean): Promise<boolean> {
    if (!viewerSeesPlace) return false;
    const n = await this.prisma.vendorBooking.count({
      where: { eventId, status: 'confirmed', vendor: { status: 'active' } },
    });
    return n > 0;
  }
}
