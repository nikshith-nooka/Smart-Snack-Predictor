import { test, expect, startAsGuest, PATTIE } from './app';

test('log a snack with a mood, then see it in the Log, its swap idea, Home and Stats @key', async ({ page, request }) => {
  await startAsGuest(page);
  // The log counts one pack serving when the product states one, otherwise 100 g.
  const api = await (await request.get(`http://127.0.0.1:8765/api/snacks/${PATTIE.code}`)).json();
  const kcal = Math.round(api.nutrients.energy_kcal * (api.serving_g ?? 100) / 100);

  await page.goto(`/snack/${PATTIE.code}`);
  await page.getByRole('button', { name: 'Log this snack' }).click();
  const form = page.getByLabel('Log this snack');
  await expect(form.getByRole('heading', { name: `Log ${PATTIE.name}` })).toBeVisible();
  await form.getByRole('button', { name: 'Happy', exact: true }).click();
  await form.getByRole('radio', { name: '4' }).click();
  await form.getByRole('button', { name: 'Log snack' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Logged ${PATTIE.name}` })).toBeVisible();

  await page.goto('/log');
  const row = page.getByRole('button', { name: PATTIE.name, exact: true }).locator('xpath=../..');
  await expect(row).toContainText(`Happy · ${kcal} kcal`);
  // A grade E snack gets a better-graded swap of the same kind, with its numbers per 100 g.
  const swaps = page.locator('section[aria-labelledby="log-swaps"]');
  await expect(swaps).toContainText(`You logged ${PATTIE.name} (grade E). A swap could be:`);
  await expect(swaps).toContainText(/Grade [A-D] vs E\. Per 100 g: /);

  // Today's calories on Home include it.
  await page.goto('/home');
  await expect(page.getByText(`${kcal} kcal`, { exact: true })).toBeVisible();

  await page.goto('/stats');
  await expect(page.getByText('1 snacks logged, 0 of them graded A or B.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Grades of what you ate' })).toBeVisible();

  // Deleting the entry empties the log.
  await page.goto('/log');
  await page.getByRole('button', { name: `Delete ${PATTIE.name} from the log` }).click();
  await expect(page.getByRole('heading', { name: 'Nothing logged yet' })).toBeVisible();
});
