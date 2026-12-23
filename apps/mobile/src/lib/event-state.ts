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

/** The host called it off, or go/no-go said no: nothing about it is still on offer. */
export function isCalledOff(status: string): boolean {
  return status === 'cancelled_by_host' || status === 'not_happening';
}

/** Whether a person can still take a spot or join the waitlist. Same rule as the web. */
export function isJoinableNow(
  event: { status: string; startsAt: string | Date },
  now = new Date(),
): boolean {
  return (
    (event.status === 'open' || event.status === 'confirmed') && new Date(event.startsAt) > now
  );
}

/** "You won't be charged unless it happens" is only true while the event is open. */
export function showsNoChargeNotice(
  event: { status: string; startsAt: string | Date },
  now = new Date(),
): boolean {
  return event.status === 'open' && isJoinableNow(event, now);
}

export function eventState(event: Detail, signedIn: boolean, now = new Date()) {
  const live = event.status === 'open' || event.status === 'confirmed';
  const started = new Date(event.startsAt) <= now;
  // joinNeedsInvite: in to read their payment history only; joining again needs the link.
  const joinable = live && !started && !event.joinNeedsInvite;
  const hosting = event.viewer.role === 'host';
  const status = event.viewer.participationStatus ?? null;
  const calledOff = isCalledOff(event.status);

  const banner =
    event.status === 'cancelled_by_host'
      ? t('event.cancelled')
      : event.status === 'completed' || event.status === 'paid_out'
        ? t('event.completed')
        : event.status === 'not_happening'
          ? t('event.notHappening')
          : event.status === 'draft'
            ? t('event.draft')
            : live && started
              ? t('event.started')
              : null;

  let panel: JoinPanelState;
  if (hosting) panel = { kind: 'hosting' };
  else if (!signedIn) panel = joinable ? { kind: 'signInToJoin' } : { kind: 'none' };
  else if (calledOff) panel = { kind: 'none' };
  else if (status === 'going') panel = { kind: 'going' };
  else if (!joinable) panel = { kind: 'none' };
  else if (status === 'requested') panel = { kind: 'requested' };
  else if (status === 'declined') panel = { kind: 'declined' };
  else if (event.spots.open === 0) panel = { kind: 'full' };
  else panel = { kind: 'join', mode: event.visibility === 'approval' ? 'approval' : 'open' };

  return {
    live,
    started,
    joinable,
    hosting,
    calledOff,
    banner,
    panel,
    // A list the API cut short leaves out "N more", quiet or not; only a whole list leaves out
    // exactly the quiet ones (G019). An API from before `more` sends nothing, read as 0.
    moreCount: event.going.more ?? 0,
    quietCount: event.going.more ? 0 : Math.max(event.going.count - event.going.named.length, 0),
  };
}

/** "6 of 8 in" plus the status beside it. Free events only show room left. */
export function spotsStatus(
  /** `open`: the API's spots this viewer could take, offers to people on the waitlist held back. */
  spots: { taken: number; min: number; max: number; open?: number },
  mode: 'threshold' | 'free' = 'free',
  closed = false,
  /** A full event offers a waitlist. Only paid events have one; same default as the web. */
  waitlist = mode === 'threshold',
) {
  const needed = Math.max(spots.min - spots.taken, 0);
  const left = Math.max(spots.open ?? spots.max - spots.taken, 0);
  const full = left === 0;
  const happening = !closed && mode === 'threshold' && needed === 0;
  const short = !closed && !full && mode === 'threshold' && needed > 0;
  const status = closed
    ? ''
    : full
      ? t(waitlist ? 'event.full' : 'event.fullFree')
      : mode === 'free'
        ? t('event.spotsLeft', { count: left })
        : happening
          ? t('event.happening')
          : t('event.needed', { count: needed });
  return {
    label: t('event.spots', { count: spots.taken, max: spots.max }),
    status,
    happening,
    /** Paid, and it needs more people to go ahead. */
    short,
    full,
    fraction: spots.max > 0 ? Math.min(spots.taken / spots.max, 1) : 0,
  };
}

export type BadgeTone = 'success' | 'muted';

/** The status line a person most needs about their relationship to an event. */
export function badgeFor(e: Summary, now = new Date()): { label: string; tone: BadgeTone } | null {
  if (e.status === 'cancelled_by_host') return { label: t('event.cancelled'), tone: 'muted' };
  // Go/no-go said no. People stay `going` on the row, but nothing is happening.
  if (e.status === 'not_happening') return { label: t('plans.notHappening'), tone: 'muted' };
  if (e.status === 'draft') return { label: t('plans.draft'), tone: 'muted' };
  if (e.viewer.role === 'host') return { label: t('event.youreHosting'), tone: 'muted' };
  const status = e.viewer.participationStatus;
  if (!status || status === 'declined' || status === 'cancelled') return null;
  // Once it has ended no "in", "waitlisted" or "waiting for the host" is still true. A spot
  // still `going` was never paid for (OQ-21), so only `wasThere` says they went.
  if (e.status === 'completed' || e.status === 'paid_out' || new Date(e.endsAt) <= now) {
    return e.viewer.wasThere
      ? { label: t('plans.went'), tone: 'success' }
      : { label: t('plans.ended'), tone: 'muted' };
  }
  if (status === 'going' || status === 'attended') {
    return { label: t('event.youreIn'), tone: 'success' };
  }
  if (status === 'waitlisted') return { label: t('pay.onWaitlist'), tone: 'muted' };
  return { label: t('plans.requested'), tone: 'muted' };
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
  // joinNeedsInvite: in to read their payment history only; joining again needs the link.
  const joinable = live && !started && !event.joinNeedsInvite;
  const hosting = event.viewer.role === 'host';
  const status = event.viewer.participationStatus ?? null;
  const going = status === 'going' && !isCalledOff(event.status);
  const ended =
    event.status === 'completed' ||
    event.status === 'paid_out' ||
    (live && new Date(event.endsAt) <= now);
  return {
    canInvite: signedIn && joinable && (hosting || (going && event.guestsCanInvite)),
    // The API decides: on a paid event only people whose payment was captured (OQ-21).
    wasThere: signedIn && event.viewer.wasThere,
    canGoQuietly: signedIn && going && !hosting && !ended,
  };
}
