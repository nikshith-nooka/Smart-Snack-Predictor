import { describe, expect, it } from 'vitest';
import { addHistory, addTasteEvent, amount, applySnackToChallenges, avoidProblem, classify, dailyCalorieGoal, emptyProfile, hasTaste, healthyStreakDays, labelProblem, normaliseProfile, parseList, snackCalories, splitIngredients, tasteSignals, toggleSaved, weekId, weeklyChallenges, whyThisPick } from './rules';
import type { GeneratedSnack, HistoryEntry, LoggedSnack, SnackDetails } from '../types';

const snack = (classification: 'Healthy' | 'Unhealthy', protein = 5): SnackDetails => ({
    name: 'x', classification, grade: classification === 'Healthy' ? 'A' : 'D', reason: '', ingredients: [], instructions: [], alternatives: [], variations: [], allergyConflicts: [],
    nutrition: { calories: 400, protein, carbs: 50, fat: 10, fiber: 3, sugar: 20 },
});
const log = (daysAgo: number, c: 'Healthy' | 'Unhealthy', now: Date): LoggedSnack => {
    const t = new Date(now); t.setDate(t.getDate() - daysAgo);
    return { id: String(Math.random()), snack: snack(c), timestamp: t.toISOString(), mood: 'Neutral', satisfaction: 3 };
};

