import { test, expect, startAsGuest } from './app';

const countOf = async (status: import('@playwright/test').Locator) => Number((await status.textContent())!.match(/^([\d,]+) snack/)![1].replace(/,/g, ''));

test('Discover search fixes a typo, reads "without X" and leaves those snacks out @key', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/discover');
  const status = page.locator('p[aria-live="polite"]');
  const box = page.locator('#discover-q');

  await box.fill('chocolate');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(status).toHaveText(/snacks for "chocolate"/);
  const plain = await countOf(status);

  await box.fill('choclate without peanut');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/q=choclate\+without\+peanut|q=choclate%20without%20peanut/);
  await expect(page.getByText('Showing results for chocolate (you typed "choclate").')).toBeVisible();
  await expect(page.getByText(/Leaving out anything that lists peanut, checked like an allergy/)).toBeVisible();
  await expect(status).toHaveText(/snacks for "choclate without peanut"/);
  const without = await countOf(status);
  expect(without).toBeGreaterThan(0);
  expect(without).toBeLessThan(plain); // the peanut snacks really went

  const names = page.getByRole('article').locator('h3');
  await expect(names.first()).toBeVisible();
  const shown = await names.allTextContents();
  for (const name of shown) expect(name.toLowerCase()).not.toContain('peanut');
  // Matches can come from ingredients, but most of the page names the corrected word outright.
  expect(shown.filter(n => /chocolate|choc|cocoa/i.test(n)).length / shown.length).toBeGreaterThan(0.5);
});

test('UK and US words find each other', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/discover?q=crisps');
  await expect(page.getByText('"crisps" also finds "chips".')).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: /chips/i }).first()).toBeVisible();
});
