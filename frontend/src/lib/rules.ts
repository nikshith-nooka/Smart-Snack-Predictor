// Deterministic app rules. No model involved here: the model's output arrives from the backend.
import type { ActivityLevel, Category, Challenge, GeneratedSnack, Grade, HistoryEntry, LoggedSnack, Mood, SavedSnack, SnackClassification, SnackDetails, TasteEvent, TasteResets, TasteSignals, UserProfile } from '../types';

/** Nutri-Score A or B counts as "Healthy"; C, D and E as "Unhealthy". */
export const classify = (grade: Grade | string): SnackClassification =>
    grade === 'A' || grade === 'B' ? 'Healthy' : 'Unhealthy';

const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
    'Sedentary': 1.2, 'Lightly Active': 1.375, 'Moderately Active': 1.55, 'Very Active': 1.725,
};

/** Mifflin-St Jeor with the male/female constants averaged (the profile has no sex field),
 *  times the activity factor, -500 kcal to lose weight, +300 to gain muscle; rounded to 50.
 *  Null when age, height or weight is missing (they are optional). */
export const dailyCalorieGoal = (p: Pick<UserProfile, 'age' | 'height' | 'weight' | 'activityLevel' | 'goals'>): number | null => {
    if (!p.age || !p.height || !p.weight) return null;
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
/** A nutrient amount for display: whole calories; grams to 0.1, or to 0.01 below 1 g so a small amount never reads
 * as 0 next to a percentage worked out from the real value ("96% less salt": 0.04 g vs 1 g, not 0 g vs 1 g). */
export const amount = (v: number, unit: string): string => {
    if (unit === 'kcal') return String(Math.round(v));
    if (v > 0 && v < 0.005) return '<0.01';
    return String(Math.round(v * (v < 1 ? 100 : 10)) / (v < 1 ? 100 : 10));
};

export const parseList = (text: string): string[] =>
    text.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)
        .filter((s, i, all) => all.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i);

/** What the server can't take in an avoid list (backend/app/schemas.py), worded for the person, or null. */
export const avoidProblem = (kind: 'allergies' | 'exclusions', words: string[]): string | null => {
    const [most, longest] = kind === 'allergies' ? [20, 40] : [30, 60];
    if (words.some(w => w.length > longest)) return `Put a comma between each one. The longest we can check is ${longest} characters.`;
    return words.length > most ? `We can check up to ${most} of these. Please shorten the list.` : null;
};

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

export const CATEGORIES: { id: Category; label: string }[] = [
    { id: 'homemade', label: 'Homemade' }, { id: 'nuts', label: 'Nuts & seeds' }, { id: 'dried-fruit', label: 'Fruit & dried fruit' },
    { id: 'crisps', label: 'Crisps & savoury' }, { id: 'biscuits', label: 'Biscuits & cakes' }, { id: 'chocolate', label: 'Chocolate' },
    { id: 'sweets', label: 'Sweets' }, { id: 'pastries', label: 'Pastries' },
];
export const categoryLabel = (c: string) => CATEGORIES.find(x => x.id === c)?.label ?? c;

/** Allergy choices offered in onboarding and settings; each maps to an allergen the backend knows. */
export const ALLERGY_CHOICES = ['Peanuts', 'Tree nuts', 'Milk', 'Eggs', 'Gluten', 'Soy', 'Sesame', 'Fish', 'Shellfish'];

export const emptyProfile = (name = ''): UserProfile => ({
    name, age: null, height: null, weight: null, activityLevel: 'Moderately Active',
    dietaryPreferences: [], allergies: [], exclusions: [], goals: [], favouriteCategories: [], budget: null,
    pantryItems: [], setupDone: false,
});

/** Fills fields added since a profile was saved. Profiles from before onboarding existed count as set up. */
export const normaliseProfile = (raw: Partial<UserProfile> | null | undefined): UserProfile | null => {
    if (!raw) return null;
    const legacy = raw.setupDone === undefined;
    const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null);
    return {
        ...emptyProfile(), ...raw,
        age: num(raw.age), height: num(raw.height), weight: num(raw.weight),
        dietaryPreferences: (raw.dietaryPreferences ?? []).filter(d => d !== 'None'),
        exclusions: raw.exclusions ?? [], favouriteCategories: raw.favouriteCategories ?? [], budget: raw.budget ?? null,
        pantryItems: raw.pantryItems ?? [], setupDone: legacy ? true : !!raw.setupDone,
    };
};

/** Newest first, at most `max` entries; a batch identical to the newest one is not added twice. */
export const addHistory = (history: HistoryEntry[], entry: HistoryEntry, max = 30): HistoryEntry[] => {
    const names = (e: HistoryEntry) => e.items.map(i => i.name).join('|');
    if (history[0] && history[0].source === entry.source && names(history[0]) === names(entry)) return history;
    return [entry, ...history].slice(0, max);
};

/** Same snack = same barcode, or same recipe/food id, or (for pairings and labels) same name. */
export const snackKey = (s: Pick<GeneratedSnack, 'code' | 'snackId' | 'name'>) => s.code ?? s.snackId ?? `name:${s.name}`;

export const toggleSaved = (saved: SavedSnack[], snack: GeneratedSnack, now = new Date()): SavedSnack[] =>
    saved.some(x => snackKey(x.snack) === snackKey(snack))
        ? saved.filter(x => snackKey(x.snack) !== snackKey(snack))
        : [{ snack, savedAt: now.toISOString() }, ...saved];

