import * as A from './support/api';
import { expect, signIn, t, test } from './support/fixtures';
import { expectJoined } from './support/pages';

test.describe('settings and account', () => {
  test('an email setting stays changed after a reload', async ({ page, me }) => {
    void me;
    await page.goto('/you/settings');
    const reminders = page.getByRole('switch', { name: /Reminders the day before/ });
    await expect(reminders).toBeChecked();
    // The react-aria switch's input is visually hidden; its label is what people press.
    await page.getByText(/^Reminders the day before/).click();
    await expect(reminders).not.toBeChecked();
    await expect(async () => {
      await page.reload();
      await expect(
        page.getByRole('switch', { name: /Reminders the day before/ }),
      ).not.toBeChecked();
    }).toPass();
  });

  test('going quietly hides a name from the list of who is going', async ({
    page,
    me,
    pageFor,
  }) => {
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: 'Coffee meetup Kensington', tag: 'coffee' });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('event.commit') }).click();
    await expectJoined(page, ev.slug);
    await page.getByText('Go quietly', { exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Go quietly' })).toBeChecked();

    const other = await pageFor(await A.person('Eli'));
    await other.goto(`/e/${ev.slug}`);
    await expect(other.getByText(t('event.goingCount', { count: 1 }))).toBeVisible();
    await expect(other.getByRole('link', { name: me.name })).toHaveCount(0);
  });

  test('a person deletes their account and cannot sign back in to it', async ({ page, me }) => {
    await page.goto('/you/settings');
    await page.getByRole('button', { name: t('account.deleteButton') }).click();
    const box = page.getByRole('group', { name: t('account.deleteTitle') });
    const confirm = box.getByRole('button', { name: t('account.deleteConfirm') });
    await expect(confirm).toBeDisabled();
    await box.getByRole('textbox').fill(me.username);
    await confirm.click();
    await expect(page).toHaveURL(/\/$/);

    // The same email signs in as a new, un-onboarded account.
    await signIn(page, me.email);
    await expect(page).toHaveURL(/\/onboarding/);
  });
});
