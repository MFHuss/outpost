// Event recap photos (screen 4.14, ADR 0050): adding one through the photo check,
// who sees it, taking it down, deleting it, the host switch, and staff working through
// a report that stands for someone's take-downs. The bucket is the stack's in-memory
// stand-in (stack-media.mjs); its read links contain PHOTO_LINK.
import type { Page } from '@playwright/test';
import * as A from './support/api';
import { checkA11yLightDark, eventually, expect, signIn, t, test } from './support/fixtures';
import {
  addPhoto,
  gallery,
  pastEvent,
  PHOTO_LINK,
  photoCheck,
  png,
  takeMeOut,
} from './support/recaps';
import { grantRole } from './support/venues';

const photosRegion = (page: Page) => page.getByRole('region', { name: t('recap.title') });
const openPhoto = (page: Page, index: number, count: number) =>
  page.getByRole('button', { name: t('recap.open', { index, count }) });

/** No photo and no photo link anywhere in what the browser got, scripts included. */
async function expectNoPhotoLink(page: Page) {
  const html = await page.content();
  const at = html.indexOf(PHOTO_LINK);
  expect(at, `photo link in the page: ${html.slice(Math.max(0, at - 300), at + 100)}`).toBe(-1);
  await expect(page.locator(`img[src*="${PHOTO_LINK}"]`)).toHaveCount(0);
}

