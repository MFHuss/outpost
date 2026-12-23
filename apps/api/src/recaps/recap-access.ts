import { Inject, Injectable } from '@nestjs/common';
import type { AttendanceVisibility, Prisma } from '../generated/prisma/client.js';
import {
  hasOpenInvite,
  hasPaymentHistory,
  isManager,
  isOnList,
  mayViewEvent,
  viewerFor,
} from '../events/event-view.js';
import { MediaUrls } from '../media/media.js';
import { MEDIA_STORAGE, MediaStorage } from '../media/storage.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { SocialGraph } from '../social/graph.js';
import { personSelect, toPerson } from '../social/person.js';
import {
  addClosesAt,
  communitySharingAllowed,
  galleryOpen,
  photosAvailable,
  photosOn,
  photosSwitch,
  RECAP_LIMITS,
  recapRole,
  recapState,
  seesInCommunity,
  seesInGallery,
  takeDownMode,
  uploaderNamed,
  type PolicyEvent,
  type RecapRole,
} from './recap-policy.js';
import type { EventPhotosDto, RecapDto } from './recaps.dto.js';

type Client = Tx | PrismaService;

const eventSelect = {
  id: true,
  slug: true,
  title: true,
  status: true,
  endsAt: true,
  allInPriceCents: true,
  ageCategory: true,
  photosAllowed: true,
  photosBlockedAt: true,
  visibility: true,
  venueId: true,
  removedAt: true,
  hostUserId: true,
  communityId: true,
  cohosts: { select: { userId: true } },
  community: { select: { slug: true, name: true, status: true } },
} satisfies Prisma.EventSelect;

export type RecapEvent = Prisma.EventGetPayload<{ select: typeof eventSelect }> & PolicyEvent;

export const recapInclude = {
  media: { select: { id: true, mime: true, moderationStatus: true, width: true, height: true } },
  uploader: { select: { status: true, ...personSelect } },
} satisfies Prisma.RecapInclude;

export type RecapRow = Prisma.RecapGetPayload<{ include: typeof recapInclude }>;

/** How a viewer stands towards one photo. */
export type RecapViewer = RecapRole | 'community' | 'uploader';

/** What decides how someone stands towards one photo. */
interface PhotoFacts {
  eventId: string;
  uploaderId: string;
  audience: string;
  createdAt: Date;
  removedAt: Date | null;
  heldAt: Date | null;
  media: { moderationStatus: string };
}

/** What toDto needs about the viewer and the event. */
export interface PresentContext {
  viewerId: string;
  /** Null: the viewer's own photos only (GET /v1/me/recaps). */
  role: RecapRole | 'community' | null;
  friends: Set<string>;
  blocked: Set<string>;
  event: RecapEvent;
  /** The uploaders' attendance visibility on this event. */
  attendance: Map<string, AttendanceVisibility>;
}

/**
 * Loads what the recap policy needs (recap-policy.ts) and applies it. Used by
 * the recap routes, moderation and the notifier, in the API and the worker.
 * Removed events (ADR 0056) are checked here, since mayViewEvent leaves that to
 * its caller: a removed event has no photos for anyone outside the staff route.
 */
@Injectable()
export class RecapAccess {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraph,
    private readonly urls: MediaUrls,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  async loadEvent(eventId: string, client: Client = this.prisma): Promise<RecapEvent | null> {
    const e = await client.event.findUnique({ where: { id: eventId }, select: eventSelect });
    if (!e) return null;
    const [eventTag, communityTag] = await Promise.all([
      client.eventTag.findFirst({
        where: { eventId, tag: { isSensitive: true } },
        select: { eventId: true },
      }),
      e.communityId
        ? client.communityTag.findFirst({
            where: { communityId: e.communityId, tag: { isSensitive: true } },
            select: { communityId: true },
          })
        : null,
    ]);
    return { ...e, sensitive: !!eventTag || !!communityTag };
  }

  async hostTeamActive(e: { hostUserId: string; cohosts: { userId: string }[] }) {
    const n = await this.prisma.user.count({
      where: { id: { in: [e.hostUserId, ...e.cohosts.map((c) => c.userId)] }, status: 'active' },
    });
    return n > 0;
  }

