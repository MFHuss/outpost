// Who can see what: an invite-only event for a stranger, an invitee and someone
// the host blocked; going quietly and back again; a private address on an open event.
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, expect, t, test } from './support/fixtures';

const token = () => randomUUID().slice(0, 6);
const ADDRESS = '1407 Gladstone Road NW';
const PRIVATE = { address: ADDRESS, areaName: 'Hillhurst', lat: 51.0561, lng: -114.0937 };

test.describe('privacy', () => {
  test('an invite-only event: hidden from a stranger and a blocked person, open to an invitee', async ({
    page,
    me,
    pageFor,
  }) => {
    void me;
    const host = await A.person('Dana');
    const title = `Rooftop board games ${token()}`;
    const ev = await A.event(host, { title, tag: 'board-games', visibility: 'invite_link' });
    const invite = (await A.eventView(host, ev.slug)).inviteLinkToken;
    expect(invite).toBeTruthy();
    const heading = (p: typeof page) => p.getByRole('heading', { level: 1, name: title });

    // A stranger with the plain link.
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.notFound'))).toBeVisible();
    await expect(heading(page)).toHaveCount(0);
    expect(await page.content()).not.toContain(title);

    // Someone with the invite link sees it and can join.
    const eliPage = await pageFor(await A.person('Eli'));
    await eliPage.goto(`/e/${ev.slug}?invite=${invite}`);
    await expect(heading(eliPage)).toBeVisible();
    await checkA11yLightDark(eliPage, 'event-invite-only');
    await eliPage.getByRole('button', { name: t('event.commit') }).click();
    await expect(eliPage.getByText(t('event.youreIn'))).toBeVisible();

    // Someone the host blocked gets nothing, even with the invite link.
    const kai = await A.person('Kai');
    await A.block(host, kai.username);
    const kaiPage = await pageFor(kai);
    await kaiPage.goto(`/e/${ev.slug}?invite=${invite}`);
    await expect(kaiPage.getByText(t('event.notFound'))).toBeVisible();
    await expect(heading(kaiPage)).toHaveCount(0);
    expect(await kaiPage.content()).not.toContain(title);
  });

  test('going quietly hides a name from a friend, and turning it off shows it again', async ({
    page,
    me,
    pageFor,
  }) => {
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: `Coffee walk Inglewood ${token()}`, tag: 'coffee' });
    const eli = await A.person('Eli');
    await A.befriend(me, eli);
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('event.commit') }).click();
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();

    const friend = await pageFor(eli);
    // Their name may show twice (the friends line and the list), so the first will do.
    const myName = friend.getByRole('link', { name: new RegExp(me.name) }).first();
    await friend.goto(`/e/${ev.slug}`);
    await expect(myName).toBeVisible();

    const quietly = page.getByRole('switch', { name: t('event.goQuietly') });
    await page.getByText(t('event.goQuietly'), { exact: true }).click();
    await expect(quietly).toBeChecked();
    await checkA11yLightDark(page, 'event-going-quietly');
    await friend.reload();
    await expect(myName).toHaveCount(0);

    // Off again: back to what it was before (friends see the name), not something stricter.
    await page.getByText(t('event.goQuietly'), { exact: true }).click();
    await expect(quietly).not.toBeChecked();
    await page.reload();
    await expect(quietly).not.toBeChecked();
    await friend.reload();
    await expect(myName).toBeVisible();
  });

  test('a private address on an open event shows once someone joins, and goes when they leave', async ({
    page,
    me,
  }) => {
    void me;
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Backyard bonfire ${token()}`,
      tag: 'board-games',
      privatePlace: PRIVATE,
    });

    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.locationHidden'))).toBeVisible();
    expect(await page.content()).not.toContain(ADDRESS);
    await checkA11yLightDark(page, 'event-private-place');

    await page.getByRole('button', { name: t('event.commit') }).click();
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();
    await page.reload();
    await expect(page.getByText(ADDRESS)).toBeVisible();

    await page.getByRole('button', { name: t('event.leave') }).click();
    await page.getByRole('button', { name: t('event.leaveYes') }).click();
    await expect(page.getByRole('button', { name: t('event.commit') })).toBeVisible();
    await page.reload();
    await expect(page.getByText(t('event.locationHidden'))).toBeVisible();
    expect(await page.content()).not.toContain(ADDRESS);
  });
});
