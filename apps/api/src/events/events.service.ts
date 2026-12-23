import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { EventInput, EventUpdate, ExploreQuery, SeriesUpdate } from '@outpost/validation';
import { chatLinkSummary, toMinute, wallTimeIn, zonedTimeToUtc } from '@outpost/validation';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import { likeLiteral } from '../common/like.js';
import { eventSlug, inviteToken } from '../common/slug.js';
import { MediaService } from '../media/media.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { SocialGraph } from '../social/graph.js';
import { personSelect, toPerson, type PersonDto } from '../social/person.js';
import { MediaUrls } from '../media/media.js';
import { Prisma, type EventStatus, type User } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { cancelExpectationSent, type CancelExpectation } from '../payments/leave-expectation.js';
import { PaidEvents } from '../payments/paid-events.js';
import { settleTxOptions } from '../payments/settle-tx.js';
import { VendorBookings } from '../vendors/vendor-bookings.js';
import { RecapAccess } from '../recaps/recap-access.js';
import { JobScheduler } from '../platform/jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { TaxonomyService } from '../taxonomy/taxonomy.js';
import { VenuesService } from '../venues/venues.js';
import { shownCancelReason } from './cancel-reason.js';
import { hostsCommunity } from './community-host.js';
import { lockEvents } from './event-locks.js';
import { PrivatePlaces, purgePrivatePlaces } from './private-place.js';
import type {
  EventDetailDto,
  EventPageDto,
  EventSummaryDto,
  ManageEventDto,
  SeriesDto,
  ViewerDto,
} from './dto.js';
import {
  type ChatLinkOwners,
  afterEventPayment,
  type AfterEventPayment,
  arrivalNoteAfterEdit,
  canSeeArrivalNote,
  mayViewEvent,
  canSeeChatLink,
  chatLinkSetter,
  canSeeExactPlace,
  countsAsThereWhere,
  eventHasEnded,
  hasOpenInvite,
  hasPaymentHistory,
  isManager,
  isOnList,
  repeatFromRrule,
  rruleFor,
  summaryInclude,
  viewerFor,
  type SummaryEvent,
} from './event-view.js';
import { EventViews } from './event-views.js';

/** An event must start at least this far ahead when it's published. */
const MIN_LEAD_MS = 15 * 60_000;
/** A staff evidence read is audited once per person and event in this window. */
const EVIDENCE_READ_WINDOW_MS = 10 * 60_000;
const EXPLORE_DEFAULT_DAYS = 60;
const LIVE: Prisma.EventWhereInput['status'] = { in: ['open', 'confirmed'] };

/**
 * The event fields every occurrence of a series copies. publish() writes it from
 * the first date (seriesTemplateOf), updateSeries() changes the fields a series
 * edit can change, and the materializer copies it. Every field is required, so a
 * caller that forgets one fails the type check instead of resetting it on later
 * dates. Templates saved before a field existed may still lack it, so the
 * materializer keeps its fallbacks.
 */
export interface SeriesTemplate {
  title: string;
  description: string;
  hostNote: string | null;
  arrivalNote: string | null;
  dayPlan: string | null;
  cityId: string;
  venueId: string;
  durationMinutes: number;
  minSpots: number;
  maxSpots: number;
  visibility: 'open' | 'approval' | 'invite_link';
  locationReveal: 'public' | 'after_approval';
  tagIds: string[];
  communityId: string | null;
  coverMediaId: string | null;
  guestsCanInvite: boolean;
}

/** The template later dates copy, taken from the published first date as the host left it. */
export function seriesTemplateOf(
  event: {
    title: string;
    description: string;
    hostNote: string | null;
    arrivalNote: string | null;
    dayPlan: string | null;
    cityId: string;
    venueId: string | null;
    startsAt: Date;
    endsAt: Date;
    minSpots: number;
    maxSpots: number;
    visibility: SeriesTemplate['visibility'];
    locationReveal: string;
    communityId: string | null;
    coverMediaId: string | null;
    guestsCanInvite: boolean;
  },
  tagIds: string[],
): SeriesTemplate {
  return {
    title: event.title,
    description: event.description,
    hostNote: event.hostNote,
    arrivalNote: event.arrivalNote,
    dayPlan: event.dayPlan,
    cityId: event.cityId,
    // A series never has a private place (private_place_no_repeat).
    venueId: event.venueId!,
    durationMinutes: Math.round((event.endsAt.getTime() - event.startsAt.getTime()) / 60_000),
    minSpots: event.minSpots,
    maxSpots: event.maxSpots,
    visibility: event.visibility,
    // Anything but public stays hidden on later dates.
    locationReveal: event.locationReveal === 'public' ? 'public' : 'after_approval',
    tagIds,
    communityId: event.communityId,
    coverMediaId: event.coverMediaId,
    guestsCanInvite: event.guestsCanInvite,
  };
}

function encodeCursor(e: { startsAt: Date; id: string }) {
  return Buffer.from(`${e.startsAt.toISOString()}|${e.id}`).toString('base64url');
}

