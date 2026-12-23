// The event page (screen 4.1): axe at 320px in light and dark, the bar at the foot of a phone,
// the two-column layout, and what must never be in the page for someone who may not see it.
import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { checkA11yLightDark, expect, signIn, t, test } from './support/fixtures';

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
    await expect(bar).toBeInViewport({ ratio: 1 });
    await bar.press('Enter');
    await expect(page.locator('#join :focus')).toBeInViewport();
    await expect(bar).toBeHidden();
    // Past the join section it is back, and it rests above the footer without covering it.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(bar).toBeVisible();
    const foot = (await page.getByRole('contentinfo').boundingBox())!;
    const box = (await page.locator('[data-commit-bar]').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(foot.y);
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
    await expect(page.getByText(t('event.youreIn'))).toBeVisible();
    await page.reload();
    await expect(page.getByText(ARRIVAL)).toBeVisible();
    await expect(page.getByText('1207 Sample').first()).toBeVisible();
  });

  test("a private event's link picture is the plain card, even for its host", async ({ page }) => {
    const host = await A.person('Dana');
    const ev = await A.event(host, {
      title: `Housewarming ${token()}`,
      visibility: 'invite_link',
    });
    await signIn(page, host.email);
    const picture = async (slug: string) => {
      const res = await page.request.get(`/e/${slug}/opengraph-image`);
      expect(res.headers()['content-type']).toBe('image/png');
      return (await res.body()).toString('base64');
    };
    const plain = await picture('no-such-event');
    expect(await picture(ev.slug)).toBe(plain);
    const open = await A.event(host, { title: `Sunday run club ${token()}` });
    expect(await picture(open.slug)).not.toBe(plain);
  });
});
