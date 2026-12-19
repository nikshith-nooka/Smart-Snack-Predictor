import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorText, Field, kindLabel } from './ui';
import type { GeneratedSnack } from '../types';

const product = (extra: Partial<GeneratedSnack>) => ({ name: 'x', kind: 'product', ...extra }) as GeneratedSnack;

describe('kindLabel', () => {
    it('uses the app category, or a known sub-group for snacks saved before categories existed', () => {
        expect(kindLabel(product({ category: 'crisps' }))).toBe('Crisps & savoury');
        expect(kindLabel(product({ subgroup: 'Biscuits and cakes' }))).toBe('Biscuits & cakes');
    });

    it("never shows Open Food Facts' own filing for anything else", () => {
        for (const subgroup of ['Offals', 'One-dish meals', 'Pizza pies and quiches', 'Potatoes', 'unknown', undefined]) {
            expect(kindLabel(product({ subgroup }))).toBe('Packaged food');
        }
    });
});

describe('errors', () => {
    it('always show the warning icon next to the words, never colour alone', () => {
        const field = renderToStaticMarkup(createElement(Field, { label: 'Age', htmlFor: 'age', error: 'Enter a number', children: createElement('input', { id: 'age' }) }));
        const text = renderToStaticMarkup(createElement(ErrorText, { children: 'It cannot be undone.' }));
        for (const html of [field, text]) {
            expect(html).toMatch(/<p[^>]*text-danger[^>]*><svg[^>]*aria-hidden="true"/);
        }
        expect(field).toContain('role="alert"');
        expect(field).toContain('Enter a number');
    });
});
