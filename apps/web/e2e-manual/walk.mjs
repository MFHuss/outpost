// Paid-event click-through. Usage: node walk.mjs [phase ...]   (default: all)
// Phases: a b c d e f g h. State between phases is kept in OUT_DIR/state.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  RUN,
  API,
  APP,
  OUT,
  chromium,
  person,
  openContext,
  shot,
  bodyText,
  note,
  sql as rawSql,
  settle,
  signIn,
} from './lib.mjs';
import {
  addCardApi,
  joinApi,
  leaveApi,
  paidEventApi,
  moveEvent,
  dueNow,
  participationId,
  latestPaymentIntent,
  eventId,
} from './helpers.mjs';

/** SQL used only to report what the database holds; a wrong guess must not stop the walk. */
const sql = (s) => {
  try {
    return rawSql(s);
  } catch {
    return '(SQL failed: ' + s.slice(0, 60) + '...)';
  }
};

const SIZES = [
  { tag: 'desk', viewport: { width: 1280, height: 900 } },
  { tag: 'phone', viewport: { width: 390, height: 844 } },
];
const STATE = path.join(OUT, 'state.json');
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));

const browser = await chromium.launch();
const allProblems = [];

/** Opens a signed-in page for a person at a size. */
async function open(p, size) {
  const { context, problems } = await openContext(
    browser,
    size.viewport,
    `${p.handle}/${size.tag}`,
  );
  allProblems.push(problems);
  const page = await context.newPage();
  await signIn(page, p.email);
  return page;
}

/** Layout check: anything wider than the viewport means a horizontal scroll at phone width. */
async function overflow(flow, page, label) {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  if (w[0] > w[1]) note(flow, `LAYOUT ${label}: page is ${w[0]}px wide in a ${w[1]}px viewport`);
}

/** Types a date into the react-aria date field (day, month, year order). */
async function fillDate(page, d) {
  const seg = page.locator('[role=spinbutton]');
  await seg.nth(0).click();
  await page.keyboard.type(String(d.getDate()).padStart(2, '0'));
  await page.keyboard.type(String(d.getMonth() + 1).padStart(2, '0'));
  await page.keyboard.type(String(d.getFullYear()));
}

async function createEvent(
  page,
  flow,
  { title, price, min, max, policy, goNoGoHours, daysOut = 6, publish = true, tag = 'desk' },
) {
  await page.goto(`${APP}/create`, { waitUntil: 'networkidle' });
  await page.getByLabel('Title').fill(title);
  await page.getByText('Pickleball', { exact: true }).click();
  await fillDate(page, new Date(Date.now() + daysOut * 86400000));
  const place = page.getByPlaceholder('Search for a park');
  await place.click();
  await place.pressSequentially('Shouldice', { delay: 60 });
  const opt = page.getByRole('option').first();
  await opt.waitFor({ timeout: 8000 });
  await page.waitForTimeout(500);
  await opt.click();
  await page.waitForTimeout(500);
  await page.getByLabel('It happens with at least').fill(String(min));
  await page.getByLabel('Room for').fill(String(max));
  await page.getByLabel('Price per person').fill(price);
  await page.waitForTimeout(400);
  await shot(page, `${flow}-${tag}-create-filled`);
  if (policy) await page.getByText(policy).click();
  if (goNoGoHours) await page.getByLabel(/Decide this many hours/i).fill(String(goNoGoHours));
  if (publish) await page.getByRole('button', { name: 'Publish' }).click();
  await page.waitForTimeout(2500);
}

