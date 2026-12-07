// Explore search: GET /v1/explore with the filters the web and app send
// (time window, tag, text, distance from a point in Calgary). Signed out, so
// it measures the shared query path rather than per-viewer decoration.
import { check } from 'k6';
import { api, expectOk, pick, READ_THRESHOLDS, seedEvents } from './lib/common.js';

const SEED_EVENTS = Number(__ENV.SEED_EVENTS || 40);
const RATE = Number(__ENV.RATE || 40); // requests per second at the plateau

export const options = {
  scenarios: {
    explore: {
      executor: 'ramping-arrival-rate',
      startRate: 5,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 200,
      stages: [
        { target: RATE, duration: '30s' },
        { target: RATE, duration: __ENV.HOLD || '2m' },
        { target: 0, duration: '10s' },
      ],
    },
  },
  thresholds: {
    ...READ_THRESHOLDS,
    'http_req_duration{name:explore}': ['p(95)<400', 'p(99)<1000'],
  },
  setupTimeout: '10m',
};

export function setup() {
  const { ref } = seedEvents(SEED_EVENTS, 'explore');
  return { tags: Object.keys(ref.tagIds) };
}

const DOWNTOWN = { lat: 51.0447, lng: -114.0719 };

export default function (data) {
  const variants = [
    '/v1/explore',
    `/v1/explore?tag=${pick(data.tags)}`,
    `/v1/explore?lat=${DOWNTOWN.lat}&lng=${DOWNTOWN.lng}&radiusKm=10`,
    `/v1/explore?q=${pick(['soccer', 'walk', 'games', 'climb'])}`,
    `/v1/explore?to=${encodeURIComponent(new Date(Date.now() + 7 * 864e5).toISOString())}&limit=10`,
  ];
  const res = api('GET', pick(variants), undefined, null, { name: 'explore' });
  if (expectOk(res, 'explore')) {
    check(res, { 'explore: has items': (r) => Array.isArray(r.json('items')) });
  }
}
