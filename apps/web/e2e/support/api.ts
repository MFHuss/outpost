// Direct API calls for setting up what a test is NOT about: people, events,
// cards, joins. The browser is only used for the screens under test.
import { randomUUID } from 'node:crypto';

const API = process.env.E2E_API_URL ?? 'http://localhost:3101';
const CONTROL = process.env.E2E_CONTROL_URL ?? 'http://127.0.0.1:3102';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    message: string,
  ) {
    super(message);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test set-up reads loose JSON
export async function api<T = any>(
  path: string,
  { token, method = 'GET', body }: { token?: string; method?: string; body?: unknown } = {},
): Promise<T> {
  const send = () =>
    fetch(new URL(path, API), {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  let res = await send();
  // The whole suite shares one address, so set-up calls can meet the API's 120-a-minute
  // limit. Wait as long as the API asks (at most 20 s) and try again, a few times.
  for (let i = 0; i < 3 && res.status === 429; i++) {
    const wait = Math.min(Number(res.headers.get('retry-after') ?? 5) || 5, 20);
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await send();
  }
  const text = await res.text();
  if (!res.ok)
    throw new ApiError(
      res.status,
      text,
      `${method} ${path} -> ${res.status} ${text.slice(0, 300)}`,
    );
  return (text ? JSON.parse(text) : null) as T;
}

/** The stack's test-only control server (e2e/stack.mjs). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test set-up reads loose JSON
export async function control<T = any>(action: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`${CONTROL}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`control ${action} -> ${res.status} ${text}`);
  return JSON.parse(text) as T;
}

export interface Person {
  name: string;
  email: string;
  username: string;
  token: string;
}

export type Card = 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';

/** A unique email per call, so parallel tests never share a person. */
export function uniqueEmail(prefix = 'e2e') {
  return `${prefix}-${randomUUID().slice(0, 13)}@example.com`;
}

/** A signed-up account with no onboarding done. */
export async function account(email = uniqueEmail()) {
  // Through the stack's control port, not POST /local-auth/token: see `token` in stack.mjs.
  const { idToken } = await control<{ idToken: string }>('token', { email });
  await api('/v1/me', { token: idToken });
  return { email, token: idToken };
}

/** A fully onboarded adult: date of birth and profile done. */
export async function person(name = 'Maya', opts: { interests?: string[] } = {}): Promise<Person> {
  const { email, token } = await account(uniqueEmail(name.toLowerCase().replace(/\W/g, '')));
  await api('/v1/onboarding/date-of-birth', {
    method: 'POST',
    token,
    body: { dateOfBirth: '1991-05-20' },
  });
  const username = `${name.toLowerCase().replace(/\W/g, '').slice(0, 8)}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await api('/v1/me/profile', { method: 'PUT', token, body: { displayName: name, username } });
  if (opts.interests) {
    const ids = await tagIds(opts.interests);
    await api('/v1/me/interests', { method: 'PUT', token, body: { tagIds: ids } });
  }
  return { name, email, username, token };
}

let tagCache: { id: string; slug: string }[] | undefined;
export async function tagIds(slugs: string[]) {
  tagCache ??= await api<{ id: string; slug: string }[]>('/v1/tags');
  return slugs.map((s) => {
    const tag = tagCache!.find((t) => t.slug === s);
    if (!tag) throw new Error(`no tag ${s}`);
    return tag.id;
  });
}

const venueCache = new Map<string, string>();
/** A venue from the dev seed, found through the same search the create screen uses. */
export async function venueId(host: Person, query = 'Shouldice') {
  const cached = venueCache.get(query);
  if (cached) return cached;
  const found = await api<{ placeId?: string; id?: string }[]>(
    `/v1/venues/search?q=${encodeURIComponent(query)}`,
    { token: host.token },
  );
  if (!found.length) throw new Error(`no venue for ${query}`);
  const venue = await api<{ id: string }>('/v1/venues', {
    token: host.token,
    method: 'POST',
    body: { placeId: found[0]!.placeId ?? found[0]!.id },
  });
  venueCache.set(query, venue.id);
  return venue.id;
}

export interface EventOpts {
  title?: string;
  description?: string;
  startsInHours?: number;
  minSpots?: number;
  maxSpots?: number;
  visibility?: 'open' | 'approval' | 'invite_link';
  locationReveal?: 'public' | 'after_approval';
  tag?: string;
  /** More tags than `tag`, which these replace. */
  tags?: string[];
  priceCents?: number;
  refundPolicy?: 'none' | 'half' | 'full_until_48h';
  goNoGoHoursBefore?: number;
  privatePlace?: { address: string; areaName: string; lat: number; lng: number };
  communityId?: string;
  /** The host's three texts (ADR 0062). Day plan: one step per line. */
  hostNote?: string;
  arrivalNote?: string;
  dayPlan?: string;
  /** Free events only: paid events can't repeat yet. */
  repeat?: 'none' | 'weekly' | 'biweekly';
}

export interface CreatedEvent {
  id: string;
  slug: string;
}

/** A published event made through the API. */
export async function event(host: Person, o: EventOpts = {}): Promise<CreatedEvent> {
  const body: Record<string, unknown> = {
    title: o.title ?? 'Thursday pickup pickleball',
    description: o.description ?? 'Drop-in doubles at Shouldice. Paddles to share.',
    startsAt: new Date(Date.now() + (o.startsInHours ?? 144) * 3600e3).toISOString(),
    durationMinutes: 120,
    minSpots: o.minSpots ?? 2,
    maxSpots: o.maxSpots ?? 8,
    visibility: o.visibility ?? 'open',
    locationReveal: o.locationReveal ?? 'public',
    tagIds: await tagIds(o.tags ?? [o.tag ?? 'pickleball']),
    repeat: o.repeat ?? 'none',
    hostNote: o.hostNote,
    arrivalNote: o.arrivalNote,
    dayPlan: o.dayPlan,
  };
  if (o.privatePlace) body.privatePlace = o.privatePlace;
  else body.venueId = await venueId(host);
  if (o.communityId) body.communityId = o.communityId;
  if (o.priceCents) {
    body.priceCents = o.priceCents;
    body.refundPolicy = o.refundPolicy ?? 'full_until_48h';
    if (o.goNoGoHoursBefore) body.goNoGoHoursBefore = o.goNoGoHoursBefore;
  }
  const draft = await api<{ id: string; slug: string }>('/v1/events', {
    token: host.token,
    method: 'POST',
    body,
  });
  const pub = await api<{ slug?: string }>(`/v1/events/${draft.id}/publish`, {
    token: host.token,
    method: 'POST',
  });
  return { id: draft.id, slug: pub.slug ?? draft.slug };
}

/** A host whose payout account finished the fake provider's onboarding. */
export async function host(name = 'Maya') {
  const p = await person(name);
  await api('/v1/me/payout-account/onboarding', { token: p.token, method: 'POST' });
  await api('/v1/payments/fake/complete-onboarding', { token: p.token, method: 'POST' });
  return p;
}

/** Saves a fake card for a person and returns its id. */
export async function addCard(p: Person, card: Card = 'visa') {
  const { setupIntentId } = await api<{ setupIntentId: string }>('/v1/me/payment-methods/setup', {
    token: p.token,
    method: 'POST',
  });
  await api('/v1/payments/fake/confirm-setup', {
    token: p.token,
    method: 'POST',
    body: { setupIntentId, card },
  });
  const saved = await api<{ id: string }>('/v1/me/payment-methods', {
    token: p.token,
    method: 'POST',
    body: { setupIntentId },
  });
  return saved.id;
}

export const join = (p: Person, eventId: string, paymentMethodId?: string) =>
  api(`/v1/events/${eventId}/participation`, {
    token: p.token,
    method: 'POST',
    body: paymentMethodId ? { paymentMethodId } : {},
  });

export const leave = (p: Person, eventId: string) =>
  api(`/v1/events/${eventId}/participation`, { token: p.token, method: 'DELETE' });

/** Moves an event in time. Hours from now; negative is the past. */
export const moveEvent = (eventId: string, startsInHours: number, goNoGoInHours?: number) =>
  control('move-event', { eventId, startsInHours, goNoGoInHours });

/** Runs an event's scheduled jobs of one kind now, then drains outbox and webhooks. */
export const runJobs = (kind: string, match: string) =>
  control<{ ran: string[] }>('run-jobs', { kind, match });

export const drain = () => control('drain');

/** Makes a person a co-host of an event. */
export const addCohost = (p: Person, eventId: string) =>
  control('add-cohost', { eventId, email: p.email });

/** Sets one person's spot to a payment state (and status), straight in the database. */
export const setParticipation = (
  p: Person,
  eventId: string,
  data: { paymentState?: string; status?: string },
) => control('set-participation', { eventId, email: p.email, ...data });

/** The event page's data as one person sees it (the host also gets the invite-link token). */
export const eventView = (p: Person | undefined, slug: string, invite?: string) =>
  api<{ id: string; seriesId: string | null; inviteLinkToken: string | null }>(
    `/v1/events/by-slug/${slug}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`,
    { token: p?.token },
  );

/** A series' upcoming dates, as its host sees them. */
export const series = (host: Person, seriesId: string) =>
  api<{ upcoming: { id: string; slug: string; title: string }[] }>(`/v1/series/${seriesId}`, {
    token: host.token,
  });

/** Who sees `p` in the list of who's going, by default ('friends' unless changed). */
export const setDefaultVisibility = (p: Person, visibility: 'friends' | 'quiet' | 'public') =>
  api('/v1/me/privacy', {
    token: p.token,
    method: 'PATCH',
    body: { defaultAttendanceVisibility: visibility },
  });

/** `p` blocks the person with this username. */
export const block = (p: Person, username: string) =>
  api(`/v1/people/${username}/block`, { token: p.token, method: 'POST' });

/** A community made through the API. Returns its slug. */
export async function community(host: Person, name: string, tag = 'running') {
  const c = await api<{ slug: string; id: string }>('/v1/communities', {
    token: host.token,
    method: 'POST',
    body: {
      name,
      description: 'Easy 5k loops along the Bow, every Saturday morning.',
      tagIds: await tagIds([tag]),
      joinPolicy: 'open',
      memberListVisibility: 'public',
    },
  });
  return c;
}
