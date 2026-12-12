// What the event page shows, derived from the API's event. Pure, so the rules
// are unit-tested rather than buried in JSX. Mirrors apps/web's event page.
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';

type Detail = Schemas['EventDetailDto'];
type Summary = Schemas['EventSummaryDto'];

export type JoinPanelState =
  | { kind: 'hosting' }
  | { kind: 'signInToJoin' }
  | { kind: 'going' }
  | { kind: 'requested' }
  | { kind: 'declined' }
  | { kind: 'full' }
  | { kind: 'join'; mode: 'open' | 'approval' }
  | { kind: 'none' };

export function eventState(event: Detail, signedIn: boolean, now = new Date()) {
  const live = event.status === 'open' || event.status === 'confirmed';
  const started = new Date(event.startsAt) <= now;
  const joinable = live && !started;
  const hosting = event.viewer.role === 'host';
  const status = event.viewer.participationStatus ?? null;

  const banner =
    event.status === 'cancelled_by_host'
      ? t('event.cancelled')
      : event.status === 'completed' || event.status === 'paid_out'
        ? t('event.completed')
        : event.status === 'draft'
          ? t('event.draft')
          : live && started
            ? t('event.started')
            : null;

  let panel: JoinPanelState;
  if (hosting) panel = { kind: 'hosting' };
  else if (!signedIn) panel = joinable ? { kind: 'signInToJoin' } : { kind: 'none' };
  else if (status === 'going') panel = { kind: 'going' };
  else if (!joinable) panel = { kind: 'none' };
  else if (status === 'requested') panel = { kind: 'requested' };
  else if (status === 'declined') panel = { kind: 'declined' };
  else if (event.spots.taken >= event.spots.max) panel = { kind: 'full' };
  else panel = { kind: 'join', mode: event.visibility === 'approval' ? 'approval' : 'open' };

  return {
    live,
    started,
    joinable,
    hosting,
    banner,
    panel,
    quietCount: Math.max(event.going.count - event.going.named.length, 0),
  };
}

/** "6 of 8 in" plus the status beside it. Free events only show room left. */
export function spotsStatus(
  spots: { taken: number; min: number; max: number },
  mode: 'threshold' | 'free' = 'free',
) {
  const needed = Math.max(spots.min - spots.taken, 0);
  const full = spots.taken >= spots.max;
  const happening = mode === 'threshold' && needed === 0;
  const status = full
    ? t('event.full')
    : mode === 'free'
      ? t('event.spotsLeft', { count: spots.max - spots.taken })
      : happening
        ? t('event.happening')
        : t('event.needed', { count: needed });
  return {
    label: t('event.spots', { count: spots.taken, max: spots.max }),
    status,
    happening,
    full,
    fraction: spots.max > 0 ? Math.min(spots.taken / spots.max, 1) : 0,
  };
}

export type BadgeTone = 'success' | 'muted' | 'accent';

/** The status line a person most needs about their relationship to an event. */
export function badgeFor(e: Summary): { label: string; tone: BadgeTone } | null {
  if (e.status === 'cancelled_by_host') return { label: t('event.cancelled'), tone: 'muted' };
  if (e.status === 'draft') return { label: t('plans.draft'), tone: 'muted' };
  if (e.viewer.role === 'host') return { label: t('event.youreHosting'), tone: 'accent' };
  if (e.viewer.participationStatus === 'going')
    return { label: t('event.youreIn'), tone: 'success' };
  if (e.viewer.participationStatus === 'waitlisted') {
    return { label: t('pay.onWaitlist'), tone: 'muted' };
  }
  if (e.viewer.participationStatus === 'requested') {
    return { label: t('plans.requested'), tone: 'muted' };
  }
  return null;
}

/** The web page for an event, for sharing. Invite-only events carry their token. */
export function eventShareUrl(
  webUrl: string,
  event: Pick<Detail, 'slug' | 'visibility' | 'inviteLinkToken'>,
  invite?: string,
): string {
  const base = webUrl.replace(/\/+$/, '');
  const token =
    event.visibility === 'invite_link' && event.inviteLinkToken ? event.inviteLinkToken : invite;
  return `${base}/e/${encodeURIComponent(event.slug)}${token ? `?invite=${encodeURIComponent(token)}` : ''}`;
}

/**
 * The social panels on the event page (same rules as apps/web's event page).
 * Invites (4.10) are for the host, or guests when the host allows it, before
 * the event starts. The after-event panel (4.13, 7.2) is for people who were there.
 */
export function socialState(event: Detail, signedIn: boolean, now = new Date()) {
  const live = event.status === 'open' || event.status === 'confirmed';
  const started = new Date(event.startsAt) <= now;
  const joinable = live && !started;
  const hosting = event.viewer.role === 'host';
  const status = event.viewer.participationStatus ?? null;
  const going = status === 'going';
  const ended =
    event.status === 'completed' ||
    event.status === 'paid_out' ||
    (live && new Date(event.endsAt) <= now);
  return {
    canInvite: signedIn && joinable && (hosting || (going && event.guestsCanInvite)),
    wasThere: signedIn && ended && (status === 'going' || status === 'attended'),
    canGoQuietly: signedIn && going && !hosting && !ended,
  };
}
