// Shared test setup. Every test fails on a console error, an uncaught page error or a Content Security Policy
// violation, checked after the test body. A test that expects an error answer matches it with `allowErrors`
// (one RegExp: Playwright reads an array option as [value, options]).
import { test as base, expect, type Page } from '@playwright/test';

type Fixtures = { allowErrors: RegExp | null; problems: string[] };

export const test = base.extend<Fixtures>({
  allowErrors: [null, { option: true }],
  problems: [async ({ page, allowErrors }, use) => {
    const problems: string[] = [];
    // CSP violations also reach the console in Chromium, but the event names the blocked URL and directive.
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', e => console.error(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI}`));
    });
    page.on('pageerror', e => problems.push(`page error: ${e.message}`));
    page.on('console', msg => {
      if (msg.type() !== 'error') return;
      const text = `${msg.text()} (${msg.location().url})`;
      // Product photos answer 404 here (the photo proxy has no network), and the app shows its placeholder.
      if (/Failed to load resource/.test(text) && msg.location().url.includes('/api/product-photo/')) return;
      if (allowErrors?.test(text)) return;
      problems.push(`console error: ${text}`);
    });
    await use(problems);
    expect(problems, 'console errors, page errors or CSP violations').toEqual([]);
  }, { auto: true }],
});

export { expect };

/** Guest session with setup skipped, landing on Home. */
export async function startAsGuest(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Continue without an account' }).click();
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

/** The peppermint pattie in the fixture catalogue: grade E, with healthier swaps in the same category. */
export const PATTIE = { code: '0034000229277', name: 'Chocolate candy covered peppermint pattie' }; // as the app shows it

/** A fresh email per test run: accounts now live in one database shared by every browser in the run. */
export const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
