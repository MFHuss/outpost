// The capacity race: many people press "Count me in" on one event with few spots.
// The point is correctness under load, not speed. The API locks the event row
// (SELECT ... FOR UPDATE in participation.service.ts), so exactly `SPOTS` joins
// may succeed and every other one must get 409 event_full. Any other count
// fails the run.
//
// Each virtual user is one person on its own source address. They sign up first,
// then wait for a shared start time so the joins land together.
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { activeUser, api, publishEvent, seedReferenceData, seedUser } from './lib/common.js';

const SPOTS = Number(__ENV.SPOTS || 20);
const PEOPLE = Number(__ENV.PEOPLE || 200);
const PROVISION_WINDOW_S = Number(__ENV.PROVISION_WINDOW_S || 60 + PEOPLE / 5);

const joined = new Counter('joins_going');
const full = new Counter('joins_full');
const unexpected = new Counter('joins_unexpected');

export const options = {
  scenarios: {
    race: { executor: 'per-vu-iterations', vus: PEOPLE, iterations: 1, maxDuration: '10m' },
  },
  thresholds: {
    joins_going: [`count==${SPOTS}`], // never more, never fewer
    joins_unexpected: ['count==0'],
    'http_req_duration{name:join}': ['p(95)<1500'],
    checks: ['rate>0.99'],
  },
  setupTimeout: '10m',
  teardownTimeout: '2m',
};

export function setup() {
  const host = seedUser(`lt-host-race-${Date.now()}@example.com`, 'Maya');
  const ref = seedReferenceData(host);
  const event = publishEvent(host, ref, 0, {
    maxSpots: SPOTS,
    minSpots: 1,
    title: "Sunday river walk, Prince's Island",
  });
  return { event, startAt: Date.now() + PROVISION_WINDOW_S * 1000 };
}

export default function (data) {
  const token = activeUser(`lt-race-${__VU}-${Date.now()}@example.com`, { phase: 'provision' });
  if (!token) return;
  const wait = data.startAt - Date.now();
  if (wait > 0) sleep(wait / 1000);
  else console.warn(`VU ${__VU} was ${-wait} ms late; raise PROVISION_WINDOW_S`);

  const res = api('POST', `/v1/events/${data.event.id}/participation`, {}, token, { name: 'join' });
  if (res.status === 200 && res.json('status') === 'going') joined.add(1);
  else if (res.status === 409 && res.json('code') === 'event_full') full.add(1);
  else {
    unexpected.add(1);
    console.error(`join -> ${res.status} ${String(res.body).slice(0, 160)}`);
  }
  check(res, {
    'join: answered 200 or 409 (never 5xx or 429)': (r) => r.status === 200 || r.status === 409,
  });
}

export function teardown(data) {
  const page = api('GET', `/v1/events/by-slug/${data.event.slug}`, undefined, null, {
    phase: 'verify',
  });
  const taken = page.json('spots.taken');
  console.log(`event page says ${taken} of ${SPOTS} spots taken`);
  if (taken !== SPOTS) throw new Error(`spots.taken is ${taken}, expected exactly ${SPOTS}`);
}
