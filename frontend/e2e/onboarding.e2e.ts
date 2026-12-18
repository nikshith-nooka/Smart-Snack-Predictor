import { test, expect, uniqueEmail } from './app';

test('first visit: sign up, answer setup with a diet and allergies, and the answers drive the app @key', async ({ page, isMobile }) => {
  const email = uniqueEmail('asha');
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Know your snack before the first bite.' })).toBeVisible();
  // The hero grades come from the API (recipes in the fixture kitchen), not from the page.
  await expect(page.getByText(/\d+ kcal \/ 100 g/).first()).toBeVisible();

  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('Asha Rao');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('#password-error')).toBeVisible(); // under 8 characters is refused
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByText('Question 1 of 4.')).toBeVisible();
  await page.getByRole('button', { name: 'Nuts & seeds', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Question 2 of 4.')).toBeVisible();
  await page.getByRole('button', { name: 'Vegan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Vegan', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Peanuts', exact: true }).click();
  await page.getByLabel('Other allergies').fill('mustard');
  await page.getByLabel("Ingredients you'd rather skip").fill('palm oil');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /Eat Healthier/ }).click();
  await page.getByRole('button', { name: 'Show my snacks' }).click();

  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { level: 1, name: /, Asha$/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Picked for you' })).toBeVisible();

  // Discover applies the answers by default and says which.
  await page.goto('/discover');
  if (isMobile) await page.getByText('Filters, collections and sort').click(); // a drawer on phones
  await expect(page.getByText('Vegan, no Peanuts, no mustard, no palm oil').filter({ visible: true })).toBeVisible();

  // The answers survive a reload and show up again in Settings.
  await page.reload();
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Vegan', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Peanuts', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Other allergies')).toHaveValue('mustard');
  await expect(page.getByText(`Signed in as Asha Rao (${email}).`, { exact: false })).toBeVisible();
});
