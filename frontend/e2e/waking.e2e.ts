import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, startAsGuest, PATTIE } from './app';

// While the Hugging Face Space sleeps, the Worker answers every /api/* call it passes on with this 503
// (cloudflare/worker.js). Accounts and history are the Worker's own and keep working, so they are not mocked.
const WORKER_DETAIL = 'Smart Snack is waking up after a quiet spell. This can take a few minutes.';
const WAKING = 'Waking up the model (~30 s)';

// The browser logs each 503 as a failed load. Service workers off: page.route can't see requests a service worker answers.
test.use({ allowErrors: /status of 503/, serviceWorkers: 'block' });

const asleep = (page: Page) => page.route(url => {
  const p = url.pathname;
  return p.startsWith('/api/') && !p.startsWith('/api/auth/') && !p.startsWith('/api/history');
}, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: WORKER_DETAIL, status: 503, waking: true }) }));

const waking = (page: Page) => page.getByRole('status').filter({ hasText: WAKING });

async function noRawError(page: Page) {
  await expect(page.getByText(WORKER_DETAIL)).toHaveCount(0);
  await expect(page.getByText(/went wrong|couldn't reach|can't reach|503/i)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
}

test('Home says the model is waking up, with Retry, and loads when it is awake @key', async ({ page }) => {
  await startAsGuest(page);
  await asleep(page);
  await page.goto('/home');
  await expect(waking(page)).toBeVisible();
  await expect(waking(page).getByRole('button', { name: 'Retry' })).toBeVisible();
  await noRawError(page);

  await page.unrouteAll();
  await waking(page).getByRole('button', { name: 'Retry' }).click();
  await expect(waking(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Picked for you' })).toBeVisible();
  await expect(page.getByRole('article').first()).toBeVisible();
});

test('every screen that asks the model shows the waking message and Retry, never an error', async ({ page }) => {
  await startAsGuest(page);
  await asleep(page);
  const screens: [string, (() => Promise<void>)?][] = [
    ['/home'],
    ['/discover?q=chocolate'], // search
    ['/discover?sort=widely_sold'], // ranking
    [`/snack/${PATTIE.code}`],
    ['/ideas', () => page.getByRole('button', { name: 'Show me ideas' }).click()],
    ['/scan', async () => {
      await page.locator('input[type="file"]').setInputFiles(path.join(import.meta.dirname, 'files', 'plain-photo.png'));
      await page.getByRole('button', { name: 'Check this snack' }).click();
    }],
    ['/journal', async () => {
      await page.getByLabel('How are you feeling today?').fill('Long day, a bit tired');
      await page.getByRole('button', { name: 'Suggest a snack' }).click();
    }],
    ['/history'],
  ];
  for (const [url, act] of screens) {
    await test.step(url, async () => {
      await page.goto(url);
      await act?.();
      if (url !== '/history') { // history is the Worker's own (D1): it never waits for the model
        await expect(waking(page)).toBeVisible();
        await expect(waking(page).getByRole('button', { name: 'Retry' })).toBeVisible();
      }
      await noRawError(page);
    });
  }
});

test('after the app stops retrying by itself, each page keeps the message and its own Retry', async ({ page }) => {
  await page.clock.install();
  await startAsGuest(page);
  await asleep(page);

  await page.goto('/discover?q=chocolate');
  await expect(waking(page)).toBeVisible();
  await page.clock.fastForward('05:30'); // past the 5 minutes of automatic retries
  await expect(waking(page)).toHaveCount(1); // the banner has gone; the page's own notice says it
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: WAKING })).toBeVisible();
  await noRawError(page);
  await page.unrouteAll();
  await waking(page).getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText(/\d+ snacks? for "chocolate"/)).toBeVisible();
  await expect(waking(page)).toHaveCount(0);

  await asleep(page);
  await page.goto('/ideas');
  await page.getByRole('button', { name: 'Show me ideas' }).click();
  await expect(waking(page)).toBeVisible();
  await page.clock.fastForward('05:30');
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: WAKING })).toBeVisible();
  await noRawError(page);
  await page.unrouteAll();
  await waking(page).getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: /^\d+ ideas for you$/ })).toBeVisible();
});
