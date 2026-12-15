import { test, expect, startAsGuest, PATTIE } from './app';

test('save a snack, find it on Saved and Home, then unsave it @key', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/saved');
  await expect(page.getByRole('heading', { name: 'Nothing saved yet' })).toBeVisible();

  await page.goto(`/snack/${PATTIE.code}`);
  const heart = page.getByRole('button', { name: `Save ${PATTIE.name}` });
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await heart.click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible(); // the toast
  const unsave = page.getByRole('button', { name: `Remove ${PATTIE.name} from saved` });
  await expect(unsave).toHaveAttribute('aria-pressed', 'true');

  // Kept across a reload (it lives in this browser), on the Saved page and in Home's Saved rail.
  await page.reload();
  await page.goto('/saved');
  await expect(page.getByText('1 saved, newest first.')).toBeVisible();
  await expect(page.getByRole('article').getByRole('heading', { name: PATTIE.name })).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('list', { name: 'Saved' }).getByText(PATTIE.name)).toBeVisible();

  // Unsave from the tile's heart on the Saved page.
  await page.goto('/saved');
  await page.getByRole('button', { name: `Remove ${PATTIE.name} from saved` }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Removed from saved' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nothing saved yet' })).toBeVisible();
});
