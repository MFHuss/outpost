// Reflow, text size, tap targets and focus rings: the parts of the 2026-12-19 audit that
// only a real browser can answer.
import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';

const token = () => randomUUID().slice(0, 6);

/** How far the page scrolls sideways, in CSS px. */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });

const height = async (l: Locator) => (await l.boundingBox())!.height;

/** An event with the long lines a card has to shrink: place, community and title. */
async function wideEvent() {
  const host = await A.host('Dana');
  const c = await A.community(host, `Inglewood and Ramsay evening knitters ${token()}`);
  const word = `Zq${token()}`;
  const ev = await A.event(host, {
    title: `Thursday knitting at the community hall ${word}`,
    communityId: c.id,
  });
  return { c, ev, word };
}

test.describe('layout', () => {
  test('nothing scrolls sideways at 320px', async ({ page, me }) => {
    void me;
    const { c, ev, word } = await wideEvent();
    await page.setViewportSize({ width: 320, height: 700 });
    for (const url of [`/explore?q=${word}`, `/c/${c.slug}`, `/e/${ev.slug}`, '/home', '/plans']) {
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await sideways(page), url).toBe(0);
    }
  });

  test('the desktop shell holds at twice the text size', async ({ page, me }) => {
    void me;
    const { ev, word } = await wideEvent();
    for (const url of ['/explore', `/explore?q=${word}`, `/e/${ev.slug}`, '/plans']) {
      await page.goto(url);
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await sideways(page), url).toBe(0);
    }
  });

  test('nothing the browser scrolls to hides under the header @phone', async ({ page, me }) => {
    void me;
    const header = page.getByRole('banner');
    const below = async (l: Locator) => {
      const bar = (await header.boundingBox())!;
      expect((await l.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    };
    await page.goto('/help#report');
    await expect(page.locator('#report')).toBeInViewport();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect(header).toBeInViewport();
    await below(page.locator('#report'));

    // Going back up a form by keyboard: each field is scrolled to from below.
    await page.goto('/create');
    const title = page.getByRole('textbox', { name: t('create.titleLabel') });
    await title.focus();
    await page.keyboard.press('Tab');
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await page.keyboard.press('Shift+Tab');
    await expect(title).toBeFocused();
    await below(title);
  });

  test('chips and standalone links are 44px targets @phone', async ({ page, me }) => {
    void me;
    await page.goto('/explore');
    const when = page.getByRole('navigation', { name: t('explore.when') });
    const interests = page.getByRole('navigation', { name: t('explore.clusters') });
    const footer = page.getByRole('contentinfo');
    for (const link of [
      when.getByRole('link').first(),
      interests.getByRole('link').first(),
      footer.getByRole('link', { name: t('help.title') }),
      footer.getByRole('navigation').getByRole('link').first(),
    ]) {
      expect(await height(link)).toBeGreaterThanOrEqual(44);
    }

    // The chosen interest is exposed, not only coloured.
    await interests.getByRole('link', { name: 'Outdoors', exact: true }).click();
    await expect(page).toHaveURL(/tag=outdoors/);
    await expect(interests.getByRole('link', { name: 'Outdoors', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  test('headings go down one level at a time, and landmarks have their own names', async ({
    page,
    me,
  }) => {
    const ev = await A.event(await A.person('Dana'), { title: `Sunday run club ${token()}` });
    await A.join(me, ev.id);
    await page.goto('/plans');
    const levels = await page
      .getByRole('main')
      .getByRole('heading')
      .evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])));
    expect(levels).toEqual([1, 2, 3]);

    await page.goto('/you/settings');
    await expect(page.getByRole('navigation', { name: t('legal.label') })).toHaveCount(1);
  });

  test('fields draw the same focus ring as everything else', async ({ page, me }) => {
    void me;
    await page.goto('/create');
    const ring = { 'outline-style': 'solid', 'outline-width': '3px' };
    const fields = {
      input: page.getByRole('textbox', { name: t('create.titleLabel') }),
      select: page.locator('#duration'),
      textarea: page.locator('textarea').first(),
    };
    for (const field of Object.values(fields)) {
      await field.focus();
      for (const [name, value] of Object.entries(ring)) await expect(field).toHaveCSS(name, value);
    }
    // A date is typed in segments, so the ring goes round the whole field.
    await page.getByRole('spinbutton').first().focus();
    const group = page.getByRole('group').filter({ has: page.locator('[role=spinbutton]:focus') });
    await expect(group.last()).toHaveCSS('outline-style', 'solid');
  });
});
