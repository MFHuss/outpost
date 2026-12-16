import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';

// What each recap photo says and offers, from the API's answer alone (ADR 0050).
// Pure, so the screens and their tests share one source; nothing here guesses a
// state the API did not report.

export type Recap = Schemas['RecapDto'];
export type RecapGallery = Schemas['RecapGalleryDto'];

/** While a photo is checking, the screen asks again every 3 seconds for 2 minutes. */
export const POLL_MS = 3_000;
export const POLL_FOR_MS = 120_000;

/** The line under a photo that isn't simply up, or null when it is. */
export function stateLine(r: Pick<Recap, 'state' | 'removedReason'>): MessageKey | null {
  switch (r.state) {
    case 'checking':
      return 'recap.checking';
    case 'rejected':
      return 'recap.rejected';
    case 'held':
      return 'recap.held';
    case 'removed':
      switch (r.removedReason) {
        case 'host':
          return 'recap.removedHost';
        case 'person_in_photo':
          return 'recap.removedPerson';
        case 'uploader':
          return 'recap.removedUploader';
        default:
          return 'recap.removedOutpost';
      }
    default:
      return null;
  }
}

/** Only an up photo with a link can be shown. */
export const showable = (r: Recap): r is Recap & { url: string } =>
  r.state === 'visible' && !!r.url;

/** Who sees the uploader's own photo, said to the uploader. */
export function audienceLine(r: Recap): string | null {
  if (!r.mine) return null;
  // Down, hidden or turned down: nobody sees it, so don't say who does.
  if (r.state === 'removed' || r.state === 'held' || r.state === 'rejected') return null;
  if (r.audience === 'community' && r.communityFrom) return 'community';
  return r.audience ? 'guests' : null;
}

/** Alt text: the event, plus the name only when this viewer may see it. */
export function altText(
  t: (key: MessageKey, values?: Record<string, unknown>) => string,
  title: string,
  r: Pick<Recap, 'uploader'>,
): string {
  return r.uploader
    ? t('recap.altBy', { title, name: r.uploader.displayName })
    : t('recap.alt', { title });
}

export type PhotoAction = 'delete' | 'hostRemove' | 'takeDown' | 'askReview';

/**
 * What the viewer can do to a photo. A host or co-host removes someone else's
 * photo with Remove; the API treats their "I'm in this photo" as a host removal
 * anyway (ADR 0050), so it isn't offered twice.
 */
export function actionsFor(r: Recap): PhotoAction[] {
  const out: PhotoAction[] = [];
  if (r.mine) {
    // Already deleted (the API may still say canRemove): nothing left to offer.
    if (r.canRemove && r.removedReason !== 'uploader') out.push('delete');
    return out;
  }
  if (r.canRemove) out.push('hostRemove');
  else if (r.takeDown === 'now') out.push('takeDown');
  else if (r.takeDown === 'review') out.push('askReview');
  return out;
}

/** The question asked before each action, and the yes button. */
export const CONFIRM: Record<PhotoAction, { ask: MessageKey; yes: MessageKey }> = {
  delete: { ask: 'recap.deleteConfirm', yes: 'recap.deleteYes' },
  hostRemove: { ask: 'recap.hostRemoveConfirm', yes: 'recap.hostRemoveYes' },
  takeDown: { ask: 'recap.takeMeOutConfirm', yes: 'recap.takeMeOutYes' },
  askReview: { ask: 'recap.takeMeOutAskConfirm', yes: 'recap.takeMeOutAskYes' },
};

/** What a take-down request did, as the API answered it. */
export function takeDownDone(result: 'removed' | 'held' | 'reported'): MessageKey {
  if (result === 'removed') return 'recap.takeMeOutDone';
  if (result === 'held') return 'recap.takeMeOutReview';
  return 'recap.takeMeOutReported';
}

/** The photo leaves this viewer's gallery after these results. */
export const leavesGallery = (result: 'removed' | 'held' | 'reported') => result !== 'reported';

/**
 * Why adding is closed, or null when the viewer can add. The order matters: photos
 * off beats the window, the window beats the limits.
 */
export function addBlocked(
  g: Pick<RecapGallery, 'open' | 'canAdd' | 'addClosesAt' | 'remaining'>,
  now = Date.now(),
): MessageKey | null {
  if (g.canAdd) return null;
  if (!g.open) return 'recap.off';
  if (Date.parse(g.addClosesAt) <= now) return 'recap.closed';
  if (g.remaining <= 0) return 'recap.full';
  return 'recap.eventFull';
}

/**
 * A fresh first page replaces what it covers (new links, new states, photos gone);
 * photos older than that page, loaded with "Show more", stay until asked for again.
 */
export function mergeFresh(current: Recap[], fresh: Recap[], freshHasMore: boolean): Recap[] {
  if (!freshHasMore || fresh.length === 0) return fresh;
  const oldest = fresh[fresh.length - 1]!.createdAt;
  const seen = new Set(fresh.map((r) => r.id));
  return [...fresh, ...current.filter((r) => !seen.has(r.id) && r.createdAt < oldest)];
}
