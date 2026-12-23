// Paid events with the fake payment provider (PAYMENTS_PROVIDER=fake). Time is
// moved with the stack's control port; jobs run on demand (e2e/stack.mjs).
// $15.00 with the 10% placeholder fee is $16.50 all in.
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { eventually, expect, signIn, t, test } from './support/fixtures';
import { expectJoined, pickDate, pickPlace, tRe } from './support/pages';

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
    await pickDate(page, new Date(Date.now() + 8 * 86400e3));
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
    await expect(page.getByText(t('event.chargeNotice'))).toBeVisible();

    await saveTestCard(page);
    await page.getByRole('button', { name: t('pay.commitPaid', { amount: ALL_IN }) }).click();
    await expect(page.getByText(t('pay.state_committed'))).toBeVisible();
    await expectJoined(page, ev.slug);
    // The event page says the same, as one group a screen reader reads with the money line.
    await page.goto(`/e/${ev.slug}`);
    const joined = page.getByRole('group', {
      name: `${t('event.youreIn')} ${t('pay.state_committed')}`,
    });
    await expect(joined).toBeVisible();

    // Leaving before anything is charged: the sheet says what happens, then the spot goes.
    const leave = page.getByRole('button', { name: t('event.leave') });
    const sheet = page.getByRole('group', { name: t('pay.cancelTitle') });
    await leave.press('Enter');
    await expect(sheet).toBeFocused();
    await page.getByRole('button', { name: t('pay.keepSpot') }).press('Enter');
    await expect(leave).toBeFocused();
    await leave.press('Enter');
    const giveUp = page.getByRole('button', { name: t('pay.cancelYes') });
    await expect(giveUp).toBeEnabled();
    await giveUp.press('Enter');
    const commit = page.getByRole('button', { name: t('pay.commitPaid', { amount: ALL_IN }) });
    await expect(commit).toBeFocused();

    // The saved card's radio draws its focus ring on the card, not on the hidden input.
    const savedCard = page.getByRole('radiogroup', { name: t('pay.payWith') }).locator('label');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(savedCard).toHaveCSS('outline-style', 'solid');

    // Rejoin with the saved card.
    await commit.click();
    await expectJoined(page, ev.slug);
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

  // Desktop only: it makes seven accounts, and the phone run would push the suite over the
  // local sign-in rate limit.
  test('after a paid event the host sees where each payment ended up; a co-host sees no money', async ({
    pageFor,
  }) => {
    const host = await A.host('Dana');
    const ev = await A.event(host, {
      title: `Sunday paid ultimate ${token()}`,
      priceCents: 1500,
      minSpots: 1,
      maxSpots: 10,
    });
    const people = [];
    for (const name of ['Eli', 'Kai', 'Noor', 'Sam']) {
      const p = await A.person(name);
      await A.join(p, ev.id, await A.addCard(p));
      people.push(p);
    }
    await confirm(ev.id);
    // One person per after-event list. A partial refund and a failed charge cannot be reached
    // with the fake provider inside a test, so those two states are set directly.
    const [paid, open, notCharged, refunded] = people as [A.Person, A.Person, A.Person, A.Person];
    await A.setParticipation(open, ev.id, { paymentState: 'held' });
    await A.setParticipation(notCharged, ev.id, { paymentState: 'capture_failed' });
    await A.setParticipation(refunded, ev.id, { paymentState: 'partially_refunded' });
    const cohost = await A.person('Rae');
    await A.addCohost(cohost, ev.id);
    await A.moveEvent(ev.id, -6);

    const hostPage = await pageFor(host);
    await hostPage.goto(`/e/${ev.slug}/manage`);
    const section = (key: Parameters<typeof t>[0]) =>
      hostPage.getByRole('region', { name: new RegExp(`^${t(key)} \\(1\\)$`) });
    const name = { exact: true };
    await expect(section('manage.paidGroup').getByText(paid.name, name)).toBeVisible();
    await expect(section('manage.pendingGroup').getByText(open.name, name)).toBeVisible();
    await expect(section('manage.pendingGroup').getByText(t('manage.pay_held'))).toBeVisible();
    await expect(section('manage.unpaidGroup').getByText(notCharged.name, name)).toBeVisible();
    await expect(section('manage.refundedGroup').getByText(refunded.name, name)).toBeVisible();
    await expect(
      section('manage.refundedGroup').getByText(t('manage.pay_partially_refunded')),
    ).toBeVisible();
    for (const key of [
      'manage.paidGroup',
      'manage.pendingGroup',
      'manage.unpaidGroup',
      'manage.refundedGroup',
    ] as const) {
      await expect(
        hostPage.getByRole('heading', { name: new RegExp(`^${t(key)} `) }),
      ).toBeVisible();
    }

    // The co-host gets the plain list, and not one word about money.
    const cohostPage = await pageFor(cohost);
    await cohostPage.goto(`/e/${ev.slug}/manage`);
    await expect(
      cohostPage.getByRole('heading', { name: new RegExp(`^${t('manage.went')} `) }),
    ).toBeVisible();
    await expect(cohostPage.getByText(paid.name, name)).toBeVisible();
    for (const key of [
      'manage.paidGroup',
      'manage.pendingGroup',
      'manage.unpaidGroup',
      'manage.refundedGroup',
      'manage.nobodyPaid',
      'manage.pay_held',
      'manage.pay_captured',
      'manage.pay_notCharged',
      'manage.pay_partially_refunded',
    ] as const) {
      await expect(cohostPage.getByText(t(key), { exact: true })).toHaveCount(0);
    }
    await expect(
      cohostPage.getByRole('heading', { name: new RegExp(`^${t('manage.paidGroup')}`) }),
    ).toHaveCount(0);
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
