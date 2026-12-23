// API shortcuts for the filler people and events, and the time-advance helpers.
// The browser is used for the screens the click-through is about; everything
// that only has to exist (the 4th attendee, a second event) goes through the API.
import { api, sql } from './lib.mjs';

const q = (s) => String(s).replace(/'/g, "''");

/** Saves a fake card for a person and returns its id. card: visa | declined | insufficient_funds | authentication_required. */
export async function addCardApi(p, card = 'visa') {
  const { setupIntentId } = await api('/v1/me/payment-methods/setup', {
    token: p.token,
    method: 'POST',
  });
  await api('/v1/payments/fake/confirm-setup', {
    token: p.token,
    method: 'POST',
    body: { setupIntentId, card },
  });
  const saved = await api('/v1/me/payment-methods', {
    token: p.token,
    method: 'POST',
    body: { setupIntentId },
  });
  return saved.id;
}

export const joinApi = (p, eventId, paymentMethodId) =>
  api(`/v1/events/${eventId}/participation`, {
    token: p.token,
    method: 'POST',
    body: paymentMethodId ? { paymentMethodId } : {},
  });

export const leaveApi = (p, eventId) =>
  api(`/v1/events/${eventId}/participation`, { token: p.token, method: 'DELETE' });

export async function onboardHostApi(p) {
  await api('/v1/me/payout-account/onboarding', { token: p.token, method: 'POST' });
  await api('/v1/payments/fake/complete-onboarding', { token: p.token, method: 'POST' });
}

/** A published paid event made through the API. startsInHours counts from now. */
export async function paidEventApi(
  host,
  {
    title,
    priceCents = 1500,
    min = 4,
    max = 6,
    startsInHours = 144,
    policy = 'full_until_48h',
    goNoGoHoursBefore = 48,
  },
) {
  const tags = await api('/v1/tags');
  const found = await api('/v1/venues/search?q=Shouldice', { token: host.token });
  const venue = await api('/v1/venues', {
    token: host.token,
    method: 'POST',
    body: { placeId: found[0].placeId ?? found[0].id },
  });
  const draft = await api('/v1/events', {
    token: host.token,
    method: 'POST',
    body: {
      title,
      description: 'Local test event.',
      venueId: venue.id,
      startsAt: new Date(Date.now() + startsInHours * 3600e3).toISOString(),
      durationMinutes: 120,
      minSpots: min,
      maxSpots: max,
      visibility: 'open',
      locationReveal: 'public',
      tagIds: [tags.find((t) => t.slug === 'pickleball').id],
      repeat: 'none',
      priceCents,
      refundPolicy: policy,
      goNoGoHoursBefore,
    },
  });
  const pub = await api(`/v1/events/${draft.id}/publish`, { token: host.token, method: 'POST' });
  return { id: draft.id, slug: pub.slug ?? draft.slug };
}

/** Moves an event in time, like the e2e harness's moveEvent. Hours from now; negative is the past. */
export function moveEvent(eventId, { startsInHours, goNoGoInHours }) {
  sql(
    `update events set starts_at = now() + interval '${startsInHours} hours', ends_at = now() + interval '${startsInHours + 2} hours'` +
      (goNoGoInHours === undefined
        ? ''
        : `, go_no_go_at = now() + interval '${goNoGoInHours} hours'`) +
      ` where id = '${q(eventId)}'`,
  );
}

/** Makes scheduled jobs of one kind for one event due now; the worker's poller picks them up within 2 s. */
export function dueNow(kind, { eventId, nameLike } = {}) {
  const where = [`kind = '${q(kind)}'`, "status = 'scheduled'"];
  if (eventId) where.push(`(event_id = '${q(eventId)}' or schedule_name like '%${q(eventId)}%')`);
  if (nameLike) where.push(`schedule_name like '%${q(nameLike)}%'`);
  return sql(
    `update scheduled_jobs set run_at = now() - interval '1 second' where ${where.join(' and ')} returning schedule_name`,
  );
}

export const participationId = (eventId, email) =>
  sql(
    `select p.id from participations p join users u on u.id = p.user_id where p.event_id = '${q(eventId)}' and u.email = '${q(email)}' limit 1`,
  );

export const latestPaymentIntent = (participation) =>
  sql(
    `select provider_payment_intent_id from payments where participation_id = '${q(participation)}' order by created_at desc limit 1`,
  );

export const eventId = (slug) => sql(`select id from events where slug = '${q(slug)}'`);
