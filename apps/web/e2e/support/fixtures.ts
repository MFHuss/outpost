// The suite's `test`: Playwright's, plus sign-in, extra signed-in people and an
// accessibility check. Every person is made fresh per test (support/api.ts), so
// tests share nothing and run in parallel.
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { t } from '@outpost/i18n';
import { person, type Person } from './api';
import { AXE_ALLOWLIST } from './axe-allowlist';

/** Signs in through the web app's local sign-in page (AUTH_MODE=local). */
export async function signIn(page: Page, email: string) {
  await page.goto('/auth/local');
  await page.getByRole('textbox', { name: t('signIn.emailLabel') }).fill(email);
  await page.getByRole('button', { name: t('signIn.continue') }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/auth/local'));
}

/** A new browser context with the current project's device settings. */
async function contextFor(browser: Browser, info: TestInfo) {
  const u = info.project.use;
  return browser.newContext({
    baseURL: u.baseURL,
    viewport: u.viewport,
    userAgent: u.userAgent,
    deviceScaleFactor: u.deviceScaleFactor,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
    locale: u.locale,
    timezoneId: u.timezoneId,
  });
}

/** Runs axe on the page; serious and critical violations fail unless allowlisted. */
export async function checkA11y(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .filter((v) => !AXE_ALLOWLIST.some((a) => a.rule === v.id && a.pages.includes(label)));
  // Soft, so one run lists every page's violations.
  expect
    .soft(
      blocking.map(
        (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
      ),
      `axe on ${label}`,
    )
    .toEqual([]);
}

/**
 * axe in light, then in dark (the app follows the system setting). The page is not
 * reloaded, so a state only the client holds (an open sheet, an error) is checked as it is.
 * `<label>-dark` is the allowlist label for the dark run.
 */
export async function checkA11yLightDark(page: Page, label: string) {
  const canvas = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  const light = await canvas();
  await checkA11y(page, label);
  await page.emulateMedia({ colorScheme: 'dark' });
  await settled(page);
  // Proof the dark theme is on, so the second run is not light mode again.
  expect(await canvas(), `dark canvas on ${label}`).not.toBe(light);
  await checkA11y(page, `${label}-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Waits until no animation or colour transition is running, so contrast is read at rest. */
async function settled(page: Page) {
  // Endless ones (a loading pulse) never finish, so only finite ones are waited for.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
}

interface Fixtures {
  /** A fresh, onboarded person signed in on `page`. */
  me: Person;
  /** Opens another signed-in page for someone else, in their own context. */
  pageFor: (p: Person) => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  me: async ({ page }, provide) => {
    // Two names: axe passes over initials of one letter, so one name would hide a real fault.
    const p = await person('Maya Lin');
    await signIn(page, p.email);
    await provide(p);
  },
  pageFor: async ({ browser }, provide, info) => {
    const opened: Awaited<ReturnType<typeof contextFor>>[] = [];
    await provide(async (p) => {
      const ctx = await contextFor(browser, info);
      opened.push(ctx);
      const page = await ctx.newPage();
      await signIn(page, p.email);
      return page;
    });
    for (const ctx of opened) await ctx.close();
  },
});

export { expect, t };

/** Reloads until the assertion holds: for state a background job or webhook changes. */
export async function eventually(page: Page, assertion: () => Promise<void>, timeout = 20_000) {
  await expect(async () => {
    await page.reload();
    await assertion();
  }).toPass({ timeout, intervals: [500, 1000, 2000] });
}
