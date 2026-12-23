import { t } from '@outpost/i18n';
import type { Env } from '../config/env.js';
import { MediaUrls } from '../media/media.js';
import { TAKEDOWN_COVER_PRIORITY } from '../moderation/report-filing.js';
import { shownCancelReason } from '../events/cancel-reason.js';
import { inboxBlocks, inboxPayload, inboxView } from '../notifications/inbox-view.js';
import type { StoredPayload } from '../notifications/notifications.service.js';
import type { Tx } from '../prisma/prisma.service.js';
import { hostEndedReason } from '../vendors/booking-rules.js';
import { companiesFor } from './companies.js';

/**
 * What goes into a copy of someone's data (ADR 0051, spec 2.6): what Outpost keeps
 * about them, plus what the app already shows them about other people, never more.
 * Every read names its columns; no row is ever spread into the file. The coverage
 * registry (export-coverage.ts) says where each column of each table went.
 */

/**
 * The file's "What isn't in this file" notes. The Your data screen shows the same
 * list through GET /v1/me/data-export, so the two cannot drift.
 */
export function notIncludedNotes(includeAddresses: boolean): string[] {
  return [
    t('dataExport.notIncluded.others'),
    t('dataExport.notIncluded.privateInterests'),
    t('dataExport.notIncluded.limits'),
    t('dataExport.notIncluded.recapFiles'),
    t('dataExport.notIncluded.lookups'),
    t('dataExport.notIncluded.secrets'),
    ...(includeAddresses ? [] : [t('dataExport.notIncluded.addresses')]),
  ];
}

/** A section longer than this fails the build: a short file is never sent. */
export const SECTION_ROW_LIMIT = 50_000;

export class SectionTooLarge extends Error {
  constructor(section: string) {
    super(`Data export section ${section} has more than ${SECTION_ROW_LIMIT} rows`);
  }
}

/** Checks a section's size. Reads ask for one row over the limit, so this can tell. */
export function capped<T>(section: string, rows: T[]): T[] {
  if (rows.length > SECTION_ROW_LIMIT) throw new SectionTooLarge(section);
  return rows;
}
const TAKE = SECTION_ROW_LIMIT + 1;

/**
 * Ids per `IN` list. Postgres allows 32,767 bind values in one statement and a
 * section can hold 50,000 rows, so a long list is read in pieces. Whether Prisma
 * splits long lists itself is UNVERIFIED; this does not depend on it.
 */
export const IN_CHUNK = 5_000;

/** Reads rows for a long list of ids, one chunk at a time, and joins the results. */
export async function inChunks<I, R>(
  ids: readonly I[],
  read: (chunk: I[]) => Promise<R[]>,
): Promise<R[]> {
  const out: R[] = [];
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    out.push(...(await read(unique.slice(i, i + IN_CHUNK))));
  }
  return out;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const label = (tag: { slug: string; labelI18n: unknown }) =>
  (tag.labelI18n as Record<string, string> | null)?.en ?? tag.slug;

/** Who is shown by name: active accounts with no block either way (as PeopleService does). */
interface People {
  name(id: string | null | undefined): { name: string; username: string } | string;
  /** Your own blocked list names people while their account is active and they haven't blocked you. */
  blockedName(id: string): { name: string; username: string } | string;
}

/** Private places whose street address the person asked for: own hosted events only. */
export interface AddressRequest {
  eventId: string;
  /** Position in events.hosted. */
  index: number;
}

export interface ExportData {
  /** The file without the decrypted addresses, which are added after the read. */
  doc: Record<string, unknown>;
  /** Hosted events with a private place, when addresses were asked for. */
  addresses: AddressRequest[];
  counts: { events: number; people: number; notifications: number };
}

/**
 * Reads everything for one person inside the caller's transaction
 * (RepeatableRead, so the sections agree with each other).
 */
