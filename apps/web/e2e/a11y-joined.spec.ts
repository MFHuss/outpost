// The page after joining (screen 4.5) and "I'm in too" on Home: axe at 320px in light and dark,
// where each way of joining ends, and who the page opens for.
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { checkA11yLightDark, expect, t, test } from './support/fixtures';
import { expectJoined, tRe } from './support/pages';

const token = () => randomUUID().slice(0, 6);
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

/** No sideways scroll, also at twice the text size, as someone with a zoomed phone has it. */
async function expectFits(page: Page) {
  for (const size of ['', '200%']) {
    await page.evaluate((s) => (document.documentElement.style.fontSize = s), size);
    const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
    expect(scrollWidth, size).toBe(clientWidth);
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
}

const skiDay = async (over: A.EventOpts = {}) =>
  A.event(await A.host('Sam'), {
    title: `Ski day at Sunshine ${token()}`,
    priceCents: 3000,
    refundPolicy: 'half',
    startsInHours: 120,
    goNoGoHoursBefore: 60,
    minSpots: 2,
    maxSpots: 6,
    ...over,
  });

/** A free plan on this person's Home, from a community they follow. */
async function onHome(me: A.Person, over: A.EventOpts = {}) {
  const host = await A.person('Dana');
  const c = await A.community(host, `Bow River runners ${token()}`);
  await A.api(`/v1/communities/${c.slug}/membership`, {
    method: 'POST',
    token: me.token,
    body: { privateFollow: false },
  });
  const title = `After-work frisbee ${token()}`;
  const ev = await A.event(host, { title, startsInHours: 74, communityId: c.id, ...over });
  return { ...ev, title };
}

test.describe('after joining', () => {
  test('a free plan: in your week, then still there on a reload, and gone after leaving @phone', async ({
    page,
    me,
  }) => {
    const title = `Board games and tea at the community hall in Bridgeland ${token()}`;
    const ev = await A.event(await A.person('Dana'), { title, startsInHours: 50 });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('event.commit') }).click();
    await expectJoined(page, ev.slug);
    await expect(h1(page)).toHaveText(t('joined.title', { name: me.name }));
    await expect(page.getByText(t('joined.inWeek', { title }))).toBeVisible();
    await expect(page.getByRole('list', { name: t('weekStrip.label') })).toBeVisible();
    await expect(page.getByRole('link', { name: t('event.addToCalendar') })).toBeVisible();
    await expectFits(page);
    await checkA11yLightDark(page, 'joined-free-320');

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}/in$`));
    await expect(h1(page)).toHaveText(t('joined.title', { name: me.name }));

    await page.getByRole('button', { name: t('event.leave') }).click();
    await page.getByRole('button', { name: t('event.leaveYes') }).click();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
    // Going back can't bring "You're in" back.
    await page.goBack();
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^You're in, / })).toHaveCount(0);
  });

  test('opened by someone who is not going, or signed out, it is the event page', async ({
    page,
    me,
    browser,
  }) => {
    void me;
    const ev = await A.event(await A.person('Dana'), { title: `Trivia ${token()}` });
    await page.goto(`/e/${ev.slug}/in`);
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();

    const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const out = await visitor.newPage();
    await out.goto(`/e/${ev.slug}/in`);
    await expect(out).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await expect(out.getByRole('button', { name: t('event.signInToJoin') })).toBeVisible();
    await visitor.close();
  });

  test('a paid plan still short leads with the count, the link and what is on the card', async ({
    page,
    me,
  }) => {
    await A.addCard(me);
    // Decided in an hour or two: the hold goes on at once.
    const ev = await skiDay({ startsInHours: 62 });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: tRe('pay.commitPaid', 'amount') }).click();
    await expectJoined(page, ev.slug);
    await expect(h1(page)).toContainText(t('joined.oneMore', { count: 1 }));
    await expect(page.getByRole('link', { name: t('event.shareWhatsApp') })).toHaveAttribute(
      'href',
      // The plan's own address, not this page's.
      new RegExp(`${encodeURIComponent(`/e/${ev.slug}`)}(&|$)`),
    );
    await expect(page.getByText(t('pay.state_held', { amount: '$33.00' }))).toBeVisible();
    await expect(page.getByText(/ending 4242/)).toBeVisible();
    await expectFits(page);
    await checkA11yLightDark(page, 'joined-short-320');

    // Someone else joins: the number is the API's, read again.
    const eli = await A.person('Eli');
    await A.join(eli, ev.id, await A.addCard(eli));
    await page.reload();
    await expect(h1(page)).toHaveText(t('joined.title', { name: me.name }));
    await expect(page.getByText(t('joined.decisionEnough'))).toBeVisible();

    await page.getByRole('button', { name: t('event.leave') }).click();
    const sheet = page.getByRole('group', { name: t('pay.cancelTitle') });
    await expect(sheet.getByText(t('pay.cancelFree'))).toBeVisible();
    await checkA11yLightDark(page, 'joined-leave-sheet');
    await sheet.getByRole('button', { name: t('pay.cancelYes') }).click();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await expect(page.getByText(t('pay.state_released'))).toBeVisible();
  });

  test('a bank check to finish stays on the event page, and ends here once it is done', async ({
    page,
    me,
  }) => {
    await A.addCard(me, 'authentication_required');
    const ev = await skiDay({ startsInHours: 62 });
    await A.join(me, ev.id);
    // They closed the bank's page: "You're in" would hide what is left to do.
    await page.goto(`/e/${ev.slug}/in`);
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await page.getByRole('button', { name: t('pay.verifyTest') }).click();
    await expectJoined(page, ev.slug);
    await expect(page.getByText(t('pay.state_held', { amount: '$33.00' }))).toBeVisible();
  });

  test('a declined card never gets here', async ({ page, me }) => {
    await A.addCard(me, 'declined');
    const ev = await skiDay({ startsInHours: 62 });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: tRe('pay.commitPaid', 'amount') }).click();
    await expect(page.getByText(t('errors.api.card_declined'))).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
  });
});

test.describe("I'm in too, on Home", () => {
  test('a double tap joins once, and Home shows the plan as theirs @phone', async ({
    page,
    me,
  }) => {
    const plan = await onHome(me);
    await page.goto('/home');
    const button = page.getByRole('button', { name: `${t('planCard.inToo')}: ${plan.title}` });
    await button.dblclick();
    await expectJoined(page, plan.slug);
    await page.goBack();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('heading', { level: 3, name: plan.title })).toHaveCount(1);
    await expect(button).toHaveCount(0);
    await page.goto(`/e/${plan.slug}`);
    await expect(page.getByText(t('event.spots', { count: 1, max: 8 })).first()).toBeVisible();
  });

  test('from the columns, by keyboard', async ({ page, me }) => {
    const plan = await onHome(me);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/home');
    await page
      .getByRole('button', { name: `${t('planCard.inToo')}: ${plan.title}` })
      .press('Enter');
    await expectJoined(page, plan.slug);
  });

  test('when the last spot went, the plan says so, once', async ({ page, me }) => {
    const plan = await onHome(me, { minSpots: 1, maxSpots: 1 });
    await page.goto('/home');
    const button = page.getByRole('button', { name: `${t('planCard.inToo')}: ${plan.title}` });
    await expect(button).toBeVisible();
    await A.join(await A.person('Eli'), plan.id);
    await button.click();
    const why = page.getByText(t('errors.api.event_full'));
    await expect(why).toBeFocused();
    await expect(why).toBeInViewport();
    await expect(page).toHaveURL(new RegExp(`/e/${plan.slug}#join$`));
    await checkA11yLightDark(page, 'home-join-refused');
    await page.reload();
    await expect(page.getByRole('button', { name: t('event.fullFree') })).toBeVisible();
    await expect(why).toHaveCount(0);
  });
});