  /**
   * The event page's own rule (mayViewEvent: drafts, blocks with the host,
   * invite-only events), then the photo role on top. `visible: false` is a 404.
   * `acrossBlocks` leaves the block with the host out of both, for `actorOf` only;
   * `blockedWithHost` still tells the truth.
   */
  async access(e: RecapEvent, userId: string, { acrossBlocks = false } = {}) {
    const own = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId: e.id, userId } },
      select: { status: true, paymentState: true, attendanceVisibility: true },
    });
    const viewer = viewerFor(e, userId, own);
    const blockedWithHost =
      viewer.role !== 'host' && (await this.graph.isBlocked(userId, e.hostUserId));
    const visible = await mayViewEvent(e, viewer, {
      blockedWithHost: blockedWithHost && !acrossBlocks,
      onList: isOnList(own),
      paymentHistory: hasPaymentHistory(own),
      hasInviteToken: false,
      hasOpenInvite: () => hasOpenInvite(this.prisma, e.id, userId),
    });
    return {
      visible: !!visible && !e.removedAt,
      role: visible && !e.removedAt ? recapRole(e, userId, own) : null,
      own,
      blockedWithHost,
    };
  }

  /**
   * How this person may see this photo now, or null. The uploader always sees
   * their own. Decides who hears about a photo.
   */
  viewerOf(r: PhotoFacts, userId: string): Promise<RecapViewer | null> {
    return this.standing(r, userId, false);
  }

  /**
   * How this person may ask for this photo to come down, or report it, or null
   * (a 404). As `viewerOf`, except that a block with the uploader or the host
   * doesn't stop someone who was there: they may be in the photo (ADR 0050, E003,
   * G002). It never makes the photo visible, so use it for those two actions only.
   */
  actorOf(r: PhotoFacts, userId: string): Promise<RecapViewer | null> {
    return this.standing(r, userId, true);
  }

  private async standing(
    r: PhotoFacts,
    userId: string,
    acrossBlocks: boolean,
  ): Promise<RecapViewer | null> {
    if (r.uploaderId === userId) return 'uploader';
    const [me, uploader] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { status: true } }),
      this.prisma.user.findUnique({ where: { id: r.uploaderId }, select: { status: true } }),
    ]);
    if (me?.status !== 'active') return null;
    const e = await this.loadEvent(r.eventId);
    if (!e || e.removedAt) return null;
    const state = recapState(r, r.media);
    const uploaderActive = uploader?.status === 'active';
    const [blockedWithUploader, open, a] = await Promise.all([
      this.graph.isBlocked(userId, r.uploaderId),
      this.hostTeamActive(e).then((active) => galleryOpen(e, active)),
      this.access(e, userId, { acrossBlocks }),
    ]);
    if (
      a.visible &&
      a.role &&
      seesInGallery({
        role: a.role,
        open,
        state,
        uploaderActive,
        blockedWithUploader: blockedWithUploader && !acrossBlocks,
      })
    ) {
      return a.role;
    }
    // Not there: a block still hides the photo and refuses both actions.
    if (!e.communityId || !a.visible) return null;
    const member = await this.prisma.communityMember.count({
      where: { communityId: e.communityId, userId, status: 'active' },
    });
    const community = seesInCommunity({
      member: member > 0,
      audience: r.audience,
      open,
      sharingAllowed: communitySharingAllowed(e),
      state,
      uploaderActive,
      createdAt: r.createdAt,
      blockedWithUploader,
      blockedWithHost: a.blockedWithHost,
    });
    return community ? 'community' : null;
  }

  /** The uploaders' attendance visibility on an event, for the name rule. */
  async attendanceOf(eventId: string, userIds: string[]) {
    const rows = await this.prisma.participation.findMany({
      where: { eventId, userId: { in: [...new Set(userIds)] } },
      select: { userId: true, attendanceVisibility: true },
    });
    return new Map(rows.map((p) => [p.userId, p.attendanceVisibility]));
  }

  async presentAll(rows: RecapRow[], ctx: PresentContext): Promise<RecapDto[]> {
    return Promise.all(rows.map((r) => this.toDto(r, ctx)));
  }

  async toDto(r: RecapRow, ctx: PresentContext): Promise<RecapDto> {
    const mine = r.uploaderId === ctx.viewerId;
    const hostView = ctx.role === 'host';
    const blocked = ctx.blocked.has(r.uploaderId);
    const named =
      mine ||
      (ctx.role !== null &&
        uploaderNamed({
          viewer: ctx.role,
          uploaderIsHostTeam: isManager(ctx.event, r.uploaderId),
          blocked,
          attendanceVisible: this.graph.canSeeAttendance(
            ctx.attendance.get(r.uploaderId) ?? 'quiet',
            r.uploaderId,
            ctx.viewerId,
            ctx.friends,
            ctx.blocked,
          ),
        }));
    const sharing = communitySharingAllowed(ctx.event) && ctx.event.community;
    return {
      id: r.id,
      state: mine ? recapState(r, r.media) : 'visible',
      // Once she deleted it, no image, even while a report keeps the file (E002).
      url:
        r.media.moderationStatus === 'approved' && !r.uploaderDeletedAt
          ? await this.storage.presignRead(r.media.id, r.media.mime)
          : null,
      width: r.media.width,
      height: r.media.height,
      uploader: named ? toPerson(r.uploader.profile, this.urls) : null,
      mine,
      // Nothing left to remove once she deleted it, kept only for a report (E002).
      canRemove: !r.uploaderDeletedAt && (mine || hostView),
      takeDown: mine ? null : takeDownMode(r),
      canReport: !mine,
      audience: mine || hostView ? r.audience : null,
      communityFrom:
        (mine || hostView) && r.audience === 'community' && sharing
          ? { slug: sharing.slug, name: sharing.name }
          : null,
      // Her deletion is what she sees, even after someone else took it down (E002).
      removedReason: mine ? (r.uploaderDeletedAt ? 'uploader' : r.removedReason) : null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  /**
   * Counts behind canAdd and remaining. Own deletions and rejected photos don't
   * count; a photo someone else removed does, also once she deleted it (its reason
   * stays), until it is purged.
   */
  async counts(client: Client, eventId: string, userId: string) {
    const [mine, total] = await Promise.all([
      client.recap.count({
        where: {
          eventId,
          uploaderId: userId,
          OR: [{ removedReason: null }, { removedReason: { not: 'uploader' } }],
          media: { moderationStatus: { not: 'rejected' } },
        },
      }),
      client.recap.count({
        where: { eventId, removedAt: null, media: { moderationStatus: { not: 'rejected' } } },
      }),
    ]);
    return { mine, total };
  }

  /** Whether this person can add a photo now, and how many they have left. */
  async addState(e: RecapEvent, userId: string, open: boolean, now = new Date()) {
    const closes = addClosesAt(e);
    if (!open || now > closes) return { canAdd: false, remaining: 0, closes };
    const { mine, total } = await this.counts(this.prisma, e.id, userId);
    const remaining = Math.max(0, RECAP_LIMITS.perPerson - mine);
    return { canAdd: remaining > 0 && total < RECAP_LIMITS.perEvent, remaining, closes };
  }

  /** EventDetailDto.photos: what the event page shows about photos. */
  async eventPhotos(eventId: string, userId: string | undefined): Promise<EventPhotosDto> {
    const e = await this.loadEvent(eventId);
    if (!e || e.removedAt) return { canSee: false, canAdd: false, allowed: null, available: false };
    const manager = !!userId && isManager(e, userId);
    const base = { allowed: manager ? photosSwitch(e) : null, available: photosAvailable(e) };
    if (!userId || !photosOn(e)) return { ...base, canSee: false, canAdd: false };
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.status !== 'active') return { ...base, canSee: false, canAdd: false };
    const a = await this.access(e, userId);
    if (!a.role) return { ...base, canSee: false, canAdd: false };
    const open = galleryOpen(e, await this.hostTeamActive(e));
    const { canAdd } = await this.addState(e, userId, open);
    return { ...base, canSee: open, canAdd };
  }

  presignRead(media: { id: string; mime: string }) {
    return this.storage.presignRead(media.id, media.mime);
  }
}
