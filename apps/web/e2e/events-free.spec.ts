import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';
import { fillDate, pickPlace } from './support/pages';

const token = () => randomUUID().slice(0, 6);

test.describe('free events', () => {
  test('a host creates and publishes a free event @phone', async ({ page, me }) => {
    void me;
    const title = `Bowness Park skate ${token()}`;
    await page.goto('/create');
    await page.getByRole('textbox', { name: t('create.titleLabel') }).fill(title);
    await page.getByRole('gridcell', { name: 'Skating', exact: true }).click();
    await fillDate(page, new Date(Date.now() + 5 * 86400e3));
    await pickPlace(page);
    await page.getByRole('button', { name: t('create.publish') }).click();

    // Publishing lands on the manage page.
    await expect(page).toHaveURL(/\/e\/[^/]+\/manage/);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });

  test('the place search says when it failed, and a failed pick can be made again', async ({
    page,
    me,
  }) => {
    void me;
    const down: Record<string, boolean> = { GET: true, POST: true };
    await page.route('**/api/venues/search**', (route) =>
      down[route.request().method()]
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '[]' })
        : route.continue(),
    );
    await page.goto('/create');
    const place = page.getByRole('combobox', { name: t('create.venueLabel') });
    const alert = page.getByRole('main').getByRole('alert');
    await place.click();
    await place.pressSequentially('Shouldic');
    await expect(alert).toHaveText(t('create.venueSearchFailed'));
    await expect(page.getByText(t('create.venueEmpty'))).toHaveCount(0);

    down.GET = false;
    await place.press('e');
    const option = page.getByRole('option', { name: /Shouldice/ }).first();
    await option.click();
    await expect(alert).toHaveText(t('create.venuePickFailed'));

    down.POST = false;
    await place.fill('');
    await pickPlace(page);
    await expect(alert).toHaveCount(0);
  });

  test('someone joins and leaves an open event @phone', async ({ page, me }) => {
    void me;
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: `Sunday run club ${token()}` });
    await page.goto(`/e/${ev.slug}`);

    await page.getByRole('button', { name: t('event.commit') }).click();
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();
    await expect(
      page.getByRole('meter', { name: t('event.spots', { count: 1, max: 8 }) }),
    ).toBeVisible();

    await page.getByRole('button', { name: t('event.leave') }).click();
    await page.getByRole('button', { name: t('event.leaveYes') }).click();
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
    await expect(
      page.getByRole('meter', { name: t('event.spots', { count: 0, max: 8 }) }),
    ).toBeVisible();
  });

  test('a full free event says so and offers no spot', async ({ page, me }) => {
    void me;
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Trivia at Bridgeland ${token()}`,
      minSpots: 1,
      maxSpots: 1,
    });
    await A.join(await A.person('Eli'), ev.id);

    await page.goto(`/e/${ev.slug}`);
    await expect(
      page.getByRole('meter', { name: t('event.spots', { count: 1, max: 1 }) }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: t('event.commit') })).toHaveCount(0);
    // Free events have no waitlist (B122): the disabled button says Full, not "join the waitlist".
    await expect(page.getByRole('button', { name: t('event.fullFree') })).toBeDisabled();
    await expect(page.getByRole('button', { name: t('event.full') })).toHaveCount(0);
  });
});
