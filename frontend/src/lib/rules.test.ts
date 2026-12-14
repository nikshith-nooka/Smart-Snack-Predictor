import { describe, expect, it } from 'vitest';
import { applySnackToChallenges, classify, dailyCalorieGoal, healthyStreakDays, labelProblem, parseList, snackCalories, splitIngredients, weekId, weeklyChallenges } from './rules';
import type { LoggedSnack, SnackDetails } from '../types';

const snack = (classification: 'Healthy' | 'Unhealthy', protein = 5): SnackDetails => ({
    name: 'x', classification, reason: '', ingredients: [], instructions: [], alternatives: [], variations: [], allergyConflicts: [],
    nutrition: { calories: 400, protein, carbs: 50, fat: 10, fiber: 3, sugar: 20 },
});
const log = (daysAgo: number, c: 'Healthy' | 'Unhealthy', now: Date): LoggedSnack => {
    const t = new Date(now); t.setDate(t.getDate() - daysAgo);
    return { id: String(Math.random()), snack: snack(c), timestamp: t.toISOString(), mood: 'Neutral', satisfaction: 3 };
};

describe('rules', () => {
    it('maps grades to the binary label', () => {
        expect(['A', 'B', 'C', 'D', 'E'].map(classify)).toEqual(['Healthy', 'Healthy', 'Unhealthy', 'Unhealthy', 'Unhealthy']);
    });

    it('computes a calorie goal from the profile', () => {
        const base = { age: 30, height: 175, weight: 70, activityLevel: 'Moderately Active' as const, goals: [] };
        expect(dailyCalorieGoal(base)).toBe(2450); // (700 + 1093.75 - 150 - 78) * 1.55 = 2426.9
        expect(dailyCalorieGoal({ ...base, goals: ["Lose Weight"] })).toBe(1950);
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

    it('catches impossible labels before they reach the server', () => {
        const ok = { energy_kcal: 520, fat: 30, saturated_fat: 12, carbohydrates: 55, sugars: 40, proteins: 6, salt: 0.3, fiber: 2 };
        expect(labelProblem(ok)).toBeNull();
        expect(labelProblem({ ...ok, saturated_fat: 40 })).toMatch(/Saturated fat/);
        expect(labelProblem({ ...ok, sugars: 60 })).toMatch(/Sugars/);
        expect(labelProblem({ ...ok, energy_kcal: 2000 })).toMatch(/kJ/);
        expect(labelProblem({ ...ok, fat: 60, carbohydrates: 60 })).toMatch(/add up/);
    });
});
