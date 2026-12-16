import { eventHasEnded, isManager, wasThere, type OwnSpot } from '../events/event-view.js';

/**
 * Who may see, add and take down event recap photos (ADR 0050). Pure functions:
 * the routes and the notifier both call them, on every read, with what
 * RecapAccess loads. Nothing here is cached or stored.
 */

export const RECAP_LIMITS = {
  /** Photos one person may add to one event. Photos removed by others count. */
  perPerson: 10,
  /** Photos an event holds, not counting removed or rejected ones. */
  perEvent: 200,
  /** Adding closes this many days after the event ends. */
  addDays: 14,
  /** Community members see a shared photo this long after it was posted. */
  communityDelayHours: 48,
  /** Take-downs per person per event that remove a photo at once; later ones hide it for review. */
  instantTakedowns: 10,
  pageSize: 30,
  communityPage: 12,
} as const;

const DAY = 86_400_000;

/** What the rules need of an event. `sensitive` covers the event's tags and its community's. */
export interface PolicyEvent {
  status: string;
  endsAt: Date;
  allInPriceCents: number;
  ageCategory: string;
  photosAllowed: boolean | null;
  photosBlockedAt: Date | null;
  visibility: string;
  venueId: string | null;
  removedAt: Date | null;
  hostUserId: string;
  cohosts: { userId: string }[];
  sensitive: boolean;
  community: { status: string } | null;
}

/** Photos can exist for this event at all: adults only, and not blocked by moderation. */
export function photosAvailable(e: Pick<PolicyEvent, 'photosBlockedAt' | 'ageCategory'>): boolean {
  return !e.photosBlockedAt && e.ageCategory === 'adults';
}

/** The host's switch as it stands: null means on, unless a sensitive tag turns it off. */
export function photosSwitch(e: Pick<PolicyEvent, 'photosAllowed' | 'sensitive'>): boolean {
  return e.photosAllowed ?? !e.sensitive;
}

export function photosOn(e: PolicyEvent): boolean {
  return photosAvailable(e) && photosSwitch(e);
}

/**
 * The gallery is open once the event is over, with photos on, while at least one
 * host or co-host account is active. Photos are not deleted when the host leaves;
 * they are hidden until a host is back.
 */
export function galleryOpen(e: PolicyEvent, hostTeamActive: boolean, now = new Date()): boolean {
  return !e.removedAt && eventHasEnded(e, now) && photosOn(e) && hostTeamActive;
}

/**
 * Whether the uploader may also show a photo to the event's community: an open
 * event at a public venue (a null venue is a private address), adults only, an
 * active community, no sensitive tag. When any of this stops being true, shared
 * photos fall back to guests only.
 */
export function communitySharingAllowed(e: PolicyEvent): boolean {
  return (
    e.visibility === 'open' &&
    e.venueId !== null &&
    e.ageCategory === 'adults' &&
    e.community?.status === 'active' &&
    !e.sensitive
  );
}

export function addClosesAt(e: Pick<PolicyEvent, 'endsAt'>): Date {
  return new Date(e.endsAt.getTime() + RECAP_LIMITS.addDays * DAY);
}

export type RecapRole = 'host' | 'guest';

/**
 * The viewer's standing for the event's photos: its hosts and co-hosts, or someone
 * who was there by the strict rule (`wasThere`: on a paid event, only once the
 * payment was captured, OQ-21). Everyone else has none. The event must already
 * have passed mayViewEvent and the removed check.
 */
export function recapRole(
  e: PolicyEvent,
  userId: string,
  own: OwnSpot | null | undefined,
  now = new Date(),
): RecapRole | null {
  if (isManager(e, userId)) return 'host';
  return wasThere(e, own, now) ? 'guest' : null;
}

export type RecapState = 'removed' | 'checking' | 'rejected' | 'held' | 'visible';

/** First match wins. */
export function recapState(
  r: { removedAt: Date | null; heldAt: Date | null },
  media: { moderationStatus: string },
): RecapState {
  if (r.removedAt) return 'removed';
  if (media.moderationStatus === 'awaiting_upload' || media.moderationStatus === 'pending') {
    return 'checking';
  }
  if (media.moderationStatus === 'rejected') return 'rejected';
  if (r.heldAt) return 'held';
  return 'visible';
}

/**
 * Someone else's photo in the event gallery. Only visible photos by active
 * accounts (a suspended uploader's photos come back when they are restored).
 * Guests don't see photos across a block either way; hosts do, without the name.
 */
export function seesInGallery(input: {
  role: RecapRole;
  open: boolean;
  state: RecapState;
  uploaderActive: boolean;
  blockedWithUploader: boolean;
}): boolean {
  if (!input.open || input.state !== 'visible' || !input.uploaderActive) return false;
  return input.role === 'host' || !input.blockedWithUploader;
}

/** Someone else's photo on the community page. */
export function seesInCommunity(input: {
  member: boolean;
  audience: string;
  open: boolean;
  sharingAllowed: boolean;
  state: RecapState;
  uploaderActive: boolean;
  createdAt: Date;
  blockedWithUploader: boolean;
  blockedWithHost: boolean;
  now?: Date;
}): boolean {
  const now = input.now ?? new Date();
  return (
    input.member &&
    input.audience === 'community' &&
    input.open &&
    input.sharingAllowed &&
    input.state === 'visible' &&
    input.uploaderActive &&
    !input.blockedWithUploader &&
    !input.blockedWithHost &&
    input.createdAt.getTime() <= now.getTime() - RECAP_LIMITS.communityDelayHours * 3600_000
  );
}

/**
 * Whether the uploader's name is shown with a photo. Never across a block. A host
 * or co-host who posts is named. Hosts see every guest's name. Guests and
 * community members see it only where they could see that the person went
 * (SocialGraph.canSeeAttendance: quiet hides it from everyone, friends-only from
 * people who aren't friends), so a photo never names someone against their choice.
 */
export function uploaderNamed(input: {
  viewer: RecapRole | 'community';
  uploaderIsHostTeam: boolean;
  blocked: boolean;
  attendanceVisible: boolean;
}): boolean {
  if (input.blocked) return false;
  if (input.uploaderIsHostTeam || input.viewer === 'host') return true;
  return input.attendanceVisible;
}

/** What "I'm in this photo" promises: `review` once a moderator has kept it. */
export function takeDownMode(r: { reviewedAt: Date | null }): 'now' | 'review' {
  return r.reviewedAt ? 'review' : 'now';
}

/**
 * The outcome of a take-down request, first match wins:
 * a photo a moderator kept is only reported; someone who was there (or a host)
 * removes it at once for their first RECAP_LIMITS.instantTakedowns requests on the
 * event; anyone else who can see it (a community member, or past that number)
 * hides it until a moderator looks.
 */
export function takeDownOutcome(input: {
  reviewed: boolean;
  viewer: RecapRole | 'community';
  takedownsOnEvent: number;
}): 'reported' | 'removed' | 'held' {
  if (input.reviewed) return 'reported';
  if (input.viewer !== 'community' && input.takedownsOnEvent <= RECAP_LIMITS.instantTakedowns) {
    return 'removed';
  }
  return 'held';
}