/** One signed-in person with a desktop page and a phone page. Actions run on both where layout matters. */
async function dual(p) {
  const pages = [];
  for (const size of SIZES) {
    const page = await open(p, size);
    page.sizeTag = size.tag;
    pages.push(page);
  }
  return {
    p,
    pages,
    async goto(url) {
      for (const pg of pages) await pg.goto(`${APP}${url}`, { waitUntil: 'networkidle' });
    },
    async each(fn) {
      for (const pg of pages) await fn(pg);
    },
    /** Reload both pages, screenshot both, check phone overflow. Returns the desktop text. */
    async view(flow, label, url) {
      let text = '';
      for (const pg of pages) {
        if (url) await pg.goto(`${APP}${url}`, { waitUntil: 'networkidle' });
        else await pg.reload({ waitUntil: 'networkidle' });
        await shot(pg, `${flow}-${pg.sizeTag}-${label}`);
        if (pg.sizeTag === 'phone') await overflow(flow, pg, label);
        else text = await bodyText(pg);
      }
      return text;
    },
    async close() {
      for (const pg of pages) await pg.context().close();
    },
  };
}

const NL = String.fromCharCode(10);
const flat = (txt) => txt.split(NL).join(' | ');
/** Lines of a page's text that matter for payments, so a log line stays short. */
const payLines = (txt) =>
  txt
    .split(NL)
    .filter((l) =>
      /\$|charge|hold|refund|card|spot|waitlist|happening|confirmed|fee|bank|fix|Update/i.test(l),
    )
    .join(' | ');

async function addCard(page, label = 'Visa that works') {
  await page.getByText(label, { exact: true }).click();
  await page.getByRole('button', { name: 'Save card' }).click();
  await page.waitForTimeout(2500);
}
async function clickBtn(page, name, wait = 2500) {
  await page.getByRole('button', { name }).first().click();
  await page.waitForTimeout(wait);
}

const phases = {
  async a() {
    const flow = 'A';
    const host = (state.host = await person('Maya Chen', 'clk_maya'));
    for (const size of SIZES) {
      const page = await open(host, size);
      // Payout account through the fake provider's onboarding.
      await page.goto(`${APP}/you/settings/payouts`);
      if (size.tag === 'desk') {
        await shot(page, `${flow}-${size.tag}-payouts-before`);
        await page.getByRole('button', { name: /Set up payouts/ }).click();
        await page.waitForTimeout(2500);
        await shot(page, `${flow}-${size.tag}-payouts-fake-onboarding`);
        note(flow, `after onboarding click url=${page.url()}`);
        const done = page.getByRole('button', { name: /complete|finish|done/i });
        if (await done.count()) {
          await done.first().click();
          await page.waitForTimeout(2000);
        }
        await shot(page, `${flow}-${size.tag}-payouts-after`);
        note(
          flow,
          'payouts page text: ' + (await bodyText(page)).replace(/\n/g, ' | ').slice(0, 400),
        );
      }
      // Price typing quirks.
      await page.goto(`${APP}/create`);
      for (const typed of ['5,50', '15.', '15']) {
        await page.getByLabel('Price per person').fill(typed);
        await page.waitForTimeout(300);
        const txt = await bodyText(page);
        const preview = await page.locator('[aria-live=polite]').allInnerTexts();
        const invalid = await page.getByLabel('Price per person').getAttribute('aria-invalid');
        note(flow, `${size.tag} price "${typed}" -> preview: ${preview} | invalid=${invalid}`);
        await shot(page, `${flow}-${size.tag}-price-${typed.replace(/\W/g, 'x')}`);
      }
      await overflow(flow, page, `${size.tag} create`);
      await page.context().close();
    }
  },
};

phases.a2 = async function () {
  const flow = 'A';
  const host = state.host;
  const page = await open(host, SIZES[0]);
  await createEvent(page, flow, {
    title: 'Thursday pickup pickleball',
    price: '15.00',
    min: 4,
    max: 6,
    policy: /Full refund|full/i,
  });
  note(flow, `after publish url=${page.url()}`);
  await shot(page, `${flow}-desk-after-publish`);
  note(
    flow,
    'page text: ' + (await bodyText(page)).split(String.fromCharCode(10)).join(' | ').slice(0, 900),
  );
  state.slug = new URL(page.url()).pathname.split('/')[2];
  await page.goto(`${APP}/e/${state.slug}/manage`);
  await shot(page, `${flow}-desk-manage`);
  note(
    flow,
    'manage text: ' +
      (await bodyText(page)).split(String.fromCharCode(10)).join(' | ').slice(0, 1500),
  );
  await page.context().close();
  const phone = await open(host, SIZES[1]);
  await phone.goto(`${APP}/e/${state.slug}/manage`);
  await shot(phone, `${flow}-phone-manage`);
  await overflow(flow, phone, 'phone manage');
  await phone.goto(`${APP}/e/${state.slug}`);
  await shot(phone, `${flow}-phone-event-host-view`);
  await overflow(flow, phone, 'phone event host');
  await phone.context().close();
};

