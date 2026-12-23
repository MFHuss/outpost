// Sample Calgary people and events for walking through the app on an emulator or simulator.
// Talks to the local stack only (apps/web/e2e/stack.mjs, see docs/architecture/mobile.md).
//   node scripts/sample-data.mjs base   on a freshly seeded database, before the first start
//   node scripts/sample-data.mjs maya   once maya@example.com has finished onboarding in the
//                                       app: friends, a past event with photos, notifications
//   node scripts/sample-data.mjs requests   after that: an event Maya hosts, with two people
//                                       asking to join, one with a very long name
// API_URL and CONTROL_URL say where the stack is.
import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

// It creates accounts and events, so it refuses any address that isn't this machine.
const LOCAL = ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'];
function local(name, fallback) {
  const url = process.env[name] ?? fallback;
  if (LOCAL.includes(new URL(url).hostname)) return url;
  console.error(`${name} must be a local address (${LOCAL.join(', ')})`);
  process.exit(1);
}

const API = local('API_URL', 'http://localhost:3071');
const CTL = local('CONTROL_URL', 'http://127.0.0.1:3072');
const STATE = new URL('../.expo/sample-data.json', import.meta.url);

async function call(base, path, { token, method = 'GET', body } = {}) {
  for (let i = 0; ; i++) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && i < 6) {
      await new Promise((r) => setTimeout(r, 1000 * (Number(res.headers.get('retry-after')) || 5)));
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }
}
const api = (path, o) => call(API, path, o);
const control = (action, body = {}) => call(CTL, `/${action}`, { method: 'POST', body });

const tags = await api('/v1/tags');
const tag = (slug) => {
  const t = tags.find((x) => x.slug === slug);
  if (!t) throw new Error(`no tag ${slug}; have ${tags.map((x) => x.slug).join(' ')}`);
  return t.id;
};

async function login(email) {
  const { idToken } = await control('token', { email });
  await api('/v1/me', { token: idToken });
  return idToken;
}
async function person(name, username) {
  const email = `${username}@example.com`;
  const token = await login(email);
  await api('/v1/onboarding/date-of-birth', {
    method: 'POST',
    token,
    body: { dateOfBirth: '1991-05-20' },
  });
  await api('/v1/me/profile', { method: 'PUT', token, body: { displayName: name, username } });
  await api('/v1/me/interests', {
    method: 'PUT',
    token,
    body: { tagIds: [tag('pickleball'), tag('running')] },
  });
  return { name, username, email, token };
}
async function venue(host, q) {
  const found = await api(`/v1/venues/search?q=${encodeURIComponent(q)}`, { token: host.token });
  const v = await api('/v1/venues', {
    token: host.token,
    method: 'POST',
    body: { placeId: found[0].placeId ?? found[0].id },
  });
  return v.id;
}
async function event(host, o) {
  const body = {
    title: o.title,
    description: o.description,
    startsAt: new Date(Date.now() + o.inHours * 3600e3).toISOString(),
    durationMinutes: 120,
    minSpots: o.min ?? 2,
    maxSpots: o.max ?? 8,
    visibility: o.visibility ?? 'open',
    locationReveal: 'public',
    tagIds: [tag(o.tag)],
    repeat: o.repeat ?? 'none',
    venueId: o.venueId,
    ...(o.communityId && { communityId: o.communityId }),
    ...(o.price && { priceCents: o.price, refundPolicy: 'full_until_48h' }),
  };
  const d = await api('/v1/events', { token: host.token, method: 'POST', body });
  const p = await api(`/v1/events/${d.id}/publish`, { token: host.token, method: 'POST' });
  return { id: d.id, slug: p.slug ?? d.slug, title: o.title };
}
async function addCard(p) {
  const { setupIntentId } = await api('/v1/me/payment-methods/setup', {
    token: p.token,
    method: 'POST',
  });
  await api('/v1/payments/fake/confirm-setup', {
    token: p.token,
    method: 'POST',
    body: { setupIntentId, card: 'visa' },
  });
  return (
    await api('/v1/me/payment-methods', { token: p.token, method: 'POST', body: { setupIntentId } })
  ).id;
}
const join = (p, ev, card) =>
  api(`/v1/events/${ev.id}/participation`, {
    token: p.token,
    method: 'POST',
    body: card ? { paymentMethodId: card } : {},
  });

function png(width = 1200, height = 900, tint = 0) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * (width * 3 + 1) + 1 + x * 3;
      raw[i] = Math.round((x / width) * 200) + 40;
      raw[i + 1] = Math.round((y / height) * 120) + 80;
      raw[i + 2] = 60 + tint;
    }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const b = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(b));
    return Buffer.concat([len, b, crc]);
  };
  const h = Buffer.alloc(13);
  h.writeUInt32BE(width, 0);
  h.writeUInt32BE(height, 4);
  h[8] = 8;
  h[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', h),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
async function addPhoto(p, ev, tint) {
  const bytes = png(1200, 900, tint);
  const { mediaId, uploadUrl } = await api('/v1/media', {
    token: p.token,
    method: 'POST',
    body: { purpose: 'recap', contentType: 'image/png', byteSize: bytes.length },
  });
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`upload ${put.status}`);
  await api(`/v1/media/${mediaId}/complete`, { token: p.token, method: 'POST' });
  await api(`/v1/events/${ev.id}/recaps`, { token: p.token, method: 'POST', body: { mediaId } });
  await control('drain');
}

