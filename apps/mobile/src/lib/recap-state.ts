// Event recap photos (screen 4.14, ADR 0050): what each photo and the add panel
// say, decided from the API's answer only. Pure, so every state is unit-tested
// without a device. Photo links are signed and short-lived: nothing here keeps,
// logs or stores them.
import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';

export type Recap = Schemas['RecapDto'];
export type RecapGallery = Schemas['RecapGalleryDto'];
export type MyRecap = Schemas['MyRecapDto'];

/** The upload limit the API sets (`MAX_UPLOAD_BYTES` in apps/api/src/media/storage.ts). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** Longest side and JPEG quality of a prepared photo, the same as the web. */
export const PREPARE_LONGEST_SIDE = 1600;
export const PREPARE_QUALITY = 0.86;
/** How many photos the event page shows before "See all photos". */
export const PREVIEW_COUNT = 6;
/** While one of your photos is being checked, the gallery is fetched this often... */
export const CHECK_POLL_MS = 3_000;
/** ...for this long, then the screen says "Still checking" and stops asking. */
export const CHECK_POLL_FOR_MS = 2 * 60_000;
/** Where "Before you post" is remembered (expo-secure-store; cleared on sign-out). */
export const INTRO_SEEN_KEY = 'recap_intro_seen';

export interface Line {
  key: MessageKey;
  values?: Record<string, string | number>;
}

/**
 * The line under a photo, for the uploader's own photos in a state other people
 * never see. Someone else's photo always comes back `visible`, so it has none.
 * A photo the uploader deleted while a report on it is open stays listed (3.5).
 */
export function stateLine(r: Pick<Recap, 'state' | 'removedReason'>): Line | null {
  switch (r.state) {
    case 'checking':
      return { key: 'recap.checking' };
    case 'rejected':
      return { key: 'recap.rejected' };
    case 'held':
      return { key: 'recap.held' };
    case 'removed':
      switch (r.removedReason) {
        case 'host':
          return { key: 'recap.removedHost' };
        case 'person_in_photo':
          return { key: 'recap.removedPerson' };
        case 'moderator':
          return { key: 'recap.removedOutpost' };
        case 'uploader':
          return { key: 'recap.removedUploader' };
        default:
          return null;
      }
    default:
      return null;
  }
}

/** Only a visible photo has an image to show; the API sends no link otherwise. */
export function showsImage(r: Pick<Recap, 'state' | 'url'>): boolean {
  return r.state === 'visible' && !!r.url;
}

/** "Photo by Sam", or "Someone who was there" when this viewer may not see who posted it. */
export function creditLine(r: Pick<Recap, 'uploader'>): Line {
  return r.uploader
    ? { key: 'recap.credit', values: { name: r.uploader.displayName } }
    : { key: 'recap.anonymous' };
}

/** Image alt text: the uploader's name only when it is shown. */
export function altLine(r: Pick<Recap, 'uploader'>, title: string): Line {
  return r.uploader
    ? { key: 'recap.altBy', values: { title, name: r.uploader.displayName } }
    : { key: 'recap.alt', values: { title } };
}

/**
 * "Seen by ..." on the uploader's own photos and, for hosts, on everyone's. Not on
 * a photo that is removed, held or rejected: nobody else sees it then (as the web).
 */
export function audienceLine(r: Pick<Recap, 'audience' | 'communityFrom' | 'state'>): Line | null {
  if (r.audience === null) return null;
  if (r.state === 'removed' || r.state === 'held' || r.state === 'rejected') return null;
  return r.communityFrom
    ? { key: 'recap.seenByCommunity', values: { name: r.communityFrom.name } }
    : { key: 'recap.seenByGuests' };
}

export type AddPanel =
  | { kind: 'off' }
  | { kind: 'closed' }
  | { kind: 'full' }
  | { kind: 'eventFull' }
  | { kind: 'open'; remaining: number; closesAt: string };

/**
 * Whether this person can add photos, and why not. Follows the API's `addState`
 * (apps/api/src/recaps/recap-access.ts): a closed gallery or window reports
 * `remaining: 0`; with some left, `canAdd` is false only when the event holds 200.
 */
export function addPanel(
  g: Pick<RecapGallery, 'open' | 'canAdd' | 'remaining' | 'addClosesAt'>,
  now: Date,
): AddPanel {
  if (!g.open) return { kind: 'off' };
  if (now.getTime() > new Date(g.addClosesAt).getTime()) return { kind: 'closed' };
  if (g.canAdd) return { kind: 'open', remaining: g.remaining, closesAt: g.addClosesAt };
  if (g.remaining <= 0) return { kind: 'full' };
  return { kind: 'eventFull' };
}

export function addPanelLine(p: AddPanel): Line | null {
  switch (p.kind) {
    case 'off':
      return { key: 'recap.off' };
    case 'closed':
      return { key: 'recap.closed' };
    case 'full':
      return { key: 'recap.full' };
    case 'eventFull':
      return { key: 'recap.eventFull' };
    default:
      return null;
  }
}

/**
 * The line in an empty gallery: "add them here" only to someone who can add now,
 * not after the 14 days or to a host who can't add.
 */
export function emptyLine(canAddNow: boolean): MessageKey {
  return canAddNow ? 'recap.empty' : 'recap.emptyNoAdd';
}

/** The community choice is offered only when the API allows it and names the community. */
export function audienceChoice(
  g: Pick<RecapGallery, 'communityAudienceAllowed' | 'communityName'>,
): { name: string } | null {
  return g.communityAudienceAllowed && g.communityName ? { name: g.communityName } : null;
}

