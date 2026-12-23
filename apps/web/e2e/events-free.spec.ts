import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, expect, t, test } from './support/fixtures';
import { expectJoined, pickPlace } from './support/pages';

const token = () => randomUUID().slice(0, 6);

test.describe('free events', () => {
  test('a host creates and publishes a free event @phone', async ({ page, me }) => {
    const title = `Bowness Park skate ${token()}`;
    await page.goto('/create');
    await page.getByRole('textbox', { name: t('create.titleLabel') }).fill(title);
    await page.getByRole('gridcell', { name: 'Skating', exact: true }).click();
    // Five days from now is always in the week at the top of the form.
    const week = page.getByRole('list', { name: t('weekStrip.label') });
    const day = week.getByRole('button').nth(5);
    await day.click();
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await pickPlace(page);
    const texts = {
      hostNote: 'Rentals are cheap. Nobody races.',
      arrivalNote: 'Look for the orange toque by the skate shack.',
      dayPlan: '6:30 p.m. Skates on.\n8:00 p.m. Hot chocolate.',
    };
    const field = (key: 'note' | 'arrival' | 'dayPlan') =>
      page.getByRole('textbox', { name: t(`createPlan.${key}`) });
    await field('note').fill(texts.hostNote);
    await field('arrival').fill(texts.arrivalNote);
    await field('dayPlan').fill(texts.dayPlan);
    await checkA11yLightDark(page, 'create-filled');
    await page.getByRole('button', { name: t('create.publish') }).click();

    // Publishing lands on the manage page.
    await expect(page).toHaveURL(/\/e\/[^/]+\/manage/);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

    // The three texts come back in the edit form. A new place asks for a look at the
    // arrival note, and saving keeps it.
    const slug = new URL(page.url()).pathname.split('/')[2]!;
    await page.goto(`/e/${slug}/edit`);
    await expect(field('note')).toHaveValue(texts.hostNote);
    await expect(field('arrival')).toHaveValue(texts.arrivalNote);
    await expect(field('dayPlan')).toHaveValue(texts.dayPlan);
    await page.getByText(t('create.privateToggle'), { exact: true }).click();
    await expect(page.getByText(t('createPlan.keepAddressOut'))).toHaveCount(2);
    await page
      .getByRole('textbox', { name: t('create.privateAddress') })
      .fill('123 Example Avenue NW, Calgary');
    const area = page.getByRole('combobox', { name: t('create.privateArea') });
    await area.click();
    await area.pressSequentially('Shouldice');
    await page
      .getByRole('option', { name: /Shouldice/ })
      .first()
      .click();
    await expect(page.getByText(t('createPlan.arrivalMoved'))).toBeVisible();
    await page.getByRole('button', { name: t('create.saveChanges') }).click();
    await expect(page).toHaveURL(/\/manage/);
    const saved = await A.api<{ hostNote: string; arrivalNote: string; dayPlan: string[] }>(
      `/v1/events/by-slug/${slug}`,
      { token: me.token },
    );
    expect(saved.arrivalNote).toBe(texts.arrivalNote);
    expect(saved.hostNote).toBe(texts.hostNote);
    expect(saved.dayPlan).toEqual(texts.dayPlan.split('\n'));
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
    await expectJoined(page, ev.slug);
    // Back is the event page, which knows they are in.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}$`));
    await expect(page.getByRole('heading', { level: 1, name: /Sunday run club/ })).toBeVisible();
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();
    await expect(page.getByText(t('event.spots', { count: 1, max: 8 })).first()).toBeVisible();

    await page.getByRole('button', { name: t('event.leave') }).click();
    await page.getByRole('button', { name: t('event.leaveYes') }).click();
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
    await expect(page.getByText(t('event.spots', { count: 0, max: 8 })).first()).toBeVisible();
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
    await expect(page.getByText(t('event.spots', { count: 1, max: 1 })).first()).toBeVisible();
    await expect(page.getByRole('button', { name: t('event.commit') })).toHaveCount(0);
    // Free events have no waitlist (B122): the disabled button says Full, not "join the waitlist".
    await expect(page.getByRole('button', { name: t('event.fullFree') })).toBeDisabled();
    await expect(page.getByRole('button', { name: t('event.full') })).toHaveCount(0);
  });
});
