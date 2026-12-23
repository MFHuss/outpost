import { t } from '@outpost/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/lib/public-api', () => ({
  publicApi: () => ({ POST: post }),
  VENUE_TOKEN: /^[A-Za-z0-9_-]{43}$/,
}));

const settings: { SUPPORT_EMAIL?: string } = {};
vi.mock('@/lib/env', () => ({ env: () => settings }));

const { default: Page, metadata } = await import('./page');
const { shortDateTime } = await import('@/lib/format');

const TOKEN = 'k'.repeat(43);
const request = {
  title: 'Board games and chili',
  startsAt: '2027-01-17T01:30:00.000Z',
  endsAt: '2027-01-17T04:00:00.000Z',
  timezone: 'America/Edmonton',
  partyMin: 9,
  partyMax: 13,
  peopleSoFar: 7,
  hostName: 'Priya',
  hostNote: 'We can bring our own games. www.example.com',
  hostEmail: null as string | null,
  paid: false,
  goNoGoAt: null as string | null,
  respondBy: '2027-01-16T02:00:00.000Z',
};
const view = (over: Record<string, unknown> = {}) => ({
  state: 'open',
  venueName: "Vern's Hall",
  request,
  answeredAt: null,
  canWithdraw: false,
  ...over,
});

// Apostrophes come out escaped; put them back so the copy can be compared as written.
const html = async (sp: Record<string, string> = {}, token = TOKEN) =>
  renderToStaticMarkup(
    await Page({ params: Promise.resolve({ token }), searchParams: Promise.resolve(sp) }),
  ).replace(/&#x27;/g, "'");

const reply = (data: unknown, status = 200) =>
  post.mockResolvedValue({
    data: status === 200 ? data : undefined,
    response: new Response(null, { status }),
  });

beforeEach(() => post.mockReset());

describe('venue answer page', () => {
  it('is never indexed, and its title names neither the link nor the venue', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(String(metadata.title)).not.toContain('Vern');
  });

  it('only reads the link when opened, even from an email button', async () => {
    reply(view());
    await html({ a: 'yes' });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/v1/venue-links/view', { body: { token: TOKEN } });
  });

  it('shows the support address only when one is set, on a dead link too', async () => {
    reply(null, 404);
    expect(await html()).not.toContain('mailto:');
    settings.SUPPORT_EMAIL = 'help@outpost.example';
    const page = await html();
    delete settings.SUPPORT_EMAIL;
    expect(page).toContain('href="mailto:help@outpost.example"');
  });

  it('shows the request and posts a plain form to the submit route', async () => {
    reply(view());
    const page = await html();
    expect(page).toContain(t('venueAnswer.openTitle'));
    expect(page).toContain('Board games and chili');
    expect(page).toContain('9 to 13 people, hosts included');
    expect(page).toContain(`action="/venue/answer/${TOKEN}/submit"`);
    expect(page).toContain('method="post"');
    expect(page).toContain(t('venueAnswer.yes'));
    expect(page).toContain(t('venueAnswer.no'));
    // The host's note is text, never a link.
    expect(page).not.toContain('href="www.example.com"');
    expect(page).not.toContain('<a ');
  });

  it('says when a paid event decides only where the API gives that time', async () => {
    const goNoGoAt = '2027-01-15T19:00:00.000Z';
    reply(view({ request: { ...request, paid: true, goNoGoAt } }));
    const when = shortDateTime(goNoGoAt, 'America/Edmonton');
    expect(await html()).toContain(t('venueAnswer.paidBy', { when }));
    reply(view({ request: { ...request, paid: true, goNoGoAt: null } }));
    const page = await html();
    expect(page).toContain(t('venueAnswer.paid'));
    expect(page).not.toContain(when);
  });

  it('tells the venue a no is followed by one email, as the API sends a receipt', async () => {
    reply(view());
    const page = await html();
    const after = t('venueAnswer.afterAnswer', { host: 'Priya' });
    const noPart = after.slice(after.indexOf('If you say no'));
    expect(noPart).toMatch(/email/);
    // Never that a no is the end: the host may ask the same venue once more
    // (LIMITS.perEventAndVendor in the API).
    expect(noPart).not.toMatch(/nothing (else|more)|that's it|won't hear/i);
    expect(page).toContain(noPart.replace('Priya', '⁨Priya⁩'));
  });

  it('shows the host address only when the host shared it', async () => {
    reply(view());
    expect(await html()).not.toContain(t('venueAnswer.hostEmail', { host: 'Priya' }));
    reply(view({ request: { ...request, hostEmail: 'priya@example.com' } }));
    expect(await html()).toContain('priya@example.com');
  });

  it('makes the email button that was pressed the main one', async () => {
    reply(view());
    const page = await html({ a: 'no' });
    const yes = page.indexOf(t('venueAnswer.yes'));
    const no = page.indexOf(t('venueAnswer.no'));
    expect(page.slice(page.lastIndexOf('<button', no), no)).toContain('bg-accent');
    expect(page.slice(page.lastIndexOf('<button', yes), yes)).not.toContain('bg-accent ');
  });

  it.each([
    ['accepted', 'venueAnswer.accepted'],
    ['declined', 'venueAnswer.declined'],
    ['withdrawn', 'venueAnswer.withdrawn'],
    ['changed', 'venueAnswer.changed'],
    ['expired', 'venueAnswer.expired'],
    ['closed', 'venueAnswer.closed'],
  ] as const)('shows only a status line when %s', async (state, key) => {
    reply(view({ state, request: null, answeredAt: '2027-01-15T02:00:00.000Z' }));
    const page = await html();
    expect(page).toContain(t(key, { when: '@@' }).split('@@')[0]!);
    expect(page).not.toContain('Board games and chili');
    expect(page).not.toContain('name="answer"');
    expect(page).toContain(t('venueAnswer.wrongTitle'));
  });

  it('offers to withdraw from a withdraw link', async () => {
    reply(view({ state: 'withdrawable', canWithdraw: true }));
    const page = await html();
    expect(page).toContain('name="op" value="withdraw"');
    expect(page).toContain(t('venueAnswer.withdraw'));
  });

  it('ends every valid page with the three flags and the warning on stopping emails', async () => {
    reply(view({ state: 'closed', request: null }));
    const page = await html();
    for (const kind of ['not_us', 'bad_request', 'stop_emails'])
      expect(page).toContain(`value="${kind}"`);
    expect(page).toContain(t('venueAnswer.stopWarning'));
  });

  it('gives a wrong, expired or used link one plain page', async () => {
    reply(null, 404);
    const missing = await html();
    const badShape = await html({}, 'not-valid');
    for (const page of [missing, badShape]) {
      expect(page).toContain(t('venueAnswer.notValid'));
      expect(page).not.toContain('<form');
    }
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('says to wait, not that the link is broken, when the API asks to slow down', async () => {
    reply(null, 429);
    expect(await html()).toContain(t('venueAnswer.slowDown'));
  });

  it('never says the answer went through over a request that is still open', async () => {
    reply(view());
    expect(await html({ done: 'answered' })).not.toContain('role="status"');
    reply(view({ state: 'accepted', request: null, answeredAt: '2027-01-15T02:00:00.000Z' }));
    expect(await html({ done: 'answered' })).toContain(t('venueAnswer.answered'));
  });

  it('shows only known outcomes from the query string', async () => {
    reply(view({ state: 'closed', request: null }));
    // A flag leaves no mark on the view, so its banner is a thanks that claims nothing.
    expect(await html({ done: 'stop_emails' })).toContain(t('venueAnswer.flagThanks'));
    const page = await html({ e: '<b>owned</b>', done: 'x' });
    expect(page).not.toContain('owned');
    expect(page).not.toContain('role="alert"');
  });

  it('shows a refusal only where it still fits the link', async () => {
    reply(view());
    expect(await html({ e: 'already_answered' })).not.toContain('role="alert"');
    expect(await html({ e: 'note_has_link' })).toContain('role="alert"');
    reply(view({ state: 'accepted', request: null, answeredAt: '2027-01-15T02:00:00.000Z' }));
    expect(await html({ e: 'already_answered' })).toContain('role="alert"');
    expect(await html({ e: 'note_has_link' })).not.toContain('role="alert"');
  });

  it('isolates the names and notes of others from the page text', async () => {
    reply(view({ venueName: '‮Vern' }));
    const page = await html();
    expect(page).toContain('⁨‮Vern⁩');
    expect(page).toContain('<bdi>We can bring our own games');
  });
});