phases.b = async function () {
  const flow = 'B';
  const url = `/e/${state.slug}`;
  // Signed out.
  for (const size of SIZES) {
    const { context, problems } = await openContext(browser, size.viewport, `anon/${size.tag}`);
    allProblems.push(problems);
    const page = await context.newPage();
    await page.goto(`${APP}${url}`, { waitUntil: 'networkidle' });
    await shot(page, `${flow}-${size.tag}-signed-out`);
    if (size.tag === 'desk')
      note(flow, 'signed-out text: ' + flat(await bodyText(page)).slice(0, 700));
    if (size.tag === 'phone') await overflow(flow, page, 'signed-out');
    await context.close();
  }
  const sam = (state.sam = await person('Sam Patel', 'clk_sam' + (process.env.SAMN ?? '')));
  // Sign in from the event page, as a visitor would, and see where it lands.
  {
    const { context, problems } = await openContext(browser, SIZES[1].viewport, 'sam-signin/phone');
    allProblems.push(problems);
    const page = await context.newPage();
    await page.goto(`${APP}${url}`, { waitUntil: 'networkidle' });
    await page.getByRole('link', { name: 'Sign in to join' }).click();
    await page.waitForTimeout(3000);
    await page.getByRole('textbox').first().fill(sam.email);
    await page.getByRole('button').first().click();
    await page.waitForTimeout(4000);
    note(flow, `sign-in from event page lands on ${page.url()}`);
    await shot(page, `${flow}-phone-after-signin`);
    await context.close();
  }
  const d = await dual(sam);
  note(flow, 'signed-in, no card: ' + payLines(await d.view(flow, 'no-card', url)));
  // Add a card with the fake card entry, then commit.
  await d.pages[0].goto(`${APP}${url}`, { waitUntil: 'networkidle' });
  await addCard(d.pages[0]);
  await shot(d.pages[0], `${flow}-desk-card-saved`);
  note(flow, 'after card saved: ' + payLines(await bodyText(d.pages[0])));
  await clickBtn(d.pages[0], /Count me in/);
  note(flow, 'after commit: ' + payLines(await d.view(flow, 'committed', url)));
  note(flow, 'Plans: ' + flat(await d.view(flow, 'plans', '/plans')).slice(0, 500));
  // Leave before go/no-go: refund preview.
  await d.goto(url);
  await d.each(async (pg) => {
    await pg
      .getByRole('button', { name: /I can.t make it|Leave/ })
      .first()
      .click();
    await pg.waitForTimeout(2000);
    await shot(pg, `${flow}-${pg.sizeTag}-leave-sheet`);
    if (pg.sizeTag === 'desk') note(flow, 'leave sheet: ' + payLines(await bodyText(pg)));
    await overflow(flow, pg, 'leave sheet');
  });
  await clickBtn(d.pages[0], /Give up my spot/);
  note(flow, 'after leave: ' + payLines(await d.view(flow, 'left', url)));
  // Rejoin.
  await clickBtn(d.pages[0], /Count me in/);
  note(flow, 'after rejoin: ' + payLines(await d.view(flow, 'rejoined', url)));
  await d.close();
};

// ---------------------------------------------------------------------------
// C, D, F: confirm the main event (long notice), fix-your-card, late joiner,
// waitlist, offer, leaving after go/no-go and rejoining.
// ---------------------------------------------------------------------------
const seen = async (flow, d, label, url, extra = '') => {
  const txt = await d.view(flow, label, url);
  note(flow, `${d.p.name} ${label}: ${payLines(txt)} ${extra}`);
  return txt;
};

