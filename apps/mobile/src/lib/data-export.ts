// What the Your data screen (9.10, ADR 0051) shows for the API's state, as plain functions so
// every state is unit-tested. Mirrors apps/web/src/lib/data-export.ts: both apps say the same
// things for the same state, with the wording in @outpost/i18n (yourData.*). Nothing here
// invents a date or a state: all come from the API.
import type { Schemas } from '@outpost/api-client';
import { t, type MessageKey } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { CITY_TIME_ZONE } from './format';

export type ExportState = Schemas['DataExportStateDto'];

export type ExportScreen =
  /** The owner hasn't switched copies on (no retention chosen, or no bucket). */
  | { kind: 'unavailable' }
  /** Being prepared: nothing to do but wait. */
  | { kind: 'building'; requestedAt: string }
  /** Ready until `expiresAt`. `askAgainAfter` is null when a new copy may be asked for now. */
  | {
      kind: 'ready';
      expiresAt: string;
      /** Whether this copy holds the street addresses of the person's private events. */
      includeAddresses: boolean;
      counts: { events: number; people: number; notifications: number } | null;
      askAgainAfter: string | null;
    }
  /**
   * Nothing to download. `last` says what became of the newest copy; `askAgainAfter` is set
   * while today's copy is used up (then there is no request button).
   */
  | {
      kind: 'idle';
      last: 'none' | 'failed' | 'expired';
      expiredOn: string | null;
      askAgainAfter: string | null;
    };

/** A date the API sent, if it is still ahead of `now`; otherwise null (the wait is over). */
function ahead(iso: string | null, now: Date): string | null {
  return iso && new Date(iso).getTime() > now.getTime() ? iso : null;
}

export function exportScreen(state: ExportState, now = new Date()): ExportScreen {
  if (!state.available) return { kind: 'unavailable' };
  const e = state.export;
  const askAgainAfter = ahead(state.nextAllowedAt, now);
  if (e?.status === 'queued' || e?.status === 'building')
    return { kind: 'building', requestedAt: e.requestedAt };
  // A ready copy whose end has passed reads as expired even before the API's next answer.
  if (e?.status === 'ready' && e.expiresAt && ahead(e.expiresAt, now)) {
    const c = e.counts;
    return {
      kind: 'ready',
      expiresAt: e.expiresAt,
      includeAddresses: e.includeAddresses,
      counts:
        c && [c.events, c.people, c.notifications].every((n) => typeof n === 'number')
          ? { events: c.events!, people: c.people!, notifications: c.notifications! }
          : null,
      askAgainAfter,
    };
  }
  if (e?.status === 'failed')
    return { kind: 'idle', last: 'failed', expiredOn: null, askAgainAfter };
  if (e?.status === 'expired' || e?.status === 'ready') {
    return { kind: 'idle', last: 'expired', expiredOn: e.expiresAt, askAgainAfter };
  }
  return { kind: 'idle', last: 'none', expiredOn: null, askAgainAfter };
}

/** While a copy is being prepared the screen asks again this often, for at most POLL_FOR_MS. */
export const POLL_EVERY_MS = 10_000;
export const POLL_FOR_MS = 5 * 60_000;

/**
 * The refetch interval for the state query: every 10 s while a copy is being made and the
 * request is under 5 minutes old (timed from the request, not from opening the screen),
 * otherwise none: the screen then offers "Check again".
 */
export function pollInterval(
  screen: ExportScreen | undefined,
  now: number = Date.now(),
  checkedAt = 0,
): number | false {
  return screen?.kind === 'building' && !pollStopped(screen, now, checkedAt)
    ? POLL_EVERY_MS
    : false;
}

/**
 * Whether polling for this copy has stopped, so the screen shows "Check again". Pressing
 * that (`checkedAt`, in ms) starts another 5 minutes.
 */
export function pollStopped(
  screen: ExportScreen,
  now: number = Date.now(),
  checkedAt = 0,
): boolean {
  if (screen.kind !== 'building') return false;
  const from = Math.max(new Date(screen.requestedAt).getTime(), checkedAt);
  return now - from >= POLL_FOR_MS;
}

/** "Thursday, December 17, 3:00 p.m.", in Calgary time like the ready email. */
export function exportDate(iso: string, timeZone = CITY_TIME_ZONE): string {
  return formatInZone(iso, timeZone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** One sentence of the idle screen: a message key, and the date it names, if any. */
export type IdleLine = { key: MessageKey; date?: string };

/**
 * What the idle screen says before the request button (or in its place). Failed with the
 * day's limit reached gets its own sentence with the time they can ask again, because
 * "please try again" is not true while there is no button. Never "deleted": the date of
 * an ended copy is when it was due to end, not when anything ran.
 */
export function idleLines(s: Extract<ExportScreen, { kind: 'idle' }>): IdleLine[] {
  const lines: IdleLine[] = [];
  if (s.last === 'failed') {
    lines.push(
      s.askAgainAfter
        ? { key: 'yourData.failedWait', date: s.askAgainAfter }
        : { key: 'yourData.failed' },
    );
    return lines;
  }
  if (s.last === 'expired' && s.expiredOn)
    lines.push({ key: 'yourData.expired', date: s.expiredOn });
  if (s.askAgainAfter) {
    lines.push({ key: 'yourData.oneADay' }, { key: 'yourData.nextAllowed', date: s.askAgainAfter });
  }
  return lines;
}

/**
 * What a screen reader is told as the state changes: that the copy is being made, and once
 * when it turns ready. `sawBuilding` is whether this screen showed it being made, so a page
 * opened on an already-ready copy says nothing extra. The text only changes when the state
 * does, so a poll that finds nothing new announces nothing.
 */
export function readyAnnouncement(kind: ExportScreen['kind'], sawBuilding: boolean): string {
  if (kind === 'building') return t('yourData.building');
  if (kind === 'ready' && sawBuilding) return t('yourData.readyAnnounce');
  return '';
}
