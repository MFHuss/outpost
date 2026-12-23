// "Make a plan" on the phone (screens 5.1 to 5.6, ADR 0062): the draft, what follows from a
// change, what goes to the API, and which field an answer is about. The rules it shares with the
// web's form are in @outpost/validation (plan-form.ts). Times are Calgary wall-clock times,
// whatever zone the phone is in.
import {
  GO_NO_GO_HOURS_MAX,
  GO_NO_GO_HOURS_MIN,
  centsFrom,
  changedErrors,
  eventInputSchema,
  formatInZone,
  shownToAll,
  startsAtFrom,
  type EventInput,
  type RefundPolicy,
  type Repeat,
} from '@outpost/validation';
import { t, tDynamic } from '@outpost/i18n';
import { CITY_TIME_ZONE } from './format';
import { money } from './money';
import { safeExternalUrl } from './safe-url';

/** The web form's own defaults (apps/web create/page.tsx). */
export const DEFAULT_REFUND_POLICY: RefundPolicy = 'full_until_48h';
export const DEFAULT_GO_NO_GO_HOURS = 48;
export const REFUND_POLICIES: RefundPolicy[] = ['full_until_48h', 'half', 'none'];
export const DURATIONS = [30, 60, 90, 120, 180, 240, 360, 480] as const;
export const REPEATS = ['none', 'weekly', 'biweekly'] as const;
export const VISIBILITIES = ['open', 'approval', 'invite_link'] as const;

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

/** The web form's preview arithmetic, with the same rounding (apps/web create/event-form.tsx PriceFields). */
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
 * Go/no-go hours as typed. Empty or unreadable falls back to 48 and anything else is held
 * to 2..336, as the web's number field does (it clamps, so the web can never post an
 * out-of-range value, and a bad value in a hidden field can never block saving).
 */
export function goNoGoHours(raw: string): number {
  const n = Number(raw.trim());
  if (raw.trim() === '' || !Number.isFinite(n)) return DEFAULT_GO_NO_GO_HOURS;
  return Math.min(GO_NO_GO_HOURS_MAX, Math.max(GO_NO_GO_HOURS_MIN, Math.round(n)));
}

