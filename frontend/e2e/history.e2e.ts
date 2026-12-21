import { readFileSync } from 'node:fs';
import { expect, test, uniqueEmail } from './app';

// Signed in, the suggestions you were shown are saved to your account (Cloudflare D1 through the Worker), so /history
// shows them on another device. A guest's history stays in that browser.

const signUpAndSkipSetup = async (page: import('@playwright/test').Page, email: string) => {
  await page.goto('/signup');
  await page.getByLabel('Name').fill('History Test');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/home$/);
};

test('suggestions are saved to the account and show on /history in another browser @key', async ({ page, browser }) => {
  const email = uniqueEmail('history');
  await signUpAndSkipSetup(page, email);

  await page.goto('/ideas');
  await page.getByRole('button', { name: 'Crunchy', exact: true }).click();
  const saved = page.waitForResponse(r => r.url().endsWith('/api/history') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Show me ideas' }).click();
  await expect(page.getByRole('heading', { name: /^\d+ ideas for you$/ })).toBeVisible();
  expect((await saved).status()).toBe(201);

  await page.goto('/history');
  await expect(page.getByText('Saved to your account.')).toBeVisible();
  const first = page.getByRole('listitem').first();
  await expect(first.getByRole('heading', { level: 2 })).toContainText(/crunchy/i);
  const firstSnack = (await first.getByRole('button').first().textContent())!.trim();

  // A second browser with nothing in its storage: log in, and the same history is there.
  const other = await browser.newContext();
  const page2 = await other.newPage();
  await page2.goto('/history');
  await expect(page2).toHaveURL(/\/login\?next=%2Fhistory$/);
  await page2.getByLabel('Email').fill(email);
  await page2.getByLabel('Password').fill('correct horse battery');
  await page2.getByRole('button', { name: 'Log in' }).click();
  await page2.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page2).toHaveURL(/\/history$/);
  await expect(page2.getByText('Saved to your account.')).toBeVisible();
  await expect(page2.getByRole('listitem').first().getByRole('heading', { level: 2 })).toContainText(/crunchy/i);
  await expect(page2.getByRole('listitem').first().getByRole('button', { name: firstSnack, exact: true })).toBeVisible();

  // The session is an HttpOnly cookie: page scripts can't read it, and nothing like a token is in storage.
  expect(await page2.evaluate(() => document.cookie)).not.toContain('session');
  const stored = await page2.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toMatch(/token|correct horse/i);

  // "Download my data" on this second device includes the history kept on the account, not only this browser's copy.
  await page2.goto('/settings');
  const download = page2.waitForEvent('download');
  await page2.getByRole('button', { name: 'Download my data' }).click();
  const file = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(file.account.email).toBe(email);
  expect(file.accountHistory[0].label).toMatch(/crunchy/i);
  await other.close();
});

test('a guest is told their history stays in this browser', async ({ page }) => {
  await page.goto('/login?next=%2Fhistory');
  await page.getByRole('button', { name: 'Continue without an account' }).click();
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByText('Kept in this browser only.')).toBeVisible();
});
