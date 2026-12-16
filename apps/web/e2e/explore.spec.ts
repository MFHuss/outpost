import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, test } from './support/fixtures';

// Explore is shared by every parallel test, so each test searches for its own
// unique word and only checks that its own events are there or not.
test.describe('explore', () => {
  test('search finds an event by a word in its title @phone', async ({ page, me }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const host = await A.person('Dana');
    await A.event(host, { title: `Pottery wheel night ${word}`, tag: 'pottery' });

    await page.goto('/explore');
    await page.getByRole('searchbox', { name: 'Search events' }).fill(word);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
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
