// The event page, signed out: GET /v1/events/by-slug/:slug. This is what a link
// shared in a group chat opens, so it is the path a spike of strangers hits first.
import { api, expectOk, pick, READ_THRESHOLDS, seedEvents } from './lib/common.js';

const SEED_EVENTS = Number(__ENV.SEED_EVENTS || 20);
const RATE = Number(__ENV.RATE || 60);

export const options = {
  scenarios: {
    event_page: {
      executor: 'ramping-arrival-rate',
      startRate: 5,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 300,
      stages: [
        { target: RATE, duration: '30s' },
        { target: RATE, duration: __ENV.HOLD || '2m' },
        { target: 0, duration: '10s' },
      ],
    },
  },
  thresholds: {
    ...READ_THRESHOLDS,
    'http_req_duration{name:event_page}': ['p(95)<250', 'p(99)<800'],
  },
  setupTimeout: '10m',
};

export function setup() {
  return { slugs: seedEvents(SEED_EVENTS, 'page').events.map((e) => e.slug) };
}

export default function (data) {
  const res = api('GET', `/v1/events/by-slug/${pick(data.slugs)}`, undefined, null, {
    name: 'event_page',
  });
  expectOk(res, 'event page');
}
