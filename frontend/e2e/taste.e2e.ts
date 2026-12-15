import { test, expect, startAsGuest, PATTIE } from './app';

test('"Your taste" in Settings learns from saved snacks and can be reset', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/settings#taste');
  const taste = page.locator('#taste');
  await expect(taste).toContainText('Nothing learned yet.');
  await expect(taste.getByRole('button', { name: 'Reset all taste' })).toBeDisabled();

  // Save two snacks of the same kind: the peppermint pattie and its first healthier swap.
  await page.goto(`/snack/${PATTIE.code}`);
  await page.getByRole('button', { name: `Save ${PATTIE.name}` }).click();
  const swaps = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Healthier swaps' }) });
  const swapName = (await swaps.getByRole('button').first().textContent())!;
  await swaps.getByRole('button').first().click();
  await expect(page.getByRole('heading', { level: 1, name: swapName })).toBeVisible();
  await page.getByRole('button', { name: `Save ${swapName}` }).click();

  await page.goto('/settings#taste');
  await expect(taste.getByText(/^Saved snacks/)).toContainText('(2)');
  await expect(taste.getByText(/^Snacks you opened/)).toContainText('(2)');
  // What it leans towards names where it came from: here, the saved and opened snacks.
  const leans = taste.getByRole('heading', { name: 'You lean towards' }).locator('..').getByRole('listitem');
  await expect(leans.first()).toBeVisible();
  await expect(leans.filter({ hasText: 'Sweets' })).toContainText('from '); // both are Sweets in the fixture catalogue
  const sources = (await leans.allTextContents()).join(' ');
  expect(sources.includes(PATTIE.name) || sources.includes(swapName)).toBe(true);

  // Forget the saves: the count drops, the saved list itself stays.
  await taste.getByText(/^Saved snacks/).locator('../..').getByRole('button', { name: 'Forget' }).click();
  await expect(taste.getByText(/^Saved snacks/)).toContainText('(0)');
  await page.goto('/saved');
  await expect(page.getByText('2 saved, newest first.')).toBeVisible();
});