/**
 * What "I'm in this photo" asks, and the two buttons, for the API's `takeDown`.
 * Not offered on your own photo or to the host team (`canRemove`): they delete or
 * remove instead, and the API would record a host's take-down as a removal by the
 * host, so the confirmation would not be true for them. Same as the web.
 */
export function takeDownConfirm(r: Pick<Recap, 'takeDown' | 'mine' | 'canRemove'>): {
  question: MessageKey;
  yes: MessageKey;
  no: MessageKey;
} | null {
  if (r.mine || r.canRemove) return null;
  const { takeDown } = r;
  if (takeDown === 'now') {
    return {
      question: 'recap.takeMeOutConfirm',
      yes: 'recap.takeMeOutYes',
      no: 'recap.takeMeOutNo',
    };
  }
  if (takeDown === 'review') {
    return {
      question: 'recap.takeMeOutAskConfirm',
      yes: 'recap.takeMeOutAskYes',
      no: 'recap.takeMeOutNo',
    };
  }
  return null;
}

/** What happened, in the API's words: removed, hidden for review, or only reported. */
export function takeDownResultLine(result: 'removed' | 'held' | 'reported'): MessageKey {
  if (result === 'removed') return 'recap.takeMeOutDone';
  if (result === 'held') return 'recap.takeMeOutReview';
  return 'recap.takeMeOutReported';
}

/** The viewer's last action: on which photo, where that photo was, and what to say. */
export interface ActionDone {
  id: string;
  at: number;
  message: string | null;
}

/**
 * Whether the viewer shows an action's result on its own: when the photo it was
 * on has left the list (taken down, removed, or hidden by a report) and another
 * photo, or none, is in its place. A result is never shown under another photo.
 */
export function resultShown(done: ActionDone | null, shownId: string | undefined): boolean {
  return done !== null && done.id !== shownId;
}

/**
 * The photo the viewer draws. While the report sheet is open on a photo that has
 * just left the list (reporting the only photo empties it), the viewer keeps
 * drawing that photo (`keep`), so the sheet stays open and its "sent" note can be
 * read; once the sheet closes, the empty or result view takes over.
 */
export function shownPhoto<T>(
  items: readonly T[],
  index: number | null,
  keep: T | undefined,
): { recap: T | undefined; at: number; kept: boolean } {
  if (index === null) return { recap: undefined, at: 0, kept: false };
  if (items.length > 0) {
    const at = Math.min(index, items.length - 1);
    return { recap: items[at], at, kept: false };
  }
  return { recap: keep, at: 0, kept: keep !== undefined };
}

/**
 * Delete (your own) or remove (the host team); nothing for anyone else. Nothing
 * on a photo you already deleted: the API still says `canRemove` there.
 */
export function removeConfirm(r: Pick<Recap, 'mine' | 'canRemove' | 'removedReason'>): {
  label: MessageKey;
  question: MessageKey;
  yes: MessageKey;
  done: MessageKey;
} | null {
  if (!r.canRemove || r.removedReason === 'uploader') return null;
  return r.mine
    ? {
        label: 'recap.delete',
        question: 'recap.deleteConfirm',
        yes: 'recap.deleteYes',
        done: 'recap.deleted',
      }
    : {
        label: 'recap.hostRemove',
        question: 'recap.hostRemoveConfirm',
        yes: 'recap.hostRemoveYes',
        done: 'recap.hostRemoved',
      };
}

/** How often the photos screen's clock moves (for "Still checking" and the add panel). */
export const CLOCK_TICK_MS = 5_000;

/**
 * When the wait started: the oldest of your photos still being checked, by the
 * time the API says it was added. Null when nothing is being checked. (A phone
 * clock that is far off moves the two minutes; the screen only polls less or more.)
 */
export function oldestChecking(items: Pick<Recap, 'state' | 'createdAt'>[]): number | null {
  const times = items
    .filter((r) => r.state === 'checking')
    .map((r) => new Date(r.createdAt).getTime())
    .filter((n) => Number.isFinite(n));
  return times.length ? Math.min(...times) : null;
}

/**
 * Poll while any of your photos is being checked, for two minutes from when the
 * wait started; after that say "Still checking" and stop.
 */
export function checkPoll(
  items: Pick<Recap, 'state'>[],
  waitingSince: number | null,
  now: number,
): { poll: boolean; stillChecking: boolean } {
  const checking = items.some((r) => r.state === 'checking');
  if (!checking || waitingSince === null) return { poll: false, stillChecking: false };
  const over = now - waitingSince >= CHECK_POLL_FOR_MS;
  return { poll: !over, stillChecking: over };
}

/** A second failure this soon after fetching new links is a real failure, not an old link. */
export const REFETCH_GRACE_MS = 60_000;

/**
 * A photo whose image failed to load: its link has probably run out (links last
 * 15 minutes). Fetch the gallery once for new links (`refetch`, and remember when
 * in `refetchedAt`); if the photo fails again soon after, show the error (`failed`).
 * A failure long after the last refetch is an expired link again.
 */
export function imageFailure(
  recapId: string,
  refetchedAt: ReadonlyMap<string, number>,
  now: number,
): 'refetch' | 'failed' {
  const at = refetchedAt.get(recapId);
  return at !== undefined && now - at < REFETCH_GRACE_MS ? 'failed' : 'refetch';
}

/** Report reasons offered on a photo: consent first, then the usual ones. */
export const PHOTO_REPORT_REASONS = [
  'photo_consent',
  'harassment',
  'hate',
  'safety',
  'spam',
  'other',
] as const;
export type ReportReason = Schemas['ReportBody']['reason'];
