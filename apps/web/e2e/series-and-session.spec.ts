// A repeating event's "change upcoming dates" form, and a form posted after the
// session ended (#94): it keeps what was typed and says why it didn't go.
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, eventually, expect, signIn, t, test } from './support/fixtures';

const token = () => randomUUID().slice(0, 6);

test.describe('series', () => {
  test('a host changes every upcoming date of a weekly event at once', async ({ page }) => {
    const host = await A.person('Dana');
    const word = token();
    const ev = await A.event(host, {
      title: `Tuesday run club ${word}`,
      tag: 'running',
      repeat: 'weekly',
    });
    const { seriesId } = await A.eventView(host, ev.slug);
    expect(seriesId).toBeTruthy();
    // Later dates are added by the worker after publish.
    await A.drain();
    await expect
      .poll(async () => (await A.series(host, seriesId!)).upcoming.length, { timeout: 20_000 })
      .toBeGreaterThan(1);

    await signIn(page, host.email);
    await page.goto(`/e/${ev.slug}/manage`);
    await expect(page.getByText(t('manage.seriesEdit'), { exact: true })).toBeVisible();
    const newTitle = `Tuesday hill repeats ${word}`;
    await page.getByRole('textbox', { name: t('create.titleLabel'), exact: true }).fill(newTitle);
    await page.getByRole('button', { name: t('manage.seriesSave') }).click();
    await expect(page.getByText(t('manage.seriesSaved'))).toBeVisible();
    await checkA11yLightDark(page, 'manage-series');

    // A later date has the new title too.
    await A.drain();
    const later = (await A.series(host, seriesId!)).upcoming.find((e) => e.id !== ev.id)!;
    await page.goto(`/e/${later.slug}`);
    await eventually(page, async () => {
      await expect(page.getByRole('heading', { level: 1, name: newTitle })).toBeVisible();
    });
  });
});

test.describe('session', () => {
  test('a form posted after the session ended keeps its text and says it did not go', async ({
    page,
    context,
  }) => {
    // A signed-in page (manage), where the proxy used to answer the post with a redirect.
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Nose Hill walk ${token()}`,
      tag: 'running',
      repeat: 'weekly',
    });
    await signIn(page, host.email);
    await page.goto(`/e/${ev.slug}/manage`);
    const text = 'Meet at the 14 Street parking lot at 9. Bring water, it gets windy up top.';
    const box = page.getByRole('textbox', { name: t('create.descriptionLabel'), exact: true });
    await box.fill(text);

    // The session ends while the page is open (signed out in another tab, or it expired).
    await context.clearCookies();
    await page.getByRole('button', { name: t('manage.seriesSave') }).click();

    // No redirect and no crash: the same page, the text still there, and a message.
    await expect(page.getByText(t('errors.api.unauthenticated'))).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}/manage$`));
    await expect(box).toHaveValue(text);
    await checkA11yLightDark(page, 'session-ended-form');
  });
});
