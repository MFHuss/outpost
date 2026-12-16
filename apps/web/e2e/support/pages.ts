// Page helpers shared by specs. Selectors are by role and accessible name, with
// names taken from the English locale file, so copy edits do not break tests.
import type { Page } from '@playwright/test';
import { t } from '@outpost/i18n';

/** Types a date into a react-aria date field, segment by segment. */
export async function fillDate(page: Page, d: Date, scope = page.locator('body')) {
  const seg = (name: string) =>
    scope.getByRole('spinbutton', { name: new RegExp(name, 'i') }).first();
  await seg(t('onboarding.age.day')).fill(String(d.getDate()));
  await seg(t('onboarding.age.month')).fill(String(d.getMonth() + 1));
  await seg(t('onboarding.age.year')).fill(String(d.getFullYear()));
}

export const yearsAgo = (years: number, extraDays = 0) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  d.setDate(d.getDate() + extraDays);
  return d;
};
