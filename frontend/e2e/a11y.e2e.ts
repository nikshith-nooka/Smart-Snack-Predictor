import AxeBuilder from '@axe-core/playwright';
import { expect, startAsGuest, test } from './app';

// Every screen, as a guest: no serious or critical axe issue in light or dark.
const ROUTES = ['/home', '/discover', '/ideas', '/scan', '/saved', '/history', '/log', '/stats', '/pantry', '/journal',
  '/compare', '/challenges', '/settings', '/more', '/about', '/no-such-page'];

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: no serious or critical issues on any screen (${scheme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    await startAsGuest(page);
    for (const route of ROUTES) {
      await page.goto(route);
      await page.waitForTimeout(400); // colour transitions settle, or axe reads a colour half way
      const { violations } = await new AxeBuilder({ page }).analyze();
      const bad = violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
        .map(v => `${route} ${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(', ')}`);
      expect(bad).toEqual([]);
    }
  });
}

