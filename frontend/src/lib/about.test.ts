import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ABOUT_METRICS } from '../components/AboutPage';
import { pageMeta } from '../components/PageMeta';

const metrics = (name: string) => JSON.parse(readFileSync(new URL(`../../../backend/models/${name}`, import.meta.url), 'utf8'));

describe('About page numbers', () => {
  it('match the saved Nutri-Score metrics', () => {
    const m = metrics('nutriscore_metrics.json');
    const n = ABOUT_METRICS.nutriscore;
    expect(n.model).toBe(m.selected_model);
    expect(n.testAccuracy).toBeCloseTo(m.test.accuracy, 3);
    expect(n.testMacroF1).toBeCloseTo(m.test.macro_f1, 3);
    expect(n.testRows).toBe(m.split.test);
    expect(n.trainRows).toBe(m.split.train);
  });
  it('match the saved mood metrics', () => {
    const m = metrics('mood_metrics.json');
    expect(ABOUT_METRICS.mood.testAccuracy).toBeCloseTo(m.test_accuracy, 3);
    expect(ABOUT_METRICS.mood.testMacroF1).toBeCloseTo(m.test_macro_f1, 3);
    expect(ABOUT_METRICS.mood.testRows).toBe(m.test_size);
  });
});

describe('pageMeta', () => {
  it('gives each page its own title and description', () => {
    expect(pageMeta('/')[0]).toMatch(/^Smart Snack/);
    expect(pageMeta('/login')[0]).toBe('Log in · Smart Snack');
    expect(pageMeta('/snack/0034000229277')[0]).toBe('Snack · Smart Snack');
    expect(pageMeta('/zz-unknown')[0]).toBe('Page not found · Smart Snack');
    const descriptions = ['/', '/login', '/discover', '/about'].map(p => pageMeta(p)[1]);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });
});