function decodeCursor(cursor: string): { startsAt: Date; id: string } | null {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const startsAt = new Date(iso ?? '');
  return id && !Number.isNaN(startsAt.getTime()) ? { startsAt, id } : null;
}

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly jobs: JobScheduler,
    private readonly taxonomy: TaxonomyService,
    private readonly venues: VenuesService,
    private readonly views: EventViews,
    private readonly media: MediaService,
    private readonly mediaPurge: MediaPurgeQueue,
    private readonly urls: MediaUrls,
    private readonly privatePlaces: PrivatePlaces,
    private readonly graph: SocialGraph,
    private readonly paid: PaidEvents,
    private readonly vendorBookings: VendorBookings,
    private readonly recaps: RecapAccess,
    // Global in the API; the worker builds EventsService without it, and only API
    // routes change a chat link, so the audit line is written there.
    @Optional() private readonly securityEvents?: SecurityEvents,
  ) {}

  // -------------------------------------------------------------------------
  // Hosting
  // -------------------------------------------------------------------------

  /**
   * A host may post under a community they own or host. Their own cover photo is
   * checked in the transaction that saves it (see attachCover).
   */
  private async checkOwnership(user: User, input: { communityId?: string | null }) {
    if (input.communityId) {
      if (!(await hostsCommunity(this.prisma, input.communityId, user.id))) {
        throw new ForbiddenException({ code: 'not_community_host' });
      }
    }
  }

  /** The cover photo is theirs, and stays unpurged until the event row commits. */
  private async attachCover(tx: Tx, user: User, coverMediaId: string | null | undefined) {
    if (coverMediaId) await this.media.assertAttachable(tx, user.id, coverMediaId, 'event_cover');
  }

  private async checkRefs(input: { venueId?: string; tagIds?: string[] }) {
    if (input.venueId && !(await this.venues.byId(input.venueId))) {
      throw new BadRequestException({ code: 'venue_not_found' });
    }
    if (input.tagIds?.length) {
      const found = await this.prisma.tag.count({
        where: { id: { in: input.tagIds }, status: 'active' },
      });
      if (found !== new Set(input.tagIds).size) {
        throw new BadRequestException({ code: 'tag_not_found' });
      }
    }
  }

  /** Screens 5.1 to 5.5: saves a draft. A repeat creates the series now; occurrences follow on publish. */
  async create(user: User, input: EventInput): Promise<EventDetailDto> {
    await this.checkRefs(input);
    await this.checkOwnership(user, input);
    if (!input.venueId === !input.privatePlace) {
      throw new BadRequestException({ code: input.venueId ? 'place_ambiguous' : 'venue_required' });
    }
    if (input.privatePlace && input.repeat !== 'none') {
      throw new BadRequestException({ code: 'private_place_no_repeat' });
    }
    const city = await this.taxonomy.defaultCity();
    const startsAt = toMinute(new Date(input.startsAt));
    const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);
    const paidFields = this.paid.fields(input, startsAt);

    const event = await this.prisma.$transaction(async (tx) => {
      await this.attachCover(tx, user, input.coverMediaId);
      const series =
        input.repeat === 'none'
          ? null
          : await tx.eventSeries.create({
              data: {
                hostUserId: user.id,
                rrule: rruleFor(input.repeat),
                template: this.templateFrom(input, city.id) as unknown as Prisma.InputJsonValue,
                timezone: city.timezone,
                firstStartsAt: startsAt,
                durationMinutes: input.durationMinutes,
                materializedUntil: startsAt,
              },
            });
      const created = await tx.event.create({
        data: {
          slug: eventSlug(input.title),
          hostUserId: user.id,
          seriesId: series?.id,
          title: input.title,
          description: input.description,
          hostNote: input.hostNote ?? null,
          arrivalNote: input.arrivalNote ?? null,
          dayPlan: input.dayPlan ?? null,
          cityId: city.id,
          venueId: input.venueId ?? null,
          // A private address is never public: only people who are in see it.
          locationReveal: input.privatePlace ? 'after_approval' : input.locationReveal,
          startsAt,
          endsAt,
          timezone: city.timezone,
          minSpots: input.minSpots,
          maxSpots: input.maxSpots,
          visibility: input.visibility,
          inviteLinkToken: inviteToken(),
          guestsCanInvite: input.guestsCanInvite ?? input.visibility === 'open',
          communityId: input.communityId ?? null,
          coverMediaId: input.coverMediaId ?? null,
          chatLink: input.chatLink ?? null,
          chatLinkSetByUserId: input.chatLink ? user.id : null,
          tags: { create: input.tagIds.map((tagId) => ({ tagId })) },
          ...paidFields,
        },
      });
      // Inside the transaction: if encryption is unavailable the event isn't created.
      if (input.privatePlace) await this.privatePlaces.set(tx, created.id, input.privatePlace);
      return created;
    });
    this.auditChatLink(user.id, event.id, null, input.chatLink ?? null);
    return this.detailById(event.id, user);
  }

  private templateFrom(
    input: Omit<EventInput, 'repeat' | 'startsAt'>,
    cityId: string,
  ): SeriesTemplate {
    return {
      title: input.title,
      description: input.description,
      hostNote: input.hostNote ?? null,
      arrivalNote: input.arrivalNote ?? null,
      dayPlan: input.dayPlan ?? null,
      cityId,
      venueId: input.venueId!,
      durationMinutes: input.durationMinutes,
      minSpots: input.minSpots,
      maxSpots: input.maxSpots,
      visibility: input.visibility,
      locationReveal: input.locationReveal,
      tagIds: input.tagIds,
      communityId: input.communityId ?? null,
      coverMediaId: input.coverMediaId ?? null,
      guestsCanInvite: input.guestsCanInvite ?? input.visibility === 'open',
    };
  }

  private async managedEvent(tx: Tx | PrismaService, id: string, user: User) {
    const event = await tx.event.findUnique({ where: { id }, include: { cohosts: true } });
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    if (!isManager(event, user.id)) throw new ForbiddenException({ code: 'not_event_host' });
    return event;
  }

  /** Screen 5.10. People who joined hear about time and place changes. */
  async update(user: User, id: string, input: EventUpdate): Promise<EventDetailDto> {
    await this.checkRefs(input);
    await this.checkOwnership(user, input);
    const prev = await this.prisma.$transaction((tx) => this.applyUpdate(tx, user, id, input));
    if (prev) this.auditChatLink(user.id, id, prev.value, input.chatLink ?? null);
    return this.detailById(id, user);
  }

  /**
   * One event's edit inside the caller's transaction: update() for a single
   * event, updateSeries() for every upcoming date together. Returns the chat link
   * as it was when the edit sets one, for the audit line.
   */
  private async applyUpdate(
    tx: Tx,
    user: User,
    id: string,
    input: EventUpdate,
  ): Promise<{ value: string | null } | null> {
    let chatLinkBefore: { value: string | null } | null = null;
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
    const event = await this.managedEvent(tx, id, user);
    if (!['draft', 'open', 'confirmed'].includes(event.status)) {
      throw new ConflictException({ code: 'event_not_editable' });
    }
    // An unchanged cover is not checked again: a co-host may not own it.
    if (input.coverMediaId !== event.coverMediaId) {
      await this.attachCover(tx, user, input.coverMediaId);
    }
    if (input.privatePlace && event.seriesId) {
      throw new ConflictException({ code: 'private_place_no_repeat' });
    }
    this.paid.assertEditable(event, input);
    // Stays hidden until people are in, whatever the host sends.
    const private_ = !!input.privatePlace || (event.venueId === null && !input.venueId);
    const locationReveal = private_ ? 'after_approval' : input.locationReveal;

    const startsAt = input.startsAt ? toMinute(new Date(input.startsAt)) : event.startsAt;
    const duration =
      input.durationMinutes ?? (event.endsAt.getTime() - event.startsAt.getTime()) / 60_000;
    const endsAt = new Date(startsAt.getTime() + duration * 60_000);
    const minSpots = input.minSpots ?? event.minSpots;
    const maxSpots = input.maxSpots ?? event.maxSpots;
    if (minSpots > maxSpots) throw new BadRequestException({ code: 'min_over_max' });
    if (maxSpots < event.committedCount) {
      throw new ConflictException({ code: 'max_below_taken', taken: event.committedCount });
    }
    await this.paid.assertMaxCoversOffers(tx, event, maxSpots);
    // Only a new start needs the lead time: the form sends the start with every
    // save, and a host fixing the details just before (or during) the event
    // must not be told to move it (B029).
    if (
      event.status !== 'draft' &&
      startsAt.getTime() !== event.startsAt.getTime() &&
      startsAt.getTime() < Date.now() + MIN_LEAD_MS
    ) {
      throw new BadRequestException({ code: 'starts_too_soon' });
    }
    // Read only when it decides something: the address has to be decrypted.
    const newAddress =
      !!input.privatePlace &&
      event.arrivalNote !== null &&
      input.arrivalNote === undefined &&
      event.venueId === null &&
      (await this.privatePlaces.address(id, tx)) !== input.privatePlace.address;
    const tagsBefore = input.tagIds
      ? (await tx.eventTag.findMany({ where: { eventId: id }, select: { tagId: true } })).map(
          (t) => t.tagId,
        )
      : [];

    await tx.event.update({
      where: { id },
      data: {
        title: input.title,
        description: input.description,
        hostNote: input.hostNote,
        arrivalNote: arrivalNoteAfterEdit(event, input, {
          locationReveal: locationReveal ?? event.locationReveal,
          newAddress,
        }),
        dayPlan: input.dayPlan,
        venueId: input.privatePlace ? null : input.venueId,
        locationReveal,
        visibility: input.visibility,
        startsAt,
        endsAt,
        minSpots,
        maxSpots,
        communityId: input.communityId,
        coverMediaId: input.coverMediaId,
        guestsCanInvite: input.guestsCanInvite,
        ...(input.chatLink !== undefined && {
          chatLink: input.chatLink,
          chatLinkSetByUserId: chatLinkSetter(event, input.chatLink, user.id),
        }),
        ...(event.status === 'draft' &&
          (input.priceCents !== undefined ||
            input.goNoGoHoursBefore !== undefined ||
            input.refundPolicy !== undefined ||
            event.allInPriceCents > 0) &&
          this.paid.fields(
            { ...input, repeat: event.seriesId ? 'weekly' : 'none' },
            startsAt,
            event,
          )),
        ...(input.tagIds && {
          tags: { deleteMany: {}, create: input.tagIds.map((tagId) => ({ tagId })) },
        }),
      },
    });

    // A cover removed or replaced leaves the bucket and the CDN, unless another
    // date of the series, the series template or anything else still shows it.
    if (input.coverMediaId !== undefined && input.coverMediaId !== event.coverMediaId) {
      await this.mediaPurge.purgeIfUnused(tx, event.coverMediaId);
    }

    if (input.privatePlace) await this.privatePlaces.set(tx, id, input.privatePlace);
    // The note was settled with the row above (arrivalNoteAfterEdit).
    else if (input.venueId) await purgePrivatePlaces(tx, { eventId: id }, 'keep');
    if (input.tagIds?.length) await this.applyQuietCategories(tx, id, input.tagIds, tagsBefore);

    if (input.chatLink !== undefined) chatLinkBefore = { value: event.chatLink };
    if (event.status === 'draft') return chatLinkBefore;
    await this.paid.onUpdated(tx, event, maxSpots);
    await this.vendorBookings.onEventChanged(tx, event);
    const changed: ('time' | 'venue')[] = [];
    if (
      startsAt.getTime() !== event.startsAt.getTime() ||
      endsAt.getTime() !== event.endsAt.getTime()
    ) {
      changed.push('time');
      await this.jobs.scheduleEventJobs(tx, { id, startsAt, endsAt });
    }
    if (input.privatePlace || (input.venueId && input.venueId !== event.venueId)) {
      changed.push('venue');
    }
    if (changed.length && event.committedCount > 0) {
      await this.outbox.add(
        tx,
        'notifications.event_changed',
        { type: 'event', id },
        {
          eventId: id,
          changed,
        },
      );
    }
    return chatLinkBefore;
  }

  /**
   * A tag added after people joined applies their "always go quietly to events
   * focused on ..." settings too, as it would have when they joined (B059). Only
   * ever makes people quieter; nobody is made more visible by an edit.
   *
   * Only a category the edit brings to the event counts: the form sends every
   * tag with each save, and someone who chose to be seen on an event that was
   * already in that category keeps their choice (C011, OQ-25).
   */
  private async applyQuietCategories(
    tx: Tx,
    eventId: string,
    tagIds: string[],
    tagsBefore: string[],
  ) {
    const categoriesOf = async (ids: string[]) =>
      ids.length
        ? (
            await tx.tag.findMany({
              where: { id: { in: ids } },
              select: { category: true },
              distinct: ['category'],
            })
          ).map((t) => t.category)
        : [];
    const before = new Set(await categoriesOf(tagsBefore));
    const added = (await categoriesOf(tagIds)).filter((c) => !before.has(c));
    for (const category of added) {
      await tx.participation.updateMany({
        where: {
          eventId,
          attendanceVisibility: { not: 'quiet' },
          user: { settings: { is: { quietByTagCategory: { path: [category], equals: true } } } },
        },
        data: { attendanceVisibility: 'quiet' },
      });
    }
  }

  /** Screen 5.6: draft to open. Free events have no go/no-go, so they stay open until they end. */
  async publish(user: User, id: string): Promise<EventDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const event = await this.managedEvent(tx, id, user);
      if (event.status !== 'draft') throw new ConflictException({ code: 'already_published' });
      if (event.startsAt.getTime() < Date.now() + MIN_LEAD_MS) {
        throw new BadRequestException({ code: 'starts_too_soon' });
      }
      // The host may have been removed or made a member since the draft was saved.
      if (event.communityId && !(await hostsCommunity(tx, event.communityId, event.hostUserId))) {
        throw new ForbiddenException({ code: 'not_community_host' });
      }
      await this.paid.assertPublishable(tx, event);
      await tx.event.update({ where: { id }, data: { status: 'open', publishedAt: new Date() } });
      await this.jobs.scheduleEventJobs(tx, event);
      await this.paid.onPublished(tx, event);
      if (event.communityId && event.visibility !== 'invite_link') {
        await this.outbox.add(
          tx,
          'notifications.community_event',
          { type: 'event', id },
          {
            eventId: id,
          },
        );
      }

      if (event.seriesId) {
        // The first occurrence may have been edited as a draft; later ones copy it.
        const tags = await tx.eventTag.findMany({ where: { eventId: id } });
        const template = seriesTemplateOf(
          event,
          tags.map((t) => t.tagId),
        );
        const before = await tx.eventSeries.findUnique({
          where: { id: event.seriesId },
          select: { template: true },
        });
        await tx.eventSeries.update({
          where: { id: event.seriesId },
          data: {
            firstStartsAt: event.startsAt,
            materializedUntil: event.startsAt,
            durationMinutes: template.durationMinutes,
            template: template as unknown as Prisma.InputJsonValue,
          },
        });
        // A cover the draft was edited away from is no longer the template's.
        const oldCover = (before?.template as { coverMediaId?: string | null } | null)
          ?.coverMediaId;
        if (oldCover && oldCover !== template.coverMediaId) {
          await this.mediaPurge.purgeIfUnused(tx, oldCover);
        }
        await this.outbox.add(
          tx,
          'platform.series_materialize',
          { type: 'series', id: event.seriesId },
          {
            seriesId: event.seriesId,
          },
        );
      }
    });
    return this.detailById(id, user);
  }

  /**
   * Free events can be cancelled any time before they start. Paid events (5.11): `expected` is
   * the refunds the host's sheet showed, checked under the event's lock before anything changes.
   */
  async cancel(
    user: User,
    id: string,
    reason?: string,
    expected: CancelExpectation = {},
  ): Promise<EventDetailDto> {
    cancelExpectationSent(expected);
    // Every place is given up in this one transaction, so a very large event needs
    // more than Prisma's 5 seconds, as a suspension does.
    const spots = await this.prisma.participation.count({
      where: {
        eventId: id,
        status: {
          in: ['going', 'requested', 'waitlisted', 'committed', 'hold_pending', 'held', 'captured'],
        },
      },
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
      const event = await this.managedEvent(tx, id, user);
      if (event.status === 'draft') {
        await tx.event.delete({ where: { id } });
        // Its cover goes with it, unless another event or a series still shows it.
        await this.mediaPurge.purgeIfUnused(tx, event.coverMediaId);
        return;
      }
      if (!['open', 'confirmed'].includes(event.status)) {
        throw new ConflictException({ code: 'event_not_cancellable' });
      }
      if (event.allInPriceCents > 0) {
        await this.paid.checkCancel(tx, id, event.status, expected);
      }
      await this.paid.onCancelled(tx, event);
      await this.vendorBookings.onEventEnded(tx, event.id, 'host_cancelled');
      await tx.event.update({
        where: { id },
        data: {
          status: 'cancelled_by_host',
          cancelledAt: new Date(),
          cancelReason: reason || null,
          // A cancelled event never shows its chat link; drop it with the address.
          chatLink: null,
          chatLinkSetByUserId: null,
        },
      });
      await purgePrivatePlaces(tx, { eventId: id }, 'clear');
      await this.jobs.cancelEventJobs(tx, id);
      await this.outbox.add(
        tx,
        'notifications.event_cancelled',
        { type: 'event', id },
        { eventId: id },
      );
      // A series whose dates were all cancelled gets no completion to ask for more
      // (D005); ask now. The hourly sweep (housekeeping.ts) is the backstop.
      if (event.seriesId) {
        await this.outbox.add(
          tx,
          'platform.series_materialize',
          { type: 'series', id: event.seriesId },
          { seriesId: event.seriesId },
        );
      }
    }, settleTxOptions(spots));
    const still = await this.prisma.event.findUnique({ where: { id } });
    if (!still) throw new NotFoundException({ code: 'draft_deleted' });
    return this.detailById(id, user);
  }

  async rotateInviteLink(user: User, id: string): Promise<EventDetailDto> {
    await this.managedEvent(this.prisma, id, user);
    await this.prisma.event.update({ where: { id }, data: { inviteLinkToken: inviteToken() } });
    return this.detailById(id, user);
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  summaries(events: SummaryEvent[], user?: User): Promise<EventSummaryDto[]> {
    return this.views.summaries(events, user);
  }

  /**
   * Screens 4.1 and 11.2. Drafts are visible to hosts only; invite-link events
   * need the token, an in-app invite, or an existing place on the list. Anything else is a 404,
   * so the page never confirms that a hidden event exists.
   */
  async detailBySlug(slug: string, user?: User, invite?: string): Promise<EventDetailDto> {
    const event = await this.prisma.event.findUnique({ where: { slug }, select: { id: true } });
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    return this.detailById(event.id, user, invite);
  }

  /**
   * The calendar file's revision: the same SEQUENCE the emailed copies carry
   * (notifier), so a download after a change replaces the older copy (B090).
   * Call after detailBySlug, which does the access check.
   */
  async calendarSequence(id: string): Promise<number> {
    const e = await this.prisma.event.findUniqueOrThrow({
      where: { id },
      select: { updatedAt: true },
    });
    return Math.floor(e.updatedAt.getTime() / 1000);
  }

  async detailById(id: string, user?: User, invite?: string): Promise<EventDetailDto> {
    const event = await this.prisma.event.findUnique({
      where: { id },
      include: { ...summaryInclude, series: { select: { rrule: true } } },
    });
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    // Moderators and admins (admins can do anything a moderator can).
    let staffCheck: Promise<boolean> | undefined;
    const staff = () =>
      (staffCheck ??= user
        ? this.prisma.userRole.count({ where: { userId: user.id } }).then((n) => n > 0)
        : Promise.resolve(false));
    // Removed by a moderator (ADR 0056): gone for everyone, its host included; staff
    // still see it, as the evidence behind the report.
    if (event.removedAt && !(await staff())) {
      throw new NotFoundException({ code: 'event_not_found' });
    }

    const ownRow = user
      ? await this.prisma.participation.findUnique({
          where: { eventId_userId: { eventId: id, userId: user.id } },
        })
      : null;
    let viewer = viewerFor(event, user?.id, ownRow);
    const manager = viewer.role === 'host';

    // One rule with the notifier (mayViewEvent). Payment history alone opens the
    // page only to read what happened to their money; joining again needs the
    // link or an invite, as join() checks.
    const visible = await mayViewEvent(event, viewer, {
      blockedWithHost:
        !!user && !manager && (await this.graph.isBlocked(user.id, event.hostUserId)),
      onList: isOnList(ownRow),
      paymentHistory: hasPaymentHistory(ownRow),
      hasInviteToken: !!invite && invite === event.inviteLinkToken,
      hasOpenInvite: async () => !!user && (await hasOpenInvite(this.prisma, id, user.id)),
    });
    // Staff read a reported or removed event as evidence (ADR 0056), even where
    // the rule above shuts them out (an invite-only event, a host who blocked
    // them). Read only, and built as for someone signed out: a place of their
    // own on the list (kept across a block) shows nothing more here, so the
    // address and the chat link stay hidden, and joining needs the link or an
    // invite, as join() checks. Each such read is audited.
    const evidence =
      !visible && (await staff()) && (!!event.removedAt || (await this.isReported(id)));
    if (!visible && !evidence) throw new NotFoundException({ code: 'event_not_found' });
    const joinNeedsInvite = visible === 'payment_history' || evidence;
    const own = evidence ? null : ownRow;
    const reader = evidence ? undefined : user;
    if (evidence) {
      viewer = viewerFor(event, undefined, null);
      await this.auditEvidenceRead(user!.id, id);
    } else if (event.removedAt && !manager) {
      // Only staff get past the removed check above, so a removed event that the
      // rule would show anyway (a public one) is still a staff read and audited.
      // Its own host, if staff, is reading their event, not evidence.
      await this.auditEvidenceRead(user!.id, id);
    }

    const [summary, going, pendingRequests] = await Promise.all([
      this.views.summary(event, reader),
      this.views.going(event, reader),
      manager
        ? this.prisma.participation.count({
            where: { eventId: id, status: 'requested', user: { status: 'active' } },
          })
        : 0,
    ]);

    let place: EventDetailDto['place'] = null;
    const exactPlace = canSeeExactPlace(event, viewer);
    if (event.privatePlace) {
      // The area is public (it's in the summary); the street address needs a host or a confirmed guest.
      const address = exactPlace ? await this.privatePlaces.address(id) : null;
      if (address) {
        place = {
          name: 'Private address',
          address,
          lat: event.privatePlace.areaLat,
          lng: event.privatePlace.areaLng,
        };
      }
    } else if (event.venueId && exactPlace) {
      const v = await this.venues.byId(event.venueId);
      place = v && { name: v.name, address: v.address, lat: v.lat, lng: v.lng };
    }
    return {
      ...summary,
      description: event.description,
      dayPlan: event.dayPlan ? event.dayPlan.split('\n') : [],
      arrivalNote: await this.arrivalNoteFor(event, viewer, user, staff),
      place,
      privateAreaName: manager ? (event.privatePlace?.areaName ?? null) : null,
      locationReveal: event.locationReveal === 'after_approval' ? 'after_approval' : 'public',
      going,
      attendanceVisibility: own?.attendanceVisibility ?? null,
      guestsCanInvite: event.guestsCanInvite,
      joinNeedsInvite,
      communityId: manager ? event.communityId : null,
      coverMediaId: manager ? event.coverMediaId : null,
      cancelReason: shownCancelReason(event),
      inviteLinkToken: manager ? event.inviteLinkToken : null,
      pendingRequests,
      venueId: manager ? event.venueId : null,
      seriesId: event.seriesId,
      repeat: repeatFromRrule(event.series?.rrule),
      // ADR 0047: null for everyone canSeeChatLink refuses, never an empty string.
      chatLink:
        event.chatLink &&
        canSeeChatLink(
          event,
          viewer,
          own,
          reader,
          manager ? null : await this.chatLinkOwners(event, reader),
        )
          ? event.chatLink
          : null,
      chatLinkSetBy:
        manager && event.chatLink && event.chatLinkSetByUserId
          ? await this.personById(event.chatLinkSetByUserId)
          : null,
      venueConfirmed: await this.vendorBookings.venueConfirmed(id, !!place && !event.privatePlace),
      photos: await this.recaps.eventPhotos(id, user?.id),
    };
  }

  /**
   * The arrival note, for whoever may read it (canSeeArrivalNote), and for staff
   * when the event is removed or has been reported: a report covers all of its text
   * (ADR 0062). A staff read is audited like any other evidence read; the place
   * itself stays hidden from them. Null does not say whether there is a note.
   */
  private async arrivalNoteFor(
    event: SummaryEvent,
    viewer: ViewerDto,
    user: User | undefined,
    staff: () => Promise<boolean>,
  ): Promise<string | null> {
    if (!event.arrivalNote) return null;
    if (canSeeArrivalNote(event, viewer)) return event.arrivalNote;
    if (!user || !(await staff())) return null;
    if (!event.removedAt && !(await this.isReported(event.id))) return null;
    await this.auditEvidenceRead(user.id, event.id);
    return event.arrivalNote;
  }

  private async personById(userId: string): Promise<PersonDto | null> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: personSelect });
    return u ? toPerson(u.profile, this.urls) : null;
  }

  /**
   * A staff read of an event they could open only as evidence (detailById): who
   * and which event, nothing else. Once per person and event per window, so
   * reloading the page does not fill the log.
   */
  private async auditEvidenceRead(actorId: string, eventId: string) {
    const since = new Date(Date.now() - EVIDENCE_READ_WINDOW_MS);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`evidence:${actorId}:${eventId}`}, 0))`;
      const recent = await tx.auditLogEntry.count({
        where: {
          actorId,
          action: 'admin.event_evidence_read',
          subjectType: 'event',
          subjectId: eventId,
          at: { gte: since },
        },
      });
      if (recent) return;
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'admin.event_evidence_read',
          subjectType: 'event',
          subjectId: eventId,
        },
      });
    });
  }

  /** Someone has reported this event, open or already ruled on (detailById, staff). */
  private async isReported(eventId: string): Promise<boolean> {
    return (
      (await this.prisma.report.count({ where: { targetType: 'event', targetId: eventId } })) > 0
    );
  }

  /**
   * What canSeeChatLink needs about the two accounts behind a link: the event's
   * host and whoever set the link (a co-host's link points into their group, not
   * the host's; second review of PR #52).
   */
  private async chatLinkOwners(
    event: {
      hostUserId: string;
      chatLinkSetByUserId: string | null;
      cohosts: { userId: string }[];
    },
    user: User | undefined,
  ): Promise<ChatLinkOwners> {
    const setterId = event.chatLinkSetByUserId;
    const ids = [event.hostUserId, ...(setterId ? [setterId] : [])];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true },
    });
    const status = (id: string) => rows.find((r) => r.id === id)?.status;
    return {
      hostStatus: status(event.hostUserId),
      setter: setterId
        ? {
            status: status(setterId),
            stillManages: isManager(event, setterId),
            // A block with the host already made the event a 404.
            blocked:
              !!user && setterId !== event.hostUserId
                ? await this.graph.isBlocked(user.id, setterId)
                : false,
          }
        : null,
    };
  }

  /** Audit trail for the chat link (logging-events.md): its type and host, never the link. */
  private auditChatLink(
    userId: string,
    eventId: string,
    before: string | null,
    after: string | null,
  ) {
    if ((before ?? null) === (after ?? null)) return;
    const summary = chatLinkSummary(after ?? before ?? '');
    this.securityEvents?.emit(SECURITY_EVENTS.chatLinkChanged, {
      userId,
      eventId,
      change: !after ? 'cleared' : before ? 'changed' : 'set',
      ...(summary ?? {}),
    });
  }

  /**
   * Set or clear the after-event chat link (ADR 0047). Hosts and co-hosts only,
   * before or after the event, so not through `update` (which locks once it's over).
   */
  async setChatLink(user: User, id: string, chatLink: string | null): Promise<EventDetailDto> {
    let before: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
      const event = await this.managedEvent(tx, id, user);
      if (
        chatLink &&
        !['draft', 'open', 'confirmed', 'completed', 'paid_out'].includes(event.status)
      ) {
        throw new ConflictException({ code: 'event_not_editable' });
      }
      await tx.event.update({
        where: { id },
        data: { chatLink, chatLinkSetByUserId: chatLinkSetter(event, chatLink, user.id) },
      });
      before = event.chatLink;
    });
    this.auditChatLink(user.id, id, before, chatLink);
    return this.detailById(id, user);
  }

  /** Screens 5.8 and 5.9. */
  async manage(user: User, id: string): Promise<ManageEventDto> {
    const row = await this.managedEvent(this.prisma, id, user);
    // Money goes to the person paid and nobody else: co-hosts manage the list
    // but see no payment states and no "didn't pay" section.
    const seesMoney = row.hostUserId === user.id && row.allInPriceCents > 0;
    // After a paid event the host who is paid sees everyone who held a spot at
    // the end, each once, split by where their payment stands
    // (afterEventPayment). Everyone else gets the list rule (countsAsThere):
    // after the event, the people who went; on a paid event, those who paid.
    const split = seesMoney && eventHasEnded(row);
    const [event, participations] = await Promise.all([
      this.detailById(id, user),
      this.prisma.participation.findMany({
        where: {
          eventId: id,
          OR: [
            // Requests from suspended accounts are left out; decide() refuses them (F009).
            { status: 'requested', user: { status: 'active' } },
            split ? { status: { in: ['going', 'attended'] } } : countsAsThereWhere(row),
          ],
        },
        include: { user: { select: personSelect } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const inviterIds = [
      ...new Set(participations.map((p) => p.invitedByUserId).filter((x): x is string => !!x)),
    ];
    const inviters = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: inviterIds } },
          select: { id: true, ...personSelect },
        })
      ).map((u) => [u.id, toPerson(u.profile, this.urls)]),
    );
    const checking = seesMoney
      ? await this.paid.checkingPayments(
          this.prisma,
          participations
            .filter((p) => afterEventPayment(p.paymentState) === 'unpaid')
            .map((p) => p.id),
        )
      : new Set<string>();
    const person = (p: (typeof participations)[number]) => toPerson(p.user.profile, this.urls);
    const attendee = (p: (typeof participations)[number]) => ({
      participationId: p.id,
      person: person(p),
      joinedAt: (p.committedAt ?? p.createdAt).toISOString(),
      invitedBy: p.invitedByUserId ? (inviters.get(p.invitedByUserId) ?? null) : null,
      paymentState: seesMoney ? p.paymentState : null,
      ...(checking.has(p.id) && { paymentChecking: true }),
    });
    const spots = participations.filter((p) => p.status !== 'requested');
    const group = (p: (typeof participations)[number]) =>
      split ? afterEventPayment(p.paymentState, checking.has(p.id)) : 'paid';
    const inGroup = (g: AfterEventPayment) => spots.filter((p) => group(p) === g).map(attendee);
    return {
      event,
      requests: participations
        .filter((p) => p.status === 'requested')
        .map((p) => ({
          participationId: p.id,
          person: person(p),
          note: p.requestNote,
          requestedAt: (p.requestedAt ?? p.createdAt).toISOString(),
        })),
      attendees: inGroup('paid'),
      unpaid: inGroup('unpaid'),
      pending: inGroup('pending'),
      refunded: inGroup('refunded'),
      lockedFields: [],
      venueBooking: await this.vendorBookings.manageView(id, user),
    };
  }

  /** Screens 3.1 to 3.4: upcoming public events, soonest first. */
  async explore(query: ExploreQuery, user?: User): Promise<EventPageDto> {
    const from = query.from ? new Date(query.from) : new Date();
    const to = query.to
      ? new Date(query.to)
      : new Date(from.getTime() + EXPLORE_DEFAULT_DAYS * 24 * 3600_000);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    let near: Prisma.EventWhereInput | undefined;
    if (query.lat !== undefined && query.lng !== undefined) {
      const point = Prisma.sql`ST_SetSRID(ST_MakePoint(${query.lng}, ${query.lat}), 4326)::geography`;
      const meters = query.radiusKm * 1000;
      const [venues, roundedVenues, areas] = await Promise.all([
        this.prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM venues WHERE ST_DWithin(location, ${point}, ${meters})`,
        // An event that hides its venue matches on the venue point rounded the way a
        // private area is (two decimals, ADR 0023), so moving the search circle about
        // can't find the venue. Rounding moves a point well under 1 km, so the wider
        // first test only narrows the rows for the index.
        this.prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM venues
          WHERE ST_DWithin(location, ${point}, ${meters + 1000})
            AND ST_DWithin(
              ST_SetSRID(ST_MakePoint(
                round(ST_X(location::geometry)::numeric, 2)::float8,
                round(ST_Y(location::geometry)::numeric, 2)::float8), 4326)::geography,
              ${point}, ${meters})`,
        // Private places match on their rounded area point, never the exact address.
        this.prisma.$queryRaw<{ id: string }[]>`
          SELECT event_id AS id FROM event_private_places
          WHERE ST_DWithin(ST_SetSRID(ST_MakePoint(area_lng, area_lat), 4326)::geography, ${point}, ${meters})`,
      ]);
      near = {
        OR: [
          { locationReveal: 'public', venueId: { in: venues.map((r) => r.id) } },
          {
            locationReveal: { not: 'public' },
            venueId: { in: roundedVenues.map((r) => r.id) },
          },
          { id: { in: areas.map((r) => r.id) } },
        ],
      };
    }

    // Hosts the viewer blocked, or who blocked them, are left out (T03).
    const blocked = user ? [...(await this.graph.blockedIds(user.id))] : [];
    const where: Prisma.EventWhereInput = {
      status: LIVE,
      visibility: { in: ['open', 'approval'] },
      // `to` is the start of the next day or week the clients ask for: an event
      // starting at that midnight belongs to it, not to this range (D024).
      startsAt: { gte: from, lt: to },
      ...(blocked.length && { hostUserId: { notIn: blocked } }),
      ...(query.tag && {
        tags: { some: { tag: { OR: [{ slug: query.tag }, { parent: { slug: query.tag } }] } } },
      }),
      ...(query.q && {
        OR: [
          { title: { contains: likeLiteral(query.q), mode: 'insensitive' } },
          { description: { contains: likeLiteral(query.q), mode: 'insensitive' } },
        ],
      }),
      AND: [
        ...(near ? [near] : []),
        ...(cursor
          ? [
              {
                OR: [
                  { startsAt: { gt: cursor.startsAt } },
                  { startsAt: cursor.startsAt, id: { gt: cursor.id } },
                ],
              },
            ]
          : []),
      ],
    };

    const rows = await this.prisma.event.findMany({
      where,
      include: summaryInclude,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: await this.summaries(page, user),
      nextCursor: rows.length > query.limit ? encodeCursor(page.at(-1)!) : null,
    };
  }

  /** Screen 8.1. */
  async plans(user: User, tab: 'going' | 'hosting' | 'past'): Promise<EventSummaryDto[]> {
    const now = new Date();
    // Hosting and Past read the person's own co-host and spot rows first, by
    // index, so the event query is an OR of indexed conditions. As relation
    // filters these became subqueries that Postgres can't combine with the host
    // index, so every load read the whole events table (D023).
    const cohosting = async () =>
      (
        await this.prisma.eventCohost.findMany({
          where: { userId: user.id },
          select: { eventId: true },
        })
      ).map((c) => c.eventId);
    const joinedIds = async () =>
      (
        await this.prisma.participation.findMany({
          where: { userId: user.id, status: { in: ['going', 'requested', 'attended'] } },
          select: { eventId: true },
        })
      ).map((p) => p.eventId);
    // Waitlisted people see the event under Going, to check on or leave the
    // waitlist (screen-inventory 8.1); it never counts as a past plan (B088).
    const upcomingJoined: Prisma.EventWhereInput = {
      participations: {
        some: {
          userId: user.id,
          status: { in: ['going', 'requested', 'waitlisted', 'attended'] },
        },
      },
    };
    let where: Prisma.EventWhereInput;
    if (tab === 'going') {
      where = { ...upcomingJoined, endsAt: { gte: now }, status: { not: 'draft' } };
    } else {
      const [cohosted, joined] = await Promise.all([
        cohosting(),
        tab === 'past' ? joinedIds() : [],
      ]);
      // Hosting: theirs or co-hosted. Past: those, or one they held a spot at.
      const involved = {
        OR: [{ hostUserId: user.id }, { id: { in: [...cohosted, ...joined] } }],
      };
      where =
        tab === 'hosting'
          ? // A draft whose date has passed stays here, so it can be moved or deleted (B089).
            { AND: [involved, { OR: [{ endsAt: { gte: now } }, { status: 'draft' }] }] }
          : { ...involved, endsAt: { lt: now }, status: { not: 'draft' } };
    }
    const rows = await this.prisma.event.findMany({
      // A removed event's text is not shown again, to its host or its guests (ADR 0056).
      where: { ...where, removedAt: null },
      include: summaryInclude,
      orderBy: { startsAt: tab === 'past' ? 'desc' : 'asc' },
      take: 100,
    });
    return this.summaries(rows, user);
  }

  // -------------------------------------------------------------------------
  // Series (screen 5.12)
  // -------------------------------------------------------------------------

  async series(user: User, seriesId: string): Promise<SeriesDto> {
    const series = await this.prisma.eventSeries.findUnique({ where: { id: seriesId } });
    if (!series || series.hostUserId !== user.id) {
      throw new NotFoundException({ code: 'series_not_found' });
    }
    const upcoming = await this.prisma.event.findMany({
      where: { seriesId, endsAt: { gte: new Date() }, removedAt: null },
      include: summaryInclude,
      orderBy: { startsAt: 'asc' },
    });
    return {
      id: series.id,
      repeat: repeatFromRrule(series.rrule) === 'biweekly' ? 'biweekly' : 'weekly',
      paused: series.pausedAt !== null,
      upcoming: await this.summaries(upcoming, user),
    };
  }

  /** Pausing stops new occurrences; ones already created stay until the host cancels them. */
  async setSeriesPaused(user: User, seriesId: string, paused: boolean): Promise<SeriesDto> {
    const series = await this.prisma.eventSeries.findUnique({ where: { id: seriesId } });
    if (!series || series.hostUserId !== user.id) {
      throw new NotFoundException({ code: 'series_not_found' });
    }
    // A series that has ended (a moderator's removal ends it, ADR 0056) makes no
    // new dates, so it does not claim to run again.
    if (!paused && series.activeUntil && series.activeUntil <= new Date()) {
      throw new ConflictException({ code: 'series_ended' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.eventSeries.update({
        where: { id: seriesId },
        data: { pausedAt: paused ? new Date() : null },
      });
      if (!paused) {
        await this.outbox.add(
          tx,
          'platform.series_materialize',
          { type: 'series', id: seriesId },
          {
            seriesId,
          },
        );
      }
    });
    return this.series(user, seriesId);
  }

  /**
   * Screen 5.12. Applies the change to the series template (so future dates get
   * it) and to every upcoming date already created, through the normal edit path,
   * so people who joined hear about time and place changes. All in one
   * transaction: if any date refuses the change (more people in than the new
   * maximum, say), nothing is changed, the template included (B030). The series
   * row is locked first, as the materializer does, then each date in start order.
   */
  async updateSeries(user: User, seriesId: string, input: SeriesUpdate): Promise<SeriesDto> {
    const found = await this.prisma.eventSeries.findUnique({ where: { id: seriesId } });
    if (!found || found.hostUserId !== user.id) {
      throw new NotFoundException({ code: 'series_not_found' });
    }
    await this.checkRefs(input);
    const kept = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM event_series WHERE id = ${seriesId}::uuid FOR UPDATE`;
        const series = await tx.eventSeries.findUniqueOrThrow({ where: { id: seriesId } });
        return this.applySeriesUpdate(tx, user, series, input);
      },
      { timeout: 30_000 },
    );
    return { ...(await this.series(user, seriesId)), ...kept };
  }

  private async applySeriesUpdate(
    tx: Tx,
    user: User,
    series: Prisma.EventSeriesGetPayload<object>,
    input: SeriesUpdate,
  ) {
    const seriesId = series.id;
    const template = series.template as unknown as SeriesTemplate;
    const next: SeriesTemplate = {
      ...template,
      title: input.title ?? template.title,
      description: input.description ?? template.description,
      // Null clears one; a template saved before December 2026 has none.
      hostNote: input.hostNote !== undefined ? input.hostNote : (template.hostNote ?? null),
      arrivalNote:
        input.arrivalNote !== undefined ? input.arrivalNote : (template.arrivalNote ?? null),
      dayPlan: input.dayPlan !== undefined ? input.dayPlan : (template.dayPlan ?? null),
      venueId: input.venueId ?? template.venueId,
      // The column is what the materializer reads; a template saved before the
      // publish fix may hold 0 here.
      durationMinutes: input.durationMinutes ?? series.durationMinutes,
      minSpots: input.minSpots ?? template.minSpots,
      maxSpots: input.maxSpots ?? template.maxSpots,
      tagIds: input.tagIds ?? template.tagIds,
    };
    if (next.minSpots > next.maxSpots) throw new BadRequestException({ code: 'min_over_max' });

    // A draft first date is edited too: publishing rebuilds the template from it,
    // so an edit that skipped it would be thrown away then (C012).
    const editable: EventStatus[] = ['draft', 'open', 'confirmed'];
    const upcoming = await tx.event.findMany({
      where: { seriesId, status: { in: editable }, startsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
    });
    const startTimeKept: string[] = [];
    const arrivalNoteKept: string[] = [];
    // Every date locked before any edit, by id (the one lock order, ADR 0049): each
    // edit then locks venue bookings, and locking dates one at a time between them
    // could deadlock with a venue answering on another date.
    const locked = await lockEvents(
      tx,
      upcoming.map((e) => e.id),
    );
    for (const e of upcoming) {
      // A date cancelled since the list was read is left alone rather than
      // failing the whole series edit.
      const status = locked.get(e.id);
      if (!status || !editable.includes(status as EventStatus)) continue;
      let startsAt: string | undefined;
      if (input.startTime) {
        const [h, m] = input.startTime.split(':').map(Number) as [number, number];
        const w = wallTimeIn(e.startsAt, e.timezone);
        const moved = zonedTimeToUtc({ ...w, hour: h, minute: m }, e.timezone);
        // A date the new time would put inside the lead time (today's, when the
        // time moves earlier) keeps its time and takes the rest of the edit; it is
        // reported back rather than failing every other date (C013).
        if (
          status !== 'draft' &&
          moved.getTime() !== e.startsAt.getTime() &&
          moved.getTime() < Date.now() + MIN_LEAD_MS
        ) {
          startTimeKept.push(e.id);
        } else {
          startsAt = moved.toISOString();
        }
      }
      // A note for a series that hides its place is written for the people going. A
      // date the host has since shown to everyone would give it to strangers, so that
      // date keeps what it has and is reported back. Clearing the note is always fine.
      // Not a draft: publishing makes the template from it, place and note alike, so
      // there the series itself is about to show its place.
      const skipNote =
        !!input.arrivalNote &&
        status !== 'draft' &&
        template.locationReveal !== 'public' &&
        e.locationReveal === 'public';
      if (skipNote) arrivalNoteKept.push(e.id);
      await this.applyUpdate(tx, user, e.id, {
        title: input.title,
        description: input.description,
        hostNote: input.hostNote,
        arrivalNote: skipNote ? undefined : input.arrivalNote,
        dayPlan: input.dayPlan,
        venueId: input.venueId,
        durationMinutes: input.durationMinutes,
        minSpots: input.minSpots,
        maxSpots: input.maxSpots,
        tagIds: input.tagIds,
        startsAt,
      });
    }

    let materializedUntil = series.materializedUntil;
    if (input.startTime) {
      const [h, m] = input.startTime.split(':').map(Number) as [number, number];
      const w = wallTimeIn(series.materializedUntil, series.timezone);
      materializedUntil = zonedTimeToUtc({ ...w, hour: h, minute: m }, series.timezone);
    }
    await tx.eventSeries.update({
      where: { id: seriesId },
      data: {
        template: next as unknown as Prisma.InputJsonValue,
        durationMinutes: next.durationMinutes,
        materializedUntil,
      },
    });
    return { startTimeKept, arrivalNoteKept };
  }
}
