// Shared helpers for the Outpost k6 scripts. Plain k6 JavaScript: no build step.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3001').replace(/\/$/, '');
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const DAY_MS = 24 * 3600 * 1000;

// The API throttles each client IP to 120 requests a minute (apps/api/src/app.module.ts).
// Seeding runs from one IP, so it paces itself under that. Virtual users get
// their own source addresses (see README, --local-ips) so the limit does not
// measure the test rig.
const SEED_PAUSE_S = Number(__ENV.SEED_PAUSE_S || 0.55);

export function api(method, path, body, token, tags) {
  const headers = { ...JSON_HEADERS };
  if (token) headers.Authorization = `Bearer ${token}`;
  const params = { headers, tags };
  const url = `${BASE_URL}${path}`;
  return method === 'GET'
    ? http.get(url, params)
    : http.request(method, url, body === undefined ? null : JSON.stringify(body), params);
}

function seedCall(method, path, body, token, expected) {
  sleep(SEED_PAUSE_S);
  const res = api(method, path, body, token, { phase: 'seed' });
  if (res.status !== expected) {
    fail(`${method} ${path} -> ${res.status} ${String(res.body).slice(0, 200)}`);
  }
  return res.json();
}

/** Signs in a throwaway person with the local-auth stand-in for Cognito. */
export function signIn(email) {
  const res = api('POST', '/local-auth/token', { email }, null, { name: 'local-auth' });
  if (res.status !== 200) fail(`local-auth failed: ${res.status} ${res.body}. Is AUTH_MODE=local?`);
  return res.json('idToken');
}

/** Token, first sight of the account, then the age gate: enough to act as an active user. */
export function activeUser(email, tags) {
  const token = signIn(email);
  const t = { ...tags };
  const me = api('GET', '/v1/me', null, token, { ...t, name: 'me' });
  const dob = api('POST', '/v1/onboarding/date-of-birth', { dateOfBirth: '1991-05-20' }, token, {
    ...t,
    name: 'dob',
  });
  const ok = check(null, {
    'user: /me ok': () => me.status === 200,
    'user: age gate ok': () => dob.status === 200,
  });
  return ok ? token : null;
}

/** Seeding variant: paced, and it fails the run on any error. */
export function seedUser(email, displayName) {
  const token = signIn(email);
  seedCall('GET', '/v1/me', null, token, 200);
  seedCall('POST', '/v1/onboarding/date-of-birth', { dateOfBirth: '1988-03-14' }, token, 200);
  seedCall(
    'PUT',
    '/v1/me/profile',
    {
      displayName,
      username: `lt_${displayName.toLowerCase()}_${Math.random().toString(36).slice(2, 9)}`,
    },
    token,
    200,
  );
  return token;
}

/** Calgary venues and tags from the dev seed (`pnpm --filter @outpost/api db:seed --dev`). */
export function seedReferenceData(token) {
  const tagList = seedCall('GET', '/v1/tags', undefined, token, 200);
  const tagIds = Object.fromEntries(tagList.map((t) => [t.slug, t.id]));
  const venues = [];
  for (const q of ['Park', 'Library', 'Centre']) {
    for (const c of seedCall('GET', `/v1/venues/search?q=${q}`, undefined, token, 200)) {
      if (!venues.find((v) => v.placeId === c.placeId)) venues.push(c);
    }
  }
  if (!venues.length || !tagIds.soccer) {
    fail('No Calgary reference data. Run: pnpm --filter @outpost/api db:seed --dev');
  }
  const venueIds = venues.map(
    (v) => seedCall('POST', '/v1/venues', { placeId: v.placeId }, token, 201).id,
  );
  return { tagIds, venueIds };
}

const TITLES = [
  'Thursday pickup soccer at Shouldice',
  'Board games at the Central Library',
  "Sunday river walk, Prince's Island",
  'Beginner climbing night',
  'Pottery drop-in, Inglewood',
  'Run club, Bow River pathway',
  'Language exchange: French and English',
  'Open mic, Kensington',
];

/** Creates and publishes one future event for `hostToken`. Returns {id, slug}. */
export function publishEvent(hostToken, ref, i, overrides) {
  const tagSlugs = Object.keys(ref.tagIds);
  const body = {
    title: `${TITLES[i % TITLES.length]} #${i}`,
    description: 'Friendly and low pressure. Show up, say hi, stay as long as you like.',
    venueId: ref.venueIds[i % ref.venueIds.length],
    startsAt: new Date(Date.now() + (2 + (i % 20)) * DAY_MS).toISOString(),
    durationMinutes: 90,
    minSpots: 1,
    maxSpots: 14,
    visibility: 'open',
    locationReveal: 'public',
    tagIds: [
      ref.tagIds[tagSlugs[i % tagSlugs.length]],
      ref.tagIds[tagSlugs[(i + 3) % tagSlugs.length]],
    ],
    repeat: 'none',
    ...overrides,
  };
  const draft = seedCall('POST', '/v1/events', body, hostToken, 201);
  const pub = seedCall('POST', `/v1/events/${draft.id}/publish`, undefined, hostToken, 200);
  return { id: pub.id, slug: pub.slug };
}

export function seedEvents(count, label) {
  const host = seedUser(`lt-host-${label}-${Date.now()}@example.com`, 'Maya');
  const ref = seedReferenceData(host);
  const events = [];
  for (let i = 0; i < count; i++) events.push(publishEvent(host, ref, i));
  return { host, ref, events };
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** Thresholds shared by the read paths; each script adds its own. */
export const READ_THRESHOLDS = {
  http_req_failed: ['rate<0.01'],
  checks: ['rate>0.99'],
};

export function expectOk(res, name) {
  return check(res, {
    [`${name}: status 200`]: (r) => r.status === 200,
    [`${name}: not throttled`]: (r) => r.status !== 429,
  });
}
