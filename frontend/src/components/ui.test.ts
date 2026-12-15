import { describe, expect, it } from 'vitest';
import { kindLabel } from './ui';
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
