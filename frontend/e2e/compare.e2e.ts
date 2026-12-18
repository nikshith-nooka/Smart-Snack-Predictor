import { test, expect, startAsGuest, PATTIE } from './app';

test('compare two snacks side by side and see the healthiest pick', async ({ page }) => {
  await startAsGuest(page);
  // One from its snack page, one from the search on the compare page.
  await page.goto(`/snack/${PATTIE.code}`);
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page).toHaveURL(/\/compare$/);
  await expect(page.getByText('In the comparison (1/4)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add at least 2 snacks' })).toBeDisabled();

  await page.getByLabel('Search snacks to compare').fill('dry roasted unsalted peanuts');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: /^Add Dry Roasted Unsalted Peanuts to the comparison$/i }).first().click();
  await expect(page.getByText('In the comparison (2/4)')).toBeVisible();
  await page.getByRole('button', { name: 'Compare 2 snacks' }).click();

  const table = page.getByRole('table', { name: 'Side by side, per 100 g' });
  await expect(table).toBeVisible();
  const heads = table.getByRole('columnheader');
  await expect(heads).toHaveCount(3); // the row-label column plus the two snacks
  // Grade A peanuts beat the grade E pattie, and the table marks it.
  const best = heads.filter({ hasText: 'Healthiest pick' });
  await expect(best).toHaveCount(1);
  await expect(best).toContainText(/peanuts/i);
  const grades = table.getByRole('row', { name: /Health grade/ }).getByRole('img');
  await expect(grades).toHaveCount(2);
  expect((await grades.evaluateAll(els => els.map(e => e.getAttribute('aria-label')))).sort()).toEqual(['Health grade A, from the trained model', 'Health grade E, from the trained model']);
  await expect(table.getByRole('row', { name: /^Energy/ })).toContainText(/\d+ kcal.*\d+ kcal/);
});