describe('rules', () => {
    it('shows small amounts with enough precision to agree with the percentage', () => {
        // V2.5 review: "96% less salt" sat next to "Salt 0 g vs 1 g" because 0.04 g was rounded to 0.1 g.
        expect([0, 0.004, 0.04, 0.456, 1.04, 12.34].map(v => amount(v, 'g'))).toEqual(['0', '<0.01', '0.04', '0.46', '1', '12.3']);
        expect(amount(99.6, 'kcal')).toBe('100');
    });
    it('maps grades to the binary label', () => {
        expect(['A', 'B', 'C', 'D', 'E'].map(classify)).toEqual(['Healthy', 'Healthy', 'Unhealthy', 'Unhealthy', 'Unhealthy']);
    });

    it('computes a calorie goal from the profile', () => {
        const base = { age: 30, height: 175, weight: 70, activityLevel: 'Moderately Active' as const, goals: [] };
        expect(dailyCalorieGoal(base)).toBe(2450); // (700 + 1093.75 - 150 - 78) * 1.55 = 2426.9
        expect(dailyCalorieGoal({ ...base, goals: ["Lose Weight"] })).toBe(1950);
        expect(dailyCalorieGoal({ ...base, age: null })).toBeNull(); // body details are optional
    });

    it('scales calories by serving size', () => {
        expect(snackCalories({ nutrition: snack('Healthy').nutrition, servingG: 30 })).toBe(120);
        expect(snackCalories({ nutrition: snack('Healthy').nutrition })).toBe(400);
    });

    it('counts healthy days, not logs, and breaks on an unhealthy day', () => {
        const now = new Date(2026, 0, 10, 15);
        expect(healthyStreakDays([log(0, 'Healthy', now), log(0, 'Healthy', now), log(1, 'Healthy', now), log(3, 'Healthy', now)], now)).toBe(2);
        expect(healthyStreakDays([log(1, 'Healthy', now), log(2, 'Healthy', now)], now)).toBe(2); // nothing yet today
        expect(healthyStreakDays([log(0, 'Healthy', now), log(0, 'Unhealthy', now)], now)).toBe(0);
    });

    it('starts weeks on Monday', () => {
        expect(weekId(new Date(2026, 11, 13))).toBe(new Date(2026, 11, 7).toDateString()); // Sunday -> Monday before
        expect(weekId(new Date(2026, 11, 7))).toBe(new Date(2026, 11, 7).toDateString());
    });

    it('progresses challenges without mutating them, incl. protein and reset rules', () => {
        const start = weeklyChallenges({ goals: ['Gain Muscle'] });
        const frozen = JSON.stringify(start);
        const { challenges } = applySnackToChallenges(start, snack('Healthy', 12));
        expect(JSON.stringify(start)).toBe(frozen);
        expect(challenges.map(c => c.progress)).toEqual([1, 1, 1]);

        const run = weeklyChallenges({ goals: [] });
        const a = applySnackToChallenges(run, snack('Healthy')).challenges;
        expect(applySnackToChallenges(a, snack('Unhealthy')).challenges[2].progress).toBe(0);
    });

    it('awards coins once when a challenge completes', () => {
        let cs = weeklyChallenges({ goals: [] }), coins = 0;
        for (let i = 0; i < 6; i++) { const r = applySnackToChallenges(cs, snack('Healthy')); cs = r.challenges; coins += r.coins; }
        expect(coins).toBe(50 + 75 + 100);
    });

    it('splits ingredients on top-level commas only', () => {
        expect(splitIngredients('Sugar, chocolate (cocoa, sugar), _milk_ powder.')).toEqual(['Sugar', 'chocolate (cocoa, sugar)', 'milk powder']);
    });

    it('parses a typed list without eating the separator', () => {
        expect(parseList('Peanuts, Milk')).toEqual(['Peanuts', 'Milk']);
        expect(parseList('Peanuts, ')).toEqual(['Peanuts']);
        expect(parseList(' tree nuts ;; milk, MILK\nsoy')).toEqual(['tree nuts', 'milk', 'soy']);
    });

    it('says when an avoid list is more than the server can check', () => {
        expect(avoidProblem('allergies', ['mustard', 'x'.repeat(40)])).toBeNull();
        expect(avoidProblem('allergies', ['anything with strawberries or kiwi fruit in it'])).toMatch(/comma/);
        expect(avoidProblem('exclusions', ['x'.repeat(60)])).toBeNull();
        expect(avoidProblem('exclusions', Array.from({ length: 31 }, (_, i) => `item ${i}`))).toMatch(/up to 30/);
    });

    it('catches impossible labels before they reach the server', () => {
        const ok = { energy_kcal: 520, fat: 30, saturated_fat: 12, carbohydrates: 55, sugars: 40, proteins: 6, salt: 0.3, fiber: 2 };
        expect(labelProblem(ok)).toBeNull();
        expect(labelProblem({ ...ok, saturated_fat: 40 })).toMatch(/Saturated fat/);
        expect(labelProblem({ ...ok, sugars: 60 })).toMatch(/Sugars/);
        expect(labelProblem({ ...ok, energy_kcal: 2000 })).toMatch(/kJ/);
        expect(labelProblem({ ...ok, fat: 60, carbohydrates: 60 })).toMatch(/add up/);
    });

    it('upgrades old profiles and keeps new ones in onboarding until done', () => {
        const old = normaliseProfile({ name: 'Ann', age: 30, height: 170, weight: 60, dietaryPreferences: ['None', 'Vegan'], allergies: ['milk'] } as never)!;
        expect(old.setupDone).toBe(true);
        expect(old.dietaryPreferences).toEqual(['Vegan']);
        expect(old.exclusions).toEqual([]);
        expect(normaliseProfile({ ...emptyProfile('B'), age: 0 })!).toMatchObject({ setupDone: false, age: null });
        expect(normaliseProfile(null)).toBeNull();
    });

    it('keeps history newest first, capped, without repeating the same batch', () => {
        const item = (name: string) => ({ name, classification: 'Healthy', grade: 'A', reason: '' }) as GeneratedSnack;
        const e = (id: string, names: string[]): HistoryEntry => ({ id, at: id, source: 'Ideas', label: '', items: names.map(item) });
        let h = addHistory([], e('1', ['a', 'b']));
        h = addHistory(h, e('2', ['a', 'b']));
        expect(h.map(x => x.id)).toEqual(['1']);
        h = addHistory(h, e('3', ['c']));
        expect(h.map(x => x.id)).toEqual(['3', '1']);
        for (let i = 0; i < 40; i++) h = addHistory(h, e(`n${i}`, [`x${i}`]), 30);
        expect(h).toHaveLength(30);
    });

    it('saves and unsaves by barcode, recipe id or name', () => {
        const apple = { name: 'Apple', classification: 'Healthy', grade: 'A', reason: '', snackId: 'usda-1' } as GeneratedSnack;
        const saved = toggleSaved([], apple);
        expect(saved).toHaveLength(1);
        expect(toggleSaved(saved, { ...apple, name: 'Apple, raw' })).toHaveLength(0);
    });

    it('explains a pick only from returned data and the profile', () => {
        const d: SnackDetails = {
            ...snack('Healthy', 12), kind: 'product', ingredients: ['oats', 'honey'], allergyConflicts: [],
            diet: { vegan: false, vegetarian: true, gluten_free: false },
            prediction: { grade: 'B', score: 70, probabilities: { A: 0.1, B: 0.6, C: 0.2, D: 0.05, E: 0.05 }, model_version: 'v',
                explanation: [
                    { feature: 'sugars', label: 'Sugars', unit: 'g', value: 3, typical: 20, level: 'low', impact: -0.8, direction: 'better' },
                    { feature: 'salt', label: 'Salt', unit: 'g', value: 0.5, typical: 0.5, level: 'medium', impact: 0.1, direction: 'worse' },
                ] },
        };
        const why = whyThisPick(d, { dietaryPreferences: ['Vegan'], allergies: ['peanuts'], exclusions: [], goals: ['Gain Muscle'] }, 'Stressed');
        const text = why.map(r => r.text).join('\n');
        expect(text).toContain('Health grade B');
        expect(text).toContain('Low in sugar: helps the grade.');
        expect(text).not.toContain('salt');                       // medium levels are not called out
        expect(text).toContain('Nothing you avoid (peanuts)');
        expect(text).toContain('Not marked vegan.');
        expect(text).toContain('12 g protein');
        expect(text).toContain('You sounded stressed');
        const conflict = whyThisPick({ ...d, allergyConflicts: ['peanut'] }, { dietaryPreferences: [], allergies: ['peanuts'], exclusions: [], goals: [] });
        expect(conflict.find(r => r.tone === 'warn')?.text).toBe('Lists peanut, which you avoid.');
        const noList = whyThisPick({ ...d, ingredients: [] }, { dietaryPreferences: [], allergies: [], exclusions: ['palm oil'], goals: [] });
        expect(noList.map(r => r.text)).toContain('There is no ingredient list, so we could not check it against what you avoid.');
    });

    it('turns saved, logged, opened and dismissed snacks into taste signals, honouring resets', () => {
        const at = (iso: string) => iso;
        const nuts = { ...snack('Healthy'), name: 'Almonds', code: '111' };
        const recipe = { ...snack('Healthy'), name: 'Apple cake', snackId: 'apple-cake', kind: 'recipe' as const };
        const pairing = { ...snack('Healthy'), name: 'Oats + Milk', kind: 'pairing' as const };
        const saved = [{ snack: nuts, savedAt: at('2026-12-10T10:00:00.000Z') }, { snack: pairing, savedAt: at('2026-12-01T10:00:00.000Z') }];
        const logged: LoggedSnack[] = [
            { id: '1', snack: recipe, timestamp: '2026-12-12T08:00:00.000Z', mood: 'Neutral', satisfaction: 3 },
            { id: '2', snack: recipe, timestamp: '2026-12-11T08:00:00.000Z', mood: 'Neutral', satisfaction: 3 },
            { id: '3', snack: nuts, timestamp: '2026-11-01T08:00:00.000Z', mood: 'Neutral', satisfaction: 3 },
        ];
        const t = tasteSignals(saved, logged, [], [{ snack: nuts, at: '2026-12-13T00:00:00.000Z' }]);
        expect(t).toEqual({ saved: ['111'], logged: ['apple-cake', 'apple-cake', '111'], viewed: [], dismissed: ['111'] });  // pairings have no id
        const reset = tasteSignals(saved, logged, [], [], { saved: '2026-12-11T00:00:00.000Z', logged: '2026-12-11T12:00:00.000Z' });
        expect(reset).toEqual({ saved: [], logged: ['apple-cake'], viewed: [], dismissed: [] });  // the snacks stay, only older signals stop counting
        expect(hasTaste(reset)).toBe(true);
        expect(hasTaste(tasteSignals([], [], [], []))).toBe(false);
    });

    it('keeps taste events newest first, without repeats, capped', () => {
        let list = addTasteEvent([], { ...snack('Healthy'), name: 'A', code: '1' });
        list = addTasteEvent(list, { ...snack('Healthy'), name: 'B', code: '2' });
        list = addTasteEvent(list, { ...snack('Healthy'), name: 'A', code: '1' }, 2);
        expect(list.map(x => x.snack.name)).toEqual(['A', 'B']);
        expect(addTasteEvent(list, { ...snack('Healthy'), name: 'C', code: '3' }, 2).map(x => x.snack.name)).toEqual(['C', 'A']);
    });
});
