// Client for the local FastAPI backend. Replaces services/geminiService.ts; returns the same
// shapes the Gemini functions returned, plus the model fields (prediction, official grade, ...).
import type { GeneratedSnack, Grade, JournalEntry, Mood, Nutrition, PhotoGuess, Prediction, ScanResult, SnackDetails, UserProfile } from '../types';
import { classify, splitIngredients, timeOfDay } from './rules';

type ApiNutrients = {
    energy_kcal: number; fat: number; saturated_fat: number; carbohydrates: number; sugars: number;
    fiber: number | null; proteins: number; salt: number; fruits_veg_legumes?: number | null;
};
type ApiSnack = {
    code?: string | null; name: string; brand?: string; image_url?: string | null; nutrients: ApiNutrients;
    serving_g?: number | null; predicted_grade?: Grade; official_grade?: Grade | null;
    prediction?: Prediction; reason?: string;
    id?: string; kind?: GeneratedSnack['kind']; uses?: string[];
};
type ApiDetail = ApiSnack & {
    ingredients?: string; ingredients_list?: string[]; instructions?: string[]; ingredients_incomplete: boolean;
    diet: SnackDetails['diet'] | null; allergens_declared: string[]; allergy_conflicts: string[];
    alternatives: ApiSnack[]; variations: ApiSnack[]; source: string;
    match?: { query: string; name: string; exact: boolean };
    servings?: number | null; serving_size?: string; per_serving?: ApiNutrients; description?: string;
};

export type NutrientInput = Omit<ApiNutrients, 'fiber' | 'fruits_veg_legumes'> & { fiber?: number | null; fruits_veg_legumes?: number | null };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
        res = await fetch(path, init);
    } catch {
        throw new Error("We couldn't connect. Check your connection and try again.");
    }
    if (!res.ok) {
        const body = await res.json().catch(() => null);
        const detail = body?.detail;
        // Our own messages are plain strings; validation lists and server errors get a friendly line.
        throw new Error(typeof detail === 'string' ? detail : 'Something went wrong. Please try again.');
    }
    return res.json();
}

const post = <T,>(path: string, body: unknown) =>
    request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const profileBody = (p: UserProfile) => ({
    dietaryPreferences: p.dietaryPreferences, allergies: p.allergies, goals: p.goals, pantryItems: p.pantryItems ?? [],
});

export const toNutrition = (n: ApiNutrients): Nutrition => ({
    calories: n.energy_kcal, protein: n.proteins, carbs: n.carbohydrates, fat: n.fat, fiber: n.fiber, sugar: n.sugars,
    saturatedFat: n.saturated_fat, salt: n.salt, fruitsVegLegumes: n.fruits_veg_legumes ?? null,
});

export const toSnack = (s: ApiSnack): GeneratedSnack => {
    const grade = s.prediction?.grade ?? s.predicted_grade ?? 'C';
    return {
        // Some catalogue names are all lower case ("tea matzos"): capitalise the first letter.
        name: (n => n.charAt(0).toUpperCase() + n.slice(1))(s.brand ? `${s.name} (${s.brand})` : s.name),
        classification: classify(grade),
        reason: s.reason ?? '',
        code: s.code ?? undefined,
        brand: s.brand,
        imageUrl: s.image_url ?? undefined,
        prediction: s.prediction,
        officialGrade: s.official_grade ?? null,
        nutrition: toNutrition(s.nutrients),
        servingG: s.serving_g ?? null,
        snackId: s.kind && s.kind !== 'product' ? s.id : undefined,
        kind: s.kind,
        pantryUses: s.uses?.length ? s.uses : undefined,
    };
};

// ---- the eight former Gemini calls ----

export const generateSnackSuggestions = async (profile: UserProfile, craving: string, activity: string, mood: Mood | ''): Promise<GeneratedSnack[]> => {
    const r = await post<{ items: ApiSnack[] }>('/api/recommend', {
        profile: profileBody(profile), craving, activity, mood: mood || null, limit: 5, seed: Date.now() % 1e6,
    });
    return r.items.map(toSnack);
};

export const getDashboardSuggestion = async (profile: UserProfile): Promise<GeneratedSnack | null> => {
    const day = new Date().toDateString(); // same suggestion all day, a new one tomorrow
    const seed = [...day].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1e6, 7);
    const r = await post<{ items: ApiSnack[] }>('/api/recommend', {
        profile: profileBody(profile), time_of_day: timeOfDay(), limit: 1, seed,
    });
    return r.items[0] ? toSnack(r.items[0]) : null;
};

const toDetails = (d: ApiDetail): SnackDetails => {
    const alternativeItems = d.alternatives.map(toSnack), variationItems = d.variations.map(toSnack);
    return {
        ...toSnack(d),
        nutrition: toNutrition(d.nutrients),
        ingredients: d.ingredients_list ?? (d.ingredients ? splitIngredients(d.ingredients) : []),
        ingredientsIncomplete: d.ingredients_incomplete,
        instructions: d.instructions ?? [],
        alternatives: alternativeItems.map(s => s.name),
        variations: variationItems.map(s => s.name),
        alternativeItems, variationItems,
        allergyConflicts: d.allergy_conflicts,
        diet: d.diet ?? undefined,
        allergensDeclared: d.allergens_declared,
        source: d.source,
        match: d.match,
        servings: d.servings,
        servingSize: d.serving_size,
        perServing: d.per_serving ? toNutrition(d.per_serving) : undefined,
        description: d.description,
    };
};

