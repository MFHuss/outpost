#!/usr/bin/env node
// Creates sample Calgary people and events through the real API, then takes
// Playwright screenshots of the real web app, signed in through the local
// sign-in page. Used by .github/workflows/screenshots.yml; not run in normal CI.
//
// Env: API_URL (default http://localhost:3001), APP_URL (default
// http://localhost:3000), OUT_DIR (default ./screenshots), PW_DIR (folder where
// `playwright` is installed; kept out of package.json on purpose).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const API = process.env.API_URL ?? 'http://localhost:3001';
const APP = process.env.APP_URL ?? 'http://localhost:3000';
const OUT = process.env.OUT_DIR ?? 'screenshots';
const PW_DIR = process.env.PW_DIR;
if (!PW_DIR) throw new Error('Set PW_DIR to the folder where playwright is installed.');
const { chromium } = createRequire(`${PW_DIR}/`)('playwright');

async function api(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(new URL(path, API), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const PEOPLE = [
  { name: 'Maya Chen', username: 'maya_c', email: 'maya.chen@example.com', dob: '1991-05-20' },
  {
    name: 'Jordan Whitehorse',
    username: 'jordan_w',
    email: 'jordan.whitehorse@example.com',
    dob: '1989-02-11',
  },
  {
    name: 'Amara Okafor',
    username: 'amara_o',
    email: 'amara.okafor@example.com',
    dob: '1994-07-08',
  },
  { name: 'Sam Patel', username: 'sam_p', email: 'sam.patel@example.com', dob: '1996-10-03' },
];

async function createPerson(p) {
  const { idToken } = await api('/local-auth/token', { method: 'POST', body: { email: p.email } });
  const token = idToken;
  await api('/v1/me', { token });
  await api('/v1/onboarding/date-of-birth', {
    method: 'POST',
    token,
    body: { dateOfBirth: p.dob },
  });
  await api('/v1/me/profile', {
    method: 'PUT',
    token,
    body: { displayName: p.name, username: p.username },
  });
  return { ...p, token };
}

/** A start time `days` from now at `hour` Calgary time (winter offset, UTC-7). */
function startsAt(days, hour) {
  const d = new Date(Date.now() + days * 86_400_000);
  const day = d.toISOString().slice(0, 10);
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-07:00`).toISOString();
}

const people = {};
for (const p of PEOPLE) people[p.username] = await createPerson(p);
const { maya_c: maya, jordan_w: jordan, amara_o: amara, sam_p: sam } = people;

const tags = Object.fromEntries((await api('/v1/tags')).map((t) => [t.slug, t.id]));
const tag = (...slugs) =>
  slugs.map((s) => {
    if (!tags[s]) throw new Error(`Unknown tag ${s}`);
    return tags[s];
  });

/** Searches the seeded venues, then picks the first match (the same two calls the create screen makes). */
async function venue(q) {
  const found = await api(`/v1/venues/search?q=${encodeURIComponent(q)}`, { token: maya.token });
  if (!found.length) throw new Error(`No venue matches ${q}`);
  const picked = await api('/v1/venues', {
    method: 'POST',
    token: maya.token,
    body: { placeId: found[0].placeId },
  });
  return picked.id;
}

async function host(person, input, joiners = []) {
  const draft = await api('/v1/events', {
    method: 'POST',
    token: person.token,
    body: { minSpots: 2, locationReveal: 'public', repeat: 'none', ...input },
  });
  const event = await api(`/v1/events/${draft.id}/publish`, {
    method: 'POST',
    token: person.token,
  });
  for (const j of joiners) {
    const r = await api(`/v1/events/${event.id}/participation`, {
      method: 'POST',
      token: j.token,
      body: {},
    });
    if (r.status === 'requested') {
      const manage = await api(`/v1/events/${event.id}/manage`, { token: person.token });
      const req = manage.requests.find((x) => x.participationId);
      await api(`/v1/events/${event.id}/requests/${req.participationId}/approve`, {
        method: 'POST',
        token: person.token,
      });
    }
  }
  return event;
}

const skate = await host(
  maya,
  {
    title: 'Saturday skate at Bowness Park',
    description:
      'Easy loops on the lagoon, then hot chocolate by the fire pit. Rental skates are on site. Beginners welcome.',
    venueId: await venue('Bowness'),
    startsAt: startsAt(2, 13),
    durationMinutes: 120,
    maxSpots: 8,
    visibility: 'open',
    tagIds: tag('skating', 'beginner-friendly'),
  },
  [jordan, amara, sam],
);
await host(
  jordan,
  {
    title: 'Board games and tea in Hillhurst',
    description: 'Catan, Ticket to Ride and whatever you bring. Snacks on the table.',
    venueId: await venue('Riley'),
    startsAt: startsAt(3, 18),
    durationMinutes: 180,
    maxSpots: 6,
    visibility: 'open',
    tagIds: tag('board-games'),
  },
  [maya, amara],
);
await host(
  amara,
  {
    title: 'Winter run on the Bow pathway',
    description: 'Easy 6 km out and back along the river. Headlamps on, we keep a chatty pace.',
    venueId: await venue("Prince's"),
    startsAt: startsAt(4, 7),
    durationMinutes: 75,
    maxSpots: 10,
    visibility: 'open',
    tagIds: tag('running'),
  },
  [jordan],
);
await host(
  sam,
  {
    title: 'Vinyl swap and listening hour',
    description: 'Bring a few records you are done with and take home something new.',
    venueId: await venue('Central Library'),
    startsAt: startsAt(5, 14),
    durationMinutes: 120,
    maxSpots: 20,
    visibility: 'open',
    tagIds: tag('music'),
  },
  [],
);
const priv = await host(
  maya,
  {
    title: 'Soup and board games at Maya\u2019s',
    description: 'A small evening at my place in Elbow Park. Bring a game or a loaf of bread.',
    privatePlace: {
      address: '742 Riverdale Ave SW',
      areaName: 'Elbow Park',
      lat: 51.0144,
      lng: -114.0912,
    },
    startsAt: startsAt(6, 18),
    durationMinutes: 180,
    maxSpots: 6,
    visibility: 'approval',
    tagIds: tag('board-games'),
  },
  [jordan],
);

const pub = await api(`/v1/events/by-slug/${skate.slug}`, { token: jordan.token });
console.log('Seeded. Public:', pub.slug, 'taken', pub.spots?.taken, 'private:', priv.slug);

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      colorScheme: scheme,
    });
    const page = await context.newPage();
    // Sign in as Jordan through the real local sign-in page.
    await page.goto(`${APP}/auth/local`);
    await page.fill('input[name=email]', jordan.email);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/auth/local'), { timeout: 30_000 });
    const shots = [
      ['home', '/home'],
      ['event-public', `/e/${skate.slug}`],
      ['event-private', `/e/${priv.slug}`],
      ['explore', '/explore'],
    ];
    for (const [name, path] of shots) {
      await page.goto(`${APP}${path}`, { waitUntil: 'networkidle' });
      if (!new URL(page.url()).pathname.startsWith(path.split('?')[0])) {
        throw new Error(`${name}: ended up at ${page.url()}`);
      }
      await page.evaluate(() => document.fonts.ready);
      // A full-page shot would leave the fixed tab bar in the middle of the page, so
      // grow the viewport to the page height first and the bar sits at the bottom.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: 390, height });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/${name}-${scheme}.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      console.log('shot', `${name}-${scheme}`);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