test.describe('event photos', () => {
  test('a guest adds a photo, it is checked and shown, and the person in it takes it down for everyone @phone', async ({
    page,
    me,
    pageFor,
  }) => {
    const host = await A.person('Priya');
    const sam = await A.person('Sam');
    const ev = await pastEvent(host, [me, sam]);

    // From the event page to the gallery: nothing posted yet.
    await page.goto(`/e/${ev.slug}`);
    await expect(photosRegion(page).getByText(t('recap.empty'))).toBeVisible();
    await photosRegion(page)
      .getByRole('link', { name: t('recap.add') })
      .click();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.slug}/photos$`));
    await expect(page.getByText(t('recap.empty'))).toBeVisible();
    await checkA11yLightDark(page, 'recaps-empty');

    // Before you post, once; then the file picker.
    await photoCheck(me, true);
    await page.getByRole('button', { name: t('recap.add') }).click();
    const intro = page.getByRole('group', { name: t('recap.introTitle') });
    await expect(intro.getByText(t('recap.intro3'))).toBeVisible();
    await checkA11yLightDark(page, 'recaps-intro');
    const chooser = page.waitForEvent('filechooser');
    await intro.getByRole('button', { name: t('recap.introChoose') }).click();
    await (
      await chooser
    ).setFiles({
      name: 'bow-river-pathway-after-pickleball-with-the-whole-thursday-crew.png',
      mimeType: 'image/png',
      buffer: png(1200, 900),
    });

    // Being checked: only the uploader sees it, and says so.
    await expect(page.getByText(t('recap.checking')).first()).toBeVisible();
    expect((await gallery(sam, ev.id)).items).toHaveLength(0);
    await checkA11yLightDark(page, 'recaps-checking');

    // The check passes; the page asks again by itself and shows the photo.
    await photoCheck(me, false);
    await expect(openPhoto(page, 1, 1)).toBeVisible({ timeout: 20_000 });
    await expect(openPhoto(page, 1, 1).getByRole('img')).toHaveAttribute(
      'src',
      new RegExp(PHOTO_LINK),
    );
    await expect(openPhoto(page, 1, 1).getByRole('img')).toHaveAttribute(
      'referrerpolicy',
      'no-referrer',
    );
    await checkA11yLightDark(page, 'recaps-shown');
    // The next add goes straight to the picker.
    await page.reload();
    const again = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: t('recap.add') }).click();
    await again;
    await expect(page.getByRole('group', { name: t('recap.introTitle') })).toHaveCount(0);

    // Another guest sees it on the event page and in the gallery.
    const samPage = await pageFor(sam);
    await samPage.goto(`/e/${ev.slug}`);
    await expect(photosRegion(samPage).locator(`img[src*="${PHOTO_LINK}"]`)).toHaveCount(1);
    await photosRegion(samPage)
      .getByRole('link', { name: t('recap.seeAll') })
      .click();
    await openPhoto(samPage, 1, 1).click();
    const viewer = samPage.getByRole('dialog');
    await expect(
      viewer.getByRole('heading', { name: t('recap.viewer', { index: 1, count: 1 }) }),
    ).toBeVisible();
    await checkA11yLightDark(samPage, 'recaps-viewer');

    // Sam is in it: down for everyone at once.
    await viewer.getByRole('button', { name: t('recap.takeMeOut') }).click();
    await expect(viewer.getByText(t('recap.takeMeOutConfirm'))).toBeVisible();
    await checkA11yLightDark(samPage, 'recaps-take-down-confirm');
    await viewer.getByRole('button', { name: t('recap.takeMeOutYes') }).click();
    await expect(samPage.getByRole('dialog')).toHaveCount(0);
    // Focus goes to what happened, not to the page.
    await expect(samPage.getByText(t('recap.takeMeOutDone'))).toBeFocused();
    await expect(openPhoto(samPage, 1, 1)).toHaveCount(0);
    await samPage.reload();
    await expect(samPage.getByText(t('recap.empty'))).toBeVisible();
    await expectNoPhotoLink(samPage);

    // Gone for the host too, and the uploader sees why, without a link to the file.
    expect((await gallery(host, ev.id)).items.filter((r) => r.url)).toHaveLength(0);
    // The uploader keeps her own photo in every state (ADR 0050): it is listed with its
    // reason, and not shown.
    await page.reload();
    await expect(page.getByText(t('recap.removedPerson'))).toBeVisible();
    await expect(page.locator(`img[src*="${PHOTO_LINK}"]`)).toHaveCount(0);
    await A.drain();
    await page.goto('/notifications');
    await expect(page.getByText(/asked for it to come down/).first()).toBeVisible();
  });

  test('the uploader deletes their own photo, and a guest can report one or ask us to check', async ({
    page,
    me,
    pageFor,
  }) => {
    const host = await A.person('Priya');
    const sam = await A.person('Sam');
    const ev = await pastEvent(host, [me, sam]);
    await addPhoto(me, ev.id, [600, 1000]);
    await addPhoto(me, ev.id, [1600, 400]);

    // Sam can report a photo, or ask us to look for one he can't see.
    const samPage = await pageFor(sam);
    await samPage.goto(`/e/${ev.slug}/photos`);
    await samPage.getByRole('button', { name: t('recap.mayNotSeeAllAction') }).click();
    await expect(samPage.getByRole('radio', { name: t('report.photo_consent') })).toBeChecked();
    await checkA11yLightDark(samPage, 'recaps-ask-us');
    await samPage.getByRole('button', { name: t('report.cancel') }).click();
    await openPhoto(samPage, 1, 2).click();
    await samPage
      .getByRole('dialog')
      .getByRole('button', { name: t('recap.reportPhoto') })
      .click();
    await expect(
      samPage.getByRole('dialog').getByRole('radio', { name: t('report.photo_consent') }),
    ).toBeVisible();
    await checkA11yLightDark(samPage, 'recaps-report-photo');
    // Arrow keys in the form move the caret, not to another photo.
    const details = samPage
      .getByRole('dialog')
      .getByRole('textbox', { name: t('report.detailsLabel') });
    await details.fill('Taken by the courts');
    await details.press('ArrowLeft');
    await details.press('ArrowRight');
    await expect(details).toHaveValue('Taken by the courts');
    await expect(
      samPage.getByRole('heading', { name: t('recap.viewer', { index: 1, count: 2 }) }),
    ).toBeVisible();
    await samPage.keyboard.press('Escape');

    // Maya deletes both of hers, each behind its own question.
    await page.goto(`/e/${ev.slug}/photos`);
    for (const count of [2, 1]) {
      await openPhoto(page, 1, count).click();
      const viewer = page.getByRole('dialog');
      await expect(viewer.getByRole('button', { name: t('recap.takeMeOut') })).toHaveCount(0);
      await viewer.getByRole('button', { name: t('recap.delete'), exact: true }).click();
      await expect(viewer.getByText(t('recap.deleteConfirm'))).toBeVisible();
      if (count === 2) await checkA11yLightDark(page, 'recaps-delete-confirm');
      await viewer.getByRole('button', { name: t('recap.deleteYes') }).click();
      await expect(page.getByText(t('recap.deleted'))).toBeVisible();
    }
    await expect(page.getByText(t('recap.empty'))).toBeVisible();
    await samPage.reload();
    await expect(samPage.getByText(t('recap.empty'))).toBeVisible();
    await expectNoPhotoLink(samPage);
    expect((await gallery(host, ev.id)).items).toHaveLength(0);
  });

  test('the host turns photos off, which hides them, and on again, which brings them back @phone', async ({
    page,
    me,
    pageFor,
  }) => {
    const sam = await A.person('Sam');
    const jo = await A.person('Jo');
    const ev = await pastEvent(me, [sam, jo]);
    await addPhoto(sam, ev.id);

    await page.goto(`/e/${ev.slug}/manage`);
    const photosSwitch = page.getByRole('switch', { name: t('recap.hostSwitch') });
    await expect(photosSwitch).toBeChecked();
    // The switch's input is visually hidden; people press its label.
    await page.getByText(t('recap.hostSwitch'), { exact: true }).click();
    await expect(photosSwitch).not.toBeChecked();
    await expect(page.getByText(t('recap.hostSwitchOff'))).toBeVisible();
    await checkA11yLightDark(page, 'recaps-host-switch-off');

    // Another guest (not the uploader, who keeps his own photos in every state).
    const joPage = await pageFor(jo);
    await joPage.goto(`/e/${ev.slug}`);
    await expect(photosRegion(joPage)).toHaveCount(0);
    await expectNoPhotoLink(joPage);
    await joPage.goto(`/e/${ev.slug}/photos`);
    await expect(joPage.getByText(t('errors.api.photos_off'))).toBeVisible();
    await expectNoPhotoLink(joPage);

    await page.reload();
    await page.getByText(t('recap.hostSwitch'), { exact: true }).click();
    await expect(page.getByRole('switch', { name: t('recap.hostSwitch') })).toBeChecked();
    await joPage.goto(`/e/${ev.slug}`);
    await expect(photosRegion(joPage).locator(`img[src*="${PHOTO_LINK}"]`)).toHaveCount(1);
  });

  test('someone who was not there and a signed-out visitor get no photo and no photo link', async ({
    page,
    me,
    browser,
    baseURL,
  }) => {
    const host = await A.person('Priya');
    const sam = await A.person('Sam');
    const ev = await pastEvent(host, [sam]);
    await addPhoto(sam, ev.id);

    // `me` never joined.
    void me;
    await page.goto(`/e/${ev.slug}`);
    await expect(photosRegion(page)).toHaveCount(0);
    await expectNoPhotoLink(page);
    await page.goto(`/e/${ev.slug}/photos`);
    await expect(page.getByText(t('errors.api.not_at_event'))).toBeVisible();
    await expectNoPhotoLink(page);
    await checkA11yLightDark(page, 'recaps-not-there');

    const ctx = await browser.newContext({ baseURL });
    const visitor = await ctx.newPage();
    for (const path of [`/e/${ev.slug}`, `/e/${ev.slug}/photos`]) {
      const res = await visitor.goto(path);
      expect(await res!.text()).not.toContain(PHOTO_LINK);
      await expect(photosRegion(visitor)).toHaveCount(0);
      await expectNoPhotoLink(visitor);
    }
    await expect(
      visitor
        .getByRole('main')
        .getByRole('link', { name: t('signIn.title') })
        .or(visitor.getByRole('main').getByRole('button', { name: t('signIn.title') })),
    ).toBeVisible();
    await ctx.close();
  });
});

test.describe('your photos', () => {
  test('photos load after moving through the app from a page with none, and Your photos lists them @phone', async ({
    page,
    me,
  }) => {
    const host = await A.person('Priya');
    const ev = await pastEvent(host, [me]);
    await addPhoto(me, ev.id, [600, 1000]);

    // Settings has no photos. The browser keeps the policy of the first page it
    // loaded, so the photo host must be allowed there too (the test stack serves
    // photos from a host nothing else allows).
    await page.goto('/you/settings');
    await page.getByRole('link', { name: new RegExp(t('recap.yourPhotos')) }).click();
    await expect(page).toHaveURL(/\/you\/photos$/);
    const img = page.locator(`img[src*="${PHOTO_LINK}"]`);
    await expect(img).toHaveCount(1);
    await expect
      .poll(() => img.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0)))
      .toBeGreaterThan(0);
    await expect(page.getByText(t('recap.seenByGuests'))).toBeVisible();
    await checkA11yLightDark(page, 'recaps-your-photos');
  });
});

test.describe('staff and photos taken down', () => {
  test('staff look at each photo: leave one down, put one back after the abuse question', async ({
    page,
  }) => {
    const host = await A.person('Priya');
    const maya = await A.person('Maya');
    const sam = await A.person('Sam');
    const ev = await pastEvent(host, [maya, sam]);
    const first = await addPhoto(maya, ev.id);
    const second = await addPhoto(maya, ev.id);
    expect((await takeMeOut(sam, first.id)).result).toBe('removed');
    expect((await takeMeOut(sam, second.id)).result).toBe('removed');
    await A.drain();

    const staff = await A.person('Morgan');
    await grantRole(staff, 'moderator');
    await signIn(page, staff.email);
    await page.goto('/admin');
    const report = () =>
      page
        .getByRole('listitem')
        .filter({ has: page.getByRole('link', { name: `Photo from ${ev.title}` }) });
    await expect(report().getByText(t('admin.coverTitle'))).toBeVisible();
    await expect(report().getByText(t('admin.stillToHandle', { count: 2 }))).toBeVisible();
    await checkA11yLightDark(page, 'recaps-admin-cover');

    // Photo by photo: nothing is loaded until asked for.
    const photos = report().getByRole('list').last().getByRole('listitem');
    await expect(photos).toHaveCount(2);
    await expect(page.locator(`img[src*="${PHOTO_LINK}"]`)).toHaveCount(0);
    await photos
      .nth(0)
      .getByRole('button', { name: t('admin.showPhoto') })
      .click();
    await expect(photos.nth(0).getByRole('img', { name: t('admin.photoAlt') })).toBeVisible();

    // Leave it down: still down for everyone, and counted as looked at.
    await photos
      .nth(0)
      .getByRole('button', { name: t('admin.leaveDown') })
      .click();
    // The console refreshes after an action: this photo has no buttons any more.
    await expect(photos.nth(0).getByRole('button', { name: t('admin.leaveDown') })).toHaveCount(0);
    await page.reload();
    await expect(report().getByText(t('admin.stillToHandle', { count: 1 }))).toBeVisible();
    await expect(photos.nth(0).getByText(/Looked at /)).toBeVisible();
    // "1. Down · Taken down ... · Looked at ...".
    await expect(
      photos.nth(0).getByText(new RegExp(`${t('admin.photoState.removed')} · `)),
    ).toBeVisible();
    for (const p of [sam, host]) {
      expect((await gallery(p, ev.id)).items.map((r) => r.id)).not.toContain(first.id);
    }
    expect((await gallery(maya, ev.id)).items.find((r) => r.id === first.id)?.state).toBe(
      'removed',
    );

    // Put it back asks whether the request was abuse first.
    await photos
      .nth(1)
      .getByRole('button', { name: t('admin.putBack') })
      .click();
    const ask = photos.nth(1).getByRole('group', { name: t('admin.putBack') });
    await expect(ask.getByText(t('admin.confirmAbuse'))).toBeVisible();
    await expect(ask.getByText(t('admin.coverRestoreOne'))).toBeVisible();
    await checkA11yLightDark(page, 'recaps-admin-put-back');
    await ask.getByRole('button', { name: t('admin.confirmAbuseYes') }).click();
    await expect(ask).toHaveCount(0);

    // Every photo looked at: the report leaves the open queue. One is back, one stays down.
    await eventually(page, async () => {
      await expect(report()).toHaveCount(0);
    });
    const samSees = (await gallery(sam, ev.id)).items;
    expect(samSees.map((r) => r.id)).toEqual([second.id]);
    expect(samSees[0]!.url).toContain(PHOTO_LINK);
  });
});
