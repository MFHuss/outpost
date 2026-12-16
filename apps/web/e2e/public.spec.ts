import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';
import { fillDate, yearsAgo } from './support/pages';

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
    await page.getByRole('button', { name: t('event.signInToJoin') }).click();
    await page.getByRole('textbox', { name: t('signIn.emailLabel') }).fill(guest.email);
    await page.getByRole('button', { name: t('signIn.continue') }).click();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}`));
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
  });

  test('an invite-only link survives the header Sign in, sign-up and a stop partway through onboarding @phone', async ({
    page,
  }) => {
    const host = await A.person('Dana');
    const title = `Backyard pickleball in Marda Loop ${randomUUID().slice(0, 6)}`;
    const ev = await A.event(host, { title, visibility: 'invite_link' });
    const inviteLinkToken = (await A.eventView(host, ev.slug)).inviteLinkToken!;
    const link = `/e/${ev.slug}?invite=${inviteLinkToken}`;

    await page.goto(link);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    // The header button, not "Sign in to join" (D026).
    await page
      .getByRole('banner')
      .getByRole('button', { name: t('nav.signIn') })
      .click();
    await page.getByRole('textbox', { name: t('signIn.emailLabel') }).fill(A.uniqueEmail('new'));
    await page.getByRole('button', { name: t('signIn.continue') }).click();
    await expect(page).toHaveURL(/\/onboarding\/age/);
    // The invite token never shows up in an address on the way.
    expect(page.url()).not.toContain(inviteLinkToken);
    await fillDate(page, yearsAgo(30));
    await page.getByRole('button', { name: t('onboarding.age.submit') }).click();
    await expect(page.getByRole('heading', { name: t('onboarding.profile.title') })).toBeVisible();

    // They stop here and open the shared link again later (D008): no join that would fail.
    await page.goto(link);
    await expect(page.getByRole('button', { name: t('event.commit') })).toHaveCount(0);
    await page.getByRole('button', { name: t('event.finishSetUp') }).click();
    await expect(page.getByRole('heading', { name: t('onboarding.profile.title') })).toBeVisible();
    await page.getByLabel(t('onboarding.profile.displayNameLabel')).fill('Priya');
    await page
      .getByLabel(t('onboarding.profile.usernameLabel'))
      .fill(`priya_${Date.now().toString(36)}`);
    await page.getByRole('button', { name: t('onboarding.profile.submit') }).click();
    await page.getByRole('link', { name: t('onboarding.area.skip') }).click();
    await page.getByRole('button', { name: t('onboarding.interests.skip') }).click();
    await page.getByRole('button', { name: t('privateInterests.skip'), exact: true }).click();

    // Back on the invite-only event, token and all, and able to join.
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}\\?invite=${inviteLinkToken}$`));
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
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