phases.c = async function () {
  const flow = 'C';
  const url = `/e/${state.slug}`;
  const id = (state.eventId = eventId(state.slug));
  const mk = async (name, handle, card = 'visa') => {
    const p = await person(name, handle);
    const pm = await addCardApi(p, card);
    await joinApi(p, id, pm);
    return p;
  };
  // Sam (from B) is in. Three more good cards reach the minimum; two bad cards test the fix flow.
  state.dana = await mk('Dana Wolfe', 'clk_dana');
  state.eli = await mk('Eli Brar', 'clk_eli');
  state.kai = await mk('Kai Nguyen', 'clk_kai');
  state.ian = await mk('Ian Moore', 'clk_ian', 'declined');
  state.jo = await mk('Jo Tremblay', 'clk_jo', 'declined');
  note(
    flow,
    'committed: Sam (UI), Dana, Eli, Kai (good cards), Ian and Jo (declined card) = 6 of 6',
  );
  // The hold window opens 3 days before go/no-go. Start the event in 4 days so go/no-go is in 2.
  moveEvent(id, { startsInHours: 96, goNoGoInHours: 48 });
  const sam = await dual(state.sam);
  await seen(flow, sam, 'before-holds', url);
  note(flow, 'hold window due: ' + dueNow('pay_hold_window', { eventId: id }));
  await settle(9000);
  await seen(flow, sam, 'held', url);
  await seen(flow, sam, 'plans-held', '/plans');
  // D: a card that fails at the hold.
  const ian = await dual(state.ian);
  const jo = await dual(state.jo);
  await seen('D', ian, 'fix-your-card', url);
  await seen('D', jo, 'fix-your-card', url);
  await seen('D', ian, 'inbox', '/notifications');
  // Ian fixes the card in the browser.
  await ian.goto(url);
  const pg = ian.pages[0];
  try {
    await pg
      .getByRole('button', { name: /Update my card/ })
      .first()
      .click()
      .catch(() => {});
    await pg.waitForTimeout(800);
    await addCard(pg);
    await shot(pg, 'D-desk-fix-card-added');
    await clickBtn(pg, /Use this card|Update my card/, 4000);
  } catch (e) {
    note('D', 'fix step failed: ' + e.message.split(NL)[0]);
  }
  await settle(5000);
  await seen('D', ian, 'after-fix', url);
  // Jo lets the fix window lapse.
  note(
    'D',
    'hold-fix due for Jo: ' +
      dueNow('pay_hold_fix', { nameLike: participationId(id, state.jo.email) }),
  );
  await settle(7000);
  await seen('D', jo, 'after-lapse', url);
  await seen('D', jo, 'inbox-after-lapse', '/notifications');
  // Go/no-go.
  moveEvent(id, { startsInHours: 48, goNoGoInHours: -1 });
  note(flow, 'go/no-go due: ' + dueNow('pay_go_no_go', { eventId: id }));
  await settle(10000);
  await seen(flow, sam, 'confirmed', url);
  await seen(flow, sam, 'plans-confirmed', '/plans');
  await seen(flow, sam, 'inbox', '/notifications');
  await seen(flow, sam, 'payment-methods', '/you/settings/payment-methods');
  await seen(flow, sam, 'settings', '/you/settings');
  await seen(flow, ian, 'ian-after-confirm', url);
  note(
    flow,
    'payments: ' +
      sql(
        `select u.email, pay.status, pay.amount_cents, pay.service_fee_cents from payments pay join participations p on p.id = pay.participation_id join users u on u.id = p.user_id where p.event_id = '${id}' order by u.email`,
      )
        .split(NL)
        .join(' ; '),
  );
  // Late joiner Fay takes the spot Jo gave up: charged at once.
  const fay = (state.fay = await person('Fay Lindqvist', 'clk_fay'));
  const fd = await dual(fay);
  await seen(flow, fd, 'late-joiner-sheet', url);
  await fd.goto(url);
  await addCard(fd.pages[0]);
  await shot(fd.pages[0], 'C-desk-late-card');
  note(flow, 'late sheet with card: ' + payLines(await bodyText(fd.pages[0])));
  await clickBtn(fd.pages[0], /Count me in/, 5000);
  await settle(4000);
  await seen(flow, fd, 'late-joiner-charged', url);
  // The event is full now: waitlist.
  const hal = (state.hal = await person('Hal Ahmed', 'clk_hal'));
  const hd = await dual(hal);
  await seen(flow, hd, 'full-sheet', url);
  await hd.goto(url);
  await addCard(hd.pages[0]);
  const joinWl = hd.pages[0].getByRole('button', { name: /Join the waitlist/ });
  if (await joinWl.count()) await clickBtn(hd.pages[0], /Join the waitlist/, 4000);
  else note(flow, 'WAITLIST button not found; event may not be full');
  await seen(flow, hd, 'on-waitlist', url);
  // F: Eli leaves after go/no-go (policy applied, fee kept).
  const eli = await dual(state.eli);
  await eli.goto(url);
  await eli.each(async (p) => {
    await p
      .getByRole('button', { name: /I can.t make it|Leave/ })
      .first()
      .click();
    await p.waitForTimeout(2500);
    await shot(p, `F-${p.sizeTag}-leave-sheet-after-go`);
    if (p.sizeTag === 'desk')
      note('F', 'leave sheet after go/no-go: ' + payLines(await bodyText(p)));
    await overflow('F', p, 'leave sheet after go');
  });
  await clickBtn(eli.pages[0], /Give up my spot/, 5000);
  await settle(6000);
  await seen('F', eli, 'left', url);
  // Hal's offer.
  await seen(flow, hd, 'offer', url);
  await hd.goto(url);
  const take = hd.pages[0].getByRole('button', { name: /Take the spot/ });
  if (await take.count()) {
    await clickBtn(hd.pages[0], /Take the spot/, 5000);
    await settle(4000);
  } else note(flow, 'OFFER not shown to Hal');
  await seen(flow, hd, 'took-offer', url);
  await seen('F', eli, 'refund-after-refill', url);
  // Another spot opens (Dana leaves through the API); Eli rejoins: no second fee.
  await leaveApi(state.dana, id);
  await settle(4000);
  await eli.goto(url);
  await shot(eli.pages[1], 'F-phone-rejoin-sheet');
  note('F', 'rejoin sheet: ' + payLines(await bodyText(eli.pages[0])));
  const re = eli.pages[0].getByRole('button', { name: /Count me in/ });
  if (await re.count()) await clickBtn(eli.pages[0], /Count me in/, 5000);
  await settle(4000);
  await seen('F', eli, 'rejoined', url);
  await seen('F', eli, 'inbox', '/notifications');
  note(
    'F',
    'eli payments: ' +
      sql(
        `select pay.status, pay.amount_cents, pay.service_fee_cents from payments pay join participations p on p.id = pay.participation_id join users u on u.id = p.user_id where p.event_id = '${id}' and u.email = '${state.eli.email}' order by pay.created_at`,
      )
        .split(NL)
        .join(' ; '),
  );
  for (const x of [sam, ian, jo, fd, hd, eli]) await x.close();
};

