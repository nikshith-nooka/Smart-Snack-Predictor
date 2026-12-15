import fs from 'node:fs';
import path from 'node:path';
import { test, expect, startAsGuest, PATTIE } from './app';

// page.route doesn't see requests a service worker makes, so this test runs without one.
test.use({ serviceWorkers: 'block' });

test('a slow product photo never holds up the page: the placeholder shows until it arrives', async ({ page }) => {
  const png = fs.readFileSync(path.join(import.meta.dirname, 'files', 'plain-photo.png'));
  let release!: () => void;
  const arrived = new Promise<void>(r => { release = r; });
  // Stands in for a first fetch from Open Food Facts that takes seconds (a slow TLS handshake).
  await page.route(`**/api/product-photo/${PATTIE.code}`, async route => {
    await arrived;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });

  await startAsGuest(page);
  await page.goto(`/snack/${PATTIE.code}`);
  const hero = page.locator('[data-photo]').first();
  // Everything else renders while the photo is still on its way.
  await expect(page.getByRole('heading', { level: 1, name: PATTIE.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nutrition per 100 g' })).toBeVisible();
  await expect(hero).toHaveAttribute('data-photo', 'loading');
  await expect(hero).not.toContainText('No photo'); // it isn't missing, just not here yet

  release();
  await expect(hero).toHaveAttribute('data-photo', 'loaded');
  await expect(hero.locator('img')).toHaveCSS('opacity', '1');
});

test('a product whose photo cannot be fetched says "No photo"', async ({ page }) => {
  await page.route(`**/api/product-photo/${PATTIE.code}`, route => route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Photo unavailable right now","status":404}' }));
  await startAsGuest(page);
  await page.goto(`/snack/${PATTIE.code}`);
  const hero = page.locator('[data-photo]').first();
  await expect(hero).toHaveAttribute('data-photo', 'none');
  await expect(hero).toContainText('No photo');
});
