// Home, "Your week" (ADR 0062): the list, the columns and day one, with axe in light and dark.
import type { Page } from '@playwright/test';
import { weekDays } from '@outpost/validation';
import * as A from './support/api';
import { checkA11yLightDark, expect, t, test } from './support/fixtures';

const sideways = (page: Page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });

const inAWord = () => Date.now().toString(36);

/** A community the person follows, with a free plan they are in and a paid one that is short. */
async function week(me: A.Person) {
  const host = await A.host('Dana');
  const c = await A.community(host, `Bow River runners ${inAWord()}`);
  await A.api(`/v1/communities/${c.slug}/membership`, {
    method: 'POST',
    token: me.token,
    body: { privateFollow: false },
  });
  const mine = await A.event(host, {
    title: 'Board games and tea at the community hall in Bridgeland',
    startsInHours: 50,
    communityId: c.id,
  });
  await A.join(me, mine.id);
  const paid = await A.event(host, {
    title: 'Ski day at Sunshine',
    startsInHours: 120,
    communityId: c.id,
    priceCents: 3000,
    goNoGoHoursBefore: 48,
    minSpots: 4,
  });
  const free = await A.event(host, {
    title: 'After-work frisbee',
    startsInHours: 74,
    communityId: c.id,
  });
  return { mine, paid, free };
}

test('the week as a list, on a small phone and by keyboard', async ({ page, me }) => {
  await week(me);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/home');
  await expect(page.getByRole('heading', { level: 1, name: t('week.title') })).toBeVisible();
  // One of each: the columns are in the page for wide windows, and not shown or read out.
  await expect(page.getByRole('heading', { level: 3, name: 'After-work frisbee' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /Go or no-go for Ski day at Sunshine/ })).toHaveCount(
    1,
  );
  await expect(page.getByText(t('week.endCount', { count: 2 }))).toBeVisible();
  expect(await sideways(page)).toBe(0);
  await checkA11yLightDark(page, 'home-week');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  expect(await sideways(page), 'at twice the text size').toBe(0);
  // Go/no-go: the words have the whole line, not one letter's width beside the clock.
  await page.setViewportSize({ width: 320, height: 700 });
  const share = await page
    .getByRole('link', { name: /Go or no-go for Ski day at Sunshine/ })
    .evaluate((el) => el.lastElementChild!.clientWidth / el.clientWidth);
  expect(share).toBeGreaterThan(0.95);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));

  // The strip leads to its day, and the next Tab goes on from there.
  const last = weekDays(new Date()).at(-1)!;
  await page
    .getByRole('list', { name: t('weekStrip.label') })
    .getByRole('link')
    .last()
    .press('Enter');
  await expect(page.locator(`#day-${last}`)).toBeInViewport();
});

test('the week as seven columns, and as a list again at twice the text size', async ({
  page,
  me,
}) => {
  const { paid } = await week(me);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/home');
  const strip = page.getByRole('list', { name: t('weekStrip.label') });
  await expect(page.getByRole('heading', { level: 3, name: 'After-work frisbee' })).toHaveCount(1);
  await expect(strip).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(7);
  expect(await sideways(page)).toBe(0);
  await checkA11yLightDark(page, 'home-columns');

  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await expect(strip).toBeVisible();
  expect(await sideways(page)).toBe(0);
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));

  await page.getByRole('link', { name: `${t('planCard.seePlan')}: Ski day at Sunshine` }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${paid.slug}$`));
});

test('day one: first steps, then following a community starts the week @phone', async ({
  page,
  me,
}) => {
  void me;
  const host = await A.person('Dana');
  await A.community(host, `Aspen readers ${inAWord()}`);
  await page.goto('/home');
  const communities = page.getByRole('region', { name: /regular thing/ });
  await expect(communities).toBeVisible();
  await expect(page.getByText(t('week.dayOne'))).toBeVisible();
  await expect(page.getByText(t('weekStrip.keyPeople'))).toHaveCount(0);
  await checkA11yLightDark(page, 'home-day-one');

  const follow = communities.getByRole('button').first();
  const name = (await follow.getAttribute('aria-label'))!.replace(/^Follow /, '');
  await follow.click();
  const notice = page.getByText(t('week.nowFollowing', { name }));
  await expect(notice).toBeFocused();
  await expect(page.getByText(t('week.dayOne'))).toHaveCount(0);
  await expect(communities).toHaveCount(0);
});