// D again, on its own event: one person fixes the card in the browser, one lets the window lapse.
phases.d2 = async function () {
  const flow = 'D';
  const host = state.host;
  const ev = (state.ev4 = await paidEventApi(host, {
    title: 'Monday evening run club',
    priceCents: 800,
    min: 2,
    max: 4,
    startsInHours: 144,
  }));
  const url = `/e/${ev.slug}`;
  const mk = async (name, handle, card) => {
    const p = await person(name, handle);
    await joinApi(p, ev.id, await addCardApi(p, card));
    return p;
  };
  const ian = await mk('Ian Moore', 'clk_ian2', 'declined');
  const jo = await mk('Jo Tremblay', 'clk_jo2', 'declined');
  await mk('Gil Santos', 'clk_gil', 'visa');
  await mk('Hana Ito', 'clk_hana', 'visa');
  moveEvent(ev.id, { startsInHours: 96, goNoGoInHours: 48 });
  dueNow('pay_hold_window', { eventId: ev.id });
  await settle(9000);
  const id = await dual(ian);
  await id.goto(url);
  const pg = id.pages[0];
  note(flow, 'fix state buttons: ' + (await pg.getByRole('button').allInnerTexts()).join(' / '));
  await pg.getByRole('button', { name: 'Add a card' }).first().click();
  await pg.waitForTimeout(800);
  await shot(pg, 'D-desk-fix-add-card');
  await addCard(pg);
  await shot(pg, 'D-desk-fix-card-saved');
  await clickBtn(pg, /Use this card/, 5000);
  await settle(4000);
  await seen(flow, id, 'after-fix', url);
  await seen(flow, id, 'inbox-after-fix', '/notifications');
  // The lapse: the 24 h window passes.
  const jid = participationId(ev.id, jo.email);
  sql(`update participations set hold_fix_by = now() - interval '1 minute' where id = '${jid}'`);
  note(flow, 'lapse job due: ' + dueNow('pay_hold_fix', { nameLike: jid }));
  await settle(8000);
  const jd = await dual(jo);
  await seen(flow, jd, 'jo-after-lapse', url);
  await seen(flow, jd, 'jo-inbox-after-lapse', '/notifications');
  await id.close();
  await jd.close();
};

