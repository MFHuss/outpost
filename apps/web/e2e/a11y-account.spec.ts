// The screens around the plans (ADR 0062): notifications, profiles, settings, help, the staff
// console and pages that aren't there. axe in light and dark, and nothing scrolls the page
// sideways at 320 px, also at twice the text size and with a 40-character name.
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { checkA11yLightDark, expect, signIn, t, test } from './support/fixtures';
import { grantRole } from './support/venues';

/** One word, the longest name the profile takes. */
const LONG_NAME = 'Wolfeschlegelsteinhausenbergerdorffmanns';

const sideways = (page: Page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });

async function check(page: Page, url: string) {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  expect(await sideways(page), url).toBe(0);
  await checkA11yLightDark(page, url);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  expect(await sideways(page), `${url} at twice the text size`).toBe(0);
}

/** A person whose name is one word of 40 characters. */
async function longName() {
  const p = await A.person('Wolfe');
  const body = { displayName: LONG_NAME, username: p.username };
  await A.api('/v1/me/profile', { method: 'PUT', token: p.token, body });
  return { ...p, name: LONG_NAME };
}

test('notifications, your profile and settings, with a 40-character name', async ({ page }) => {
  const p = await longName();
  await signIn(page, p.email);
  await check(page, '/you');
  await expect(page.getByRole('heading', { level: 1, name: LONG_NAME })).toBeVisible();
  for (const url of [
    '/notifications',
    '/you/edit',
    '/you/open-to-plans',
    '/you/photos',
    '/you/settings',
    '/you/settings/private-interests',
    '/you/settings/payment-methods',
    '/you/settings/payouts',
  ])
    await check(page, url);
});

test('someone else with a 40-character name, in notifications and on their profile', async ({
  page,
  me,
}) => {
  const p = await longName();
  const ev = await A.event(me, { title: 'Potluck on the ridge', visibility: 'approval' });
  await A.join(p, ev.id);
  await A.drain();
  await check(page, `/u/${p.username}`);
  await page.goto('/notifications');
  await expect(page.getByText(new RegExp(LONG_NAME)).first()).toBeVisible();
  await check(page, '/notifications');
});

test('signed out: welcome, help, legal and a page that is not there', async ({ page }) => {
  for (const url of [
    '/',
    '/auth/local',
    '/help',
    '/help/guidelines',
    '/help/terms',
    '/help/privacy',
    '/help/delete-account',
    '/nowhere',
  ])
    await check(page, url);
  await expect(page.getByRole('heading', { name: t('notFoundPage.title') })).toBeVisible();
});

test('the staff console, which looks like a missing page to anyone else', async ({
  page,
  me,
  pageFor,
}) => {
  void me;
  await check(page, '/admin');
  await expect(page.getByRole('heading', { name: t('notFoundPage.title') })).toBeVisible();
  await expect(page).not.toHaveTitle(new RegExp(t('admin.title')));
  await expect(page.getByRole('main')).toHaveCount(1);

  const admin = await A.person('Morgan Reyes');
  await grantRole(admin, 'admin');
  const staff = await pageFor(admin);
  for (const tab of ['', '?tab=actioned', '?tab=people', '?tab=tags', '?tab=venues'])
    await check(staff, `/admin${tab}`);
});
