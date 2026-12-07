// Home feed: GET /v1/home, signed in. Computed on read (ADR 0020), so this is
// the path that shows whether skipping a precomputed feed holds up.
// Each virtual user signs in once as its own person and picks a few interests.
import { check, sleep } from 'k6';
import { activeUser, api, expectOk, READ_THRESHOLDS, seedEvents } from './lib/common.js';

const SEED_EVENTS = Number(__ENV.SEED_EVENTS || 40);
const VUS = Number(__ENV.VUS || 60);

export const options = {
  scenarios: {
    home: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { target: VUS, duration: '30s' },
        { target: VUS, duration: __ENV.HOLD || '2m' },
        { target: 0, duration: '10s' },
      ],
    },
  },
  thresholds: {
    ...READ_THRESHOLDS,
    'http_req_duration{name:home}': ['p(95)<500', 'p(99)<1200'],
  },
  setupTimeout: '10m',
};

export function setup() {
  const { ref } = seedEvents(SEED_EVENTS, 'home');
  return { interestIds: Object.values(ref.tagIds).slice(0, 4) };
}

let token = null; // Per virtual user: set on its first iteration.

export default function (data) {
  if (!token) {
    token = activeUser(`lt-home-${__VU}-${Date.now()}@example.com`, { phase: 'provision' });
    if (!token) return;
    api('PUT', '/v1/me/interests', { tagIds: data.interestIds }, token, { phase: 'provision' });
  }
  const res = api('GET', '/v1/home', undefined, token, { name: 'home' });
  if (expectOk(res, 'home')) check(res, { 'home: json body': (r) => typeof r.json() === 'object' });
  const forYou = api('GET', '/v1/explore/for-you', undefined, token, { name: 'for_you' });
  expectOk(forYou, 'for-you');
  // A person reads the feed before pulling again. Also keeps each virtual user under
  // the API's 120-requests-a-minute-per-IP limit (2 requests every 2 seconds).
  sleep(2);
}