// Waitlist and offer on the confirmed main event.
phases.w = async function () {
  const flow = 'W';
  const id = state.eventId;
  const url = `/e/${state.slug}`;
  const left = JSON.parse(await (await fetch(`${API}/v1/events/by-slug/${state.slug}`)).text());
  note(flow, `spots before filling: ${JSON.stringify(left.spots)}`);
  const fill = [];
  for (const [name, handle] of [
    ['Gus Park', 'clk_gus'],
    ['Ida Roth', 'clk_ida'],
  ]) {
    const p = await person(name, handle);
    try {
      await joinApi(p, id, await addCardApi(p));
      fill.push(p);
    } catch (e) {
      note(flow, `filler ${handle}: ${e.message.slice(0, 160)}`);
    }
  }
  const hd = await dual(state.hal);
  await seen(flow, hd, 'full', url);
  await hd.goto(url);
  const wl = hd.pages[0].getByRole('button', { name: /Join the waitlist/ });
  if (await wl.count()) await clickBtn(hd.pages[0], /Join the waitlist/, 4000);
  else note(flow, 'no waitlist button');
  await seen(flow, hd, 'on-waitlist', url);
  await leaveApi(fill[0], id);
  await settle(6000);
  await seen(flow, hd, 'offer', url);
  await hd.goto(url);
  const take = hd.pages[0].getByRole('button', { name: /Take the spot/ });
  if (await take.count()) {
    await clickBtn(hd.pages[0], /Take the spot/, 5000);
    await settle(4000);
  } else note(flow, 'OFFER not shown to Hal');
  await seen(flow, hd, 'took-offer', url);
  await seen(flow, hd, 'inbox', '/notifications');
  await hd.close();
};

