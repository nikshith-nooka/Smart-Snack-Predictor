import { test, expect, startAsGuest, PATTIE } from './app';

// Offline, requests that need the server fail at the network and Chromium logs each one (the app shows what it
// keeps instead). Photos of snacks that were listed but never opened aren't kept either: they show the placeholder.
test.use({ allowErrors: /net::ERR_(INTERNET_DISCONNECTED|FAILED) \(\S+\/api\/|Failed to fetch/ });

test('after a first visit, the app reloads offline with its shell, saved snacks, log and opened pages @key', async ({ page, context, browserName }) => {
  await startAsGuest(page);
  // Wait for the service worker, then reload so it controls the page (it doesn't claim the first load).
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // Save and log the pattie online; opening its page also keeps a copy for offline.
  await page.goto(`/snack/${PATTIE.code}`);
  await page.getByRole('button', { name: `Save ${PATTIE.name}` }).click();
  await page.getByRole('button', { name: 'Log this snack' }).click();
  await page.getByLabel('Log this snack').getByRole('button', { name: 'Log snack' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Logged ${PATTIE.name}` })).toBeVisible();

  await context.setOffline(true);
  await page.goto('/home'); // a full page load, served by the service worker
  await expect(page.getByText("You're offline. Saved snacks, your log, settings and Your taste still work.")).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: "You're offline: showing your saved and recent snacks" })).toBeVisible();

  await page.reload();
  await page.goto('/saved');
  await expect(page.getByRole('article').getByRole('heading', { name: PATTIE.name })).toBeVisible();
  await page.goto('/log');
  await expect(page.getByRole('button', { name: PATTIE.name, exact: true })).toBeVisible();
  await expect(page.getByText('Swap ideas need a connection. Your log works as usual.')).toBeVisible();

  // The snack page opened earlier comes from the cache, in full (nutrition included).
  await page.goto(`/snack/${PATTIE.code}`);
  await expect(page.getByRole('heading', { level: 1, name: PATTIE.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nutrition per 100 g' })).toBeVisible();

  // Search needs the server and says so instead of failing.
  await page.goto('/discover?q=chocolate');
  await expect(page.getByText('Search and browsing need a connection.')).toBeVisible();

  await context.setOffline(false);
  // Playwright's Firefox doesn't fire the page's `online` event when it goes back online, so the banner can't be seen there.
  if (browserName !== 'firefox') await expect(page.getByText('Back online. Suggestions and search work again.')).toBeVisible();
});

test('deleting your data also deletes the offline copies, whose addresses hold your allergies', async ({ page }) => {
  await startAsGuest(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Peanuts', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  const kept = () => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async k =>
    (await (await caches.open(k)).keys()).map(r => r.url)))).flat().filter(u => u.includes('Peanuts')).length);
  await page.goto('/home');
  await page.goto(`/snack/${PATTIE.code}`);
  await expect.poll(kept).toBe(2); // the last Home picks and the snack page
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Clear guest data' }).click();
  await page.getByRole('button', { name: 'Tap again to delete everything' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(kept).toBe(0);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ss.u.')))).toEqual([]);
});
