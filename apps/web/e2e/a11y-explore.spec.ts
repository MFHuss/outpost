// Explore, Plans and the three places under People (ADR 0062): axe in light and dark at 320 px,
// and nothing scrolls the page sideways, also at twice the text size.
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { checkA11yLightDark, expect, t, test } from './support/fixtures';

const sideways = (page: Page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });

/** At 320 px, then at twice the text size on a 390 px phone. */
async function check(page: Page, url: string, label: string) {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await sideways(page), url).toBe(0);
  await checkA11yLightDark(page, label);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  expect(await sideways(page), `${url} at twice the text size`).toBe(0);
}

test('Explore and Plans', async ({ page, me }) => {
  const host = await A.host('Dana');
  const word = `Zq${Date.now().toString(36)}`;
  const ev = await A.event(host, {
    title: `Thursday knitting at the community hall ${word}`,
    tag: 'pottery',
  });
  await A.join(me, ev.id);
  await check(page, '/explore', 'explore-list');
  await check(page, `/explore?q=${word}&when=week`, 'explore-filtered');
  await check(page, `/explore?q=${word}&view=map`, 'explore-by-area');
  await check(page, '/plans', 'plans-going');
  await check(page, '/plans?tab=hosting', 'plans-empty');
});

test('Friends, crews and communities are one tap apart @phone', async ({ page, me }) => {
  void me;
  await A.community(await A.person('Dana'), `Aspen readers ${Date.now().toString(36)}`);
  await page.goto('/you/people');
  const places = page.getByRole('main').getByRole('navigation', { name: t('shell.people') });
  for (const [name, url] of [
    [t('peopleHub.crews'), /\/you\/crews$/],
    [t('peopleHub.communities'), /\/c$/],
    [t('peopleHub.friends'), /\/you\/people$/],
  ] as const) {
    const place = places.getByRole('link', { name, exact: true });
    await place.click();
    await expect(page).toHaveURL(url);
    await expect(place).toHaveAttribute('aria-current', 'page');
  }
  for (const url of ['/you/people', '/you/crews', '/c']) await check(page, url, `people${url}`);
});

test('a visitor sees communities without the links to an account', async ({ page }) => {
  await page.goto('/c');
  await expect(page.getByRole('heading', { level: 1, name: t('community.explore') })).toBeVisible();
  await expect(page.getByRole('link', { name: t('peopleHub.crews'), exact: true })).toHaveCount(0);
});
