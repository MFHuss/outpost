// Paid events with the fake payment provider (PAYMENTS_PROVIDER=fake). Time is
// moved with the stack's control port; jobs run on demand (e2e/stack.mjs).
// $15.00 with the 10% placeholder fee is $16.50 all in.
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { eventually, expect, signIn, t, test } from './support/fixtures';
import { fillDate, pickPlace, tRe } from './support/pages';

const token = () => randomUUID().slice(0, 6);
const ALL_IN = '$16.50';

/** Saves the fake provider's working test card from the event page. */
async function saveTestCard(page: Page) {
  await page.getByText(t('pay.testCard_visa'), { exact: true }).click();
  await page.getByRole('button', { name: t('pay.saveCard') }).click();
}

/** Moves a paid event through its hold window and go/no-go, so it is confirmed and charged. */
async function confirm(eventId: string) {
  await A.moveEvent(eventId, 96, 48);
  await A.runJobs('pay_hold_window', eventId);
  await A.moveEvent(eventId, 47, -1);
  await A.runJobs('pay_go_no_go', eventId);
}

test.describe('paid events', () => {
  test('a host prices an event and sees the all-in price @phone', async ({ page }) => {
    const host = await A.host('Maya');
    await signIn(page, host.email);
    await page.goto('/create');
    await page
      .getByRole('textbox', { name: t('create.titleLabel') })
      .fill(`Paid court futsal ${token()}`);
    await page.getByRole('gridcell', { name: 'Soccer', exact: true }).click();
    await fillDate(page, new Date(Date.now() + 8 * 86400e3));
    await pickPlace(page);
    await page.getByRole('textbox', { name: t('pay.priceLabel') }).fill('15');
    await expect(
      page.getByText(t('pay.pricePreview', { allIn: ALL_IN, price: '$15.00' })),
    ).toBeVisible();
    await page.getByRole('button', { name: t('create.publish') }).click();
    await expect(page).toHaveURL(/\/e\/[^/]+\/manage/);
  });

  test('commit, leave preview, rejoin, then go/no-go confirms and charges @phone', async ({
    page,
    me,
  }) => {
    void me;
    const host = await A.host('Dana');
    const ev = await A.event(host, {
      title: `Thursday paid pickleball ${token()}`,
      priceCents: 1500,
      minSpots: 2,
      maxSpots: 6,
    });
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('pay.noChargeUnless'))).toBeVisible();

    await saveTestCard(page);
    await page.getByRole('button', { name: t('pay.commitPaid', { amount: ALL_IN }) }).click();
    await expect(page.getByText(t('pay.state_committed'))).toBeVisible();

    // Leaving before anything is charged: the sheet says what happens, then the spot goes.
    await page.getByRole('button', { name: t('event.leave') }).click();
    await expect(page.getByRole('group', { name: t('pay.cancelTitle') })).toBeVisible();
    await page.getByRole('button', { name: t('pay.cancelYes') }).click();
    await expect(
      page.getByRole('button', { name: t('pay.commitPaid', { amount: ALL_IN }) }),
    ).toBeVisible();

    // Rejoin with the saved card.
    await page.getByRole('button', { name: t('pay.commitPaid', { amount: ALL_IN }) }).click();
    await expect(page.getByText(t('pay.state_committed'))).toBeVisible();

    // A second person reaches the minimum, then the go/no-go runs.
    const eli = await A.person('Eli');
    await A.join(eli, ev.id, await A.addCard(eli));
    await confirm(ev.id);
    await eventually(page, async () => {
      await expect(page.getByText(t('pay.state_captured', { amount: ALL_IN }))).toBeVisible();
    });

    // After the charge, the leave sheet shows what the refund policy gives back.
    await page.getByRole('button', { name: t('event.leave') }).click();
    await expect(page.getByRole('group', { name: t('pay.cancelTitle') })).toBeVisible();
    await expect(
      page
        .getByText(tRe('pay.cancelRefund', 'paid', 'refund'))
        .or(page.getByText(tRe('pay.cancelNoRefund', 'paid'))),
    ).toBeVisible();
    await page.getByRole('button', { name: t('event.keep') }).click();
    await expect(page.getByText(t('pay.state_captured', { amount: ALL_IN }))).toBeVisible();
  });

  test('a host cancels a charged event and sees the refund lines', async ({
    page,
    me,
    pageFor,
  }) => {
    void me;
    const host = await A.host('Dana');
    const ev = await A.event(host, {
      title: `Saturday paid volleyball ${token()}`,
      tag: 'volleyball',
      priceCents: 1500,
      minSpots: 2,
    });
    for (const name of ['Eli', 'Kai']) {
      const p = await A.person(name);
      await A.join(p, ev.id, await A.addCard(p));
    }
    const pm = await A.addCard(me);
    await A.join(me, ev.id, pm);
    await confirm(ev.id);
    await page.goto(`/e/${ev.slug}`);
    await eventually(page, async () => {
      await expect(page.getByText(t('pay.state_captured', { amount: ALL_IN }))).toBeVisible();
    });

    const hostPage = await pageFor(host);
    await hostPage.goto(`/e/${ev.slug}/manage`);
    await hostPage.getByRole('button', { name: t('manage.cancelEvent') }).click();
    await expect(
      hostPage.getByText(tRe('pay.cancelImpact', 'refunded', 'amount', 'released')),
    ).toBeVisible();
    await hostPage.getByRole('button', { name: t('manage.cancelConfirm'), exact: true }).click();

    await eventually(page, async () => {
      await expect(page.getByText(t('event.cancelled'))).toBeVisible();
      await expect(
        page
          .getByText(t('pay.refundPending', { amount: ALL_IN }))
          .or(page.getByText(tRe('pay.refunded', 'amount'))),
      ).toBeVisible();
    });
  });

  test('a waitlisted person takes an offered spot', async ({ page, me }) => {
    const host = await A.host('Dana');
    const ev = await A.event(host, {
      title: `Climbing night paid ${token()}`,
      tag: 'climbing',
      priceCents: 1500,
      minSpots: 1,
      maxSpots: 1,
    });
    const eli = await A.person('Eli');
    await A.join(eli, ev.id, await A.addCard(eli));
    await A.addCard(me);

    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('pay.joinWaitlist') }).click();
    await expect(page.getByText(t('pay.onWaitlist'))).toBeVisible();

    await A.leave(eli, ev.id);
    await A.drain();
    await eventually(page, async () => {
      await expect(page.getByRole('button', { name: t('pay.takeSpot') })).toBeVisible();
    });
    await page.getByRole('button', { name: t('pay.takeSpot') }).click();
    await expect(page.getByText(t('pay.state_committed'))).toBeVisible();
  });
});
