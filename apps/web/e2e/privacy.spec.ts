// Who can see what: an invite-only event for a stranger, an invitee and someone
// the host blocked; going quietly and back again; a private address on an open event.
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, expect, t, test } from './support/fixtures';
import { expectJoined } from './support/pages';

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
    // The invite token is not in the address of the page after joining.
    await expectJoined(eliPage, ev.slug);
    await eliPage.goto(`/e/${ev.slug}`);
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

  test('going quietly hides a public name, and turning it off makes it public again', async ({
    page,
    me,
    pageFor,
  }) => {
    // Shown to everyone by default, so a stranger can tell "public" from the "friends" fallback.
    await A.setDefaultVisibility(me, 'public');
    const host = await A.person('Dana');
    const ev = await A.event(host, { title: `Coffee walk Inglewood ${token()}`, tag: 'coffee' });
    await page.goto(`/e/${ev.slug}`);
    await page.getByRole('button', { name: t('event.commit') }).click();
    await expectJoined(page, ev.slug);
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();

    const stranger = await pageFor(await A.person('Eli'));
    // Nobody else here is called Maya Lin; the first match is enough to see the name.
    const myName = stranger.getByRole('link', { name: new RegExp(me.name) });
    await stranger.goto(`/e/${ev.slug}`);
    await expect(myName.first()).toBeVisible();

    const quietly = page.getByRole('switch', { name: t('event.goQuietly') });
    await page.getByText(t('event.goQuietly'), { exact: true }).click();
    await expect(quietly).toBeChecked();
    await checkA11yLightDark(page, 'event-going-quietly');
    await stranger.reload();
    await expect(myName).toHaveCount(0);

    // Off again: back to public, as before (#94 C017), not to friends only.
    await page.getByText(t('event.goQuietly'), { exact: true }).click();
    await expect(quietly).not.toBeChecked();
    await page.reload();
    await expect(quietly).not.toBeChecked();
    await stranger.reload();
    await expect(myName.first()).toBeVisible();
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
    await expectJoined(page, ev.slug);
    await page.goto(`/e/${ev.slug}`);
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
