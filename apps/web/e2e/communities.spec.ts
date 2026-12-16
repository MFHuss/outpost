import { randomUUID } from 'node:crypto';
import * as A from './support/api';
import { expect, t, test } from './support/fixtures';

const token = () => randomUUID().slice(0, 6);

test.describe('communities', () => {
  test('someone follows a community and sees its updates @phone', async ({ page, me, pageFor }) => {
    void me;
    const host = await A.person('Dana');
    const c = await A.community(host, `Bow River runners ${token()}`);

    // The host posts an update from the community page.
    const hostPage = await pageFor(host);
    await hostPage.goto(`/c/${c.slug}`);
    await hostPage
      .getByRole('textbox', { name: new RegExp(t('community.announce')) })
      .fill('Moving to the big loop on Saturdays');
    await hostPage.getByRole('button', { name: t('community.post'), exact: true }).click();
    await expect(hostPage.getByText('Moving to the big loop on Saturdays')).toBeVisible();

    await page.goto(`/c/${c.slug}`);
    await page.getByRole('button', { name: t('community.follow'), exact: true }).click();
    await expect(page.getByText(t('community.following'), { exact: true })).toBeVisible();
    await expect(page.getByText('Moving to the big loop on Saturdays')).toBeVisible();
  });

  test('a host starts a community from the form', async ({ page, me }) => {
    void me;
    const name = `Inglewood knitters ${token()}`;
    await page.goto('/c/new');
    await page.getByRole('textbox', { name: 'Name' }).fill(name);
    await page
      .getByRole('textbox', { name: 'What it is' })
      .fill('Tuesday evenings at the library.');
    await page.getByRole('gridcell', { name: 'Knitting and crafts', exact: true }).click();
    await page
      .getByRole('button', { name: /Start|Create|Publish/ })
      .last()
      .click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  });
});
