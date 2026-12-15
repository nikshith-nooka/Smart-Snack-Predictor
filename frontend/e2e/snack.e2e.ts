import { test, expect, startAsGuest, PATTIE } from './app';

const GRADES = 'ABCDE';

test('a snack page shows its grade, nutrition per 100 g and healthier swaps with per-100 g numbers @key', async ({ page, request }) => {
  await startAsGuest(page);
  await page.goto(`/snack/${PATTIE.code}`);
  await expect(page.getByRole('heading', { level: 1, name: PATTIE.name })).toBeVisible();

  // The nutrition card shows the API's numbers, not made-up ones.
  const api = await (await request.get(`http://127.0.0.1:8765/api/snacks/${PATTIE.code}`)).json();
  const nutrition = page.getByRole('heading', { name: 'Nutrition per 100 g' }).locator('..');
  await expect(nutrition).toContainText(`${Math.round(api.nutrients.energy_kcal)} kcal`);
  await expect(page.getByText('Data: Open Food Facts', { exact: false })).toContainText('ODbL');

  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Healthier swaps' }) });
  await expect(section).toBeVisible();
  // One row per swap: its name button sits two levels inside the row.
  const swaps = section.getByRole('button').locator('xpath=../..');
  const n = await swaps.count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(3);
  for (let i = 0; i < n; i++) {
    const row = swaps.nth(i);
    // "Grade D vs E. Per 100 g: no sugar and 14% more protein", then the raw numbers per 100 g.
    await expect(row).toContainText(/Grade ([A-D]) vs E\. Per 100 g: /);
    await expect(row).toContainText(/Per 100 g: [A-Z][a-z ]+ \d+(\.\d+)? (g|kcal) vs \d+(\.\d+)? (g|kcal)/);
    const better = (await row.textContent())!.match(/Grade ([A-D]) vs E/)![1];
    expect(GRADES.indexOf(better)).toBeLessThan(GRADES.indexOf('E'));
  }

  // A swap opens its own page.
  const first = (await swaps.first().getByRole('button').textContent())!;
  await swaps.first().getByRole('button').click();
  await expect(page.getByRole('heading', { level: 1, name: first })).toBeVisible();
});