// ---------------------------------------------------------------------------
// E: 3-D Secure on a short-notice event (hold placed at commit, on session).
// ---------------------------------------------------------------------------
phases.e = async function () {
  const flow = 'E';
  const host = state.host;
  const ev = (state.ev3 = await paidEventApi(host, {
    title: 'Sunday drop-in pickleball',
    priceCents: 1000,
    min: 2,
    max: 4,
    startsInHours: 72,
    goNoGoHoursBefore: 24,
  }));
  const url = `/e/${ev.slug}`;
  for (const [name, handle, outcome] of [
    ['Pia Roy', 'clk_pia', 'complete'],
    ['Quin Adeyemi', 'clk_quin', 'fail'],
  ]) {
    const p = (state[handle] = await person(name, handle));
    const d = await dual(p);
    await d.goto(url);
    const page = d.pages[0];
    await page.getByText('Asks for 3-D Secure', { exact: true }).click();
    await page.getByRole('button', { name: 'Save card' }).click();
    await page.waitForTimeout(2500);
    await clickBtn(page, /Count me in/, 5000);
    await seen(flow, d, `${handle}-verify`, url);
    if (outcome === 'complete') {
      await d.goto(url);
      const fin = d.pages[0].getByRole('button', { name: /Finish the check/ });
      if (await fin.count()) await clickBtn(d.pages[0], /Finish the check/, 5000);
      else note(flow, 'no "Finish the check" button');
      await seen(flow, d, `${handle}-after-complete`, url);
    } else {
      const pid = participationId(ev.id, p.email);
      const pi = latestPaymentIntent(pid);
      const r = await fetch(
        `http://127.0.0.1:${Number(new URL(API).port) + 1}/fail-action?pi=${pi}`,
        { method: 'POST' },
      );
      note(flow, `fail-action via control port: ${r.status}`);
      await d.goto(url);
      const fin = d.pages[0].getByRole('button', { name: /Finish the check/ });
      if (await fin.count()) {
        await clickBtn(d.pages[0], /Finish the check/, 5000);
      }
      await seen(flow, d, `${handle}-after-fail`, url);
      await seen(flow, d, `${handle}-inbox`, '/notifications');
    }
    await d.close();
  }
};

// ---------------------------------------------------------------------------
// G: host cancels a confirmed event.
// ---------------------------------------------------------------------------
phases.g = async function () {
  const flow = 'G';
  const host = state.host;
  const ev = (state.ev2 = await paidEventApi(host, {
    title: 'Wednesday ladder night',
    priceCents: 1200,
    min: 2,
    max: 3,
    startsInHours: 120,
  }));
  const guests = [];
  for (const [name, handle] of [
    ['Rae Kim', 'clk_rae'],
    ['Tom Eriksen', 'clk_tom'],
  ]) {
    const p = await person(name, handle);
    await joinApi(p, ev.id, await addCardApi(p));
    guests.push(p);
  }
  moveEvent(ev.id, { startsInHours: 96, goNoGoInHours: 48 });
  dueNow('pay_hold_window', { eventId: ev.id });
  await settle(8000);
  moveEvent(ev.id, { startsInHours: 48, goNoGoInHours: -1 });
  dueNow('pay_go_no_go', { eventId: ev.id });
  await settle(10000);
  const h = await dual(host);
  await h.goto(`/e/${ev.slug}/manage`);
  for (const pg of h.pages) {
    await pg
      .getByRole('button', { name: /Cancel this event/ })
      .first()
      .click();
    await pg.waitForTimeout(3000);
    await shot(pg, `${flow}-${pg.sizeTag}-cancel-sheet`);
    if (pg.sizeTag === 'desk') note(flow, 'cancel sheet: ' + payLines(await bodyText(pg)));
    await overflow(flow, pg, 'cancel sheet');
  }
  const names = await h.pages[0].getByRole('button').allInnerTexts();
  note(flow, 'buttons on cancel sheet: ' + names.join(' / '));
  const confirm = h.pages[0].getByRole('button', { name: 'Cancel event', exact: true });
  await confirm.click();
  await settle(9000);
  await seen(flow, h, 'after-cancel', `/e/${ev.slug}/manage`);
  for (const g of guests) {
    const gd = await dual(g);
    await seen(flow, gd, `${g.handle}-event`, `/e/${ev.slug}`);
    await seen(flow, gd, `${g.handle}-inbox`, '/notifications');
    await gd.close();
  }
  note(
    flow,
    'payments: ' +
      sql(
        `select u.email, pay.status, pay.amount_cents from payments pay join participations p on p.id = pay.participation_id join users u on u.id = p.user_id where p.event_id = '${ev.id}' order by u.email`,
      )
        .split(NL)
        .join(' ; '),
  );
  note(
    flow,
    'refunds: ' +
      sql(
        `select r.status, r.amount_cents, r.reason from refunds r join payments pay on pay.id = r.payment_id join participations p on p.id = pay.participation_id where p.event_id = '${ev.id}'`,
      )
        .split(NL)
        .join(' ; '),
  );
  await h.close();
};

