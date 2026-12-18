import { test, expect, startAsGuest } from './app';

test('Get ideas for a craving and a mood, each one fitting the diet set in Settings @key', async ({ page }) => {
  await startAsGuest(page);
  // Vegan, from Settings: every idea must then be vegan, which each snack page can confirm.
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Vegan', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: 'All changes saved' })).toBeVisible();

  await page.goto('/ideas');
  await page.getByRole('button', { name: 'Crunchy', exact: true }).click();
  await expect(page.getByLabel('What are you craving?')).toHaveValue('Crunchy');
  await page.getByRole('button', { name: 'Tired', exact: true }).click();
  await page.getByRole('button', { name: 'Show me ideas' }).click();

  const heading = page.getByRole('heading', { name: /^\d+ ideas for you$/ });
  await expect(heading).toBeVisible();
  const count = Number((await heading.textContent())!.split(' ')[0]);
  expect(count).toBeGreaterThan(0);
  await expect(page.getByRole('article')).toHaveCount(count);
  await page.getByText('How we picked these').click();
  await expect(page.getByText(/vegan/i).filter({ visible: true }).first()).toBeVisible();

  // Open the first idea: its diet card says vegan.
  const first = page.getByRole('article').first().locator('h3 button');
  const name = (await first.textContent())!;
  await first.click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Diet and allergens' }).locator('..')).toContainText(/Vegan(?!: )/);

  // The set of ideas is kept in History.
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'Crunchy, feeling tired' })).toBeVisible();
});

test('the mood journal reads the mood from what you write and suggests one healthy snack', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/journal');
  await page.getByLabel('How are you feeling today?').fill('So stressed about my exam tomorrow, I cannot focus at all');
  await page.getByRole('button', { name: 'Suggest a snack' }).click();
  await expect(page.getByRole('heading', { name: 'You sound stressed' })).toBeVisible();
  const tile = page.getByRole('article');
  await expect(tile).toHaveCount(1);
  await expect(tile.getByRole('img', { name: /^Health grade [AB], from the trained model$/ })).toBeVisible(); // a Healthy pick: grade A or B
  await expect(page.getByRole('heading', { name: 'Past entries' })).toBeVisible();
});
