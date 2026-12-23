import { account, uniqueEmail } from './support/api';
import { checkA11y, expect, signIn, t, test } from './support/fixtures';
import { fillDate, yearsAgo } from './support/pages';

test.describe('onboarding', () => {
  test('an adult goes from sign-in to home @phone', async ({ page }) => {
    await signIn(page, uniqueEmail('new'));
    await expect(page).toHaveURL(/\/onboarding\/age/);
    await expect(page.getByRole('heading', { name: t('onboarding.age.title') })).toBeVisible();
    await checkA11y(page, 'onboarding-age');

    await fillDate(page, yearsAgo(30));
    // This date is typed in segments, so the focus ring goes round the whole field.
    const group = page.getByRole('group').filter({ has: page.locator('[role=spinbutton]:focus') });
    await expect(group.last()).toHaveCSS('outline-style', 'solid');
    await page.getByRole('button', { name: t('onboarding.age.submit') }).click();

    await expect(page.getByRole('heading', { name: t('onboarding.profile.title') })).toBeVisible();
    await page.getByLabel(t('onboarding.profile.displayNameLabel')).fill('Priya');
    await page
      .getByLabel(t('onboarding.profile.usernameLabel'))
      .fill(`priya_${Date.now().toString(36)}`);
    await page.getByRole('button', { name: t('onboarding.profile.submit') }).click();

    await expect(page.getByRole('heading', { name: t('onboarding.area.title') })).toBeVisible();
    await page.getByRole('link', { name: t('onboarding.area.skip') }).click();

    await expect(
      page.getByRole('heading', { name: t('onboarding.interests.title') }),
    ).toBeVisible();
    await page.getByRole('button', { name: t('onboarding.interests.skip') }).click();

    await expect(page.getByRole('heading', { name: t('privateInterests.title') })).toBeVisible();
    await page.getByRole('button', { name: t('privateInterests.skip'), exact: true }).click();

    await expect(page).not.toHaveURL(/\/onboarding/);
  });

  test('someone under 18 is turned away and their account removed', async ({ page }) => {
    const email = uniqueEmail('teen');
    await signIn(page, email);
    await expect(page).toHaveURL(/\/onboarding\/age/);

    await fillDate(page, yearsAgo(17));
    await page.getByRole('button', { name: t('onboarding.age.submit') }).click();

    await expect(page).toHaveURL(/\/onboarding\/not-yet/);
    await expect(page.getByRole('heading', { name: t('onboarding.notYet.title') })).toBeVisible();
    await checkA11y(page, 'onboarding-not-yet');

    // The optional one-time email is accepted without an account.
    await page.getByLabel(t('onboarding.notYet.waitlistLabel')).fill(email);
    await page.getByText(t('onboarding.notYet.waitlistConsent')).click();
    await page.getByRole('button', { name: t('onboarding.notYet.waitlistSubmit') }).click();
    await expect(page.getByText(t('onboarding.notYet.waitlistDone'))).toBeVisible();

    // Nothing was kept: the same email starts again as a brand-new account.
    await signIn(page, email);
    await expect(page).toHaveURL(/\/onboarding\/age/);
  });

  test('a person who turns 18 tomorrow is still under 18', async ({ page }) => {
    await signIn(page, uniqueEmail('almost'));
    await fillDate(page, yearsAgo(18, 1));
    await page.getByRole('button', { name: t('onboarding.age.submit') }).click();
    await expect(page).toHaveURL(/\/onboarding\/not-yet/);
  });

  test('a signed-up account that has not onboarded is sent back to onboarding', async ({
    page,
  }) => {
    const { email } = await account();
    await signIn(page, email);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/onboarding/);
  });
});