// ---------------------------------------------------------------------------
// H: the event completes; payouts; the after-event chat link.
// ---------------------------------------------------------------------------
phases.h = async function () {
  const flow = 'H';
  const id = state.eventId;
  const url = `/e/${state.slug}`;
  const host = await dual(state.host);
  await host.goto(`${url}/manage`);
  for (const pg of host.pages) {
    await pg
      .getByPlaceholder('https://chat.whatsapp.com/')
      .fill('https://chat.whatsapp.com/AbCdEfGh1234567890');
    await pg.getByRole('button', { name: 'Save link' }).click();
    await pg.waitForTimeout(2500);
    await shot(pg, `${flow}-${pg.sizeTag}-chat-link-saved`);
  }
  // Before the event is over, an attendee must not see it.
  const sam = await dual(state.sam);
  await seen(
    flow,
    sam,
    'chat-before-over',
    url,
    `(chat button present: ${(await sam.pages[0].getByText(/Keep talking/).count()) > 0})`,
  );
  // The event ends.
  moveEvent(id, { startsInHours: -5, goNoGoInHours: -60 });
  note(flow, 'event_complete due: ' + dueNow('event_complete', { eventId: id }));
  await settle(8000);
  const txt = await seen(flow, sam, 'chat-after-over', url);
  const keep = sam.pages[0].getByText(/Keep talking/);
  note(flow, `attendee sees chat button: ${(await keep.count()) > 0}`);
  for (const pg of sam.pages) {
    const b = pg.getByText(/Keep talking/).first();
    if (await b.count()) {
      await b.click();
      await pg.waitForTimeout(1500);
      await shot(pg, `${flow}-${pg.sizeTag}-chat-notice`);
      if (pg.sizeTag === 'desk')
        note(flow, 'chat notice: ' + flat(await bodyText(pg)).slice(0, 700));
      await overflow(flow, pg, 'chat notice');
    }
  }
  // A signed-out visitor and a signed-in non-attendee.
  const { context, problems } = await openContext(browser, SIZES[0].viewport, 'anon-chat');
  allProblems.push(problems);
  const anon = await context.newPage();
  await anon.goto(`${APP}${url}`, { waitUntil: 'networkidle' });
  await shot(anon, `${flow}-desk-chat-signed-out`);
  note(
    flow,
    `signed-out sees chat: ${(await anon.getByText(/Keep talking/).count()) > 0}; whatsapp link in page: ${(await anon.content()).includes('chat.whatsapp.com')}`,
  );
  await context.close();
  const zed = await dual(await person('Zed Novak', 'clk_zed'));
  await seen(
    flow,
    zed,
    'non-attendee',
    url,
    `(chat visible: ${(await zed.pages[0].getByText(/Keep talking/).count()) > 0}; link in html: ${(await zed.pages[0].content()).includes('chat.whatsapp.com')})`,
  );
  // Payouts: the final payout runs after the dispute buffer.
  note(flow, 'payout final due: ' + dueNow('pay_payout_final', { eventId: id }));
  await settle(9000);
  await seen(flow, host, 'payouts', '/you/settings/payouts');
  note(
    flow,
    'payout rows: ' +
      sql(`select status, amount_cents, part from payouts order by created_at`)
        .split(NL)
        .join(' ; '),
  );
  for (const x of [host, sam, zed]) await x.close();
};

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(phases)) {
  try {
    await phases[name]();
  } catch (e) {
    note(name.toUpperCase(), `PHASE FAILED: ${e.message.split('\n')[0]}`);
  }
  save();
}
const netProblems = [...new Set(allProblems.flat())];
for (const p of netProblems) note('NET', p);
await browser.close();
