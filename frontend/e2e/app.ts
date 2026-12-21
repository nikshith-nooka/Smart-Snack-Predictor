// Shared test setup. Every test fails on a console error, an uncaught page error or a Content Security Policy
// violation, checked after the test body. A test that expects an error answer matches it with `allowErrors`
// (one RegExp: Playwright reads an array option as [value, options]).
import { test as base, expect, type Page, type Request } from '@playwright/test';

type Fixtures = { allowErrors: RegExp | null; problems: string[]; api: void };

/** An API call slower than this is listed when a test fails, so a slow or stuck API is named, not guessed at. */
const SLOW_API_MS = 2_000;

export const test = base.extend<Fixtures>({
  allowErrors: [null, { option: true }],
  // Wait for the API, not a fixed time: every page.goto returns only once the page's own /api calls have answered
  // (bounded by the test's timeout). Screen assertions then time only the rendering. Calls slower than SLOW_API_MS,
  // and any still unanswered, are printed when a test fails.
  api: [async ({ page }, use, testInfo) => {
    const started = new Map<Request, number>();
    const slow: string[] = [];
    // Data calls only: product photos are images that load after the page and show a placeholder until then.
    const isApi = (r: Request) => ['fetch', 'xhr'].includes(r.resourceType()) && new URL(r.url()).pathname.startsWith('/api/');
    page.on('request', r => { if (isApi(r)) started.set(r, Date.now()); });
    const done = (r: Request) => {
      const t0 = started.get(r);
      if (t0 === undefined) return;
      started.delete(r);
      const ms = Date.now() - t0;
      if (ms > SLOW_API_MS) slow.push(`${r.method()} ${new URL(r.url()).pathname} took ${ms} ms`);
    };
    page.on('requestfinished', done);
    page.on('requestfailed', done);
    const idle = async () => {
      const deadline = Date.now() + testInfo.timeout;
      let quietSince = 0;
      while (Date.now() < deadline) {
        if (started.size) quietSince = 0;
        else if (!quietSince) quietSince = Date.now();
        else if (Date.now() - quietSince >= 150) return; // nothing in flight, and no follow-up call started
        await new Promise(r => setTimeout(r, 25));
      }
    };
    const goto = page.goto.bind(page);
    page.goto = async (...args: Parameters<Page['goto']>) => { const res = await goto(...args); await idle(); return res; };
    await use();
    if (testInfo.status !== testInfo.expectedStatus) {
      const pending = [...started].map(([r, t0]) => `${r.method()} ${new URL(r.url()).pathname} unanswered after ${Date.now() - t0} ms`);
      const report = [...slow, ...pending];
      console.log(`[${testInfo.title}] API calls: ${report.length ? report.join('; ') : `none slower than ${SLOW_API_MS} ms`}`);
    }
  }, { auto: true }],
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
      // Firefox words it "Failed to load '…/api/product-photo/…'. A ServiceWorker intercepted the request…".
      if (/Failed to load/.test(text) && (msg.location().url.includes('/api/product-photo/') || text.includes('/api/product-photo/'))) return;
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
