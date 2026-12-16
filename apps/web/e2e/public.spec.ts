import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';

test.describe('signed out', () => {
  test('an event page works signed out and sign-in leads back to it @phone', async ({ page }) => {
    const host = await A.person('Dana');
    const title = `Sunday run club ${randomUUID().slice(0, 6)}`;
    const ev = await A.event(host, { title, tag: 'running' });

    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(page.getByRole('button', { name: t('event.commit') })).toHaveCount(0);

    const share = page.getByRole('link', { name: 'Send on WhatsApp' });
    await expect(share).toHaveAttribute('href', new RegExp(encodeURIComponent(`/e/${ev.slug}`)));

    const guest = await A.person('Sam');
    await page.getByRole('link', { name: t('event.signInToJoin') }).click();
    await page.getByRole('textbox', { name: t('signIn.emailLabel') }).fill(guest.email);
    await page.getByRole('button', { name: t('signIn.continue') }).click();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}`));
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
  });

  test('copy link puts the event URL on the clipboard', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'clipboard permission is Chromium-only here');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: 'Karaoke on 17th Ave', tag: 'karaoke' });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: 'Copy link' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`/e/${ev.slug}`);
  });

  test('the landing page is public', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Get started' })).toBeVisible();
  });
});
