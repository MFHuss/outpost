// Asking a venue to hold the space (ADR 0049): the host's "The venue" section, the
// venue's answer page behind the emailed link, and the staff Venues tab.
import { randomBytes } from 'node:crypto';
import type { Browser, Page } from '@playwright/test';
import { person } from './support/api';
import { expect, signIn, t, test } from './support/fixtures';
import {
  askVenue,
  bookingStatus,
  eventAt,
  grantRole,
  makeCohost,
  testVenue,
  venueLink,
  venueRequests,
} from './support/venues';

const manage = (slug: string) => `/e/${slug}/manage`;
/** The page's `isolate()`: a name from others, as it appears inside one of our sentences. */
const isolated = (s: string) => `⁨${s}⁩`;
const venueSection = (page: Page) => page.getByRole('region', { name: t('venueBooking.title') });

/** The venue's browser: nobody signed in, like someone opening our email at work. */
async function venueBrowser(browser: Browser, baseURL: string | undefined, js = true) {
  const ctx = await browser.newContext({ baseURL, javaScriptEnabled: js });
  return { ctx, page: await ctx.newPage() };
}

test.describe('venue requests', () => {
  // In order, on one worker: the co-host test turns the setting off for the whole
  // test API for a moment, and no other test may ask a venue meanwhile. No other
  // spec touches venues.
  test.describe.configure({ mode: 'default' });

  test('host previews and sends; the venue says yes; the host sees it and withdraws @phone', async ({
    page,
    me,
    browser,
    baseURL,
  }) => {
    const venue = await testVenue();
    const ev = await eventAt(me, venue.placeId);

    await page.goto(manage(ev.slug));
    const section = venueSection(page);
    // Before anything is asked the line names the event's place.
    await expect(section.getByText(`Ask ⁨${venue.place}⁩ to hold the space.`)).toBeVisible();
    await section.getByRole('button', { name: t('venueBooking.ask') }).click();

    // The preview for an empty note loads on its own; Send waits for a preview of the current note.
    const send = section.getByRole('button', { name: t('venueBooking.send') });
    await expect(section.getByText(/^Subject: /)).toBeVisible();
    await expect(send).toBeEnabled();
    await section
      .getByRole('textbox', { name: t('venueBooking.noteLabel') })
      .fill('About 10 of us, we only need two tables by the window.');
    await expect(section.getByText(t('venueBooking.previewStale'))).toBeVisible();
    await expect(send).toBeDisabled();
    await section.getByRole('button', { name: t('venueBooking.previewShow') }).click();
    await expect(section.getByText('we only need two tables by the window')).toBeVisible();
    await send.click();
    await expect(section.getByRole('status')).toHaveText(
      new RegExp(`${t('venueBooking.notSent')}|^Asked by email on`),
    );
    expect(await bookingStatus(ev.id)).toBe('requested');

    // A mail scanner opens both email buttons: nothing changes.
    const { token, url } = await venueLink(ev.id);
    const venuePage = await venueBrowser(browser, baseURL);
    const v = venuePage.page;
    await v.goto(`${url}?a=yes`);
    await v.goto(`${url}?a=no`);
    expect(await bookingStatus(ev.id)).toBe('requested');

    await v.goto(`${url}?a=yes`);
    await expect(
      v.getByRole('heading', { level: 1, name: t('venueAnswer.openTitle') }),
    ).toBeVisible();
    await expect(v.getByText(`For ⁨${venue.vendor}⁩`)).toBeVisible();
    await expect(v.getByText('Saturday board games')).toBeVisible();
    await expect(v.getByText('we only need two tables by the window')).toBeVisible();
    await v
      .getByRole('textbox', { name: t('venueAnswer.noteLabel') })
      .fill('Back room is yours. Ask for Dana at the bar.');
    await v.getByRole('button', { name: t('venueAnswer.yes') }).click();
    await expect(v.getByRole('status')).toHaveText(t('venueAnswer.answered'));
    await expect(v.getByRole('button', { name: t('venueAnswer.yes') })).toHaveCount(0);
    // A free event: a yes confirms at once (a paid one is held until go/no-go).
    expect(await bookingStatus(ev.id)).toBe('confirmed');
    expect(v.url()).toContain(token);

    await page.reload();
    await expect(section.getByRole('status')).toHaveText(/^The venue confirmed on /);
    await expect(section.getByText('Back room is yours. Ask for Dana at the bar.')).toBeVisible();

    await section.getByRole('button', { name: t('venueBooking.withdraw') }).click();
    await section.getByRole('button', { name: t('venueBooking.withdrawYes') }).click();
    await expect(section.getByRole('status')).toHaveText(t('venueBooking.hostWithdrew'));
    await expect(section.getByRole('status')).toBeFocused();

    // The venue's old link now says it is over, with nothing to press.
    await v.goto(url);
    // It says the request was called off, never by whom.
    await expect(v.getByRole('heading', { level: 1 })).toHaveText(t('venueAnswer.calledOff'));
    await expect(v.getByRole('button', { name: t('venueAnswer.yes') })).toHaveCount(0);
    await venuePage.ctx.close();
  });

  test('the venue says no with a reason and the host sees why', async ({
    page,
    me,
    browser,
    baseURL,
  }) => {
    const venue = await testVenue();
    const ev = await eventAt(me, venue.placeId);
    await askVenue(me, ev.id);
    const { url } = await venueLink(ev.id);

    const { ctx, page: v } = await venueBrowser(browser, baseURL);
    await v.goto(`${url}?a=no`);
    await v
      .getByRole('combobox', { name: t('venueAnswer.reasonLabel') })
      .selectOption({ label: t('venueAnswer.reason.fully_booked') });
    await v
      .getByRole('textbox', { name: t('venueAnswer.noteLabel') })
      .fill('Try us for a weeknight in January.');
    await v.getByRole('button', { name: t('venueAnswer.no') }).click();
    await expect(v.getByRole('status')).toHaveText(t('venueAnswer.answered'));
    // Its own no, not a line it would share with a flag.
    await expect(v.getByRole('heading', { level: 1 })).toHaveText(/^You said no on /);
    await ctx.close();

    await page.goto(manage(ev.slug));
    const section = venueSection(page);
    await expect(section.getByRole('status')).toHaveText(t('venueBooking.declined'));
    await expect(section.getByText(t('venueBooking.reason.fully_booked'))).toBeVisible();
    await expect(section.getByText('Try us for a weeknight in January.')).toBeVisible();
  });

  test('the answer page works with JavaScript off', async ({ browser, baseURL }) => {
    const host = await person('Priya');
    const venue = await testVenue();
    const ev = await eventAt(host, venue.placeId);
    await askVenue(host, ev.id);
    const { url } = await venueLink(ev.id);

    const { ctx, page: v } = await venueBrowser(browser, baseURL, false);
    await v.goto(url);
    await v.getByRole('button', { name: t('venueAnswer.yes') }).click();
    await expect(v.getByRole('status')).toHaveText(t('venueAnswer.answered'));
    await expect(v.getByRole('heading', { level: 1 })).toHaveText(/^You said yes on /);
    expect(await bookingStatus(ev.id)).toBe('confirmed');
    await ctx.close();
  });

  test('wrong, expired and used links offer nothing to press', async ({
    page,
    browser,
    baseURL,
  }) => {
    const host = await person('Owen');
    const venue = await testVenue();
    const ev = await eventAt(host, venue.placeId);
    await askVenue(host, ev.id);

    // Unknown and malformed tokens: one plain page, the same for both.
    const unknown = randomBytes(32).toString('base64url');
    for (const path of [`/venue/answer/${unknown}`, '/venue/answer/not-a-real-link']) {
      await page.goto(path);
      await expect(page.getByText(t('venueAnswer.notValid'))).toBeVisible();
      await expect(page.getByRole('button')).toHaveCount(0);
    }

    // Expired: the state line, no event details, no buttons.
    const expired = await venueLink(ev.id, { expiresInHours: -1 });
    await page.goto(expired.url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('venueAnswer.expired'));
    await expect(page.getByText('Saturday board games')).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('venueAnswer.yes') })).toHaveCount(0);

    // Used: after the answer, the link shows the answer and nothing to press.
    const used = await venueLink(ev.id);
    const { ctx, page: v } = await venueBrowser(browser, baseURL);
    await v.goto(used.url);
    await v.getByRole('button', { name: t('venueAnswer.yes') }).click();
    await expect(v.getByRole('status')).toHaveText(t('venueAnswer.answered'));
    await ctx.close();
    await page.goto(used.url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^You said yes on /);
    await expect(page.getByRole('button', { name: t('venueAnswer.yes') })).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('venueAnswer.no') })).toHaveCount(0);
  });

  test('a co-host sees the request but cannot ask; a stranger cannot manage', async ({
    page,
    me,
    pageFor,
  }) => {
    const venue = await testVenue();
    const ev = await eventAt(me, venue.placeId);
    await askVenue(me, ev.id);

    const cohost = await person('Sam');
    await makeCohost(ev.id, cohost);
    const c = await pageFor(cohost);
    await c.goto(manage(ev.slug));
    const section = venueSection(c);
    await expect(section.getByRole('status')).toBeVisible();
    await expect(section.getByText(t('venueBooking.onlyHost'))).toBeVisible();
    await expect(section.getByRole('button', { name: t('venueBooking.withdraw') })).toHaveCount(0);
    await expect(section.getByRole('button', { name: t('venueBooking.ask') })).toHaveCount(0);

    // With the setting off the API says venue_requests_off, not only_host_asks_venue,
    // to everyone. A page that told co-hosts apart by that reason showed them the
    // host's controls; only the viewer's own role may decide it.
    await venueRequests(false);
    try {
      await c.reload();
      const off = venueSection(c);
      await expect(off.getByText(t('venueBooking.onlyHost'))).toBeVisible();
      await expect(off.getByRole('button', { name: t('venueBooking.withdraw') })).toHaveCount(0);
      await expect(off.getByRole('button', { name: t('venueBooking.ask') })).toHaveCount(0);
    } finally {
      await venueRequests(true);
    }

    const stranger = await person('Lee');
    const s = await pageFor(stranger);
    await s.goto(manage(ev.slug));
    await expect(s).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await expect(s.getByRole('heading', { name: t('venueBooking.title') })).toHaveCount(0);
    await expect(s.getByText(t('venueBooking.eventConfirmed'))).toHaveCount(0);

    // The host's own page still offers to withdraw.
    await page.goto(manage(ev.slug));
    await expect(
      venueSection(page).getByRole('button', { name: t('venueBooking.withdraw') }),
    ).toBeVisible();
  });

  test('staff add a venue, then suspend it, which ends the open request', async ({
    page,
    browser,
    baseURL,
  }) => {
    const admin = await person('Morgan');
    await grantRole(admin, 'admin');
    await signIn(page, admin.email);

    const venue = await testVenue({ vendor: false });
    const name = `Bridgeland Community Hall ${venue.placeId.slice(0, 6)}`;
    await page.goto('/admin?tab=venues');
    const form = page.getByRole('form', { name: t('adminVenues.add') });
    await form.getByRole('textbox', { name: t('adminVenues.name') }).fill(name);
    const picker = form.getByRole('combobox', { name: t('adminVenues.addPlace') });
    await picker.click();
    await picker.pressSequentially(venue.place);
    await page.getByRole('option', { name: venue.place }).click();
    await form.getByRole('button', { name: t('adminVenues.addPlace') }).click();
    await expect(
      // Names from others sit in a first-strong isolate inside our sentences.
      form.getByRole('button', {
        name: t('adminVenues.removePlace', { name: isolated(venue.place) }),
      }),
    ).toBeVisible();
    // The picker starts empty again for the next place.
    await expect(picker).toHaveValue('');
    await form
      .getByRole('textbox', { name: t('adminVenues.contact') })
      .fill(`hall-${venue.placeId.slice(0, 6)}@example.com`);
    await form
      .getByRole('combobox', { name: t('adminVenues.checkMethod') })
      .selectOption('phone_callback');
    await form
      .getByRole('textbox', { name: t('adminVenues.checkNote') })
      .fill('Called the number on their website, spoke to the hall manager.');
    await form.getByRole('button', { name: t('adminVenues.create') }).click();
    await expect(form.getByRole('status')).toHaveText(t('adminVenues.created'));

    // A host asks the new venue.
    const host = await person('Jordan');
    const ev = await eventAt(host, venue.placeId);
    await askVenue(host, ev.id);

    await page.goto(`/admin?tab=venues&q=${encodeURIComponent(name)}`);
    const item = page.getByRole('listitem').filter({ hasText: name });
    await expect(
      item.getByText(new RegExp(`^${t('adminVenues.statusValue.active')} · hall-`)),
    ).toBeVisible();
    await item.getByText(t('adminVenues.edit', { name: isolated(name) })).click();
    await item.getByRole('combobox', { name: t('adminVenues.status') }).selectOption('suspended');
    await item.getByRole('checkbox', { name: t('adminVenues.suspendConfirm') }).check();
    await item.getByRole('button', { name: t('adminVenues.save') }).click();
    await expect(item.getByRole('status')).toHaveText(t('adminVenues.saved'));
    expect(await bookingStatus(ev.id)).toBe('cancelled');

    const h = await browser.newContext({ baseURL });
    const hp = await h.newPage();
    await signIn(hp, host.email);
    await hp.goto(manage(ev.slug));
    await expect(venueSection(hp).getByRole('status')).toHaveText(t('venueBooking.closed'));
    await h.close();
  });

  test('moderators do not get the Venues tab', async ({ page }) => {
    const mod = await person('Alex');
    await grantRole(mod, 'moderator');
    await signIn(page, mod.email);
    await page.goto('/admin?tab=venues');
    await expect(page.getByRole('link', { name: t('adminVenues.tab') })).toHaveCount(0);
    await expect(page.getByText(t('adminVenues.intro'))).toHaveCount(0);
  });
});
