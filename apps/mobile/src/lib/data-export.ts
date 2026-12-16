// What the Your data screen (9.10, ADR 0051) shows for the API's state, as plain functions so
// every state is unit-tested. Mirrors apps/web/src/lib/data-export.ts: both apps say the same
// things for the same state, with the wording in @outpost/i18n (yourData.*). Nothing here
// invents a date or a state: all come from the API.
import type { Schemas } from '@outpost/api-client';
import { formatInZone } from '@outpost/validation';
import { CITY_TIME_ZONE } from './format';

export type ExportState = Schemas['DataExportStateDto'];

export type ExportScreen =
  /** The owner hasn't switched copies on (no retention chosen, or no bucket). */
  | { kind: 'unavailable' }
  /** Being prepared: nothing to do but wait. */
  | { kind: 'building' }
  /** Ready until `expiresAt`. `askAgainAfter` is null when a new copy may be asked for now. */
  | {
      kind: 'ready';
      expiresAt: string;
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
  if (e?.status === 'queued' || e?.status === 'building') return { kind: 'building' };
  // A ready copy whose end has passed reads as expired even before the API's next answer.
  if (e?.status === 'ready' && e.expiresAt && ahead(e.expiresAt, now)) {
    const c = e.counts;
    return {
      kind: 'ready',
      expiresAt: e.expiresAt,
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
 * screen has been open under 5 minutes, otherwise none (pull to refresh still works).
 */
export function pollInterval(screen: ExportScreen | undefined, openFor: number): number | false {
  return screen?.kind === 'building' && openFor < POLL_FOR_MS ? POLL_EVERY_MS : false;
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
