import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';

/** On a phone the search field is on the page. On a wide window a member has it in the header. */
const inHeader = (page: Page) => page.viewportSize()!.width >= 1024;

// Explore is shared by every parallel test, so each test searches for its own
// unique word and only checks that its own events are there or not.
test.describe('explore', () => {
  test('search finds an event by a word in its title @phone', async ({ page, me }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const host = await A.person('Dana');
    await A.event(host, { title: `Pottery wheel night ${word}`, tag: 'pottery' });

    await page.goto('/explore');
    // One field, wherever it is.
    await expect(page.getByRole('searchbox')).toHaveCount(1);
    if (inHeader(page)) {
      await page.getByRole('searchbox', { name: t('shell.searchPlaceholder') }).fill(word);
      await page.keyboard.press('Enter');
    } else {
      await page.getByRole('searchbox', { name: 'Search events' }).fill(word);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
    }
    await expect(page.getByRole('link', { name: `Pottery wheel night ${word}` })).toBeVisible();
  });

  test('the interest and date filters narrow the list', async ({ page, me }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const host = await A.person('Dana');
    await A.event(host, { title: `Trivia ${word} soon`, tag: 'trivia', startsInHours: 30 });
    await A.event(host, { title: `Hike ${word} later`, tag: 'hiking', startsInHours: 24 * 20 });

    await page.goto(`/explore?q=${word}`);
    await expect(page.getByRole('link', { name: `Trivia ${word} soon` })).toBeVisible();
    await expect(page.getByRole('link', { name: `Hike ${word} later` })).toBeVisible();

    await page.getByRole('link', { name: 'Outdoors', exact: true }).click();
    await expect(page).toHaveURL(/tag=outdoors/);
    await expect(page.getByRole('link', { name: `Hike ${word} later` })).toBeVisible();
    await expect(page.getByRole('link', { name: `Trivia ${word} soon` })).toHaveCount(0);

    await page.goto(`/explore?q=${word}&when=week`);
    await expect(page.getByRole('link', { name: `Trivia ${word} soon` })).toBeVisible();
    await expect(page.getByRole('link', { name: `Hike ${word} later` })).toHaveCount(0);
  });

  test('a search stays inside the filters, and clearing them empties it @phone', async ({
    page,
    me,
  }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const host = await A.person('Dana');
    await A.event(host, { title: `Trivia ${word} night`, tag: 'trivia' });
    await A.event(host, { title: `Hike ${word} up Nose Hill`, tag: 'hiking' });

    await page.goto('/explore?tag=outdoors&when=week');
    const field = page.getByRole('searchbox', {
      name: inHeader(page) ? t('exploreList.searchWithin') : t('explore.searchLabel'),
    });
    await field.fill(word);
    await field.press('Enter');
    await expect(page).toHaveURL(/tag=outdoors&when=week&q=/);
    await expect(page.getByRole('link', { name: `Hike ${word} up Nose Hill` })).toBeVisible();
    await expect(page.getByRole('link', { name: `Trivia ${word} night` })).toHaveCount(0);
    await expect(field).toHaveValue(word);

    await page.getByRole('link', { name: t('explore.clear') }).click();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.getByRole('searchbox')).toHaveCount(1);
    await expect(page.getByRole('searchbox')).toHaveValue('');
  });

  test('a visitor searches and filters without JavaScript', async ({ browser, baseURL }) => {
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const host = await A.person('Dana');
    await A.event(host, { title: `Hike ${word} up Nose Hill`, tag: 'hiking' });

    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/explore');
    await page.getByRole('searchbox', { name: t('explore.searchLabel') }).fill(word);
    await page.getByRole('button', { name: t('explore.search'), exact: true }).click();
    await expect(page.getByRole('link', { name: `Hike ${word} up Nose Hill` })).toBeVisible();
    await page.getByRole('link', { name: 'Food and drink', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`q=${word}&tag=`));
    await expect(page.getByText(t('explore.empty'))).toBeVisible();
    await context.close();
  });

  test('a tag on a row opens the plan, like the rest of the row @phone', async ({ page, me }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const ev = await A.event(await A.person('Dana'), {
      title: `Doubles at Shouldice ${word}`,
      tags: ['pickleball', 'come-solo'],
    });
    await page.goto(`/explore?q=${word}`);
    // force: the plan's link lies over the tag, which is the point.
    await page.getByText('Come solo, lots do').click({ force: true });
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
  });

  test('an invite-link event never shows in Explore', async ({ page, me }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const host = await A.person('Dana');
    await A.event(host, { title: `Private ${word} party`, visibility: 'invite_link' });
    await A.event(host, { title: `Public ${word} jam`, tag: 'music' });

    await page.goto(`/explore?q=${word}`);
    await expect(page.getByRole('link', { name: `Public ${word} jam` })).toBeVisible();
    await expect(page.getByRole('link', { name: `Private ${word} party` })).toHaveCount(0);
  });
});