/** A place as POST /v1/venues returns it. */
export interface Place {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

/** Field names follow the web's form, which is what `changedErrors` and `arrivalCheck` read. */
export interface CreateDraft {
  title: string;
  description: string;
  hostNote: string;
  arrivalNote: string;
  /** One step per line. */
  dayPlan: string;
  tagIds: string[];
  /** "2027-05-15" in Calgary, or empty. */
  date: string;
  /** "18:30" in Calgary. */
  time: string;
  durationMinutes: number;
  repeat: Repeat;
  venue: Place | null;
  /** Held at the host's own address (ADR 0019). */
  privateMode: boolean;
  privateAddress: string;
  /** A neighbourhood or landmark close by: only its name and a rounded point are public. */
  area: Place | null;
  minSpots: string;
  maxSpots: string;
  visibility: (typeof VISIBILITIES)[number];
  locationReveal: 'public' | 'after_approval';
  guestsCanInvite: boolean;
  /** The host chose the line above; until then it follows `visibility`. */
  inviteTouched: boolean;
  /** Null for the host's own event. */
  communityId: string | null;
  /** Dollars as typed; empty means a free event. Only read when payments are on. */
  price: string;
  refundPolicy: RefundPolicy;
  goNoGoHoursBefore: string;
  /** Set once the API holds it as a draft it would not publish: saving again changes that one. */
  saved: { id: string; slug: string } | null;
}

export function emptyDraft(): CreateDraft {
  return {
    title: '',
    description: '',
    hostNote: '',
    arrivalNote: '',
    dayPlan: '',
    tagIds: [],
    date: '',
    time: '18:30',
    durationMinutes: 120,
    repeat: 'none',
    venue: null,
    privateMode: false,
    privateAddress: '',
    area: null,
    minSpots: '4',
    maxSpots: '12',
    visibility: 'open',
    locationReveal: 'public',
    guestsCanInvite: true,
    inviteTouched: false,
    communityId: null,
    price: '',
    refundPolicy: DEFAULT_REFUND_POLICY,
    goNoGoHoursBefore: String(DEFAULT_GO_NO_GO_HOURS),
    saved: null,
  };
}

/** Nothing of the host's in it yet. The community alone came from the button they pressed. */
export function isUntouched(d: CreateDraft): boolean {
  return JSON.stringify({ ...d, communityId: null }) === JSON.stringify(emptyDraft());
}

/** A change and what follows from it, as on the web's form. */
export function withChange(d: CreateDraft, change: Partial<CreateDraft>): CreateDraft {
  const next = { ...d, ...change };
  if (change.guestsCanInvite !== undefined) next.inviteTouched = true;
  if (change.visibility && !next.inviteTouched) {
    next.guestsCanInvite = change.visibility === 'open';
  }
  // A paid event can't ask for approval or repeat yet, and a private address can't repeat.
  // Whether a draft the API holds repeats can't change any more, so that is left to its answer.
  const paid = change.price !== undefined && centsFrom(change.price) > 0;
  if (paid && next.visibility === 'approval') next.visibility = 'open';
  if ((paid || change.privateMode) && !d.saved) next.repeat = 'none';
  return next;
}

export interface FormState {
  draft: CreateDraft;
  errors: Record<string, string>;
  /** What is being saved now. The form is locked meanwhile. */
  saving: 'draft' | 'publish' | null;
}

/**
 * The form after a change. An error goes as soon as what it is about changes. While a save is on
 * its way nothing changes: a finished form is emptied, and that would take the change with it.
 */
export function changed(f: FormState, change: Partial<CreateDraft>): FormState {
  if (f.saving) return f;
  const draft = withChange(f.draft, change);
  const gone = changedErrors(f.errors, f.draft, draft);
  // The other kind of place has fields, and errors, of its own.
  if (draft.privateMode !== f.draft.privateMode) {
    gone.push('venueId', 'privateAddress', 'privateArea', 'repeat');
  }
  // The decision time follows the start.
  if (draft.date !== f.draft.date || draft.time !== f.draft.time) gone.push('goNoGoHoursBefore');
  return {
    ...f,
    draft,
    errors: Object.fromEntries(Object.entries(f.errors).filter(([k]) => !gone.includes(k))),
  };
}

/** The plan names a community that isn't among those the person hosts, once those are loaded. */
export const hostsNoMore = (d: CreateDraft, hosted: { id: string }[] | undefined): boolean =>
  !!d.communityId && !!hosted && !hosted.some((c) => c.id === d.communityId);

// The phone's date and time pickers speak in `Date`s of the phone's own time zone. These carry a
// Calgary date or time through one and back by its parts, so the zone never moves it.
const pad = (n: number) => String(n).padStart(2, '0');

/** Noon, so no clock change can move the day. */
export function dateForPicker(date: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}
export const dateFromPicker = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** On a day in the middle of January, when no time zone skips an hour. */
export function timeForPicker(time: string): Date {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return new Date(2026, 0, 15, h, m);
}
export const timeFromPicker = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "6:30 p.m." */
export const timeText = (time: string): string =>
  formatInZone(`2026-01-15T${time}:00-06:00`, CITY_TIME_ZONE, {
    hour: 'numeric',
    minute: '2-digit',
  });

export const durationText = (m: number): string =>
  m < 60
    ? t('create.durationMinutes', { count: m })
    : t('create.duration', { count: Number((m / 60).toFixed(1)) });

const REPEAT_LABEL = {
  none: 'create.repeatNone',
  weekly: 'create.repeatWeekly',
  biweekly: 'create.repeatBiweekly',
} as const;
export const repeatText = (r: Repeat): string => t(REPEAT_LABEL[r]);

const VISIBILITY_LABEL = {
  open: ['create.visibilityOpen', 'create.visibilityOpenHelp'],
  approval: ['create.visibilityApproval', 'create.visibilityApprovalHelp'],
  invite_link: ['create.visibilityInvite', 'create.visibilityInviteHelp'],
} as const;
export const visibilityText = (v: CreateDraft['visibility']) => ({
  label: t(VISIBILITY_LABEL[v][0]),
  help: t(VISIBILITY_LABEL[v][1]),
});

/** The parts of the form that start folded away. The day, the title and the place never are. */
export type Fold = 'time' | 'more' | 'how' | 'spots' | 'who';

/** What each folded part holds, a line each, so nothing is decided out of sight. */
export function foldValues(
  d: CreateDraft,
  known: {
    tags: { id: string; label: string }[];
    /** Its name, once that has loaded. */
    community: string | null;
    payments: PaymentsSetup | undefined;
  },
): Record<Fold, string[]> {
  const cents = centsFrom(d.price);
  const { paid, priceCents, allInCents } = pricePreview(
    d.price,
    known.payments?.serviceFeeBps ?? 0,
  );
  const filled = (lines: string[]) => {
    const said = lines.map((l) => l.trim()).filter(Boolean);
    return said.length ? said : [t('createPlan.nothingYet')];
  };
  const when = { time: timeText(d.time), length: durationText(d.durationMinutes) };
  return {
    time: [
      d.repeat === 'none'
        ? t('createPlan.timeValue', when)
        : t('createPlan.timeValueRepeats', { ...when, repeat: repeatText(d.repeat) }),
    ],
    more: filled([
      d.hostNote,
      d.description,
      known.tags
        .filter((tag) => d.tagIds.includes(tag.id))
        .map((tag) => tag.label)
        .join(', '),
    ]),
    how: filled([d.arrivalNote, d.dayPlan]),
    spots: [
      t('createPlan.spotsValue', { min: d.minSpots || '?', max: d.maxSpots || '?' }),
      Number.isNaN(cents)
        ? t('errors.event.priceUnreadable')
        : !paid
          ? t('event.free')
          : known.payments
            ? t('pay.pricePreview', { allIn: money(allInCents), price: money(priceCents) })
            : t('createPlan.priceHeld'),
      // Only a paid plan has these.
      ...(paid && known.payments
        ? [
            tDynamic(`pay.policy_${d.refundPolicy}`),
            t('createPlan.goNoGoValue', { hours: goNoGoHours(d.goNoGoHoursBefore) }),
          ]
        : []),
    ],
    who: [
      visibilityText(d.visibility).label,
      shownToAll(d) ? t('createPlan.placeForAll') : t('createPlan.placeForGoing'),
      d.guestsCanInvite ? t('event.guestsCanInvite') : t('createPlan.guestsCantInvite'),
      ...(d.communityId ? [known.community ?? t('createPlan.communityUnnamed')] : []),
    ],
  };
}

/** The fields as the screen shows them, top first, for choosing which error to go to. */
export const SCREEN_ORDER = [
  'startsAt',
  'durationMinutes',
  'repeat',
  'title',
  'privateAddress',
  'privateArea',
  'venueId',
  'hostNote',
  'description',
  'tagIds',
  'arrivalNote',
  'dayPlan',
  'minSpots',
  'maxSpots',
  'priceCents',
  'goNoGoHoursBefore',
  'visibility',
  'communityId',
];

const FOLD_OF: Record<string, Fold> = {
  durationMinutes: 'time',
  repeat: 'time',
  hostNote: 'more',
  description: 'more',
  tagIds: 'more',
  arrivalNote: 'how',
  dayPlan: 'how',
  minSpots: 'spots',
  maxSpots: 'spots',
  priceCents: 'spots',
  goNoGoHoursBefore: 'spots',
  visibility: 'who',
  communityId: 'who',
};

/** The folded parts to open so that every error can be seen. */
export function foldsWith(errors: Record<string, string>, d: CreateDraft): Fold[] {
  const folds = Object.keys(errors).map((field) =>
    // With a day picked, a start that is refused is most likely about the time.
    field === 'startsAt' ? (d.date ? 'time' : undefined) : FOLD_OF[field],
  );
  return [...new Set(folds.filter((f) => f !== undefined))];
}

/** Zod's own words are not copy: a number over its limit is the only one a host can cause. */
function messageKey(field: string, message: string): string {
  if (message.startsWith('errors.')) return message;
  return field === 'minSpots' || field === 'maxSpots' ? 'errors.event.spotsMax' : 'errors.generic';
}

/**
 * Parsed input for POST /v1/events, or field errors as i18n keys. With `payments` (the API says
 * they are on) the price, refund policy and go/no-go fields are sent even for a free event
 * (price 0), exactly as the web form does; without it none of them are sent, and a typed price
 * is an error rather than a free event.
 */
export function toEventInput(
  d: CreateDraft,
  payments?: PaymentsSetup,
): { ok: true; value: EventInput } | { ok: false; errors: Record<string, string> } {
  const cents = centsFrom(d.price);
  const priceProblem = Number.isNaN(cents)
    ? 'errors.event.priceUnreadable'
    : cents > 0 && !payments
      ? 'createPlan.priceHeld'
      : null;
  const parsed = eventInputSchema.safeParse({
    title: d.title,
    description: d.description,
    hostNote: d.hostNote,
    arrivalNote: d.arrivalNote,
    dayPlan: d.dayPlan,
    // Either a public venue or a private address, never both.
    venueId: d.privateMode ? undefined : (d.venue?.id ?? ''),
    privatePlace: d.privateMode
      ? {
          address: d.privateAddress,
          areaName: d.area?.name ?? '',
          lat: d.area?.lat ?? 0,
          lng: d.area?.lng ?? 0,
        }
      : undefined,
    startsAt: startsAtFrom(d.date, d.time),
    durationMinutes: d.durationMinutes,
    minSpots: d.minSpots,
    maxSpots: d.maxSpots,
    visibility: d.visibility,
    locationReveal: d.locationReveal,
    tagIds: d.tagIds,
    repeat: d.repeat,
    guestsCanInvite: d.guestsCanInvite,
    communityId: d.communityId,
    ...(payments && {
      priceCents: priceProblem ? 0 : cents,
      refundPolicy: d.refundPolicy,
      goNoGoHoursBefore: goNoGoHours(d.goNoGoHoursBefore),
    }),
  });
  if (parsed.success && !priceProblem) return { ok: true, value: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error?.issues ?? []) {
    const [top, inner] = issue.path;
    // The area picker supplies the name and point; the address is typed.
    const field =
      top !== 'privatePlace'
        ? String(top ?? '_')
        : inner === 'address'
          ? 'privateAddress'
          : 'privateArea';
    errors[field] ??= messageKey(field, issue.message);
  }
  // Same as the web: a price it can't read is not a price, whatever its size.
  if (priceProblem) errors.priceCents = priceProblem;
  return { ok: false, errors };
}

/** The API's refusals that are about one field, with words for the ones it has none for. */
const REFUSALS: Record<string, { field: string; message?: string }> = {
  starts_too_soon: { field: 'startsAt' },
  venue_not_found: { field: 'venueId' },
  venue_required: { field: 'venueId', message: 'errors.event.venueRequired' },
  place_ambiguous: { field: 'venueId', message: 'errors.event.venueRequired' },
  tag_not_found: { field: 'tagIds', message: 'createPlan.tagGone' },
  min_over_max: { field: 'minSpots', message: 'errors.event.minOverMax' },
  private_place_no_repeat: { field: 'repeat', message: 'errors.event.privateNoRepeat' },
  paid_no_repeat: { field: 'repeat', message: 'errors.event.paidNoRepeat' },
  paid_no_approval: { field: 'visibility', message: 'errors.event.paidNoApproval' },
  payout_account_required: { field: 'priceCents' },
  go_no_go_passed: { field: 'goNoGoHoursBefore', message: 'createPlan.goNoGoPassed' },
  not_community_host: { field: 'communityId' },
};

/** Which field a refusal belongs to, with the message's key. Null: it is about none of them. */
export function refusedField(code: string | undefined): { field: string; message: string } | null {
  const refusal = code ? REFUSALS[code] : undefined;
  return refusal
    ? { field: refusal.field, message: refusal.message ?? `errors.api.${code}` }
    : null;
}

/** Messages for the screen, from i18n keys. */
export const inWords = (errors: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(errors).map(([field, key]) => [field, tDynamic(key)]));

/** The API calls of a save, so the order they run in can be tested. */
export interface SaveCalls {
  create(input: EventInput): Promise<{ id: string; slug: string }>;
  update(id: string, input: EventInput): Promise<unknown>;
  publish(id: string): Promise<unknown>;
  /** The API holds the plan now. Kept before anything else is asked, so it is never made twice. */
  held(saved: { id: string; slug: string }): Promise<unknown>;
  /** The API's code for a refusal; undefined for anything else. */
  codeOf(error: unknown): string | undefined;
  /** No answer in time, so it may have gone through. */
  unanswered(error: unknown): boolean;
}

export type SaveResult =
  /** The form is finished; `outcome` is what the manage screen is told. */
  | { done: true; slug: string; outcome: Record<string, string> }
  /** The form stays, to change what the error is about. `saved` is the draft the API holds. */
  | { done: false; saved: CreateDraft['saved']; error: unknown };

/**
 * Saves the plan, and publishes it if asked. It is never created twice: once the API holds it,
 * a later save changes that draft. A refusal to publish that a field can answer keeps the form
 * open; any other sends the host to the draft, with the reason.
 */
export async function savePlan(
  intent: 'draft' | 'publish',
  input: EventInput,
  held: CreateDraft['saved'],
  calls: SaveCalls,
): Promise<SaveResult> {
  let saved = held;
  try {
    if (saved) {
      try {
        await calls.update(saved.id, input);
      } catch (e) {
        // Deleted on the website meanwhile: what is in the form is all there is of it.
        if (calls.codeOf(e) !== 'event_not_found') throw e;
        saved = null;
      }
    }
    if (!saved) {
      const { id, slug } = await calls.create(input);
      saved = { id, slug };
      await calls.held(saved);
    }
  } catch (error) {
    return { done: false, saved, error };
  }
  const { id, slug } = saved;
  if (intent === 'draft') return { done: true, slug, outcome: { saved: 'draft' } };
  try {
    await calls.publish(id);
  } catch (error) {
    // It may have published, so claim neither; manage shows the real status.
    if (calls.unanswered(error)) return { done: true, slug, outcome: {} };
    const code = calls.codeOf(error);
    if (refusedField(code)) return { done: false, saved, error };
    return { done: true, slug, outcome: { error: code || 'unknown' } };
  }
  return { done: true, slug, outcome: { published: '1' } };
}
