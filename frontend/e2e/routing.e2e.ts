import { expect, startAsGuest, test, uniqueEmail } from './app';

// Every page has its own URL: opened directly or refreshed, logged in or out, it lands where it should.

test('a logged-out deep link goes to log in, then back to the page asked for @key', async ({ page }) => {
  await page.goto('/discover?q=apple');
  await expect(page).toHaveURL(/\/login\?next=%2Fdiscover%3Fq%3Dapple$/);
  await expect(page).toHaveTitle('Log in · Smart Snack');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();

  // Switching to sign up keeps the destination.
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page).toHaveURL(/\/signup\?next=%2Fdiscover/);

  // Without an account: setup first, then the page asked for.
  await page.getByRole('button', { name: 'Continue without an account' }).click();
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/discover\?q=apple$/);
  await expect(page).toHaveTitle('Discover snacks · Smart Snack');
});

test('log in returns to the page asked for', async ({ page }) => {
  const email = uniqueEmail('routing');
  await page.goto('/signup');
  await page.getByLabel('Name').fill('Routing Test');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/settings');
  await page.getByRole('button', { name: /^Log out/ }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/); // logging out goes to the start, not to log in

  await page.goto('/history');
  await expect(page).toHaveURL(/\/login\?next=%2Fhistory$/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Suggestion history' })).toBeVisible();
});

test('?next= never leaves the site', async ({ page }) => {
  for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example']) {
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await page.getByRole('button', { name: 'Continue without an account' }).click();
    await page.getByRole('button', { name: 'Skip setup' }).click();
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/home$/);
    await page.evaluate(() => localStorage.clear());
  }
});

test('an unknown URL shows the 404 page, logged out and logged in @key', async ({ page }) => {
  await page.goto('/zz-not-a-page');
  await expect(page.getByRole('heading', { level: 1, name: "There's nothing on this page" })).toBeVisible();
  await expect(page).toHaveTitle('Page not found · Smart Snack');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: "There's nothing on this page" })).toBeVisible();

  await startAsGuest(page);
  await page.goto('/zz-not-a-page');
  await expect(page.getByRole('heading', { level: 1, name: "There's nothing on this page" })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeAttached(); // inside the app's frame
});

test('/about is open to everyone and states where results come from', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1, name: 'About Smart Snack' })).toBeVisible();
  await expect(page.getByText('Source: trained model.')).toBeVisible();
  await expect(page.getByText('Source: keyword rules + trained model.')).toBeVisible();
  await expect(page).toHaveTitle('About · Smart Snack');
});

test('sitemap.xml and robots.txt are served', async ({ request }) => {
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  for (const p of ['/', '/login', '/signup', '/about']) expect(xml).toContain(`<loc>https://smartsnack.nikshith.cv${p}</loc>`);
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: https://smartsnack.nikshith.cv/sitemap.xml');
});
