// A guest on a paid event, with the fake payment provider: what the panel says
// before joining, a declined card and a second try, leaving with a hold on the
// card, an offer on a confirmed event, and the page after the event.
// $15.00 with the 10% placeholder fee is $16.50 all in ($1.50 fee).
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, eventually, expect, t, test } from './support/fixtures';
import { expectJoined, tRe } from './support/pages';

const token = () => randomUUID().slice(0, 6);
const ALL_IN = '$16.50';

/** Moves a paid event through its hold window and go/no-go, so it is confirmed and charged. */
async function confirm(eventId: string) {
  await A.moveEvent(eventId, 96, 48);
  await A.runJobs('pay_hold_window', eventId);
  await A.moveEvent(eventId, 47, -1);
  await A.runJobs('pay_go_no_go', eventId);
}

test.describe('paid events, guest side', () => {
  test('price and fee before joining, a declined card, a second card, then leaving', async ({
    page,
    me,
  }) => {
    void me;
    const host = await A.host('Dana');
    // Starts in 3 days: go/no-go is tomorrow, so the hold window is open and joining
    // places a hold on the card straight away. A declined card fails while the guest is there.
    const ev = await A.event(host, {
      title: `Friday paid futsal ${token()}`,
      tag: 'soccer',
      priceCents: 1500,
      minSpots: 2,
      maxSpots: 6,
      startsInHours: 72,
    });
    await page.goto(`/e/${ev.slug}`);

    // One all-in price, what it is made of, and that nothing is charged unless it happens.
    // Each is said once in the join card, and the button repeats the exact amount.
    const card = page.locator('[data-join-card]');
    await expect(card.getByText(t('pay.allIn', { amount: ALL_IN }))).toBeVisible();
    await expect(
      page.getByText(t('pay.breakdown', { price: '$15.00', fee: '$1.50' })),
    ).toBeVisible();
    await expect(card.getByText(t('event.chargeNotice'))).toBeVisible();
    await expect(card.getByText(t('pay.noChargeUnless'))).toHaveCount(0);
    await expect(
      card.getByRole('button', { name: t('pay.commitPaid', { amount: ALL_IN }) }),
    ).toBeVisible();
    await checkA11yLightDark(page, 'paid-before-join');

    // A card the bank declines: the guest is told, and nothing says they are in.
    // The test card choices are react-aria radios: the label takes the click.
    await page.getByText(t('pay.testCard_declined'), { exact: true }).click();
    await page.getByRole('button', { name: t('pay.saveCard') }).click();
    const commit = page.getByRole('button', { name: tRe('pay.commitPaid', 'amount') });
    await expect(commit).toBeEnabled();
    await commit.click();
    await expect(page.getByText(t('errors.api.card_declined'))).toBeVisible();
    // Exact: the plan's own steps start with "Say you're in".
    await expect(page.getByText(t('event.youreIn'), { exact: true })).toHaveCount(0);
    await checkA11yLightDark(page, 'paid-declined');

    // A second try with a card that works: the hold goes on.
    await page.getByRole('button', { name: t('pay.addCard') }).click();
    await page.getByText(t('pay.testCard_visa'), { exact: true }).click();
    await page.getByRole('button', { name: t('pay.saveCard') }).click();
    // The new card is chosen once the page has it (the list refreshes after the save).
    await expect(page.getByRole('radio', { name: /4242/ })).toBeChecked();
    await commit.click();
    await expectJoined(page, ev.slug);
    await eventually(page, async () => {
      await expect(page.getByText(t('pay.state_held', { amount: ALL_IN }))).toBeVisible();
    });

    // Leaving before go/no-go: the sheet says nothing is charged, and the hold is released.
    await page.getByRole('button', { name: t('event.leave') }).click();
    const sheet = page.getByRole('group', { name: t('pay.cancelTitle') });
    await expect(sheet.getByText(t('pay.cancelFree'))).toBeVisible();
    await checkA11yLightDark(page, 'paid-leave-sheet');
    await sheet.getByRole('button', { name: t('pay.cancelYes') }).click();
    await expect(page.getByText(t('pay.state_released'))).toBeVisible();
    await expect(commit).toBeVisible();
  });

  test('an offer on a confirmed event says the card is charged now, and taking it charges', async ({
    page,
    me,
  }) => {
    const host = await A.host('Dana');
    const ev = await A.event(host, {
      title: `Bouldering social paid ${token()}`,
      tag: 'climbing',
      priceCents: 1500,
      minSpots: 1,
      maxSpots: 1,
    });
    const eli = await A.person('Eli');
    await A.join(eli, ev.id, await A.addCard(eli));
    await confirm(ev.id);
    await A.addCard(me);

    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('pay.joinWaitlist') }).click();
    await expect(page.getByText(t('pay.onWaitlist'))).toBeVisible();
    await expect(page.getByText(t('pay.onWaitlistBody', { position: 1 }))).toBeVisible();

    await A.leave(eli, ev.id);
    await A.drain();
    await eventually(page, async () => {
      await expect(page.getByRole('button', { name: t('pay.takeSpot') })).toBeVisible();
    });
    await expect(page.getByText(t('pay.offerChargeNow', { amount: ALL_IN }))).toBeVisible();
    await checkA11yLightDark(page, 'paid-offer');

    await page.getByRole('button', { name: t('pay.takeSpot') }).click();
    await expectJoined(page, ev.slug);
    await eventually(page, async () => {
      await expect(page.getByText(t('pay.state_captured', { amount: ALL_IN }))).toBeVisible();
    });
  });

  test('after the event, the page still says what was charged', async ({ page, me }) => {
    const host = await A.host('Dana');
    const ev = await A.event(host, {
      title: `Sunday paid pickleball ${token()}`,
      priceCents: 1500,
      minSpots: 2,
    });
    await A.join(me, ev.id, await A.addCard(me));
    const eli = await A.person('Eli');
    await A.join(eli, ev.id, await A.addCard(eli));
    await confirm(ev.id);

    // It ran: the end has passed and the completion job has run.
    await A.moveEvent(ev.id, -3);
    await A.runJobs('event_complete', ev.id);

    await page.goto(`/e/${ev.slug}`);
    await eventually(page, async () => {
      await expect(page.getByText(t('pay.state_captured_over', { amount: ALL_IN }))).toBeVisible();
    });
    // Nothing left to join or give up.
    await expect(page.getByRole('button', { name: t('event.leave') })).toHaveCount(0);
    await expect(page.getByRole('button', { name: tRe('pay.commitPaid', 'amount') })).toHaveCount(
      0,
    );
    await checkA11yLightDark(page, 'paid-after-event');
  });
});
