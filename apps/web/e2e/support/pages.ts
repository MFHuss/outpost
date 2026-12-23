// Page helpers shared by specs. Selectors are by role and accessible name, with
// names taken from the English locale file, so copy edits do not break tests.
import { expect, type Page } from '@playwright/test';
import { t } from '@outpost/i18n';

/** Types a date into a react-aria date field, segment by segment (any segment order). */
export async function fillDate(page: Page, d: Date, scope = page.locator('body')) {
  const parts: [string, string][] = [
    [t('onboarding.age.year'), String(d.getFullYear())],
    [t('onboarding.age.month'), String(d.getMonth() + 1).padStart(2, '0')],
    [t('onboarding.age.day'), String(d.getDate()).padStart(2, '0')],
  ];
  for (const [name, value] of parts) {
    await scope
      .getByRole('spinbutton', { name: new RegExp(`^${name}`, 'i') })
      .first()
      .click();
    await page.keyboard.type(value);
  }
}

/** Picks any date in the create form, through "Pick a later date" and the browser's own field. */
export async function pickDate(page: Page, d: Date) {
  await page.getByRole('button', { name: t('createPlan.laterDate') }).click();
  const field = page.getByLabel(t('create.dateLabel'), { exact: true });
  await expect(field).toBeFocused();
  const pad = (n: number) => String(n).padStart(2, '0');
  await field.fill(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
}

/** Picks a venue in the create form's place search. */
export async function pickPlace(page: Page, query = 'Shouldice') {
  const place = page.getByRole('combobox', { name: t('create.venueLabel') });
  await place.click();
  await place.pressSequentially(query);
  await page
    .getByRole('option', { name: new RegExp(query, 'i') })
    .first()
    .click();
  await expect(place).not.toHaveAttribute('aria-invalid', 'true');
}

export const yearsAgo = (years: number, extraDays = 0) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  d.setDate(d.getDate() + extraDays);
  return d;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A message as a pattern, with the named values left open (amounts, times, counts). */
export function tRe(key: Parameters<typeof t>[0], ...open: string[]) {
  const marker = '\u0000';
  const text = t(key, Object.fromEntries(open.map((name) => [name, marker])));
  return new RegExp(text.split(marker).map(escape).join('.+'));
}

/**
 * The page after joining (screen 4.5): its address holds nothing but the plan, and its heading
 * has the focus.
 */
export async function expectJoined(page: Page, slug: string) {
  await expect(page).toHaveURL(new RegExp(`/e/${slug}/in$`));
  await expect(page.getByRole('heading', { level: 1, name: /^You're in, / })).toBeFocused();
}
