import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { SecurityEvents } from '../common/logging.js';
import { lockTakedowns } from './recap-locks.js';
import { eventHasEnded, isManager } from '../events/event-view.js';
import { lockEvents } from '../events/event-locks.js';
import { EventsService } from '../events/events.service.js';
import type { Prisma, User } from '../generated/prisma/client.js';
import { MediaService } from '../media/media.js';
import { MediaPurgeQueue } from '../media/purge.js';
import { fileReport, lockReporter, TAKEDOWN_COVER_PRIORITY } from '../moderation/report-filing.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { SocialGraph } from '../social/graph.js';
import { RecapAccess, recapInclude, type RecapEvent } from './recap-access.js';
import { awaitingStaff, purgeForUploader } from './recap-moderation.js';
import {
  addClosesAt,
  communitySharingAllowed,
  galleryOpen,
  photosOn,
  RECAP_LIMITS,
  recapState,
  seesInCommunity,
  takeDownOutcome,
} from './recap-policy.js';
import type {
  CommunityRecapsDto,
  MyRecapsDto,
  RecapDto,
  RecapGalleryDto,
  TakeDownResultDto,
} from './recaps.dto.js';

/** The same cursor shape as the event lists: the sort key and the id, base64url. */
function encodeCursor(r: { createdAt: Date; id: string }) {
  return Buffer.from(`${r.createdAt.toISOString()}|${r.id}`).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(iso ?? '');
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new BadRequestException({ code: 'bad_cursor' });
  }
  return { createdAt, id };
}

const before = (c: { createdAt: Date; id: string } | null): Prisma.RecapWhereInput =>
  c
    ? { OR: [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }] }
    : {};

const OPEN_REPORT = ['open', 'in_review'] as const;

/**
 * Take-down requests per person per day that need a moderator (a hold, or a report
 * on a photo a moderator kept). Past it the answer is `takedown_cap_reached`; the
 * person can still use the normal report, under its own daily cap.
 */
export const TAKEDOWN_REVIEWS_PER_DAY = 10;

export { TAKEDOWN_COVER_PRIORITY };

/** One person's take-downs queue on a lock: give a waiting one time to start. */
const TAKEDOWN_TX = { maxWait: 10_000, timeout: 10_000 };

