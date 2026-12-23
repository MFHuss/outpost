// A host's side of a paid event, from the create form to cancelling it, and what
// the guest sees after. (Cancelling once cards are charged, with the refund lines,
// is in paid.spec.ts.)
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, eventually, expect, t, test } from './support/fixtures';
import { pickDate, pickPlace, tRe } from './support/pages';

const token = () => randomUUID().slice(0, 6);

test.describe('paid events, host side', () => {
  test('a host publishes a paid event, sees a guest on the manage page, and cancels it', async ({
    page,
    me,
    pageFor,
  }) => {
    const host = await A.host('Dana');
    const hostPage = await pageFor(host);
    const title = `Wednesday paid futsal ${token()}`;

    await hostPage.goto('/create');
    await hostPage.getByRole('textbox', { name: t('create.titleLabel') }).fill(title);
    await hostPage.getByRole('gridcell', { name: 'Soccer', exact: true }).click();
    await pickDate(hostPage, new Date(Date.now() + 8 * 86400e3));
    await pickPlace(hostPage);
    await hostPage.getByRole('textbox', { name: t('pay.priceLabel') }).fill('15');
    await hostPage.getByRole('button', { name: t('create.publish') }).click();
    await expect(hostPage).toHaveURL(/\/e\/[^/]+\/manage/);
    await expect(hostPage.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(hostPage.getByText(t('manage.noOneYet'))).toBeVisible();
    await checkA11yLightDark(hostPage, 'manage-paid');

    // A guest joins with a card. A week out, nothing is held or charged yet.
    const slug = new URL(hostPage.url()).pathname.split('/')[2]!;
    const ev = await A.eventView(host, slug);
    await A.join(me, ev.id, await A.addCard(me));
    await hostPage.reload();
    await expect(hostPage.getByRole('link', { name: new RegExp(me.username) })).toBeVisible();

    // The cancel screen says who is told and what happens to the money.
    await hostPage.getByRole('button', { name: t('manage.cancelEvent') }).click();
    await expect(hostPage.getByText(t('manage.cancelTitle', { title }))).toBeVisible();
    await expect(hostPage.getByText(t('manage.cancelBody', { count: 1 }))).toBeVisible();
    await expect(hostPage.getByText(t('pay.cancelImpactNone'))).toBeVisible();
    await expect(
      hostPage.getByText(tRe('pay.cancelImpact', 'refunded', 'amount', 'released')),
    ).toHaveCount(0);
    await checkA11yLightDark(hostPage, 'manage-cancel-paid');
    await hostPage
      .getByRole('textbox', { name: t('manage.cancelReasonLabel') })
      .fill('The gym at Killarney is closed that night. Sorry, everyone.');
    await hostPage.getByRole('button', { name: t('manage.cancelConfirm'), exact: true }).click();
    // The event is over for the host too: no cancel screen, no edit.
    await expect(hostPage.getByText(t('manage.cancelTitle', { title }))).toHaveCount(0);
    await expect(hostPage.getByRole('link', { name: t('event.edit') })).toHaveCount(0);
    await hostPage.goto(`/e/${slug}/manage`);
    await expect(hostPage.getByText(t('event.cancelled'))).toBeVisible();

    // The guest: called off, nothing to join, and no money line that isn't true.
    await page.goto(`/e/${slug}`);
    await eventually(page, async () => {
      await expect(page.getByText(t('event.cancelled'))).toBeVisible();
    });
    await expect(page.getByRole('button', { name: tRe('pay.commitPaid', 'amount') })).toHaveCount(
      0,
    );
    await expect(page.getByRole('button', { name: t('event.leave') })).toHaveCount(0);
    await expect(page.getByText(tRe('pay.refundPending', 'amount'))).toHaveCount(0);
    await checkA11yLightDark(page, 'event-cancelled-paid');
  });

  test('the manage page says how many are missing, then that it is full, with no waitlist to join', async ({
    me,
    pageFor,
  }) => {
    const host = await A.host('Dana');
    const ev = await A.event(host, { priceCents: 1500, minSpots: 2, maxSpots: 2 });
    await A.join(me, ev.id, await A.addCard(me));
    const hostPage = await pageFor(host);
    await hostPage.goto(`/e/${ev.slug}/manage`);
    await expect(hostPage.getByText(/^Needs 1 more by /)).toBeVisible();

    const other = await A.person('Noor');
    await A.join(other, ev.id, await A.addCard(other));
    await hostPage.reload();
    await expect(hostPage.getByText(t('event.fullFree'), { exact: true })).toBeVisible();
    await expect(hostPage.getByText(t('event.full'))).toHaveCount(0);
    await expect(hostPage.getByText(/^Needs /)).toHaveCount(0);
  });

  test('a new host detours to set up payouts and comes back to the event they typed @phone', async ({
    page,
    me,
  }) => {
    const title = `Friday paid volleyball ${token()}`;
    await page.goto('/create');
    await page.getByRole('textbox', { name: t('create.titleLabel') }).fill(title);
    await page.getByRole('gridcell', { name: 'Soccer', exact: true }).click();
    await pickDate(page, new Date(Date.now() + 8 * 86400e3));
    await pickPlace(page);
    await page.getByRole('textbox', { name: t('pay.priceLabel') }).fill('15');

    // The form's own pointer to payouts opens beside it (D007).
    const [payouts] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('link', { name: t('pay.setUpPayouts') }).click(),
    ]);
    await expect(payouts).toHaveURL(/\/you\/settings\/payouts/);
    // Stands in for finishing the provider's onboarding in that tab.
    await A.api('/v1/me/payout-account/onboarding', { token: me.token, method: 'POST' });
    await A.api('/v1/payments/fake/complete-onboarding', { token: me.token, method: 'POST' });
    await payouts.close();

    // Back on the form, nothing typed is lost, and it publishes.
    await expect(page.getByRole('textbox', { name: t('create.titleLabel') })).toHaveValue(title);
    await expect(page.getByRole('textbox', { name: t('pay.priceLabel') })).toHaveValue('15');
    await page.getByRole('button', { name: t('create.publish') }).click();
    await expect(page).toHaveURL(/\/e\/[^/]+\/manage/);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });
});
