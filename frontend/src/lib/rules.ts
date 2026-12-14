// Deterministic app rules that replaced Gemini calls or fixed audit bugs. No model involved here.
import type { ActivityLevel, Challenge, Grade, LoggedSnack, SnackClassification, SnackDetails, UserProfile } from '../types';

/** Nutri-Score A or B counts as "Healthy"; C, D and E as "Unhealthy". */
export const classify = (grade: Grade | string): SnackClassification =>
    grade === 'A' || grade === 'B' ? 'Healthy' : 'Unhealthy';

const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
    'Sedentary': 1.2, 'Lightly Active': 1.375, 'Moderately Active': 1.55, 'Very Active': 1.725,
};

/** Mifflin-St Jeor with the male/female constants averaged (the profile has no sex field),
 *  times the activity factor, -500 kcal to lose weight, +300 to gain muscle; rounded to 50. */
export const dailyCalorieGoal = (p: Pick<UserProfile, 'age' | 'height' | 'weight' | 'activityLevel' | 'goals'>): number => {
    const bmr = 10 * p.weight + 6.25 * p.height - 5 * p.age - 78;
    let kcal = bmr * (ACTIVITY_FACTOR[p.activityLevel] ?? 1.55);
    if (p.goals.includes('Lose Weight')) kcal -= 500;
    if (p.goals.includes('Gain Muscle')) kcal += 300;
    return Math.max(1200, Math.round(kcal / 50) * 50);
};

/** Calories in one logged portion: per-100 g energy x serving size (100 g when the pack gives none). */
export const snackCalories = (s: Pick<SnackDetails, 'nutrition' | 'servingG'>): number =>
    Math.round((s.nutrition?.calories ?? 0) * (s.servingG ?? 100) / 100);

const dayKey = (d: Date) => d.toDateString();

/** Consecutive days, ending today (or yesterday if nothing is logged yet today), on which
 *  at least one snack was logged and every logged snack was Healthy. */
export const healthyStreakDays = (logs: LoggedSnack[], now = new Date()): number => {
    const byDay = new Map<string, boolean>();
    for (const l of logs) {
        const k = dayKey(new Date(l.timestamp));
        byDay.set(k, (byDay.get(k) ?? true) && l.snack.classification === 'Healthy');
    }
    const day = new Date(now);
    if (!byDay.has(dayKey(day))) day.setDate(day.getDate() - 1);
    let streak = 0;
    while (byDay.get(dayKey(day)) === true) {
        streak++;
        day.setDate(day.getDate() - 1);
    }
    return streak;
};

/** Monday of the current week, used to reset challenges weekly. */
export const weekId = (now = new Date()): string => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.toDateString();
};

export const HIGH_PROTEIN_G = 10;

export const weeklyChallenges = (p: Pick<UserProfile, 'goals'>): Challenge[] => {
    const list: Omit<Challenge, 'progress' | 'isCompleted'>[] = [
        { id: 'log-5-snacks', description: 'Log any 5 snacks this week', goal: 5, reward: 50, type: 'log' },
        { id: 'log-3-healthy', description: 'Eat 3 healthy snacks (health grade A or B)', goal: 3, reward: 75, type: 'healthy' },
        p.goals.includes('Gain Muscle')
            ? { id: 'protein-3', description: `Log 3 high-protein snacks (${HIGH_PROTEIN_G} g+ protein per 100 g)`, goal: 3, reward: 100, type: 'protein_goal' }
            : { id: 'healthy-run-5', description: 'Log 5 healthy snacks in a row (a C, D or E grade resets it)', goal: 5, reward: 100, type: 'avoid_unhealthy' },
    ];
    return list.map(c => ({ ...c, progress: 0, isCompleted: false }));
};

/** Returns new challenge objects (no mutation) and the coins earned by completing any. */
export const applySnackToChallenges = (challenges: Challenge[], snack: SnackDetails): { challenges: Challenge[]; coins: number } => {
    let coins = 0;
    const healthy = snack.classification === 'Healthy';
    const next = challenges.map(c => {
        if (c.isCompleted) return c;
        let progress = c.progress;
        if (c.type === 'log') progress += 1;
        else if (c.type === 'healthy' && healthy) progress += 1;
        else if (c.type === 'avoid_unhealthy') progress = healthy ? progress + 1 : 0;
        else if (c.type === 'protein_goal' && (snack.nutrition?.protein ?? 0) >= HIGH_PROTEIN_G) progress += 1;
        const isCompleted = progress >= c.goal;
        if (isCompleted) coins += c.reward;
        return { ...c, progress: Math.min(progress, c.goal), isCompleted };
    });
    return { challenges: next, coins };
};

/** Split an ingredient list on top-level commas, keeping "(...)" groups intact. */
export const splitIngredients = (text: string): string[] => {
    const out: string[] = [];
    let depth = 0, cur = '';
    for (const ch of text) {
        if (ch === '(' || ch === '[') depth++;
        if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        if ((ch === ',' || ch === ';') && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.replace(/[_*]/g, '').trim().replace(/\.$/, '')).filter(Boolean);
};

export const timeOfDay = (d = new Date()): 'morning' | 'afternoon' | 'evening' =>
    d.getHours() < 12 ? 'morning' : d.getHours() < 17 ? 'afternoon' : 'evening';

/** "Peanuts, milk ,, tree nuts" -> ["Peanuts", "milk", "tree nuts"]: trimmed, no blanks, no repeats (case-insensitive). */
export const parseList = (text: string): string[] =>
    text.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)
        .filter((s, i, all) => all.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i);

type LabelInput = { energy_kcal: number; fat: number; saturated_fat: number; carbohydrates: number; sugars: number;
    proteins: number; salt: number; fiber?: number | null; fruits_veg_legumes?: number | null };

/** The same checks the server makes on a typed nutrition label, worded for people; null when the label is fine. */
export const labelProblem = (n: LabelInput): string | null => {
    if (n.energy_kcal > 900) return 'Energy is over 900 kcal per 100 g. Check you copied kcal, not kJ.';
    const grams: [keyof LabelInput, string][] = [['fat', 'Fat'], ['saturated_fat', 'Saturated fat'], ['carbohydrates', 'Carbohydrates'],
        ['sugars', 'Sugars'], ['proteins', 'Protein'], ['salt', 'Salt'], ['fiber', 'Fibre'], ['fruits_veg_legumes', 'Fruit & veg']];
    for (const [k, name] of grams) if ((n[k] ?? 0) > 100) return `${name} can't be more than 100 per 100 g.`;
    if (n.saturated_fat > n.fat) return "Saturated fat can't be more than total fat.";
    if (n.sugars > n.carbohydrates) return "Sugars can't be more than total carbohydrates.";
    if (n.fat + n.carbohydrates + n.proteins + n.salt + (n.fiber ?? 0) > 105) return 'Fat, carbohydrates, protein, salt and fibre add up to more than 100 g. Use the per-100 g column.';
    return null;
};