export async function readExport(
  tx: Tx,
  userId: string,
  opts: { includeAddresses: boolean; env: Env; now: Date },
): Promise<ExportData> {
  const urls = new MediaUrls(opts.env);
  const someone = t('dataExport.someone');

  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      email: true,
      dateOfBirth: true,
      status: true,
      locale: true,
      createdAt: true,
      updatedAt: true,
      homeCity: { select: { name: true } },
      roles: { select: { role: true, grantedAt: true } },
    },
  });
  const waitlist = await tx.ageWaitlistEntry.findMany({
    where: { email: user.email },
    select: { policyVersion: true, createdAt: true },
  });
  const profile = await tx.profile.findUnique({
    where: { userId },
    select: {
      username: true,
      displayName: true,
      fullName: true,
      bio: true,
      pronouns: true,
      neighbourhood: true,
      newToCitySince: true,
      verificationStatus: true,
      openToPlansText: true,
      openToPlansUntil: true,
      createdAt: true,
      updatedAt: true,
      avatarMedia: { select: { id: true, mime: true, moderationStatus: true } },
    },
  });
  const settings = await tx.userSettings.findUnique({
    where: { userId },
    select: {
      defaultAttendanceVisibility: true,
      quietByTagCategory: true,
      notificationPrefs: true,
      weeklyDigestOptIn: true,
      updatedAt: true,
    },
  });
  const interests = await tx.userInterest.findMany({
    where: { userId },
    select: { tag: { select: { slug: true, labelI18n: true, category: true } } },
    take: TAKE,
  });
  const consents = await tx.consent.findMany({
    where: { userId },
    select: { purpose: true, policyVersion: true, grantedAt: true, withdrawnAt: true },
    orderBy: { grantedAt: 'asc' },
    take: TAKE,
  });
  // Empty until a policy is published (ADR 0052).
  const policiesAccepted = await tx.policyAcceptance.findMany({
    where: { userId },
    select: { document: true, version: true, acceptedAt: true },
    orderBy: { acceptedAt: 'asc' },
    take: TAKE,
  });
  const photos = await tx.media.findMany({
    where: { ownerId: userId },
    select: {
      id: true,
      purpose: true,
      mime: true,
      byteSize: true,
      width: true,
      height: true,
      moderationStatus: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: 'asc' },
    take: TAKE,
  });

  // Events ------------------------------------------------------------------
  const eventFields = {
    slug: true,
    title: true,
    description: true,
    hostNote: true,
    arrivalNote: true,
    dayPlan: true,
    locationReveal: true,
    startsAt: true,
    endsAt: true,
    timezone: true,
    minSpots: true,
    maxSpots: true,
    commitMode: true,
    visibility: true,
    guestsCanInvite: true,
    verifiedOnly: true,
    ageCategory: true,
    status: true,
    committedCount: true,
    publishedAt: true,
    cancelledAt: true,
    cancelReason: true,
    removedAt: true,
    chatLink: true,
    chatLinkSetByUserId: true,
    photosAllowed: true,
    priceCents: true,
    currency: true,
    feeBps: true,
    allInPriceCents: true,
    refundPolicy: true,
    goNoGoAt: true,
    confirmedAt: true,
    createdAt: true,
    updatedAt: true,
    id: true,
    city: { select: { name: true } },
    venue: { select: { name: true, address: true } },
    privatePlace: { select: { areaName: true, areaLat: true, areaLng: true, createdAt: true } },
    tags: { select: { tag: { select: { slug: true, labelI18n: true } } } },
    community: { select: { name: true, slug: true } },
    coverMedia: { select: { id: true, mime: true, moderationStatus: true } },
    seriesId: true,
  } as const;
  const hosted = capped(
    'events.hosted',
    await tx.event.findMany({
      where: { hostUserId: userId },
      select: eventFields,
      orderBy: { startsAt: 'asc' },
      take: TAKE,
    }),
  );
  const cohosting = capped(
    'events.cohosting',
    await tx.eventCohost.findMany({
      where: { userId },
      select: {
        event: {
          select: {
            id: true,
            slug: true,
            title: true,
            startsAt: true,
            endsAt: true,
            timezone: true,
            status: true,
            removedAt: true,
            chatLink: true,
            chatLinkSetByUserId: true,
          },
        },
      },
      take: TAKE,
    }),
  );
  const guestCounts = await inChunks(
    [...hosted, ...cohosting.map((c) => c.event)].map((e) => e.id),
    (ids) =>
      tx.participation.groupBy({
        by: ['eventId', 'status'],
        where: { eventId: { in: ids } },
        _count: { _all: true },
      }),
  );
  const guestsByEvent = new Map<string, [string, number][]>();
  for (const g of guestCounts) {
    const list = guestsByEvent.get(g.eventId) ?? [];
    list.push([g.status, g._count._all]);
    guestsByEvent.set(g.eventId, list);
  }
  // What the host asked a venue and what it answered, as the manage screen shows it
  // (ADR 0049). Never the venue's contact, its links, or anything staff recorded.
  const vendorRequests = capped(
    'events.vendorRequests',
    await inChunks(
      hosted.map((e) => e.id),
      (ids) =>
        tx.vendorBooking.findMany({
          where: { eventId: { in: ids } },
          select: {
            status: true,
            eventTitle: true,
            startsAt: true,
            endsAt: true,
            partyMin: true,
            partyMax: true,
            hostNote: true,
            shareHostEmail: true,
            askAt: true,
            respondBy: true,
            sentAt: true,
            answeredAt: true,
            declineReason: true,
            venueNote: true,
            endedReason: true,
            createdAt: true,
            updatedAt: true,
            venue: { select: { name: true } },
          },
          take: TAKE,
        }),
    ),
  );
  const countsFor = (eventId: string) => Object.fromEntries(guestsByEvent.get(eventId) ?? []);
  const series = capped(
    'events.series',
    await tx.eventSeries.findMany({
      where: { hostUserId: userId },
      select: {
        rrule: true,
        template: true,
        timezone: true,
        firstStartsAt: true,
        durationMinutes: true,
        activeUntil: true,
        pausedAt: true,
        materializedUntil: true,
        createdAt: true,
        updatedAt: true,
      },
      take: TAKE,
    }),
  );
  const joined = capped(
    'events.joined',
    await tx.participation.findMany({
      where: { userId },
      select: {
        status: true,
        attendanceVisibility: true,
        requestNote: true,
        requestedAt: true,
        decidedAt: true,
        committedAt: true,
        cancelledAt: true,
        paymentState: true,
        amountCents: true,
        waitlistPosition: true,
        offerExpiresAt: true,
        holdFixBy: true,
        createdAt: true,
        updatedAt: true,
        paymentMethod: { select: { brand: true, last4: true } },
        feedback: { select: { wouldGoAgain: true, privateNote: true, createdAt: true } },
        event: {
          select: {
            slug: true,
            title: true,
            startsAt: true,
            endsAt: true,
            timezone: true,
            status: true,
            removedAt: true,
            locationReveal: true,
            hostUserId: true,
            venue: { select: { name: true, address: true } },
            privatePlace: { select: { areaName: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: TAKE,
    }),
  );
  const invitesSent = capped(
    'events.invites.sent',
    await tx.eventInvite.findMany({
      where: { fromUserId: userId },
      select: {
        toUserId: true,
        createdAt: true,
        event: { select: { slug: true, title: true, startsAt: true, removedAt: true } },
      },
      take: TAKE,
    }),
  );
  const invitesReceived = capped(
    'events.invites.received',
    await tx.eventInvite.findMany({
      where: { toUserId: userId },
      select: {
        createdAt: true,
        event: { select: { slug: true, title: true, startsAt: true, removedAt: true } },
      },
      take: TAKE,
    }),
  );

  // Places, communities, announcements -----------------------------------------
  const venues = capped(
    'venuesAdded',
    await tx.venue.findMany({
      where: { createdById: userId },
      select: {
        name: true,
        address: true,
        isPublicPlace: true,
        accessibility: true,
        createdAt: true,
        city: { select: { name: true } },
      },
      take: TAKE,
    }),
  );
  const created = capped(
    'communities.created',
    await tx.community.findMany({
      where: { createdById: userId },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        neighbourhood: true,
        joinPolicy: true,
        memberListVisibility: true,
        chatLink: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        cityId: true,
        coverMedia: { select: { id: true, mime: true, moderationStatus: true } },
        tags: { select: { tag: { select: { slug: true, labelI18n: true } } } },
      },
      take: TAKE,
    }),
  );
  const cityNames = new Map(
    (
      await tx.city.findMany({
        where: { id: { in: created.map((c) => c.cityId) } },
        select: { id: true, name: true },
      })
    ).map((c) => [c.id, c.name]),
  );
  const memberships = capped(
    'communities.joined',
    await tx.communityMember.findMany({
      where: { userId },
      select: {
        role: true,
        status: true,
        privateFollow: true,
        joinedAt: true,
        community: { select: { id: true, slug: true, name: true } },
      },
      take: TAKE,
    }),
  );
  const memberCounts = await inChunks(
    [...created.map((c) => c.id), ...memberships.map((m) => m.community.id)],
    (ids) =>
      tx.communityMember.groupBy({
        by: ['communityId'],
        where: { communityId: { in: ids }, status: 'active' },
        _count: { _all: true },
      }),
  );
  const memberCountById = new Map(memberCounts.map((m) => [m.communityId, m._count._all]));
  const membersOf = (id: string) => memberCountById.get(id) ?? 0;
  const announcements = capped(
    'announcements',
    await tx.communityAnnouncement.findMany({
      where: { authorId: userId },
      select: {
        body: true,
        createdAt: true,
        deletedAt: true,
        community: { select: { name: true, slug: true } },
      },
      take: TAKE,
    }),
  );

  // People ------------------------------------------------------------------
  const friendships = capped(
    'people.friends',
    await tx.friendship.findMany({
      where: { OR: [{ userLowId: userId }, { userHighId: userId }] },
      select: { userLowId: true, userHighId: true, since: true },
      take: TAKE,
    }),
  );
  const savesMade = capped(
    'people.saved',
    await tx.personSave.findMany({
      where: { saverId: userId },
      select: { savedId: true, metAtEventId: true, createdAt: true },
      take: TAKE,
    }),
  );
  const savesReceived = capped(
    'people.savedYou',
    await tx.personSave.findMany({
      where: { savedId: userId },
      select: { saverId: true, createdAt: true },
      take: TAKE,
    }),
  );
  const crews = capped(
    'people.crews',
    await tx.crew.findMany({
      where: { ownerId: userId },
      select: {
        name: true,
        createdAt: true,
        members: { select: { userId: true, addedAt: true } },
      },
      take: TAKE,
    }),
  );
  const blocked = capped(
    'people.blocked',
    await tx.block.findMany({
      where: { blockerId: userId },
      select: { blockedId: true, createdAt: true },
      take: TAKE,
    }),
  );
  const muted = capped(
    'people.muted',
    await tx.inviteMute.findMany({
      where: { userId },
      select: { mutedUserId: true, createdAt: true },
      take: TAKE,
    }),
  );
  const friendIds = new Set(
    friendships.map((f) => (f.userLowId === userId ? f.userHighId : f.userLowId)),
  );
  const reports = capped(
    'reportsFiled',
    await tx.report.findMany({
      where: { reporterId: userId },
      select: {
        targetType: true,
        targetId: true,
        reason: true,
        details: true,
        createdAt: true,
        // Only to say which ones Outpost opened for an instant take-down (ADR 0050).
        priority: true,
      },
      take: TAKE,
    }),
  );
  // Recap photos the person added (ADR 0050); the files are listed under photos.
  const recapEvent = { select: { title: true, slug: true, removedAt: true } } as const;
  const recaps = capped(
    'recaps',
    await tx.recap.findMany({
      where: { uploaderId: userId },
      select: {
        audience: true,
        removedAt: true,
        removedReason: true,
        uploaderDeletedAt: true,
        createdAt: true,
        updatedAt: true,
        event: recapEvent,
      },
      orderBy: { createdAt: 'asc' },
      take: TAKE,
    }),
  );
  // Photos they asked to have taken down: theirs to see, nobody else's.
  const recapTakedowns = capped(
    'recapTakedowns',
    await tx.recapTakedown.findMany({
      where: { userId },
      select: { result: true, createdAt: true, recap: { select: { event: recapEvent } } },
      orderBy: { createdAt: 'asc' },
      take: TAKE,
    }),
  );
  const mentioned = new Set<string>([
    ...friendIds,
    ...savesMade.map((s) => s.savedId),
    ...savesReceived.map((s) => s.saverId),
    ...crews.flatMap((c) => c.members.map((m) => m.userId)),
    ...blocked.map((b) => b.blockedId),
    ...muted.map((m) => m.mutedUserId),
    ...invitesSent.map((i) => i.toUserId),
    ...reports.filter((r) => r.targetType === 'user').map((r) => r.targetId),
  ]);
  mentioned.delete(userId);
  const others = await inChunks([...mentioned], (ids) =>
    tx.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        status: true,
        profile: { select: { displayName: true, username: true } },
      },
    }),
  );
  const blocks = await inChunks([...mentioned], (ids) =>
    tx.block.findMany({
      where: {
        OR: [
          { blockerId: userId, blockedId: { in: ids } },
          { blockedId: userId, blockerId: { in: ids } },
        ],
      },
      select: { blockerId: true, blockedId: true },
    }),
  );
  const blockedEither = new Set(
    blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)),
  );
  const blockedMe = new Set(blocks.filter((b) => b.blockedId === userId).map((b) => b.blockerId));
  const byId = new Map(others.map((o) => [o.id, o]));
  const named = (id: string) => {
    const p = byId.get(id)?.profile;
    return p ? { name: p.displayName, username: p.username } : someone;
  };
  const people: People = {
    name: (id) => {
      if (!id) return someone;
      const o = byId.get(id);
      if (!o || o.status !== 'active' || blockedEither.has(id)) return someone;
      return named(id);
    },
    // Not named when they blocked you too, as on screen 7.3 (D002 review).
    blockedName: (id) =>
      byId.get(id)?.status === 'active' && !blockedMe.has(id) ? named(id) : someone,
  };
  // As on screen 7.1: friends, people you saved and people who saved you are
  // listed only while their account is active (PeopleService.myPeople).
  const shownActive = (id: string) => byId.get(id)?.status === 'active';
  const metAt = await inChunks(
    savesMade.map((s) => s.metAtEventId).filter((x): x is string => !!x),
    (ids) =>
      tx.event.findMany({
        where: { id: { in: ids }, removedAt: null },
        select: { id: true, title: true, slug: true },
      }),
  );
  const metAtById = new Map(metAt.map((e) => [e.id, e]));

  // Notifications, devices, reports, moderation, tags -------------------------
  // The rows the inbox shows, as it shows them: nothing about someone in a block.
  const inbox = await inboxBlocks(tx, userId);
  const notifications = capped(
    'notifications',
    await tx.notification.findMany({
      where: { userId, ...(inbox.hidden.length && { id: { notIn: inbox.hidden } }) },
      select: { kind: true, payload: true, readAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: TAKE,
    }),
  );
  const payloads = notifications.map((n) => n.payload as unknown as StoredPayload);
  const shownDifferently = {
    OR: [{ removedAt: { not: null } }, { hostUserId: { in: [...inbox.people] } }],
  };
  const rowEvent = { slug: true, id: true, hostUserId: true, removedAt: true } as const;
  const rowEvents = [
    ...(await inChunks(
      payloads.map((p) => p.eventSlug).filter((x): x is string => !!x),
      (slugs) =>
        tx.event.findMany({
          where: { slug: { in: slugs }, ...shownDifferently },
          select: rowEvent,
        }),
    )),
    ...(await inChunks(
      payloads.map((p) => p.eventId).filter((x): x is string => !!x),
      (ids) =>
        tx.event.findMany({
          where: { id: { in: ids }, ...shownDifferently },
          select: rowEvent,
        }),
    )),
  ];
  const view = inboxView(rowEvents, inbox.people);
  const devices = capped(
    'devices',
    await tx.pushToken.findMany({
      where: { userId },
      select: { platform: true, lastSeenAt: true, createdAt: true },
      take: TAKE,
    }),
  );
  const reportedEvents = await inChunks(
    reports.filter((r) => r.targetType === 'event').map((r) => r.targetId),
    (ids) =>
      tx.event.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, removedAt: true },
      }),
  );
  const reportedCommunities = await inChunks(
    reports.filter((r) => r.targetType === 'community').map((r) => r.targetId),
    (ids) =>
      tx.community.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
  );
  const ownAnnouncementIds = (
    await tx.communityAnnouncement.findMany({ where: { authorId: userId }, select: { id: true } })
  ).map((a) => a.id);
  const ownTargets: {
    targetType: 'user' | 'event' | 'community' | 'announcement';
    ids: string[];
  }[] = [
    { targetType: 'user', ids: [userId] },
    { targetType: 'event', ids: hosted.map((e) => e.id) },
    { targetType: 'community', ids: created.map((c) => c.id) },
    { targetType: 'announcement', ids: ownAnnouncementIds },
  ];
  const moderationRows: {
    action: string;
    targetType: string;
    targetId: string;
    createdAt: Date;
  }[] = [];
  for (const target of ownTargets) {
    moderationRows.push(
      ...(await inChunks(target.ids, (ids) =>
        tx.moderationAction.findMany({
          where: {
            // Never `dismiss`: it would say someone reported you (spec 2.6).
            action: { in: ['warn', 'remove_content', 'suspend', 'restore'] },
            targetType: target.targetType,
            targetId: { in: ids },
          },
          select: { action: true, targetType: true, targetId: true, createdAt: true },
          take: TAKE,
        }),
      )),
    );
  }
  moderationRows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const moderation = capped('moderation', moderationRows);
  const tagRequests = capped(
    'tagRequests',
    await tx.tagRequest.findMany({
      where: { requestedById: userId },
      select: { proposedLabel: true, category: true, reason: true, status: true, createdAt: true },
      take: TAKE,
    }),
  );

  // Money -------------------------------------------------------------------
  const cards = capped(
    'payments.cards',
    await tx.paymentMethod.findMany({
      where: { userId },
      select: {
        brand: true,
        last4: true,
        expMonth: true,
        expYear: true,
        isDefault: true,
        removedAt: true,
        createdAt: true,
      },
      take: TAKE,
    }),
  );
  const payments = capped(
    'payments.payments',
    await tx.payment.findMany({
      where: { participation: { userId } },
      select: {
        attempt: true,
        amountCents: true,
        serviceFeeCents: true,
        currency: true,
        status: true,
        captureBefore: true,
        failureCode: true,
        capturedAt: true,
        canceledAt: true,
        createdAt: true,
        updatedAt: true,
        event: { select: { title: true, slug: true, removedAt: true } },
        refunds: {
          select: {
            amountCents: true,
            reason: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        disputes: {
          select: {
            amountCents: true,
            status: true,
            reason: true,
            evidenceDueBy: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: TAKE,
    }),
  );
  const payoutAccount = await tx.paymentAccount.findUnique({
    where: { userId },
    select: {
      status: true,
      detailsSubmitted: true,
      payoutsEnabled: true,
      trustedOverride: true,
      createdAt: true,
      updatedAt: true,
      transfers: {
        select: {
          part: true,
          amountCents: true,
          reversedCents: true,
          reversalCents: true,
          currency: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          event: { select: { title: true, slug: true } },
        },
        take: TAKE,
      },
    },
  });

  // Access history (audit log: subject is this person; ids and counts only) ----
  const audit = capped(
    'accessHistory',
    await tx.auditLogEntry.findMany({
      where: {
        subjectType: 'user',
        subjectId: userId,
        OR: [
          { action: 'sensitive_interests.read' },
          { action: { startsWith: 'data_export.' } },
          { action: { in: ['role.granted', 'role.revoked'] } },
          { action: { in: ['payouts.trust_granted', 'payouts.trust_revoked'] } },
        ],
      },
      select: { action: true, metadata: true, at: true },
      orderBy: { at: 'asc' },
      take: TAKE,
    }),
  );
  const reads = new Map<string, { purpose: string; month: string; reads: number }>();
  const history: { action: string; at: string | null; role?: string; format?: string }[] = [];
  for (const a of audit) {
    const meta = (a.metadata ?? {}) as Record<string, unknown>;
    if (a.action === 'sensitive_interests.read') {
      const purpose = typeof meta.purpose === 'string' ? meta.purpose : 'unknown';
      const month = a.at.toISOString().slice(0, 7);
      const key = `${purpose}|${month}`;
      const row = reads.get(key) ?? { purpose, month, reads: 0 };
      row.reads += 1;
      reads.set(key, row);
      continue;
    }
    history.push({
      action: a.action,
      at: iso(a.at),
      ...(typeof meta.role === 'string' && { role: meta.role }),
      ...(typeof meta.format === 'string' && { format: meta.format }),
    });
  }

  // Assemble ----------------------------------------------------------------
  const removedTitle = (e: { title: string; removedAt: Date | null }) =>
    e.removedAt ? null : e.title;
  const doc: Record<string, unknown> = {
    format: 'outpost-data-export',
    formatVersion: 1,
    generatedAt: iso(opts.now),
    account: {
      email: user.email,
      dateOfBirth: day(user.dateOfBirth),
      status: user.status,
      language: user.locale,
      homeCity: user.homeCity?.name ?? null,
      createdAt: iso(user.createdAt),
      updatedAt: iso(user.updatedAt),
      roles: user.roles.map((r) => ({ role: r.role, grantedAt: iso(r.grantedAt) })),
      ageWaitlist: waitlist.map((w) => ({
        policyVersion: w.policyVersion,
        joinedAt: iso(w.createdAt),
      })),
    },
    profile: profile && {
      username: profile.username,
      displayName: profile.displayName,
      fullName: profile.fullName,
      bio: profile.bio,
      pronouns: profile.pronouns,
      neighbourhood: profile.neighbourhood,
      newToCitySince: day(profile.newToCitySince),
      verificationStatus: profile.verificationStatus,
      photo: urls.url(profile.avatarMedia),
      openToPlans: profile.openToPlansText,
      openToPlansUntil: iso(profile.openToPlansUntil),
      createdAt: iso(profile.createdAt),
      updatedAt: iso(profile.updatedAt),
    },
    settings: settings && {
      defaultAttendanceVisibility: settings.defaultAttendanceVisibility,
      quietByTagCategory: settings.quietByTagCategory,
      notificationPrefs: settings.notificationPrefs,
      weeklyDigestOptIn: settings.weeklyDigestOptIn,
      updatedAt: iso(settings.updatedAt),
    },
    interests: interests.map((i) => ({ interest: label(i.tag), category: i.tag.category })),
    privateInterests: t('dataExport.privateInterests'),
    consents: [
      ...consents.map((c) => ({
        purpose: c.purpose,
        policyVersion: c.policyVersion,
        grantedAt: iso(c.grantedAt),
        withdrawnAt: iso(c.withdrawnAt),
      })),
      // The terms or privacy notice they agreed to; agreeing can't be withdrawn.
      ...policiesAccepted.map((p) => ({
        purpose: p.document,
        policyVersion: p.version,
        grantedAt: iso(p.acceptedAt),
        withdrawnAt: null,
      })),
    ],
    photos: photos.map((p) => ({
      purpose: p.purpose,
      type: p.mime,
      bytes: p.byteSize,
      width: p.width,
      height: p.height,
      status: p.moderationStatus,
      createdAt: iso(p.createdAt),
      updatedAt: iso(p.updatedAt),
      // A recap photo has no public address (ADR 0050): the app shows it.
      link: p.purpose === 'recap' ? null : urls.url(p),
    })),
    recaps: recaps.map((r) => ({
      event: removedTitle(r.event),
      eventSlug: r.event.removedAt ? null : r.event.slug,
      audience: r.audience,
      addedAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
      removedAt: iso(r.removedAt),
      removedBecause: r.removedReason,
      deletedByYouAt: iso(r.uploaderDeletedAt),
    })),
    recapTakedowns: recapTakedowns.map((t) => ({
      event: removedTitle(t.recap.event),
      result: t.result,
      askedAt: iso(t.createdAt),
    })),
    events: {
      hosted: hosted.map((e) => ({
        slug: e.slug,
        title: e.title,
        description: e.description,
        hostNote: e.hostNote,
        arrivalNote: e.arrivalNote,
        dayPlan: e.dayPlan,
        city: e.city.name,
        community: e.community?.name ?? null,
        venue: e.venue && { name: e.venue.name, address: e.venue.address },
        privatePlace: e.privatePlace && {
          area: e.privatePlace.areaName,
          areaLat: e.privatePlace.areaLat,
          areaLng: e.privatePlace.areaLng,
          addedAt: iso(e.privatePlace.createdAt),
        },
        locationReveal: e.locationReveal,
        startsAt: iso(e.startsAt),
        endsAt: iso(e.endsAt),
        timezone: e.timezone,
        repeats: e.seriesId !== null,
        minSpots: e.minSpots,
        maxSpots: e.maxSpots,
        commitMode: e.commitMode,
        visibility: e.visibility,
        guestsCanInvite: e.guestsCanInvite,
        verifiedOnly: e.verifiedOnly,
        ageCategory: e.ageCategory,
        status: e.status,
        committedCount: e.committedCount,
        publishedAt: iso(e.publishedAt),
        cancelledAt: iso(e.cancelledAt),
        cancelReason: shownCancelReason(e),
        removedByOutpostAt: iso(e.removedAt),
        chatLink: e.chatLink,
        chatLinkSetByYou: e.chatLinkSetByUserId === null ? null : e.chatLinkSetByUserId === userId,
        // Recap photos switched on or off; null is the default for the event.
        photosAllowed: e.photosAllowed,
        priceCents: e.priceCents,
        currency: e.currency,
        feeBps: e.feeBps,
        allInPriceCents: e.allInPriceCents,
        refundPolicy: e.refundPolicy,
        goNoGoAt: iso(e.goNoGoAt),
        confirmedAt: iso(e.confirmedAt),
        createdAt: iso(e.createdAt),
        updatedAt: iso(e.updatedAt),
        tags: e.tags.map((x) => label(x.tag)),
        coverPhoto: urls.url(e.coverMedia),
        people: countsFor(e.id),
      })),
      vendorRequests: vendorRequests
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => ({
          place: r.venue.name,
          status: r.status,
          eventTitle: r.eventTitle,
          startsAt: iso(r.startsAt),
          endsAt: iso(r.endsAt),
          partyMin: r.partyMin,
          partyMax: r.partyMax,
          yourNote: r.hostNote,
          shareYourEmail: r.shareHostEmail,
          askAt: iso(r.askAt),
          respondBy: iso(r.respondBy),
          sentAt: iso(r.sentAt),
          answeredAt: iso(r.answeredAt),
          declineReason: r.declineReason,
          venueNote: r.venueNote,
          // The host's own export: a venue's flag reads as a plain no here too.
          endedReason: hostEndedReason(r),
          createdAt: iso(r.createdAt),
          updatedAt: iso(r.updatedAt),
        })),
      series: series.map((s) => ({
        repeatRule: s.rrule,
        template: s.template,
        timezone: s.timezone,
        firstStartsAt: iso(s.firstStartsAt),
        durationMinutes: s.durationMinutes,
        activeUntil: iso(s.activeUntil),
        pausedAt: iso(s.pausedAt),
        materializedUntil: iso(s.materializedUntil),
        createdAt: iso(s.createdAt),
        updatedAt: iso(s.updatedAt),
      })),
      cohosting: cohosting.map(({ event: e }) => ({
        slug: e.slug,
        title: removedTitle(e),
        startsAt: iso(e.startsAt),
        endsAt: iso(e.endsAt),
        timezone: e.timezone,
        status: e.status,
        chatLinkSetByYou: e.chatLinkSetByUserId === userId,
        people: countsFor(e.id),
      })),
      joined: joined.map((p) => {
        const e = p.event;
        // As on the event page (canSeeLocation): the public venue once it's shown to
        // you. Never the host, never a private street address.
        const seesPlace =
          e.locationReveal === 'public' || p.status === 'going' || p.status === 'attended';
        return {
          slug: e.removedAt ? null : e.slug,
          title: removedTitle(e),
          removedByOutpost: e.removedAt !== null,
          startsAt: iso(e.startsAt),
          endsAt: iso(e.endsAt),
          timezone: e.timezone,
          eventStatus: e.status,
          venue: seesPlace && e.venue ? { name: e.venue.name, address: e.venue.address } : null,
          area: seesPlace ? (e.privatePlace?.areaName ?? null) : null,
          yourStatus: p.status,
          attendanceVisibility: p.attendanceVisibility,
          yourNote: p.requestNote,
          requestedAt: iso(p.requestedAt),
          decidedAt: iso(p.decidedAt),
          committedAt: iso(p.committedAt),
          cancelledAt: iso(p.cancelledAt),
          paymentState: p.paymentState,
          amountCents: p.amountCents,
          card: p.paymentMethod && { brand: p.paymentMethod.brand, last4: p.paymentMethod.last4 },
          waitlistPosition: p.waitlistPosition,
          offerExpiresAt: iso(p.offerExpiresAt),
          holdFixBy: iso(p.holdFixBy),
          joinedAt: iso(p.createdAt),
          updatedAt: iso(p.updatedAt),
          feedback: p.feedback && {
            wouldGoAgain: p.feedback.wouldGoAgain,
            note: p.feedback.privateNote,
            createdAt: iso(p.feedback.createdAt),
          },
        };
      }),
      // No status (a block dismisses pending invites) and no sender on received ones.
      invites: {
        sent: invitesSent.map((i) => ({
          event: removedTitle(i.event),
          eventStartsAt: iso(i.event.startsAt),
          to: people.name(i.toUserId),
          sentAt: iso(i.createdAt),
        })),
        received: invitesReceived.map((i) => ({
          event: removedTitle(i.event),
          eventStartsAt: iso(i.event.startsAt),
          receivedAt: iso(i.createdAt),
        })),
      },
    },
    venuesAdded: venues.map((v) => ({
      name: v.name,
      address: v.address,
      city: v.city.name,
      publicPlace: v.isPublicPlace,
      accessibility: v.accessibility,
      addedAt: iso(v.createdAt),
    })),
    communities: {
      created: created.map((c) => ({
        slug: c.slug,
        name: c.name,
        description: c.description,
        city: cityNames.get(c.cityId) ?? null,
        neighbourhood: c.neighbourhood,
        joinPolicy: c.joinPolicy,
        memberListVisibility: c.memberListVisibility,
        chatLink: c.chatLink,
        status: c.status,
        createdAt: iso(c.createdAt),
        updatedAt: iso(c.updatedAt),
        coverPhoto: urls.url(c.coverMedia),
        tags: c.tags.map((x) => label(x.tag)),
        members: membersOf(c.id),
      })),
      joined: memberships.map((m) => ({
        slug: m.community.slug,
        name: m.community.name,
        yourRole: m.role,
        status: m.status,
        privateFollow: m.privateFollow,
        joinedAt: iso(m.joinedAt),
        members: membersOf(m.community.id),
      })),
    },
    announcements: announcements.map((a) => ({
      community: a.community.name,
      body: a.body,
      postedAt: iso(a.createdAt),
      deletedAt: iso(a.deletedAt),
    })),
    people: {
      friends: friendships
        .map((f) => ({ id: f.userLowId === userId ? f.userHighId : f.userLowId, since: f.since }))
        .filter((f) => shownActive(f.id))
        .map((f) => ({ person: people.name(f.id), since: iso(f.since) })),
      saved: savesMade
        .filter((s) => !friendIds.has(s.savedId) && shownActive(s.savedId))
        .map((s) => ({
          person: people.name(s.savedId),
          metAt: (s.metAtEventId ? metAtById.get(s.metAtEventId)?.title : null) ?? null,
          savedAt: iso(s.createdAt),
        })),
      savedYou: savesReceived
        .filter((s) => !friendIds.has(s.saverId) && shownActive(s.saverId))
        .map((s) => ({ person: people.name(s.saverId), savedAt: iso(s.createdAt) })),
      crews: crews.map((c) => ({
        name: c.name,
        createdAt: iso(c.createdAt),
        members: c.members.map((m) => ({ person: people.name(m.userId), addedAt: iso(m.addedAt) })),
      })),
      blocked: blocked.map((b) => ({
        person: people.blockedName(b.blockedId),
        blockedAt: iso(b.createdAt),
      })),
      muted: muted.map((m) => ({ person: people.name(m.mutedUserId), mutedAt: iso(m.createdAt) })),
    },
    notifications: notifications.map((n, i) => ({
      kind: n.kind,
      payload: inboxPayload(payloads[i]!, view),
      readAt: iso(n.readAt),
      createdAt: iso(n.createdAt),
    })),
    devices: devices.map((d) => ({
      platform: d.platform,
      lastSeenAt: iso(d.lastSeenAt),
      addedAt: iso(d.createdAt),
    })),
    // What it was about, why and your words. Never the outcome.
    reportsFiled: reports.map((r) => {
      let about: unknown = null;
      if (r.targetType === 'user') about = people.name(r.targetId);
      if (r.targetType === 'event') {
        const e = reportedEvents.find((x) => x.id === r.targetId);
        about = e ? removedTitle(e) : null;
      }
      if (r.targetType === 'community') {
        about = reportedCommunities.find((x) => x.id === r.targetId)?.name ?? null;
      }
      return {
        type: r.targetType,
        about,
        reason: r.reason,
        yourWords: r.details,
        reportedAt: iso(r.createdAt),
        // A photo you asked to take down came down at once: Outpost opened this
        // report so our team can check it. You didn't write it.
        note: r.priority === TAKEDOWN_COVER_PRIORITY ? t('dataExport.takedownReport') : null,
      };
    }),
    moderation: moderation.map((m) => ({
      action: m.action,
      on: m.targetType === 'user' ? 'your account' : m.targetType,
      about:
        m.targetType === 'event'
          ? (hosted.find((e) => e.id === m.targetId)?.title ?? null)
          : m.targetType === 'community'
            ? (created.find((c) => c.id === m.targetId)?.name ?? null)
            : null,
      at: iso(m.createdAt),
    })),
    tagRequests: tagRequests.map((r) => ({
      label: r.proposedLabel,
      category: r.category,
      reason: r.reason,
      status: r.status,
      requestedAt: iso(r.createdAt),
    })),
    payments: {
      cards: cards.map((c) => ({
        brand: c.brand,
        last4: c.last4,
        expMonth: c.expMonth,
        expYear: c.expYear,
        default: c.isDefault,
        removedAt: iso(c.removedAt),
        addedAt: iso(c.createdAt),
      })),
      payments: payments.map((p) => ({
        event: removedTitle(p.event),
        attempt: p.attempt,
        amountCents: p.amountCents,
        serviceFeeCents: p.serviceFeeCents,
        currency: p.currency,
        status: p.status,
        captureBefore: iso(p.captureBefore),
        failure: p.failureCode ? 'declined' : null,
        capturedAt: iso(p.capturedAt),
        canceledAt: iso(p.canceledAt),
        createdAt: iso(p.createdAt),
        updatedAt: iso(p.updatedAt),
        refunds: p.refunds.map((r) => ({
          amountCents: r.amountCents,
          reason: r.reason,
          status: r.status,
          createdAt: iso(r.createdAt),
          updatedAt: iso(r.updatedAt),
        })),
        disputes: p.disputes.map((d) => ({
          amountCents: d.amountCents,
          status: d.status,
          reason: d.reason,
          evidenceDueBy: iso(d.evidenceDueBy),
          createdAt: iso(d.createdAt),
          updatedAt: iso(d.updatedAt),
        })),
      })),
    },
    payouts: payoutAccount && {
      status: payoutAccount.status,
      detailsSubmitted: payoutAccount.detailsSubmitted,
      payoutsEnabled: payoutAccount.payoutsEnabled,
      trustedForEarlyPayout: payoutAccount.trustedOverride,
      createdAt: iso(payoutAccount.createdAt),
      updatedAt: iso(payoutAccount.updatedAt),
      transfers: capped('payouts.transfers', payoutAccount.transfers).map((x) => ({
        event: x.event.title,
        part: x.part,
        amountCents: x.amountCents,
        reversedCents: x.reversedCents,
        reversalCents: x.reversalCents,
        currency: x.currency,
        status: x.status,
        createdAt: iso(x.createdAt),
        updatedAt: iso(x.updatedAt),
      })),
    },
    accessHistory: {
      privateInterestReads: [...reads.values()],
      events: history,
    },
    companies: companiesFor(opts.env),
    notIncluded: notIncludedNotes(opts.includeAddresses),
  };

  const peopleCount = new Set([
    ...[...friendIds].filter(shownActive),
    ...savesMade.filter((s) => shownActive(s.savedId)).map((s) => s.savedId),
  ]).size;
  return {
    doc,
    addresses: opts.includeAddresses
      ? hosted
          .map((e, index) => ({ eventId: e.id, index, has: e.privatePlace !== null }))
          .filter((a) => a.has)
          .map(({ eventId, index }) => ({ eventId, index }))
      : [],
    counts: {
      events: hosted.length + joined.length,
      people: peopleCount,
      notifications: notifications.length,
    },
  };
}

/** Puts decrypted street addresses into the hosted events that have them (own events only). */
export function withAddresses(
  doc: Record<string, unknown>,
  addresses: { index: number; address: string }[],
): void {
  const hosted = (doc.events as { hosted: { privatePlace: Record<string, unknown> | null }[] })
    .hosted;
  for (const { index, address } of addresses) {
    const place = hosted[index]?.privatePlace;
    if (place) place.streetAddress = address;
  }
}
