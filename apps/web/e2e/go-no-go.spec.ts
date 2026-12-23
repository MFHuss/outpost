// A paid event that doesn't reach its minimum by go/no-go: the guest is told the
// same thing on the event page, in Plans and in the inbox, and nothing is charged.
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, eventually, expect, t, test } from './support/fixtures';
import { tRe } from './support/pages';

const token = () => randomUUID().slice(0, 6);

test.describe('go/no-go', () => {
  test('an event short of its minimum says so on the page, in Plans and in the inbox', async ({
    page,
    me,
  }) => {
    const host = await A.host('Dana');
    const title = `Saturday paid futsal ${token()}`;
    const ev = await A.event(host, { title, tag: 'soccer', priceCents: 1500, minSpots: 3 });
    await A.join(me, ev.id, await A.addCard(me));

    // One hold of the three needed, then the go/no-go time passes.
    await A.moveEvent(ev.id, 96, 48);
    await A.runJobs('pay_hold_window', ev.id);
    await A.moveEvent(ev.id, 47, -1);
    await A.runJobs('pay_go_no_go', ev.id);

    await page.goto(`/e/${ev.slug}`);
    await eventually(page, async () => {
      // This guest had a hold, so the page says it was released.
      await expect(page.getByText(t('pay.notHappeningReleased'))).toBeVisible();
    });
    await expect(page.getByText(t('event.notHappening'))).toBeVisible();
    // Nothing to join, nothing charged.
    await expect(page.getByRole('button', { name: tRe('pay.commitPaid', 'amount') })).toHaveCount(
      0,
    );
    await expect(page.getByText(tRe('pay.state_captured', 'amount'))).toHaveCount(0);
    await checkA11yLightDark(page, 'event-not-happening');

    // Plans: still under Going (it hasn't started), marked as not happening. This person
    // has no other plans, so the one badge is this event's.
    await page.goto('/plans');
    await expect(page.getByRole('link', { name: new RegExp(title) })).toBeVisible();
    await expect(page.getByText(t('plans.notHappening'), { exact: true })).toBeVisible();
    await checkA11yLightDark(page, 'plans-not-happening');

    // The inbox.
    await page.goto('/notifications');
    await eventually(page, async () => {
      await expect(page.getByText(t('inbox.paymentNotHappening', { title }))).toBeVisible();
    });
    await checkA11yLightDark(page, 'inbox-not-happening');
  });
});