/** Event recap photos (screen 4.14, ADR 0050). Every rule is in recap-policy.ts. */
@Injectable()
export class RecapsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RecapAccess,
    private readonly graph: SocialGraph,
    private readonly media: MediaService,
    private readonly mediaPurge: MediaPurgeQueue,
    private readonly outbox: OutboxService,
    private readonly events: EventsService,
    private readonly security: SecurityEvents,
  ) {}

  /** 404 for an event this person can't see; 403 when they can but weren't there. */
  private async eventFor(eventId: string, user: User, client: Tx | PrismaService = this.prisma) {
    const e = await this.access.loadEvent(eventId, client);
    if (!e || e.removedAt) throw new NotFoundException({ code: 'event_not_found' });
    const a = await this.access.access(e, user.id);
    if (!a.visible) throw new NotFoundException({ code: 'event_not_found' });
    if (!a.role) throw new ForbiddenException({ code: 'not_at_event' });
    return { e, role: a.role, own: a.own };
  }

  private async context(e: RecapEvent, user: User, role: 'host' | 'guest' | 'community' | null) {
    const [friends, blocked] = await Promise.all([
      this.graph.friendIds(user.id),
      this.graph.blockedIds(user.id),
    ]);
    return { viewerId: user.id, role, friends, blocked, event: e };
  }

  async gallery(user: User, eventId: string, cursor?: string): Promise<RecapGalleryDto> {
    const { e, role, own } = await this.eventFor(eventId, user);
    const c = decodeCursor(cursor);
    const open = galleryOpen(e, await this.access.hostTeamActive(e));
    const ctx = await this.context(e, user, role);
    // Others' photos: visible ones by active accounts, and for guests none across a
    // block. Hosts see blocked uploaders' photos, without the name. Own photos in
    // every state, also while the gallery is closed.
    const others: Prisma.RecapWhereInput = {
      uploaderId: role === 'guest' ? { notIn: [...ctx.blocked] } : undefined,
      removedAt: null,
      heldAt: null,
      media: { moderationStatus: 'approved' },
      uploader: { status: 'active' },
    };
    const rows = await this.prisma.recap.findMany({
      where: {
        eventId,
        AND: [before(c), { OR: [{ uploaderId: user.id }, ...(open ? [others] : [])] }],
      },
      include: recapInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECAP_LIMITS.pageSize + 1,
    });
    const page = rows.slice(0, RECAP_LIMITS.pageSize);
    const attendance = await this.access.attendanceOf(
      eventId,
      page.map((r) => r.uploaderId),
    );
    const add = await this.access.addState(e, user.id, open);
    const sharing = communitySharingAllowed(e);
    return {
      open,
      items: await this.access.presentAll(page, { ...ctx, attendance }),
      nextCursor: rows.length > RECAP_LIMITS.pageSize ? encodeCursor(page.at(-1)!) : null,
      canAdd: add.canAdd,
      addClosesAt: add.closes.toISOString(),
      remaining: add.remaining,
      communityAudienceAllowed: sharing,
      communityName: sharing ? (e.community?.name ?? null) : null,
      viewerIsQuiet: own?.attendanceVisibility === 'quiet',
    };
  }

  /**
   * Adds a photo in one transaction: the event row locked first, so two posts at
   * once can't both pass the caps, then the checks, then the media row locked and
   * checked as the uploader's own `recap` upload. A repeat with the same media
   * returns the photo already added.
   */
  async add(
    user: User,
    eventId: string,
    body: { mediaId: string; audience?: 'guests' | 'community' },
  ): Promise<RecapDto> {
    const { role } = await this.eventFor(eventId, user);
    const now = new Date();
    const id = await this.prisma.$transaction(async (tx) => {
      await lockEvents(tx, [eventId]);
      // The media row next (always event, then media; housekeeping takes the media
      // row alone). Read after the lock, the existing photo is current: the same
      // upload added to two events at once gives the second a 400, not a 500.
      await tx.$queryRaw`SELECT id FROM media WHERE id = ${body.mediaId}::uuid FOR UPDATE`;
      const existing = await tx.recap.findUnique({ where: { mediaId: body.mediaId } });
      if (existing) {
        if (existing.uploaderId === user.id && existing.eventId === eventId) return existing.id;
        throw new BadRequestException({ code: 'media_not_attachable' });
      }
      const e = (await this.access.loadEvent(eventId, tx))!;
      if (!eventHasEnded(e, now)) throw new ConflictException({ code: 'event_not_over' });
      if (!photosOn(e) || !(await this.access.hostTeamActive(e))) {
        throw new ConflictException({ code: 'photos_off' });
      }
      if (now > addClosesAt(e)) throw new ConflictException({ code: 'recap_window_closed' });
      const audience = body.audience ?? 'guests';
      if (audience === 'community' && !communitySharingAllowed(e)) {
        throw new ConflictException({ code: 'audience_not_allowed' });
      }
      const { mine, total } = await this.access.counts(tx, eventId, user.id);
      if (mine >= RECAP_LIMITS.perPerson)
        throw new ConflictException({ code: 'recap_cap_reached' });
      if (total >= RECAP_LIMITS.perEvent) throw new ConflictException({ code: 'recap_event_full' });
      await this.media.assertAttachable(tx, user.id, body.mediaId, 'recap');
      const created = await tx.recap.create({
        data: { eventId, uploaderId: user.id, mediaId: body.mediaId, audience },
        include: { media: { select: { moderationStatus: true } } },
      });
      // Approved already: announce it now. Still being checked: the check announces it.
      if (created.media.moderationStatus === 'approved') {
        await this.outbox.add(
          tx,
          'notifications.recap_posted',
          { type: 'recap', id: created.id },
          { recapId: created.id },
        );
      }
      return created.id;
    });
    return this.one(id, user, role);
  }

  private async one(id: string, user: User, role: 'host' | 'guest' | null): Promise<RecapDto> {
    const r = await this.prisma.recap.findUniqueOrThrow({ where: { id }, include: recapInclude });
    const e = (await this.access.loadEvent(r.eventId))!;
    const ctx = await this.context(e, user, role);
    return this.access.toDto(r, { ...ctx, attendance: new Map() });
  }

  private async lockRecap(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM recaps WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.recap.findUnique({ where: { id }, include: recapInclude });
  }

  /**
   * The uploader deletes their photo; a host or co-host removes it. Anyone else
   * gets a 404. The uploader's photo is purged, file and row, unless an open
   * report still waits on it: then the deletion is recorded and the file kept
   * until no report waits on it (moderation purges it then, or housekeeping), also
   * when someone
   * else took it down first. A host's removal keeps the file, tells the uploader,
   * and is audited.
   */
  async remove(user: User, recapId: string): Promise<void> {
    const found = await this.prisma.recap.findUnique({
      where: { id: recapId },
      include: { event: { select: { hostUserId: true, cohosts: { select: { userId: true } } } } },
    });
    if (!found) throw new NotFoundException({ code: 'recap_not_found' });
    const mine = found.uploaderId === user.id;
    if (!mine && !isManager(found.event, user.id)) {
      throw new NotFoundException({ code: 'recap_not_found' });
    }
    let reason: 'uploader' | 'host' | null = null;
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lockRecap(tx, recapId);
      if (!r) return;
      if (mine) {
        // Deleted already, kept only for a report: a repeat changes nothing and
        // queues nothing. Its files go once no report waits on it (moderation, or
        // housekeeping's `sweepDeletedRecaps`).
        if (r.uploaderDeletedAt) return;
        // Counts even when someone else took it down first (E002): that removal's
        // reason stays, and the deletion is recorded, so staff can't restore it.
        // Kept whole while a report waits on it; then purged, or only its files
        // if others took it down (the row still counts against her limit).
        const awaiting = await awaitingStaff(tx, r.id, true);
        if (awaiting || r.removedAt) {
          const now = new Date();
          await tx.recap.update({
            where: { id: r.id },
            data: {
              uploaderDeletedAt: now,
              ...(r.removedAt
                ? {}
                : { removedAt: now, removedReason: 'uploader', removedByUserId: null }),
            },
          });
        }
        if (!awaiting) {
          await purgeForUploader(tx, this.mediaPurge, {
            id: r.id,
            mediaId: r.mediaId,
            mime: r.media.mime,
            removedReason: r.removedReason,
            filesPurgedAt: r.filesPurgedAt,
          });
        }
        reason = 'uploader';
        return;
      }
      if (r.removedAt) return;
      await this.removeAsHost(tx, r, user, 'delete');
      reason = 'host';
    });
    if (reason) {
      this.security.emit('recap.removed', { eventId: found.eventId, reason, userId: user.id });
    }
  }

  /**
   * A host or co-host takes a photo down, by deleting it or by saying they are in
   * it: either way the uploader is told a host removed it, which is true, and the
   * removal is in the audit log with the host's id. The row must be locked.
   */
  private async removeAsHost(tx: Tx, r: { id: string; eventId: string }, user: User, via: string) {
    await tx.recap.update({
      where: { id: r.id },
      data: { removedAt: new Date(), removedReason: 'host', removedByUserId: user.id },
    });
    await this.outbox.add(
      tx,
      'notifications.recap_removed',
      { type: 'recap', id: r.id },
      { recapId: r.id, reason: 'host' },
    );
    await tx.auditLogEntry.create({
      data: {
        actorId: user.id,
        action: 'recap.removed_by_host',
        subjectType: 'recap',
        subjectId: r.id,
        metadata: { eventId: r.eventId, via },
      },
    });
  }

  /**
   * "I'm in this photo" (spec section 3.6). The first case that applies:
   * - a host or co-host: removed as a host removal (audited, the uploader told a
   *   host removed it), so the take-down can't be used to skip the audit;
   * - a photo a moderator kept: reported, it stays up;
   * - someone who was there, for their first ten on the event: removed at once,
   *   and covered by one low-priority staff report per person and event so the
   *   removal can be reviewed and undone (ADR 0050);
   * - anyone else who can see it: hidden, and a photo_consent report filed.
   * The last two need a moderator, so they are capped per person per day
   * (`takedown_cap_reached`); the normal report stays open to them.
   * A block with the uploader or the host doesn't stop someone who was there
   * (`actorOf`): the photo stays hidden from them, the request goes through.
   *
   * One person's requests run one at a time (`lockTakedowns`, taken before the
   * photo's row lock; account deletion takes it first too), so parallel requests
   * can't all pass the counts. A repeat answers what the person was told the
   * first time, not where the photo stands now. The uploader learns someone
   * asked, never who: no response, notice or log line names the requester.
   */
  async takeMeOut(user: User, recapId: string): Promise<TakeDownResultDto> {
    const r = await this.prisma.recap.findUnique({ where: { id: recapId }, include: recapInclude });
    if (!r) throw new NotFoundException({ code: 'recap_not_found' });
    if (r.uploaderId === user.id) throw new BadRequestException({ code: 'own_photo' });
    // Read before the transaction: it uses other connections, and a transaction
    // waiting on the lock below already holds one.
    const viewer = await this.access.actorOf(r, user.id);
    const done = await this.prisma.$transaction(async (tx) => {
      await lockTakedowns(tx, user.id);
      // A take-down files reports too: one at a time with the person's plain
      // reports, so the two can't both find no open report on the photo and file
      // one each. After the take-down lock, before the photo's row lock.
      await lockReporter(tx, user.id);
      // Account deletion takes the same lock: a request that waited for one must
      // not leave a row naming the person after it.
      const me = await tx.user.findUnique({ where: { id: user.id }, select: { status: true } });
      if (!me || me.status === 'deleted') {
        throw new UnauthorizedException({ code: 'account_deleted' });
      }
      const asked = await tx.recapTakedown.findUnique({
        where: { recapId_userId: { recapId, userId: user.id } },
      });
      if (asked) return { result: asked.result, emit: null };
      if (!viewer || viewer === 'uploader')
        throw new NotFoundException({ code: 'recap_not_found' });
      const row = await this.lockRecap(tx, recapId);
      if (!row) throw new NotFoundException({ code: 'recap_not_found' });
      const record = (result: 'removed' | 'held' | 'reported') =>
        tx.recapTakedown.create({ data: { recapId, userId: user.id, result } });
      if (row.removedAt) {
        await record('removed');
        return { result: 'removed' as const, emit: null };
      }
      if (viewer === 'host') {
        await this.removeAsHost(tx, row, user, 'take_me_out');
        await record('removed');
        return { result: 'removed' as const, emit: { reason: 'host', userId: user.id } };
      }
      const earlier = await tx.recapTakedown.count({
        where: { userId: user.id, recap: { eventId: row.eventId } },
      });
      const outcome = takeDownOutcome({
        reviewed: !!row.reviewedAt,
        viewer,
        takedownsOnEvent: earlier + 1,
      });
      if (outcome === 'removed') {
        await tx.recap.update({
          where: { id: recapId },
          data: { removedAt: new Date(), removedReason: 'person_in_photo', removedByUserId: null },
        });
        await this.outbox.add(
          tx,
          'notifications.recap_removed',
          { type: 'recap', id: recapId },
          { recapId, reason: 'person_in_photo' },
        );
        await record('removed');
        await this.cover(tx, user.id, row.eventId, recapId);
        // Never the requester's id.
        return { result: outcome, emit: { reason: 'person_in_photo' } };
      }
      const today = await tx.recapTakedown.count({
        where: {
          userId: user.id,
          result: { in: ['held', 'reported'] },
          createdAt: { gte: new Date(Date.now() - 86_400_000) },
        },
      });
      if (today >= TAKEDOWN_REVIEWS_PER_DAY) {
        throw new ConflictException({ code: 'takedown_cap_reached' });
      }
      if (outcome === 'held' && !row.heldAt) {
        await tx.recap.update({ where: { id: recapId }, data: { heldAt: new Date() } });
      }
      await fileReport(
        tx,
        this.outbox,
        { reporterId: user.id, targetType: 'recap', targetId: recapId, reason: 'photo_consent' },
        { cap: false },
      );
      await record(outcome);
      return { result: outcome, emit: null };
    }, TAKEDOWN_TX);
    if (done.emit) this.security.emit('recap.removed', { eventId: r.eventId, ...done.emit });
    return { result: done.result };
  }

  /**
   * Puts a photo an instant take-down removed under the staff report that covers
   * the person's instant take-downs on its event: their open one, or a new one
   * targeting this photo. Lowest priority and no email to staff, so it never
   * crowds the queue; one per person and event. Only staff see who filed it. Once
   * handled, the next instant take-down opens a new one. The link names no person
   * (`recap_report_photos`), so it outlives the person's account.
   */
  private async cover(tx: Tx, userId: string, eventId: string, recapId: string) {
    const open = await tx.report.findFirst({
      where: {
        reporterId: userId,
        priority: TAKEDOWN_COVER_PRIORITY,
        status: { in: [...OPEN_REPORT] },
        coverPhotos: { some: { recap: { eventId } } },
      },
      select: { id: true },
    });
    // A moderator may be closing it right now (handling its last photo): lock it
    // and read its status again. The photo's row is locked already, as in
    // moderation (photo first, then report).
    let joined: string | null = null;
    if (open) {
      const [row] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM reports WHERE id = ${open.id}::uuid FOR NO KEY UPDATE`;
      if (row && (OPEN_REPORT as readonly string[]).includes(row.status)) joined = open.id;
    }
    const reportId =
      joined ??
      (
        await tx.report.create({
          data: {
            reporterId: userId,
            targetType: 'recap',
            targetId: recapId,
            reason: 'photo_consent',
            priority: TAKEDOWN_COVER_PRIORITY,
          },
        })
      ).id;
    await tx.recapReportPhoto.create({ data: { reportId, recapId } });
  }

  /** The person's own photos, in every state, even on events they can't open now. */
  async mine(user: User, cursor?: string): Promise<MyRecapsDto> {
    const c = decodeCursor(cursor);
    const rows = await this.prisma.recap.findMany({
      where: { uploaderId: user.id, ...before(c) },
      include: recapInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECAP_LIMITS.pageSize + 1,
    });
    const page = rows.slice(0, RECAP_LIMITS.pageSize);
    const events = new Map<string, RecapEvent | null>();
    for (const id of new Set(page.map((r) => r.eventId))) {
      events.set(id, await this.access.loadEvent(id));
    }
    const ctx = {
      viewerId: user.id,
      role: null,
      friends: new Set<string>(),
      blocked: new Set<string>(),
    };
    const items = await Promise.all(
      page.map(async (r) => {
        const e = events.get(r.eventId)!;
        const dto = await this.access.toDto(r, { ...ctx, event: e!, attendance: new Map() });
        // A removed event shows neither its title nor its link (ADR 0056).
        return { ...dto, event: e && !e.removedAt ? { title: e.title, slug: e.slug } : null };
      }),
    );
    return {
      items,
      nextCursor: rows.length > RECAP_LIMITS.pageSize ? encodeCursor(page.at(-1)!) : null,
    };
  }

  /** "From past events" on a community page: shared photos, 48 hours after posting. */
  async community(user: User, slug: string): Promise<CommunityRecapsDto> {
    const c = await this.prisma.community.findUnique({ where: { slug } });
    if (!c || c.status !== 'active') throw new NotFoundException({ code: 'community_not_found' });
    const member = await this.prisma.communityMember.count({
      where: { communityId: c.id, userId: user.id, status: 'active' },
    });
    if (!member) throw new ForbiddenException({ code: 'not_community_member' });
    const [friends, blocked] = await Promise.all([
      this.graph.friendIds(user.id),
      this.graph.blockedIds(user.id),
    ]);
    const now = new Date();
    const rows = await this.prisma.recap.findMany({
      where: {
        audience: 'community',
        event: { communityId: c.id, removedAt: null },
        removedAt: null,
        heldAt: null,
        media: { moderationStatus: 'approved' },
        uploader: { status: 'active' },
        uploaderId: { notIn: [...blocked, user.id] },
        createdAt: { lte: new Date(now.getTime() - RECAP_LIMITS.communityDelayHours * 3600_000) },
      },
      include: recapInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECAP_LIMITS.communityPage * 5,
    });
    const events = new Map<string, { e: RecapEvent; open: boolean } | null>();
    const items = [];
    for (const r of rows) {
      if (items.length >= RECAP_LIMITS.communityPage) break;
      if (!events.has(r.eventId)) {
        const e = await this.access.loadEvent(r.eventId);
        events.set(
          r.eventId,
          e && { e, open: galleryOpen(e, await this.access.hostTeamActive(e), now) },
        );
      }
      const loaded = events.get(r.eventId);
      if (!loaded) continue;
      const { e, open } = loaded;
      const visible = seesInCommunity({
        member: true,
        audience: r.audience,
        open,
        sharingAllowed: communitySharingAllowed(e),
        state: recapState(r, r.media),
        uploaderActive: r.uploader.status === 'active',
        createdAt: r.createdAt,
        blockedWithUploader: blocked.has(r.uploaderId),
        blockedWithHost: blocked.has(e.hostUserId),
        now,
      });
      if (!visible || e.status === 'draft') continue;
      const attendance = await this.access.attendanceOf(e.id, [r.uploaderId]);
      const dto = await this.access.toDto(r, {
        viewerId: user.id,
        role: isManager(e, user.id) ? 'host' : 'community',
        friends,
        blocked,
        event: e,
        attendance,
      });
      items.push({ ...dto, event: { title: e.title, slug: e.slug } });
    }
    return { items };
  }

  /** The host's photos switch (screen 5.x manage page). */
  async setPhotos(user: User, eventId: string, allowed: boolean) {
    const e = await this.access.loadEvent(eventId);
    if (!e || e.removedAt) throw new NotFoundException({ code: 'event_not_found' });
    if (!isManager(e, user.id)) throw new ForbiddenException({ code: 'not_event_host' });
    if (e.status === 'cancelled_by_host' || e.status === 'not_happening') {
      throw new ConflictException({ code: 'event_not_editable' });
    }
    if (e.ageCategory !== 'adults') throw new ConflictException({ code: 'photos_not_available' });
    if (e.photosBlockedAt) throw new ConflictException({ code: 'photos_blocked' });
    await this.prisma.event.update({ where: { id: eventId }, data: { photosAllowed: allowed } });
    return this.events.detailById(eventId, user);
  }
}
