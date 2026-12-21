import { defineConfig, devices } from '@playwright/test';

// End-to-end tests: the production build (vite preview, with its CSP and service worker) in front of the real API
// running on the small fixture catalogue in backend/tests/fixtures. Nothing calls a third party: the API's only
// outbound request, the Open Food Facts photo proxy, is pointed at a closed local port, so product photos fall back
// to the placeholder. Run with `npm run e2e`; PYTHON picks the interpreter (default backend/.venv/bin/python).
const API_PORT = 8765;
const WORKER_PORT = 8766;
const WEB_PORT = Number(process.env.WEB_PORT) || 4317; // WEB_PORT=... when another app holds 4317
const CI = !!process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts', // not *.test.ts, which Vitest runs
  fullyParallel: true,
  forbidOnly: CI,
  retries: 0, // a flaky test should fail loudly, not pass on a second try
  // One API process answers every test, and its CPU-bound requests queue behind each other (about 0.1 s each):
  // more than 2 browsers at once pushes answers past the timeouts on a busy machine.
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [['list'], ['html', { open: 'never' }], ['junit']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // The key journeys again on a phone: bottom tab bar, filter drawer, fixed action bar.
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@key/ },
    // The key journeys in Firefox too: CI sets PW_FIREFOX (the local Firefox build doesn't start on every Mac).
    ...(process.env.PW_FIREFOX ? [{ name: 'firefox', use: { ...devices['Desktop Firefox'] }, grep: /@key/ }] : []),
  ],
  webServer: [
    {
      command: `${process.env.PYTHON || '.venv/bin/python'} -m uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT}`,
      cwd: '../backend',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: {
        SNACK_DATA_DIR: 'tests/fixtures',
        // Like CI, which has no recogniser weights: scans read barcodes only. Loading the model would also slow
        // every other test while it runs.
        SNACK_VISION: 'off',
        // Every test comes from 127.0.0.1, so the per-client limits would throttle the suite.
        SNACK_RATE_LIMIT_SEARCH: '100000', SNACK_RATE_LIMIT_SCAN: '100000', SNACK_RATE_LIMIT_PHOTO: '100000',
        // httpx honours HTTPS_PROXY: photo fetches fail at once on a closed port, then back off. No live calls.
        HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '',
      },
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
    {
      // The Cloudflare Worker in front of the API, as in production: accounts and history from a fresh local D1.
      command: 'node dev.mjs',
      cwd: '../cloudflare',
      url: `http://127.0.0.1:${WORKER_PORT}/api/auth/me`,
      env: { API_URL: `http://127.0.0.1:${API_PORT}`, PORT: String(WORKER_PORT), SITE_ORIGINS: `http://127.0.0.1:${WEB_PORT}` },
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
    {
      command: `npm run build && npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { API_URL: `http://127.0.0.1:${WORKER_PORT}` },
      reuseExistingServer: !CI,
      timeout: 180_000,
    },
  ],
});
