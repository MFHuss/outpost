import type { Page } from '@playwright/test';
import { api, uniqueEmail, type Person } from './support/api';
import { checkA11yLightDark, expect, signIn, t, test } from './support/fixtures';
import { fillDate, yearsAgo } from './support/pages';
import { publish, TERMS_2 } from './support/policies';

// Accepting the terms and privacy notice (ADR 0052). What is published is shared by the whole
// stack, so these run one at a time, after every other spec (playwright.config.ts).
test.describe.configure({ mode: 'serial' });
test.afterEach(() => publish('nothing'));

const title = (page: Page, which: 'firstTitle' | 'updatedTitle' = 'firstTitle') =>
  page.getByRole('heading', { level: 1, name: t(`policies.${which}`) });
const agree = (page: Page) => page.getByRole('button', { name: t('policies.agree') });
const notNow = (page: Page) => page.getByRole('button', { name: t('policies.notNow') });

const accepted = async (p: Person) =>
  (
    await api<{ history: { document: string; version: string }[] }>('/v1/me/policies', {
      token: p.token,
    })
  ).history
    .map((h) => h.version)
    .sort();

test('nobody is asked while nothing is published', async ({ page, me }) => {
  await page.goto('/home');
  await expect(
    page.getByRole('heading', { level: 1, name: t('home.greeting', { name: 'Maya' }) }),
  ).toBeVisible();
  await expect(agree(page)).toHaveCount(0);
  await page.goto('/you/settings');
  await expect(page.getByRole('heading', { name: t('legal.label') })).toBeVisible();
  await expect(page.getByText(t('policies.waitingTitle'))).toHaveCount(0);
  expect(await accepted(me)).toEqual([]);
});

test('a member reads the text, agrees once, and is where they were going', async ({ page, me }) => {
  await publish('first');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/explore?q=pickleball');
  await expect(title(page)).toBeFocused();
  await checkA11yLightDark(page, 'policy-question');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  const opened = page.waitForEvent('popup');
  await page.getByRole('link', { name: /test-terms-1/ }).click();
  const text = await opened;
  await expect(text.getByText('Made-up test text one.')).toBeVisible();
  await text.close();
  expect(await accepted(me)).toEqual([]);

  await agree(page).dblclick();
  await expect(title(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/explore\?q=pickleball$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  expect(await accepted(me)).toEqual(['test-privacy-1', 'test-terms-1']);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(agree(page)).toHaveCount(0);
});

test('"Not now" lasts until a newer version or the next sign-in', async ({ page, me }) => {
  await publish('first');
  await page.goto('/home');
  await notNow(page).click();
  await expect(
    page.getByRole('heading', { level: 1, name: t('home.greeting', { name: 'Maya' }) }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: t('home.greeting', { name: 'Maya' }) }),
  ).toBeVisible();
  expect(await accepted(me)).toEqual([]);

  await publish('newer terms');
  await page.reload();
  await expect(title(page)).toBeVisible();
  await notNow(page).click();
  await expect(title(page)).toHaveCount(0);

  await signIn(page, me.email);
  await expect(title(page)).toBeVisible();
});

test('Settings and signing out work without agreeing, and Settings can answer too', async ({
  page,
  me,
}) => {
  await publish('first');
  await page.goto('/home');
  await page.getByRole('link', { name: t('policies.settingsLink') }).click();
  await expect(page.getByRole('heading', { level: 1, name: t('you.settings') })).toBeVisible();
  await expect(page.getByText(t('policies.waitingTitle'))).toBeVisible();

  await page.goto('/home');
  await page
    .getByRole('main')
    .getByRole('button', { name: t('home.signOut') })
    .click();
  await expect(page).toHaveURL(/\/$/);
  expect(await accepted(me)).toEqual([]);

  await signIn(page, me.email);
  await expect(title(page)).toBeVisible();
  await page.goto('/you/settings');
  await agree(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: t('policies.recordTitle') })).toBeFocused();
  expect(await accepted(me)).toHaveLength(2);
});

test('a version published while someone reads is shown before it is accepted', async ({
  page,
  me,
}) => {
  await publish('first');
  await page.goto('/home');
  await expect(title(page)).toBeVisible();
  await publish('newer terms');
  await agree(page).click();
  await expect(page.getByRole('alert').first()).toHaveText(t('errors.api.policy_changed'));
  await expect(page.getByRole('link', { name: /test-terms-2/ })).toBeVisible();
  expect(await accepted(me)).toEqual([]);
  await agree(page).click();
  await expect(title(page)).toHaveCount(0);
  expect(await accepted(me)).toEqual(['test-privacy-1', 'test-terms-2']);
});

test('someone who agreed before sees what changed, on two devices at once', async ({
  page,
  me,
  pageFor,
}) => {
  await publish('first');
  const accept = [
    { document: 'terms', version: 'test-terms-1' },
    { document: 'privacy_notice', version: 'test-privacy-1' },
  ];
  await api('/v1/me/policies', { method: 'POST', token: me.token, body: { accept } });
  await publish('newer terms');
  await page.goto('/home');
  await expect(title(page, 'updatedTitle')).toBeVisible();
  await expect(
    page.getByText(t('policies.whatChanged', { summary: TERMS_2.summary })),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /test-privacy-1/ })).toHaveCount(0);

  const other = await pageFor(me);
  await other.goto('/home');
  await agree(other).click();
  await expect(title(other, 'updatedTitle')).toHaveCount(0);
  await agree(page).click();
  await expect(title(page, 'updatedTitle')).toHaveCount(0);
  expect(await accepted(me)).toEqual(['test-privacy-1', 'test-terms-1', 'test-terms-2']);
});

test('signing up needs the box, which starts empty', async ({ page }) => {
  await publish('first');
  const email = uniqueEmail('policies');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/onboarding\/age/);
  const box = page.getByRole('checkbox', { name: t('policies.statementBoth') });
  await expect(box).not.toBeChecked();
  await checkA11yLightDark(page, 'onboarding-age-policies');

  await fillDate(page, yearsAgo(30));
  await page.getByRole('button', { name: t('onboarding.age.submit') }).click();
  await expect(page.getByText(t('policies.required'))).toBeVisible();

  await page.getByText(t('policies.statementBoth')).click();
  await expect(box).toBeChecked();
  await fillDate(page, yearsAgo(30));
  await page.getByRole('button', { name: t('onboarding.age.submit') }).click();
  await expect(page.getByRole('heading', { name: t('onboarding.profile.title') })).toBeVisible();
});

test('visitors are never asked, and can read each published version', async ({ page }) => {
  await publish('first');
  await page.goto('/explore');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(agree(page)).toHaveCount(0);

  await page.goto('/help/terms/test-terms-1');
  await expect(page.getByText('Made-up test text one.')).toBeVisible();
  expect((await page.goto('/help/terms/no-such-version'))!.status()).toBe(404);
});
