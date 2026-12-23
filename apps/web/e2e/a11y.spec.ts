// axe on each main page: serious and critical violations fail, except the ones
// listed with a reason in support/axe-allowlist.ts.
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { checkA11y, test } from './support/fixtures';

async function visit(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
}

test.describe('accessibility @phone', () => {
  test('signed-out pages', async ({ page }) => {
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: 'Sunday run club Bowness', tag: 'running' });
    for (const [label, url] of [
      ['landing', '/'],
      ['sign-in', '/auth/local'],
      ['event-signed-out', `/e/${ev.slug}`],
      ['help', '/help'],
      ['deleting an account', '/help/delete-account'],
    ] as const) {
      await visit(page, url);
      await checkA11y(page, label);
    }
  });

  test('signed-in pages', async ({ page, me, pageFor }) => {
    void me;
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: 'Thursday pickup pickleball' });
    const c = await A.community(host, `Bow River runners ${Date.now().toString(36)}`);
    for (const [label, url] of [
      ['home', '/home'],
      ['explore', '/explore'],
      ['create', '/create'],
      ['event', `/e/${ev.slug}`],
      ['plans', '/plans'],
      ['communities', '/c'],
      ['community', `/c/${c.slug}`],
      ['you', '/you'],
      ['profile', `/u/${host.username}`],
      ['settings', '/you/settings'],
      ['payment-methods', '/you/settings/payment-methods'],
      ['notifications', '/notifications'],
    ] as const) {
      await visit(page, url);
      await checkA11y(page, label);
    }
    const hostPage = await pageFor(host);
    await visit(hostPage, `/e/${ev.slug}/manage`);
    await checkA11y(hostPage, 'manage');
  });
});
