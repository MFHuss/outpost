// Your data (screen 9.10, ADR 0051): from Settings to asking for a copy, waiting, both
// downloads, deleting it, and signing out. The bucket is the stack's in-memory stand-in
// (stack-exports.mjs); the retention is set for the test stack only (playwright.config.ts).
import { readFile } from 'node:fs/promises';
import * as A from './support/api';
import { checkA11yLightDark, eventually, expect, signIn, t, test } from './support/fixtures';

const FILE_NAME = /^outpost-data-\d{4}-\d{2}-\d{2}\.(html|json)$/;

test.describe('your data', () => {
  test('ask for a copy, download both files, delete it, and leave nothing for the next person @phone', async ({
    page,
    me,
  }) => {
    void me;
    await page.goto('/you/settings');
    await page.getByRole('link', { name: new RegExp(t('yourData.title')) }).click();
    await expect(page).toHaveURL(/\/you\/settings\/your-data$/);
    await expect(page.getByRole('heading', { level: 1, name: t('yourData.title') })).toBeVisible();

    // What the file holds and leaves out, in the file's own sentences (from the API).
    await expect(page.getByText(t('dataExport.notIncluded.secrets'))).toBeVisible();
    await expect(page.getByText(t('dataExport.sections.events'), { exact: true })).toBeVisible();
    await checkA11yLightDark(page, 'your-data-ask');

    await page.getByRole('button', { name: t('yourData.request') }).click();
    await expect(page.getByText(t('yourData.building'))).toBeVisible();
    await checkA11yLightDark(page, 'your-data-building');

    await A.drain();
    await eventually(page, async () => {
      await expect(page.getByRole('heading', { name: t('yourData.readyTitle') })).toBeVisible();
    });
    await checkA11yLightDark(page, 'your-data-ready');

    const looksRight = {
      html: (body: string) => body.startsWith('<!doctype html>'),
      json: (body: string) => JSON.parse(body).format === 'outpost-data-export',
    };
    for (const [label, ext] of [
      [t('yourData.downloadHtml'), 'html'],
      [t('yourData.downloadJson'), 'json'],
    ] as const) {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: label }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(FILE_NAME);
      expect(file.suggestedFilename().endsWith(`.${ext}`)).toBe(true);
      const body = await readFile((await file.path())!, 'utf8');
      expect(looksRight[ext](body)).toBe(true);
      // The page stays where it was, and the link is never written into it.
      await expect(page).toHaveURL(/\/you\/settings\/your-data$/);
      const html = await page.content();
      expect(html).not.toContain('export-file');
      expect(html).not.toContain('token=');
      expect(html).not.toMatch(/outpost-data-\d{4}/);
    }

    // Deleting the copy uses up today's request.
    await page.getByRole('button', { name: t('yourData.delete') }).click();
    await page.getByRole('button', { name: t('yourData.delete') }).click();
    await expect(page.getByText(t('yourData.oneADay'))).toBeVisible();
    // Focus lands on the line that says the copy is gone, not on the page.
    await expect(page.getByText(t('yourData.deleted'))).toBeFocused();
    await expect(page.getByRole('button', { name: t('yourData.request') })).toHaveCount(0);
    await checkA11yLightDark(page, 'your-data-used-today');
  });

  test('signing out and another person signing in shows them their own state, not the last copy', async ({
    page,
    me,
  }) => {
    await A.api('/v1/me/data-export', { token: me.token, method: 'POST', body: {} });
    await A.drain();
    await page.goto('/you/settings/your-data');
    await eventually(page, async () => {
      await expect(page.getByRole('heading', { name: t('yourData.readyTitle') })).toBeVisible();
    });

    await page.goto('/you/settings');
    await page.getByRole('button', { name: t('home.signOut') }).click();
    await expect(page).not.toHaveURL(/\/you\//);

    const next = await A.person('Sam');
    await signIn(page, next.email);
    await page.goto('/you/settings/your-data');
    await expect(page.getByRole('button', { name: t('yourData.request') })).toBeVisible();
    await expect(page.getByRole('heading', { name: t('yourData.readyTitle') })).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('yourData.downloadHtml') })).toHaveCount(0);
  });
});
