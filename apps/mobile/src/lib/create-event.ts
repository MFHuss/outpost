// The simplified mobile create flow (screens 5.1 to 5.6). Times are Calgary
// wall-clock times, whatever zone the phone is in, as on the web form.
import {
  GO_NO_GO_HOURS_MAX,
  GO_NO_GO_HOURS_MIN,
  eventInputSchema,
  zonedTimeToUtc,
  type EventInput,
  type RefundPolicy,
} from '@outpost/validation';
import { CITY_TIME_ZONE } from './format';
import { safeExternalUrl } from './safe-url';

/** The web form's own defaults (apps/web create/page.tsx). */
export const DEFAULT_REFUND_POLICY: RefundPolicy = 'full_until_48h';
export const DEFAULT_GO_NO_GO_HOURS = 48;
export const REFUND_POLICIES: RefundPolicy[] = ['full_until_48h', 'half', 'none'];

/**
 * What the price section needs (screen 5.4), as the web's `paymentsSetup`: undefined when
 * payments are off, and the payout account counts as ready only when it is `active`
 * (a failed read counts as not ready).
 */
export interface PaymentsSetup {
  serviceFeeBps: number;
  payoutsReady: boolean;
}

export function paymentsSetupFrom(
  config: { enabled: boolean; serviceFeeBps: number } | undefined,
  account: { status: string } | undefined,
): PaymentsSetup | undefined {
  if (!config?.enabled) return undefined;
  return { serviceFeeBps: config.serviceFeeBps, payoutsReady: account?.status === 'active' };
}

/**
 * Whether the draft can be saved: the price section is settled either way. A failed config
 * read means payments are off (as on the web), so a free event still goes out, with no
 * payment fields. Only while the answer is still loading is saving held back, so a priced
 * event can never go out as free.
 */
export function paymentsKnown(i: {
  configPending: boolean;
  configError: boolean;
  enabled: boolean;
  accountPending: boolean;
}): boolean {
  if (i.configError) return true;
  return !i.configPending && (!i.enabled || !i.accountPending);
}

/** The website's payouts page, only if it is plain https (as the other website rows). */
export function payoutsUrl(webUrl: string): string | null {
  return safeExternalUrl(`${webUrl.replace(/\/+$/, '')}/you/settings/payouts`);
}

/** Whole cents from a dollar amount as typed ("15", "15.5", "$15.50", "5,50"); 0 when empty, NaN when unreadable. A comma is a decimal separator only as "5,50" or "1,5" with no period, and a thousands separator only before exactly three digits. Mirrored in apps/web/src/app/(app)/create/price.ts: keep both identical. */
export function centsFrom(price: string): number {
  const clean = price.replace(/[$\s]/g, '');
  if (!clean) return 0;
  let plain: string;
  if (!clean.includes(',')) {
    plain = clean;
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(clean)) {
    // "1,000" and "1,000.50": commas are thousands separators.
    plain = clean.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(clean)) {
    // "5,50" and "1,5": a lone comma before one or two digits is the decimal separator.
    plain = clean.replace(',', '.');
  } else {
    return NaN; // "1.234,56", "1,00,0", "5,5,5", "5,": never guess with money.
  }
  return /^\d+(\.\d{1,2})?$/.test(plain) ? Math.round(Number(plain) * 100) : NaN;
}

/** The web form's preview arithmetic, with the same rounding (apps/web create/event-form.tsx PriceSection). */
export function feeCents(cents: number, serviceFeeBps: number): number {
  return Number.isNaN(cents) ? 0 : Math.round((cents * serviceFeeBps) / 10_000);
}

export interface PricePreview {
  paid: boolean;
  priceCents: number;
  allInCents: number;
}

export function pricePreview(price: string, serviceFeeBps: number): PricePreview {
  const cents = centsFrom(price);
  const paid = !Number.isNaN(cents) && cents > 0;
  const priceCents = Number.isNaN(cents) ? 0 : cents;
  return { paid, priceCents, allInCents: priceCents + feeCents(cents, serviceFeeBps) };
}

