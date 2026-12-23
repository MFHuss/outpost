// The event page (screen 4.1): axe at 320px in light and dark, the bar at the foot of a phone,
// the two-column layout, and what must never be in the page for someone who may not see it.
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, expect, signIn, t, test } from './support/fixtures';
import { expectJoined } from './support/pages';

const token = () => randomUUID().slice(0, 6);
const HOST_NOTE = 'Green and blue runs. We wait at the lifts.';
const ARRIVAL = `I'm on the platform in an orange toque, ${token()}.`;
const DAY = '9:00 a.m. First runs\n12:30 p.m. Lunch at the lodge\n4:00 p.m. Last run';

const paidPlan = async (over: A.EventOpts = {}) =>
  A.event(await A.host('Sam'), {
    title: `Ski day at Sunshine ${token()}`,
    description: 'We take one van from Sunalta and meet for lunch at the lodge.',
    priceCents: 3000,
    refundPolicy: 'half',
    minSpots: 2,
    maxSpots: 6,
    hostNote: HOST_NOTE,
    arrivalNote: ARRIVAL,
    dayPlan: DAY,
    ...over,
  });

test.describe('event page', () => {
  test('free and paid pages pass axe at 320px, and nothing scrolls sideways', async ({ page }) => {
    // The longest name an account can have, on its own chip.
    const guest = await A.person('Bartholomew-Alexander Featherstonehaugh');
    await A.setDefaultVisibility(guest, 'public');
    const free = await A.event(await A.person('Dana'), {
      title: `Board games and tea ${token()}`,
      tag: 'board-games',
      dayPlan: DAY,
    });
    await A.join(guest, free.id);
    const paid = await paidPlan();
    await page.setViewportSize({ width: 320, height: 700 });
    for (const [label, slug] of [
      ['event-free-320', free.slug],
      ['event-paid-320', paid.slug],
    ] as const) {
      await page.goto(`/e/${slug}`);
      await expect(page.getByRole('heading', { name: t('eventPage.order') })).toBeVisible();
      await checkA11yLightDark(page, label);
      const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
      expect(scrollWidth, label).toBe(clientWidth);
    }
  });

  test("the host's page: requests come first, and it passes axe at 320px and twice the text", async ({
    page,
  }) => {
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Supper club in Inglewood ${token()}`,
      visibility: 'approval',
    });
    await A.join(await A.person('Bartholomew-Alexander Featherstonehaugh'), ev.id);
    await signIn(page, host.email);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`/e/${ev.slug}/manage`);
    await expect(page.getByRole('button', { name: t('manage.approve') })).toBeVisible();
    const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(headings.slice(0, 2)).toEqual([
      `${t('manage.requests')} (1)`,
      `${t('manage.going')} (0)`,
    ]);
    await page.getByRole('button', { name: t('manage.cancelEvent') }).click();
    await expect(page.getByRole('button', { name: t('manage.cancelConfirm') })).toBeVisible();
    await checkA11yLightDark(page, 'manage-320');
    const sideways = () =>
      page.evaluate(() => {
        const el = document.documentElement;
        return el.scrollWidth - el.clientWidth;
      });
    expect(await sideways()).toBe(0);
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    expect(await sideways(), 'at twice the text size').toBe(0);
  });

  test('on a phone, the bar leads to the join section and then steps aside', async ({
    page,
    me,
  }) => {
    void me;
    const ev = await paidPlan();
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(`/e/${ev.slug}`);
    const bar = page.getByRole('link', { name: t('event.commit') });
    await page.evaluate(() => scrollTo(0, 0));
    await expect(bar).toBeInViewport({ ratio: 0.9 });
    await bar.press('Enter');
    // The first card choice: the radio itself is visually hidden, its label is what shows.
    await expect(page.locator('#join label:has(:focus)')).toBeInViewport({ ratio: 1 });
    await expect(bar).toBeHidden();
    // Past the join section it is back, and it rests above the footer without covering it.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(bar).toBeVisible();
    const foot = (await page.getByRole('contentinfo').boundingBox())!;
    const box = (await page.locator('[data-commit-bar]').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(foot.y);
  });

  for (const [width, height] of [
    [320, 568],
    [390, 700],
  ] as const) {
    test(`tabbing never puts focus behind the bar at ${width}x${height}`, async ({ page }) => {
      const ev = await paidPlan({
        tags: ['pickleball', 'running', 'soccer', 'coffee', 'board-games', 'outdoors'],
      });
      await page.setViewportSize({ width, height });
      await page.goto(`/e/${ev.slug}`);
      const bar = page.locator('[data-commit-bar]');
      await expect(bar).toBeInViewport({ ratio: 0.9 });
      const last = page.getByRole('link', { name: t('eventPage.howItWorks') });
      const seen: string[] = [];
      const hidden: string[] = [];
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const focus = await page.evaluate(async () => {
          // Two frames: the bar steps aside, or comes back, after the scroll.
          for (let n = 0; n < 2; n++) await new Promise(requestAnimationFrame);
          const el = document.activeElement as HTMLElement;
          const bar = document.querySelector<HTMLElement>('[data-commit-bar]')!;
          const [a, b] = [el.getBoundingClientRect(), bar.getBoundingClientRect()];
          const shown = getComputedStyle(bar).visibility === 'visible';
          return {
            name: el.textContent.trim(),
            behind: shown && !bar.contains(el) && a.bottom > b.top && a.top < b.bottom,
          };
        });
        seen.push(focus.name);
        if (focus.behind) hidden.push(focus.name);
        if (await last.evaluate((el) => el === document.activeElement)) break;
      }
      expect(seen).toContain(t('event.openMap'));
      expect(seen).toContain(t('eventPage.howItWorks'));
      expect(hidden).toEqual([]);
    });
  }

  test('on an iPhone, the bar clears the home indicator and the page clears the notch', async ({
    page,
  }) => {
    const ev = await paidPlan();
    // What Safari reports with viewport-fit=cover, upright and on its side.
    const safe = await page.context().newCDPSession(page);
    const insets = (left: number, right: number, bottom: number) =>
      safe.send('Emulation.setSafeAreaInsetsOverride', { insets: { left, right, bottom } });
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(`/e/${ev.slug}`);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      'content',
      /viewport-fit=cover/,
    );
    await insets(0, 0, 34);
    const button = page.getByRole('link', { name: t('event.commit') });
    await expect
      .poll(async () => {
        const box = (await button.boundingBox())!;
        return 700 - (box.y + box.height);
      })
      .toBeGreaterThanOrEqual(34);

    await page.setViewportSize({ width: 844, height: 390 });
    await insets(47, 47, 21);
    for (const part of [
      page.getByRole('banner'),
      page.getByRole('article'),
      page.locator('[data-commit-bar]'),
      page.getByRole('contentinfo'),
    ]) {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(47);
      expect(box.x + box.width).toBeLessThanOrEqual(844 - 47);
    }
  });

  test('wide, the join section is beside the plan, once, and there is no bar', async ({
    page,
    me,
  }) => {
    void me;
    const ev = await paidPlan();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByRole('link', { name: t('event.commit') })).toBeHidden();
    await expect(page.locator('#join')).toHaveCount(1);
    const title = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    const join = (await page.locator('#join').boundingBox())!;
    expect(join.x).toBeGreaterThan(title.x + title.width);
  });

  test('the arrival note is only in the page of someone who may see the place', async ({
    page,
    me,
  }) => {
    void me;
    const ev = await A.event(await A.person('Dana'), {
      title: `Backyard bonfire ${token()}`,
      arrivalNote: ARRIVAL,
      privatePlace: {
        address: '1207 Sample Street NE, Calgary',
        areaName: 'Bridgeland',
        lat: 51.0541,
        lng: -114.0406,
      },
    });
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.locationHidden'))).toBeVisible();
    await expect(page.getByRole('heading', { name: t('eventPage.alone') })).toHaveCount(0);
    for (const secret of ['orange toque', '1207 Sample']) {
      expect(await page.content()).not.toContain(secret);
    }

    await page.getByRole('button', { name: t('event.commit') }).click();
    await expectJoined(page, ev.slug);
    await page.goto(`/e/${ev.slug}`);
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();
    await expect(page.getByText(ARRIVAL)).toBeVisible();
    await expect(page.getByText('1207 Sample').first()).toBeVisible();
  });

  test("a private event's link picture is the plain card, even for its host", async ({
    page,
    browser,
  }) => {
    const host = await A.person('Dana');
    const make = (visibility: 'open' | 'invite_link') =>
      A.event(host, { title: `Housewarming ${token()}`, visibility });
    const [one, two, open] = [
      await make('invite_link'),
      await make('invite_link'),
      await make('open'),
    ];
    await signIn(page, host.email);
    // Its address has a suffix Next adds, so it is read from the page, which the host can open.
    const address = async (slug: string) => {
      await page.goto(`/e/${slug}`);
      const image = await page.locator('meta[property="og:image"]').first().getAttribute('content');
      return new URL(image!).pathname;
    };
    const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const picture = async (from: typeof page.request, path: string) => {
      const res = await from.get(path);
      expect(res.headers()['content-type']).toBe('image/png');
      return (await res.body()).toString('base64');
    };
    const paths = [await address(one.slug), await address(two.slug), await address(open.slug)];
    const forHost = [];
    for (const path of paths) forHost.push(await picture(page.request, path));
    // Two private events look the same, so nothing of either is in the picture.
    expect(forHost[0] === forHost[1]).toBe(true);
    expect(forHost[0] === forHost[2]).toBe(false);
    expect((await picture(visitor.request, paths[0]!)) === forHost[0]).toBe(true);
    expect((await picture(visitor.request, paths[2]!)) === forHost[2]).toBe(true);
    await visitor.close();
  });
});
