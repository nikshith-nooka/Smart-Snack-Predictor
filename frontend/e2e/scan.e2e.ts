import path from 'node:path';
import { test, expect, startAsGuest, PATTIE } from './app';

const file = (name: string) => path.join(import.meta.dirname, 'files', name);

test('a photo of a barcode finds the exact product @key', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/scan');
  // The hidden file input behind "Upload a photo". The image is an EAN-13 of the peppermint pattie.
  await page.locator('input[type="file"]').setInputFiles(file('barcode-peppermint-pattie.png'));
  await expect(page.getByRole('img', { name: 'Your photo' })).toBeVisible();
  await page.getByRole('button', { name: 'Check this snack' }).click();
  await expect(page.getByRole('heading', { name: 'Found it' })).toBeVisible();
  const tile = page.getByRole('article');
  await expect(tile.getByRole('heading', { name: PATTIE.name })).toBeVisible();
  await expect(tile.getByRole('img', { name: 'Health grade E, from the trained model' })).toBeVisible();
  await tile.getByRole('heading', { name: PATTIE.name }).getByRole('button').click();
  await expect(page).toHaveURL(new RegExp(`/snack/${PATTIE.code}$`));
});

test.describe('a photo without a barcode', () => {
  // The API answers 422 when it can't name the snack; the browser logs that answer as a failed load.
  test.use({ allowErrors: /Failed to load resource: the server responded with a status of 422/ });

  test('gets an honest answer when photo naming is not available on the server @key', async ({ page }) => {
    await startAsGuest(page);
    await page.goto('/scan');
    await page.locator('input[type="file"]').setInputFiles(file('plain-photo.png'));
    const answer = page.waitForResponse(r => r.url().endsWith('/api/scan'));
    await page.getByRole('button', { name: 'Check this snack' }).click();
    // The suite runs the API with SNACK_VISION=off, as on a server without the optional recogniser: it says so
    // instead of guessing, and points to what still works.
    expect((await answer).status()).toBe(422);
    await expect(page.getByText(/couldn't find a barcode in that photo, and naming a snack from a photo isn't available on this server/)).toBeVisible();
    await expect(page.getByText('type the number below')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Found it$|^Looks like / })).toHaveCount(0);
    // The typed barcode still works.
    await page.getByLabel('Or type the barcode').fill(PATTIE.code);
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByRole('heading', { level: 1, name: PATTIE.name })).toBeVisible();
  });
});