/**
 * Typing a price above zero makes the event open (paid events can't ask for approval yet),
 * as the web's price field does. Repeats don't exist on mobile.
 */
export function withPrice(d: CreateDraft, price: string): CreateDraft {
  const paid = centsFrom(price) > 0;
  return {
    ...d,
    price,
    visibility: paid && d.visibility === 'approval' ? 'open' : d.visibility,
  };
}

/**
 * Go/no-go hours as typed. Empty or unreadable falls back to 48 and anything else is held
 * to 2..336, as the web's number field does (it clamps, so the web can never post an
 * out-of-range value, and a bad value in a hidden field can never block saving).
 */
export function goNoGoHours(raw: string): number {
  const n = Number(raw.trim());
  if (raw.trim() === '' || !Number.isFinite(n)) return DEFAULT_GO_NO_GO_HOURS;
  return Math.min(GO_NO_GO_HOURS_MAX, Math.max(GO_NO_GO_HOURS_MIN, Math.round(n)));
}

export interface CreateDraft {
  title: string;
  description: string;
  venueId: string | null;
  /** Picked calendar day and clock time, read from the picker's local fields. */
  day: { year: number; month: number; day: number } | null;
  time: { hour: number; minute: number } | null;
  durationMinutes: number;
  minSpots: string;
  maxSpots: string;
  visibility: 'open' | 'approval';
  tagIds: string[];
  /** Dollars as typed; empty means a free event. Only read when payments are on. */
  price: string;
  refundPolicy: RefundPolicy;
  goNoGoHours: string;
  /** Set when the host started from one of their communities; null for their own event. */
  communityId: string | null;
}

export const DURATIONS = [60, 90, 120, 180] as const;

export function emptyDraft(): CreateDraft {
  return {
    title: '',
    description: '',
    venueId: null,
    day: null,
    time: null,
    durationMinutes: 120,
    minSpots: '2',
    maxSpots: '10',
    visibility: 'open',
    tagIds: [],
    price: '',
    refundPolicy: DEFAULT_REFUND_POLICY,
    goNoGoHours: String(DEFAULT_GO_NO_GO_HOURS),
    communityId: null,
  };
}

export function startsAtIso(
  day: CreateDraft['day'],
  time: CreateDraft['time'],
  tz = CITY_TIME_ZONE,
): string | undefined {
  if (!day || !time) return undefined;
  return zonedTimeToUtc({ ...day, ...time }, tz).toISOString();
}

/**
 * Parsed input for POST /v1/events, or field errors as i18n keys. With `payments` (the API says
 * they are on) the price, refund policy and go/no-go fields are sent even for a free event
 * (price 0), exactly as the web form does; without it none of them are sent.
 */
export function toEventInput(
  d: CreateDraft,
  payments?: PaymentsSetup,
): { ok: true; value: EventInput } | { ok: false; errors: Record<string, string> } {
  const cents = centsFrom(d.price);
  const priceUnreadable = !!payments && Number.isNaN(cents);
  const parsed = eventInputSchema.safeParse({
    title: d.title,
    description: d.description,
    venueId: d.venueId ?? '',
    startsAt: startsAtIso(d.day, d.time),
    durationMinutes: d.durationMinutes,
    minSpots: d.minSpots,
    maxSpots: d.maxSpots,
    visibility: d.visibility,
    locationReveal: 'public',
    tagIds: d.tagIds,
    repeat: 'none',
    ...(d.communityId && { communityId: d.communityId }),
    ...(payments && {
      priceCents: priceUnreadable ? 0 : cents,
      refundPolicy: d.refundPolicy,
      goNoGoHoursBefore: goNoGoHours(d.goNoGoHours),
    }),
  });
  if (parsed.success && !priceUnreadable) return { ok: true, value: parsed.data };
  const errors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '_');
      errors[key] ??= issue.message;
    }
  }
  // Same as the web: a price it can't read is not a price, whatever its size.
  if (priceUnreadable) errors.priceCents = 'errors.event.priceUnreadable';
  return { ok: false, errors };
}
