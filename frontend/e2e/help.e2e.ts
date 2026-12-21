import { expect, test } from './app';

// "Ask about Smart Snack" on the About page: answers from the app's own help text, with no connection needed.
test('the help box answers about this app offline, and says so when it has no answer', async ({ page, context }) => {
  await page.goto('/about');
  await context.setOffline(true);
  const ask = async (q: string) => { await page.getByLabel('Your question').fill(q); await page.getByRole('button', { name: 'Ask', exact: true }).click(); };
  await ask('will it work without internet');
  await expect(page.getByText('Does it work offline?')).toBeVisible();
  await ask('what is the capital of France');
  await expect(page.getByText("I don't have an answer about that.")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Report a problem' })).toHaveAttribute('href', 'https://github.com/nikshith-nooka/Smart-Snack-Predictor/issues/new');
  await context.setOffline(false);
});
