import { describe, expect, it } from 'vitest';
import { OfflineError } from './api';
import { findLocalSnack, hasCachedSnackPage, isSavedEarlier, markSynced, offlineSnacks, pendingOffline, SAVED_EARLIER_MS, serverState, swapCandidates } from './offline';
import type { GeneratedSnack, Grade, HistoryEntry, LoggedSnack, SavedSnack, SnackDetails, TasteEvent } from '../types';

const snack = (name: string, extra: Partial<GeneratedSnack> = {}): GeneratedSnack => ({ name, classification: 'Healthy', grade: 'A', reason: '', ...extra });
const details = (s: GeneratedSnack): SnackDetails => ({ ...s, ingredients: [], instructions: [], alternatives: [], variations: [], allergyConflicts: [], nutrition: { calories: 100, protein: 1, carbs: 10, fat: 1, fiber: null, sugar: 2 } });
const logged = (id: string, s: GeneratedSnack, offline?: boolean): LoggedSnack => ({ id, snack: details(s), timestamp: '2026-12-01T10:00:00Z', mood: 'Neutral', satisfaction: 3, offline });

describe('offline state', () => {
    it('shows the offline state when the browser is offline or the server could not be reached', () => {
        expect(serverState(true)).toBe('ok');
        expect(serverState(false)).toBe('offline');
        expect(serverState(true, new OfflineError())).toBe('offline');
        expect(serverState(true, undefined, true)).toBe('offline');
        expect(serverState(true, new Error('Unknown category'))).toBe('error');
    });

    it('marks Home picks as saved earlier only when they were made well before they arrived', () => {
        const now = Date.parse('2026-12-15T12:00:00Z');
        expect(isSavedEarlier(new Date(now - 5_000).toISOString(), now)).toBe(false);
        expect(isSavedEarlier(new Date(now - SAVED_EARLIER_MS - 1_000).toISOString(), now)).toBe(true);
        expect(isSavedEarlier(new Date(now - 26 * 3600_000).toISOString(), now)).toBe(true);
        expect(isSavedEarlier(undefined, now)).toBe(false);
        expect(isSavedEarlier('not a date', now)).toBe(false);
    });

    it('lists saved, then opened, logged and suggested snacks without repeats', () => {
        const a = snack('Almonds', { code: '1' }), b = snack('Bruschetta', { snackId: 'bruschetta', kind: 'recipe' }), c = snack('Crackers', { code: '3' });
        const saved: SavedSnack[] = [{ snack: a, savedAt: '' }];
        const viewed: TasteEvent[] = [{ snack: b, at: '' }, { snack: a, at: '' }];
        const history: HistoryEntry[] = [{ id: 'h', at: '', source: 'Home', label: '', items: [c, b] }];
        expect(offlineSnacks(saved, viewed, [logged('l', c)], history).map(s => s.name)).toEqual(['Almonds', 'Bruschetta', 'Crackers']);
        expect(offlineSnacks(saved, viewed, [], history, 2)).toHaveLength(2);
        expect(offlineSnacks([], [], [], [])).toEqual([]);
    });

    it('finds a snack page from what this device keeps, by barcode, id or name', () => {
        const list = [snack('Almonds', { code: '0012' }), snack('Apple salsa', { snackId: 'apple-salsa' }), snack('Oat + Banana', { kind: 'pairing' })];
        expect(findLocalSnack('0012', list)?.name).toBe('Almonds');
        expect(findLocalSnack('apple-salsa', list)?.name).toBe('Apple salsa');
        expect(findLocalSnack('Oat + Banana', list)?.kind).toBe('pairing');
        expect(findLocalSnack('9999', list)).toBeUndefined();
    });

    it('counts snacks logged offline and clears the mark once their swap ideas have loaded', () => {
        const logs = [logged('1', snack('A'), true), logged('2', snack('B')), logged('3', snack('C'), true)];
        expect(pendingOffline(logs).map(l => l.id)).toEqual(['1', '3']);
        const after = markSynced(logs, ['1']);
        expect(pendingOffline(after).map(l => l.id)).toEqual(['3']);
        expect(after[0].snack).toBe(logs[0].snack); // the entry itself is unchanged
        expect(markSynced(logs, [])).toEqual(logs);
    });

    it('suggests swaps for recent logged snacks below grade A that the server knows, once each', () => {
        const g = (grade: Grade) => ({ grade, classification: grade < 'C' ? 'Healthy' as const : 'Unhealthy' as const });
        const logs = [
            logged('1', snack('Cookies', { code: '1', ...g('D') })), logged('2', snack('Cookies', { code: '1', ...g('D') })),
            logged('3', snack('Almonds', { code: '2', ...g('A') })), logged('4', snack('My label', g('E'))),
            logged('5', snack('Muffin', { snackId: 'muffin', ...g('C') })), logged('6', snack('Chips', { code: '6', ...g('E') })),
            logged('7', snack('Candy', { code: '7', ...g('E') })),
        ];
        expect(swapCandidates(logs).map(l => l.id)).toEqual(['1', '5', '6']);
    });

    it('checks the snack page cache by barcode, ignoring the profile query', async () => {
        const store = new Map([['/api/snacks/0012', new Response('{}')]]);
        const fake = { open: async () => ({ match: async (url: string, o?: CacheQueryOptions) => (o?.ignoreSearch ? store.get(url.split('?')[0]) : store.get(url)) }) } as unknown as CacheStorage;
        expect(await hasCachedSnackPage('0012', fake)).toBe(true);
        expect(await hasCachedSnackPage('9999', fake)).toBe(false);
        expect(await hasCachedSnackPage('0012', undefined)).toBe(false);
        const broken = { open: async () => { throw new Error('blocked'); } } as unknown as CacheStorage;
        expect(await hasCachedSnackPage('0012', broken)).toBe(false);
    });
});