const profileQuery = (profile: UserProfile) => {
    const q = new URLSearchParams();
    profile.dietaryPreferences.forEach(d => q.append('diet', d));
    profile.allergies.forEach(a => q.append('allergy', a));
    return q;
};

/** A barcode, a recipe id, or any snack name ("apple slices with peanut butter"). */
export const getSnackDetails = async (idOrName: string, profile: UserProfile): Promise<SnackDetails> => {
    const q = profileQuery(profile);
    if (/^\d{4,14}$/.test(idOrName)) return toDetails(await request<ApiDetail>(`/api/snacks/${idOrName}?${q}`));
    q.set('q', idOrName);
    return toDetails(await request<ApiDetail>(`/api/lookup?${q}`));
};

/** One row per product name: the same snack is often listed under several barcodes. */
export const searchSnacks = async (q: string): Promise<GeneratedSnack[]> =>
    (await request<ApiSnack[]>(`/api/snacks?q=${encodeURIComponent(q)}&limit=20`)).map(toSnack)
        .filter((s, i, all) => all.findIndex(x => x.name === s.name) === i).slice(0, 10);

/** Photo -> barcode -> catalogue product; without a known barcode, the on-device recogniser names the snack. */
export const classifySnackFromImage = async (file: File): Promise<ScanResult> => {
    const form = new FormData();
    form.append('image', file);
    const r = await request<{
        products: ApiSnack[]; snack: ApiSnack | null;
        recognition: { is_food: boolean; sure: boolean; guesses: { label: string; probability: number; snack: ApiSnack | null }[] } | null;
    }>('/api/scan', { method: 'POST', body: form });
    if (r.products.length) return { snack: toSnack(r.products[0]), fromBarcode: true, photo: null };
    const rec = r.recognition!;
    const guesses: PhotoGuess[] = rec.guesses.map(g => ({ label: g.label, probability: g.probability, snack: g.snack ? toSnack(g.snack) : null }));
    return { snack: r.snack ? toSnack(r.snack) : null, fromBarcode: false, photo: { isFood: rec.is_food, sure: rec.sure, guesses } };
};

type ApiPantryItem = (ApiDetail & { kind: 'recipe' }) | {
    kind: 'pairing'; name: string; ingredients: { item: string; matched_food: string; source: string; fdc_id: number }[];
    nutrients: ApiNutrients; prediction: Prediction; reason: string;
};

/** Recipes the pantry covers first, then simple pairings of the items. */
export const generatePantrySnacks = async (items: string[], profile: UserProfile): Promise<{ snacks: SnackDetails[]; unmatched: string[] }> => {
    const r = await post<{ items: ApiPantryItem[]; unmatched: string[] }>('/api/pantry', { items, profile: profileBody(profile) });
    const snacks = r.items.map((p): SnackDetails => p.kind === 'recipe' ? toDetails(p) : {
        ...toSnack({ name: p.name, nutrients: p.nutrients, prediction: p.prediction, reason: p.reason, kind: 'pairing' }),
        nutrition: toNutrition(p.nutrients),
        ingredients: p.ingredients.map(i => `${i.item}: ${i.matched_food}`),
        instructions: p.ingredients.length > 1
            ? [`Combine equal weights of ${p.ingredients.map(i => i.item).join(' and ')}.`, 'Nutrition is per 100 g of the mix.']
            : [`Portion the ${p.ingredients[0].item}.`, 'Nutrition is per 100 g.'],
        alternatives: [], variations: [], allergyConflicts: [],
        source: 'USDA FoodData Central',
    });
    return { snacks, unmatched: r.unmatched };
};

export const analyzeJournalEntry = async (text: string, profile: UserProfile): Promise<Omit<JournalEntry, 'id' | 'timestamp' | 'text'>> => {
    const r = await post<{ mood: Mood; probabilities: Record<Mood, number>; suggestion: ApiSnack | null }>(
        '/api/mood', { text, profile: profileBody(profile), seed: Date.now() % 1e6 });
    if (!r.suggestion) throw new Error('No snacks match your diet and allergy settings yet. You can change them in Settings.');
    return { detectedMood: r.mood, moodProbabilities: r.probabilities, suggestion: toSnack(r.suggestion) };
};

// ---- new: label prediction and comparison ----

export const predictLabel = async (name: string, nutrients: NutrientInput): Promise<GeneratedSnack> => {
    const r = await post<{ name: string; nutrients: ApiNutrients; prediction: Prediction; reason: string }>('/api/predict', { name, nutrients });
    return toSnack({ name: r.name, nutrients: r.nutrients, prediction: r.prediction, reason: r.reason });
};

export type CompareInput = { code: string } | { name: string; nutrients: NutrientInput };

export const compareSnacks = async (items: CompareInput[]): Promise<{ items: GeneratedSnack[]; bestIndex: number }> => {
    const r = await post<{ items: ApiSnack[]; best_index: number }>('/api/compare', { items });
    return { items: r.items.map(toSnack), bestIndex: r.best_index };
};