const PLAIN: Record<string, string> = { energy_kcal: 'calories', carbohydrates: 'carbs', sugars: 'sugar', fruits_veg_legumes: 'fruit & veg', saturated_fat: 'saturated fat', proteins: 'protein', fiber: 'fibre' };
const MOOD_RULE: Partial<Record<Mood, string>> = {
    Stressed: 'lower sugar', Sad: 'lower sugar', Tired: 'lower sugar and more fibre',
};

export interface Reason { tone: 'good' | 'warn' | 'info'; text: string }

/** "Why this pick", built only from what the backend returned (the grade model's factors, the label's
 *  diet ticks, the allergy check) and the person's own profile. Nothing here is guessed. */
export const whyThisPick = (d: SnackDetails, profile: Pick<UserProfile, 'dietaryPreferences' | 'allergies' | 'exclusions' | 'goals'>, mood?: Mood): Reason[] => {
    const out: Reason[] = [];
    if (d.prediction) {
        const g = d.prediction.grade;
        out.push({ tone: g <= 'B' ? 'good' : g === 'C' ? 'info' : 'warn', text: `Health grade ${g} from its nutrition per 100 g (A is best).` });
        for (const e of d.prediction.explanation.filter(e => e.direction !== 'neutral' && e.level && e.level !== 'medium').slice(0, 3)) {
            out.push({ tone: e.direction === 'better' ? 'good' : 'warn', text: `${e.level === 'high' ? 'High' : 'Low'} in ${PLAIN[e.feature] ?? e.label.toLowerCase()}: ${e.direction === 'better' ? 'helps' : 'lowers'} the grade.` });
        }
    }
    const avoid = [...profile.allergies, ...profile.exclusions];
    if (d.allergyConflicts.length) {
        out.push({ tone: 'warn', text: `Lists ${d.allergyConflicts.join(', ')}, which you avoid.` });
    } else if (avoid.length) {
        out.push(d.ingredients.length
            ? { tone: 'good', text: `Nothing you avoid (${avoid.join(', ')}) found in its ingredients. Always check the pack.` }
            : { tone: 'info', text: 'There is no ingredient list, so we could not check it against what you avoid.' });
    }
    const ticks: Record<string, keyof NonNullable<SnackDetails['diet']>> = { Vegan: 'vegan', Vegetarian: 'vegetarian', 'Gluten-Free': 'gluten_free' };
    for (const diet of profile.dietaryPreferences) {
        if (diet === 'Keto') out.push(d.nutrition.carbs <= 10 ? { tone: 'good', text: `Fits keto: ${Math.round(d.nutrition.carbs * 10) / 10} g carbs per 100 g.` } : { tone: 'warn', text: `Not keto: ${Math.round(d.nutrition.carbs)} g carbs per 100 g.` });
        else if (ticks[diet] && d.diet) out.push(d.diet[ticks[diet]] ? { tone: 'good', text: `${diet}${d.kind === 'product' ? ' on the label' : ' by its ingredients'}.` } : { tone: 'warn', text: `Not marked ${diet.toLowerCase()}.` });
    }
    if (profile.goals.includes('Gain Muscle') && d.nutrition.protein >= 10) out.push({ tone: 'good', text: `${Math.round(d.nutrition.protein)} g protein per 100 g, for your muscle goal.` });
    if (profile.goals.includes('Lose Weight') && d.nutrition.calories <= 200) out.push({ tone: 'good', text: `${Math.round(d.nutrition.calories)} kcal per 100 g, a lighter choice for your weight goal.` });
    if (mood && MOOD_RULE[mood]) out.push({ tone: 'info', text: `You sounded ${mood.toLowerCase()}, so we leaned towards ${MOOD_RULE[mood]}.` });
    return out;
};

// ---------- taste ----------
/** The id the server knows a snack by (barcode, recipe or food id); pairings and typed labels have none. */
export const tasteId = (s: Pick<GeneratedSnack, 'code' | 'snackId'>): string | null => s.code ?? s.snackId ?? null;

/** Adds a snack to a newest-first list of taste events, without repeats, keeping at most `max`. */
export const addTasteEvent = (list: TasteEvent[], snack: GeneratedSnack, max = 50, now = new Date()): TasteEvent[] =>
    [{ snack, at: now.toISOString() }, ...list.filter(x => snackKey(x.snack) !== snackKey(snack))].slice(0, max);

/** Snack ids per signal, newest first, at most 50 each: saved and logged ones only after their last reset.
 *  A snack logged three times counts three times (the server reads that as "often"). */
export const tasteSignals = (saved: SavedSnack[], logged: LoggedSnack[], viewed: TasteEvent[], dismissed: TasteEvent[], resets: TasteResets = {}): TasteSignals => {
    const after = (at: string, reset?: string) => !reset || at > reset;
    const ids = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).slice(0, 50);
    return {
        saved: ids(saved.filter(x => after(x.savedAt, resets.saved)).map(x => tasteId(x.snack))),
        logged: ids(logged.filter(x => after(x.timestamp, resets.logged)).map(x => tasteId(x.snack))),
        viewed: ids(viewed.map(x => tasteId(x.snack))),
        dismissed: ids(dismissed.map(x => tasteId(x.snack))),
    };
};

export const hasTaste = (t: TasteSignals) => t.saved.length + t.logged.length + t.viewed.length + t.dismissed.length > 0;
