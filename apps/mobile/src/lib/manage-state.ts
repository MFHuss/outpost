// What the manage screen shows, derived from what the API returned. Pure, so the
// rules are unit-tested. Mirrors apps/web's manage page (screens 5.8, 5.11) and its
// CancelEvent control; every amount is the API's number, never worked out here.
import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';
import { shortDateTime } from './format';
import { money } from './money';
import { safeExternalUrl } from './safe-url';

type Detail = Schemas['EventDetailDto'];
type Impact = Schemas['CancelImpactDto'];
type Payout = Schemas['PayoutDto'];

/** A line of copy: the key and what goes in it, so the screen calls `t(key, values)`. */
export interface Line {
  key: MessageKey;
  values?: Record<string, string | number>;
}

export const isLive = (status: Detail['status']) => status === 'open' || status === 'confirmed';

/**
 * Still on for the host: live and not yet over. An event keeps `confirmed` for a while after it
 * ends (until the job that completes it runs), so the status alone would still offer edit, share
 * and cancel on an event that has already happened. Same rule as the web's isLiveNow.
 */
export const isLiveNow = (event: Pick<Detail, 'status' | 'endsAt'>, now = new Date()) =>
  isLive(event.status) && new Date(event.endsAt) > now;

/**
 * The go/no-go status line. Open: the web event page's "Happens if N are in by <time>".
 * Free events have none.
 */
export function goNoGoLine(
  event: Pick<Detail, 'status' | 'price' | 'spots'>,
  timeZone?: string,
): Line | null {
  if (!event.price) return null;
  if (event.status === 'open' && event.price.goNoGoAt) {
    return {
      key: 'pay.happensIf',
      values: { min: event.spots.min, when: shortDateTime(event.price.goNoGoAt, timeZone) },
    };
  }
  if (event.status === 'confirmed') return { key: 'manage.confirmedPaid' };
  if (event.status === 'not_happening') return { key: 'pay.notHappening' };
  return null;
}

export type ImpactQuery =
  { status: 'pending' } | { status: 'error' } | { status: 'success'; data: Impact };

export type CancelView =
  /** Nothing to cancel: not live (a draft is deleted on the website). */
  | { kind: 'none' }
  /** Free event: the web's "N people get an email". */
  | { kind: 'free'; going: number }
  /** Paid, and this person is not the host: they can't see the money impact, so no button. */
  | { kind: 'hostOnly' }
  | { kind: 'impactLoading' }
  | { kind: 'impactFailed' }
  /** Paid with the impact in hand: the confirm button works. */
  | { kind: 'paid'; going: number; impact: Line };

/**
 * What the cancel card may show from the impact query. The card stays mounted while it is
 * closed, so the query still holds the figure from the last open: it counts only when it was
 * fetched after this open and nothing is refetching. Otherwise Confirm waits.
 */
export function impactQueryFor(q: {
  data: Impact | undefined;
  isError: boolean;
  isFetching: boolean;
  dataUpdatedAt: number;
  openedAt: number;
}): ImpactQuery {
  if (q.isError) return { status: 'error' };
  if (q.data && !q.isFetching && q.dataUpdatedAt >= q.openedAt) {
    return { status: 'success', data: q.data };
  }
  return { status: 'pending' };
}

export function cancelView(i: {
  status: Detail['status'];
  paid: boolean;
  primaryHost: boolean;
  going: number;
  impact: ImpactQuery;
}): CancelView {
  if (!isLive(i.status)) return { kind: 'none' };
  if (!i.paid) return { kind: 'free', going: i.going };
  if (!i.primaryHost) return { kind: 'hostOnly' };
  if (i.impact.status === 'pending') return { kind: 'impactLoading' };
  if (i.impact.status === 'error') return { kind: 'impactFailed' };
  return { kind: 'paid', going: i.going, impact: impactLine(i.impact.data, i.status) };
}

/**
 * The web's cancel money line (`cancelImpactLine`). Only the refunds are checked when the cancel
 * goes through, so it names no count of holds, which can change meanwhile. On a confirmed event
 * a charge can still be on its way (a cancel stops it or refunds it in full), so "nobody has
 * been charged yet" is said only while the event is open.
 */