const mode = process.argv[2];
if (mode === 'png') {
  writeFileSync(process.argv[3], png(1600, 1200, 120));
} else if (mode === 'base') {
  const priya = await person('Priya Nair', 'priya_nair');
  const daniel = await person('Daniel Okafor', 'daniel_o');
  const amrit = await person('Amrit Gill', 'amrit_g');
  const grace = await person('Grace Lim', 'grace_lim');
  await api('/v1/me/payout-account/onboarding', { token: priya.token, method: 'POST' });
  await api('/v1/payments/fake/complete-onboarding', { token: priya.token, method: 'POST' });
  const v1 = await venue(priya, 'Shouldice');
  const club = await api('/v1/communities', {
    token: priya.token,
    method: 'POST',
    body: {
      name: 'Bow River Runners',
      description: 'Easy 5k loops along the Bow, every Saturday morning.',
      tagIds: [tag('running')],
      joinPolicy: 'open',
      memberListVisibility: 'public',
    },
  });
  const pickleball = await event(priya, {
    title: 'Thursday pickup pickleball',
    description: 'Drop-in doubles at Shouldice. Paddles to share, all levels.',
    inHours: 50,
    tag: 'pickleball',
    venueId: v1,
    max: 12,
  });
  const run = await event(priya, {
    title: 'Saturday 5k along the Bow',
    description: 'Easy pace, coffee after. Meet by the parking lot.',
    inHours: 86,
    tag: 'running',
    venueId: v1,
    communityId: club.id,
    max: 20,
  });
  const clinic = await event(priya, {
    title: 'Pickleball clinic for beginners',
    description: 'Two hours with a coach. Court time and balls included.',
    inHours: 120,
    tag: 'pickleball',
    venueId: v1,
    price: 1500,
    min: 2,
    max: 8,
  });
  const approval = await event(daniel, {
    title: 'Board games in Kensington',
    description: 'Bring a favourite. Two tables, eight chairs.',
    inHours: 70,
    tag: 'pickleball',
    venueId: v1,
    visibility: 'approval',
  });
  const past = await event(priya, {
    title: 'Winter skate at Olympic Plaza',
    description: 'Skate, then hot chocolate.',
    inHours: 30,
    tag: 'running',
    venueId: v1,
    max: 12,
  });
  for (const p of [daniel, amrit, grace]) await join(p, pickleball);
  await join(daniel, clinic, await addCard(daniel));
  const s = {
    people: { priya, daniel, amrit, grace },
    club,
    events: { pickleball, run, clinic, approval, past },
  };
  mkdirSync(new URL('.', STATE), { recursive: true });
  writeFileSync(STATE, JSON.stringify(s, null, 1));
  console.log(
    Object.values(s.events)
      .map((e) => `${e.title}: ${e.slug}`)
      .join('\n'),
    '\n',
    club.slug,
  );
} else if (mode === 'maya') {
  const s = JSON.parse(readFileSync(STATE, 'utf8'));
  const { priya, daniel, amrit, grace } = s.people;
  for (const p of [priya, daniel, amrit, grace]) p.token = await login(p.email);
  const maya = { email: 'maya@example.com', token: await login('maya@example.com') };
  const me = await api('/v1/me', { token: maya.token });
  maya.username = me.profile.username;
  // The past event, with photos.
  for (const p of [maya, daniel, amrit]) await join(p, s.events.past);
  await control('move-event', { eventId: s.events.past.id, startsInHours: -3 });
  await control('run-jobs', { kind: 'event_complete', match: s.events.past.id });
  // Saving needs a shared event, so this comes after it.
  const met = { metAtEventId: s.events.past.id };
  for (const p of [daniel, amrit]) {
    await api(`/v1/people/${maya.username}/save`, { token: p.token, method: 'POST', body: met });
    await api(`/v1/people/${p.username}/save`, { token: maya.token, method: 'POST', body: met });
  }
  await addPhoto(priya, s.events.past, 40);
  await addPhoto(daniel, s.events.past, 160);
  console.log('maya', maya.username);
} else if (mode === 'requests') {
  const s = JSON.parse(readFileSync(STATE, 'utf8'));
  const maya = { token: await login('maya@example.com') };
  s.events.hosted = await event(maya, {
    title: 'Crib night at the community hall',
    description: 'Bring a board if you have one.',
    inHours: 96,
    tag: 'pickleball',
    venueId: await venue(maya, 'Shouldice'),
    visibility: 'approval',
  });
  const maxi = await person('Maximiliana Featherstonehaugh-Oyelaran', 'maxi_f');
  for (const token of [maxi.token, await login(s.people.grace.email)])
    await api(`/v1/events/${s.events.hosted.id}/participation`, {
      token,
      method: 'POST',
      body: { note: 'First time, looking forward to it.' },
    });
  writeFileSync(STATE, JSON.stringify(s, null, 1));
  console.log(s.events.hosted.slug);
}
