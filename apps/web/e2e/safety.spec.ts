import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';

test.describe('blocks and reports', () => {
  test('blocking someone hides their events and lists them in settings', async ({ page, me }) => {
    void me;
    const word = `Zq${randomUUID().slice(0, 6)}`;
    const dana = await A.person('Dana');
    const ev = await A.event(dana, { title: `Brunch ${word}`, tag: 'brunch' });

    await page.goto(`/u/${dana.username}`);
    await page.getByRole('button', { name: t('people.block'), exact: true }).click();
    // A confirm step, if there is one.
    const confirm = page.getByRole('button', { name: t('people.block'), exact: true });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect(page.getByText(t('people.blocked', { name: 'Dana' }))).toBeVisible();

    await page.goto(`/explore?q=${word}`);
    await expect(page.getByRole('link', { name: `Brunch ${word}` })).toHaveCount(0);
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: `Brunch ${word}` })).toHaveCount(0);

    await page.goto('/you/settings');
    await expect(page.getByText('Dana').first()).toBeVisible();
    await page.getByRole('button', { name: t('people.unblock') }).click();
    await expect(page.getByText(t('people.noBlocked'))).toBeVisible();
  });

  test('reporting an event sends a private report', async ({ page, me }) => {
    void me;
    const dana = await A.person('Dana');
    const ev = await A.event(dana, { title: 'Too good to be true giveaway' });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: 'Report this event' }).click();
    await page.getByText(t('report.spam'), { exact: true }).click();
    await page.getByRole('button', { name: t('report.send') }).click();
    await expect(page.getByText(t('report.sent'))).toBeVisible();
  });

  test('reporting a person sends a private report', async ({ page, me }) => {
    void me;
    const dana = await A.person('Dana');
    await page.goto(`/u/${dana.username}`);
    await page.getByRole('button', { name: t('people.report', { name: 'Dana' }) }).click();
    await page.getByText(t('report.harassment'), { exact: true }).click();
    await page.getByRole('button', { name: t('report.send') }).click();
    await expect(page.getByText(t('report.sent'))).toBeVisible();
  });
});
