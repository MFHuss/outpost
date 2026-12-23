import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';

const token = () => randomUUID().slice(0, 6);
const ADDRESS = '2214 Elbow Park Way SW';
const PRIVATE = { address: ADDRESS, areaName: 'Elbow Park', lat: 51.0144, lng: -114.0912 };

test.describe('join requests', () => {
  test('a guest asks to join and the host approves @phone', async ({ page, me, pageFor }) => {
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Board games night ${token()}`,
      visibility: 'approval',
    });

    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.approvalNeeded'))).toBeVisible();
    await page
      .getByRole('textbox', { name: t('event.requestNoteLabel') })
      .fill('First time, bringing Catan');
    await page.getByRole('button', { name: t('event.sendRequest') }).click();
    await expect(page.getByText(t('event.requestSent'))).toBeVisible();

    const hostPage = await pageFor(host);
    await hostPage.goto(`/e/${ev.slug}/manage`);
    await expect(
      hostPage.getByRole('heading', { name: new RegExp(t('manage.requests')) }),
    ).toBeVisible();
    await expect(hostPage.getByText('First time, bringing Catan')).toBeVisible();
    await hostPage.getByRole('button', { name: t('manage.approve') }).click();
    await expect(hostPage.getByText(t('manage.noRequests'))).toBeVisible();
    await expect(hostPage.getByText(me.name).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();
  });

  test('a host declines a request and the guest is told', async ({ page, me, pageFor }) => {
    void me;
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Supper club Inglewood ${token()}`,
      visibility: 'approval',
    });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('event.sendRequest') }).click();
    await expect(page.getByText(t('event.requestSent'))).toBeVisible();

    const hostPage = await pageFor(host);
    await hostPage.goto(`/e/${ev.slug}/manage`);
    // It is final, so it asks first.
    await hostPage.getByRole('button', { name: t('manage.decline') }).click();
    const question = hostPage.getByRole('group', { name: /ask to join this event again/ });
    await question.getByRole('button', { name: t('manage.decline') }).click();
    await expect(hostPage.getByText(t('manage.noRequests'))).toBeVisible();

    await page.reload();
    await expect(page.getByText(t('event.requestDeclined'))).toBeVisible();
  });
});

test.describe('private places', () => {
  test('the street address shows only once someone is going', async ({ page, me, pageFor }) => {
    void me;
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Backyard pottery ${token()}`,
      visibility: 'approval',
      privatePlace: PRIVATE,
    });

    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.locationHidden'))).toBeVisible();
    await expect(page.getByText(ADDRESS)).toHaveCount(0);
    expect(await page.content()).not.toContain(ADDRESS);

    await page.getByRole('button', { name: t('event.sendRequest') }).click();
    await expect(page.getByText(t('event.requestSent'))).toBeVisible();
    await page.reload();
    expect(await page.content()).not.toContain(ADDRESS);

    const hostPage = await pageFor(host);
    await hostPage.goto(`/e/${ev.slug}/manage`);
    await hostPage.getByRole('button', { name: t('manage.approve') }).click();
    await expect(hostPage.getByText(t('manage.noRequests'))).toBeVisible();

    await page.reload();
    await expect(page.getByText(ADDRESS)).toBeVisible();
  });
});