export function impactLine(impact: Impact, status: string, currency = 'CAD'): Line {
  if (impact.refunded > 0) {
    return {
      key: 'pay.cancelImpact',
      // `count` picks "1 person"; the sentence itself uses `refunded`.
      values: {
        count: impact.refunded,
        refunded: impact.refunded,
        amount: money(impact.refundCents, currency),
      },
    };
  }
  return { key: status === 'open' ? 'pay.cancelImpactNone' : 'pay.cancelImpactNoneConfirmed' };
}

export interface PayoutRow {
  id: string;
  part: Payout['part'];
  status: Payout['status'];
  /** `amountCents - reversedCents`, as the payouts screen shows it. */
  netCents: number;
  currency: string;
  createdAt: string;
}

/** `GET /v1/me/payouts` returns at most this many rows (the API's `take`). */
export const PAYOUT_HISTORY_LIMIT = 100;

/**
 * This event's payouts, newest first as the API sends them, with the amount net of
 * reversals. The API caps the history, so when the list is full and has nothing for this
 * event we cannot say "no payouts yet": `unknown` is true and the screen shows nothing.
 */
export function payoutRows(
  payouts: Payout[],
  eventId: string,
): { rows: PayoutRow[]; unknown: boolean } {
  const rows = payouts
    .filter((p) => p.event.id === eventId)
    .map((p) => ({
      id: p.id,
      part: p.part,
      status: p.status,
      netCents: p.amountCents - p.reversedCents,
      currency: p.currency,
      createdAt: p.createdAt,
    }));
  return { rows, unknown: rows.length === 0 && payouts.length >= PAYOUT_HISTORY_LIMIT };
}

export type WebRowKind = 'edit' | 'deleteDraft' | 'inviteLink' | 'series';

export interface WebRow {
  kind: WebRowKind;
  label: Line;
}

/**
 * What the web manage page does that the app does not. Each becomes a plain row that
 * opens the web page. Nothing here is a control with no effect.
 */
export function webRows(
  event: Pick<Detail, 'status' | 'endsAt' | 'visibility' | 'seriesId'>,
  now = new Date(),
): WebRow[] {
  const live = isLiveNow(event, now);
  const draft = event.status === 'draft';
  const rows: WebRow[] = [];
  if (live || draft) rows.push({ kind: 'edit', label: { key: 'event.edit' } });
  if (event.visibility === 'invite_link' && live) {
    rows.push({ kind: 'inviteLink', label: { key: 'manage.inviteLink' } });
  }
  if (event.seriesId) rows.push({ kind: 'series', label: { key: 'manage.series' } });
  if (draft) rows.push({ kind: 'deleteDraft', label: { key: 'manage.deleteDraft' } });
  return rows;
}

/**
 * The web page for a row, or null unless it is plain https (so never in a local dev
 * build, where there is nothing safe to open: the row is then left out).
 */
export function webRowUrl(kind: WebRowKind, webUrl: string, slug: string): string | null {
  const page = kind === 'edit' ? 'edit' : 'manage';
  return safeExternalUrl(`${webUrl.replace(/\/+$/, '')}/e/${encodeURIComponent(slug)}/${page}`);
}

/** Only error codes shaped like the API's reach `tDynamic` from a link's query string. */
export function safeErrorCode(raw: string | undefined): string | null {
  return raw && /^[a-z0-9_]{1,64}$/.test(raw) ? raw : null;
}

/**
 * The line above the event after creating or publishing it. The create screen's word on it
 * travels in the link and stays there, so the event's real status decides whether it is still
 * true: a draft since published (here with the answer lost, or on the web) is live, neither
 * "Draft saved" nor refused, and one that is over or cancelled needs no line.
 */
export function manageNotice(
  link: { published?: string; saved?: string; error?: string },
  event: Pick<Detail, 'status' | 'endsAt'>,
  now = new Date(),
): { tone: 'success'; key: MessageKey } | { tone: 'danger'; code: string } | null {
  const code = safeErrorCode(link.error);
  const published = link.published === '1';
  const saved = link.saved === 'draft';
  const live = { tone: 'success', key: 'create.published' } as const;
  if (isLiveNow(event, now)) return published || saved || code ? live : null;
  if (event.status !== 'draft') return null;
  if (code) return { tone: 'danger', code };
  if (published) return live; // Published, but the refresh after it failed.
  return saved ? { tone: 'success', key: 'create.draftSaved' } : null;
}

/**
 * True when a failed request was the API saying the event is gone (404). A refetch that
 * answers this must drop the loaded event, as the event page does; any other failure
 * keeps what was loaded. Reads `status` so it needs no native module.
 */
export function eventGone(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 404
  );
}
