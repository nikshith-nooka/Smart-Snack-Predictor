// Client for the FastAPI backend (/api/*). Shapes the server's answers into the app's types.
import type { Category, Collection, GeneratedSnack, Grade, JournalEntry, Mood, Nutrition, PhotoGuess, Prediction, ScanResult, SearchNotes, SnackDetails, SortOrder, Swap, SwapWhy, TasteSignals, UserProfile } from '../types';
import { classify, splitIngredients, timeOfDay } from './rules';

type ApiNutrients = {
    energy_kcal: number; fat: number; saturated_fat: number; carbohydrates: number; sugars: number;
    fiber: number | null; proteins: number; salt: number; fruits_veg_legumes?: number | null;
};
type ApiSnack = {
    code?: string | null; name: string; brand?: string; image_url?: string | null; nutrients: ApiNutrients;
    serving_g?: number | null; predicted_grade?: Grade; official_grade?: Grade | null;
    prediction?: Prediction; reason?: string; subgroup?: string; listings?: number;
    id?: string; kind?: GeneratedSnack['kind']; uses?: string[]; allergy_conflicts?: string[];
    category?: Category | null; personal_reason?: string | null;
};
type ApiSwap = ApiSnack & { why: Omit<SwapWhy, 'vsGrade'> & { vs_grade: Grade } };
type ApiDetail = ApiSnack & {
    swaps?: ApiSwap[];
    ingredients?: string; ingredients_list?: string[]; instructions?: string[]; ingredients_incomplete: boolean;
    diet: SnackDetails['diet'] | null; allergens_declared: string[]; allergy_conflicts: string[];
    alternatives: ApiSnack[]; variations: ApiSnack[]; source: string;
    match?: { query: string; name: string; exact: boolean };
    servings?: number | null; serving_size?: string; per_serving?: ApiNutrients; description?: string;
};

export type NutrientInput = Omit<ApiNutrients, 'fiber' | 'fruits_veg_legumes'> & { fiber?: number | null; fruits_veg_legumes?: number | null };

/** Where the API lives, set at build time: VITE_API_URL=https://snack-api.example npm run build. Empty (the default)
 * means the same origin as the app, which the dev and preview servers proxy and FastAPI serves itself. */
export const API_URL = String(import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
/** An API path (/api/...) as a URL the browser can fetch: on the API's own origin when it is hosted elsewhere. */
export const apiUrl = (path: string) => (path.startsWith('/api/') ? API_URL + path : path);

export const OFFLINE_MESSAGE = "We couldn't reach the snack service. Please try again in a moment.";

/** The request never reached the server (no connection, or the service is not running). */
export class OfflineError extends Error {
    readonly offline = true;
    constructor() { super(OFFLINE_MESSAGE); }
}
export const isOffline = (e: unknown) => e instanceof OfflineError;

/** What the app says while the hosted model starts after a quiet spell: never an error, always with a Retry. */
export const WAKING_MESSAGE = 'Waking up the model (~30 s)';

/** The hosted service was still starting when the app stopped retrying by itself (cloudflare/worker.js says so). */
export class WakingError extends Error {
    readonly waking = true;
    constructor() { super(WAKING_MESSAGE); }
}
export const isWakingError = (e: unknown) => e instanceof WakingError;

/** True while requests wait for the starting service and retry by themselves; the banner listens. */
let waking = false;
const wakingListeners = new Set<() => void>();
const setWaking = (on: boolean) => { if (on !== waking) { waking = on; wakingListeners.forEach(f => f()); } };
export const onWaking = (f: () => void) => { wakingListeners.add(f); return () => { wakingListeners.delete(f); }; };
export const isWaking = () => waking;
const WAKE_RETRY_MS = 5_000;
const WAKE_LIMIT_MS = 5 * 60_000;
const wakeNow = new Set<() => void>();
/** Retry: every request waiting for the service asks again now instead of at its next timed try. */
export const retryWakingNow = () => [...wakeNow].forEach(f => f());
const pause = () => new Promise<void>(resolve => {
    const done = () => { clearTimeout(t); wakeNow.delete(done); resolve(); };
    const t = setTimeout(done, WAKE_RETRY_MS);
    wakeNow.add(done);
});

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    for (const started = Date.now(); ;) {
        try {
            res = await fetch(apiUrl(path), init);
        } catch {
            setWaking(false);
            throw new OfflineError();
        }
        const starting = res.status === 503 && (await res.clone().json().catch(() => null))?.waking === true;
        const wait = starting && Date.now() - started < WAKE_LIMIT_MS;
        setWaking(wait);
        if (starting && !wait) throw new WakingError(); // the page shows the same message, with its own Retry
        if (!wait) break;
        await pause();
    }
    if (!res.ok) {
        const body = await res.json().catch(() => null);
        const detail = body?.detail;
        if (typeof detail === 'string') throw new Error(detail);
        // The dev and preview proxies answer 502/504 when the backend is down.
        if (res.status >= 500) throw new OfflineError();
        throw new Error('Something in that request was not accepted. Check it and try again.');
    }
    return res.json();
}

const post = <T,>(path: string, body: unknown) =>
    request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const profileBody = (p: UserProfile) => ({
    dietaryPreferences: p.dietaryPreferences, allergies: p.allergies, goals: p.goals,
    pantryItems: p.pantryItems ?? [], exclusions: p.exclusions ?? [],
});

/** Allergies and excluded ingredients: both are checked the same way on the server. */
export const avoidList = (p: Pick<UserProfile, 'allergies' | 'exclusions'>) =>
    [...p.allergies, ...(p.exclusions ?? [])].filter((s, i, all) => all.indexOf(s) === i);

export const toNutrition = (n: ApiNutrients): Nutrition => ({
    calories: n.energy_kcal, protein: n.proteins, carbs: n.carbohydrates, fat: n.fat, fiber: n.fiber, sugar: n.sugars,
    saturatedFat: n.saturated_fat, salt: n.salt, fruitsVegLegumes: n.fruits_veg_legumes ?? null,
});

export const toSnack = (s: ApiSnack): GeneratedSnack => {
    const grade = s.prediction?.grade ?? s.predicted_grade;
    // Never show a made-up grade: a snack without one is a broken answer from the API.
    if (!grade) throw new Error(`The snack service sent "${s.name}" without a health grade.`);
    return {
        // Some catalogue names are all lower case ("tea matzos"): capitalise the first letter.
        name: (n => n.charAt(0).toUpperCase() + n.slice(1))(s.name),
        classification: classify(grade),
        grade,
        reason: s.reason ?? '',
        code: s.code ?? undefined,
        brand: s.brand || undefined,
        imageUrl: s.image_url ? apiUrl(s.image_url) : undefined,
        prediction: s.prediction,
        officialGrade: s.official_grade ?? null,
        nutrition: toNutrition(s.nutrients),
        servingG: s.serving_g ?? null,
        snackId: s.kind && s.kind !== 'product' ? s.id : undefined,
        kind: s.kind ?? (s.code ? 'product' : undefined),
        subgroup: s.subgroup,
        pantryUses: s.uses?.length ? s.uses : undefined,
        allergyConflicts: s.allergy_conflicts,
        listings: s.listings,
        category: s.category ?? undefined,
        personalReason: s.personal_reason ?? undefined,
    };
};

export type Suggestions = { items: GeneratedSnack[]; rules: string[]; generatedAt?: string };

export const generateSnackSuggestions = async (profile: UserProfile, craving: string, activity: string, mood: Mood | '', taste?: TasteSignals): Promise<Suggestions> => {
    const r = await post<{ items: ApiSnack[]; rules_applied: string[] }>('/api/recommend', {
        profile: profileBody(profile), craving, activity, mood: mood || null, limit: 6, seed: Date.now() % 1e6, taste,
    });
    return { items: r.items.map(toSnack), rules: r.rules_applied };
};

/** Five picks for today, seeded by the date: they change only when your answers or what you save, log or skip do.
 *  A GET, so the service worker can keep the last answer for offline use; generatedAt says when it was made. */
export const getTodaysPicks = async (profile: UserProfile, taste?: TasteSignals): Promise<Suggestions> => {
    const day = new Date().toDateString();
    const seed = [...day].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1e6, 7);
    const q = new URLSearchParams({ time_of_day: timeOfDay(), limit: '5', seed: String(seed) });
    profile.dietaryPreferences.forEach(d => q.append('diet', d));
    profile.allergies.forEach(a => q.append('allergy', a));
    (profile.exclusions ?? []).forEach(e => q.append('exclude', e));
    profile.goals.forEach(g => q.append('goal', g));
    (profile.pantryItems ?? []).forEach(p => q.append('pantry', p));
    if (taste) (Object.entries(taste) as [string, string[]][]).forEach(([k, ids]) => ids.forEach(id => q.append(k, id)));
    const r = await request<{ items: ApiSnack[]; rules_applied: string[]; generated_at: string }>(`/api/picks?${q}`);
    return { items: r.items.map(toSnack), rules: r.rules_applied, generatedAt: r.generated_at };
};

export const daySeed = (d = new Date()) => Number(`${d.getFullYear()}${d.getMonth() + 1}${d.getDate()}`);

export type DiscoverQuery = { q?: string; category?: Category | ''; collection?: string; sort?: SortOrder | 'shuffle'; diets?: string[]; avoid?: string[]; limit?: number; offset?: number; seed?: number; taste?: TasteSignals };
export type DiscoverResult = { items: GeneratedSnack[]; total: number; search?: SearchNotes | null; collection?: Collection | null };

export const discover = async (o: DiscoverQuery): Promise<DiscoverResult> => {
    const q = new URLSearchParams();
    if (o.q) q.set('q', o.q);
    if (o.category) q.set('category', o.category);
    if (o.collection) q.set('collection', o.collection);
    q.set('month', String(new Date().getMonth() + 1)); // Seasonal homemade follows your calendar, not the server's
    q.set('sort', o.sort ?? 'best');
    (o.diets ?? []).forEach(d => q.append('diet', d));
    (o.avoid ?? []).forEach(a => q.append('allergy', a));
    q.set('limit', String(o.limit ?? 24));
    q.set('offset', String(o.offset ?? 0));
    if (o.seed) q.set('seed', String(o.seed));
    if (o.sort === 'for_you' && o.taste) (Object.entries(o.taste) as [string, string[]][]).forEach(([k, ids]) => ids.forEach(id => q.append(k, id)));
    const r = await request<{ items: ApiSnack[]; total: number; search?: SearchNotes | null; collection?: Collection | null }>(`/api/discover?${q}`);
    return { items: r.items.map(toSnack), total: r.total, search: r.search, collection: r.collection };
};

/** The rule-based collections, with each rule in words and how many snacks it holds. */
export const getCollections = (): Promise<Collection[]> =>
    request<Collection[]>(`/api/collections?month=${new Date().getMonth() + 1}`);

const toSwap = (s: ApiSwap): Swap => ({
    snack: toSnack(s),
    why: { grade: s.why.grade, vsGrade: s.why.vs_grade, text: s.why.text, facts: s.why.facts, missing: s.why.missing },
});

/** Healthier swaps for a snack you have (a barcode or recipe/food id), within your diet and avoid list. */
export const getSwaps = async (id: string, profile: UserProfile): Promise<{ name: string; grade: Grade; swaps: Swap[] }> => {
    const r = await request<{ name: string; grade: Grade; swaps: ApiSwap[] }>(`/api/swaps/${encodeURIComponent(id)}?${profileQuery(profile)}`);
    return { name: r.name, grade: r.grade, swaps: r.swaps.map(toSwap) };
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
        swaps: d.swaps?.map(toSwap),
    };
};

const profileQuery = (profile: UserProfile) => {
    const q = new URLSearchParams();
    profile.dietaryPreferences.forEach(d => q.append('diet', d));
    avoidList(profile).forEach(a => q.append('allergy', a));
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
        .filter((s, i, all) => all.findIndex(x => x.name === s.name && x.brand === s.brand) === i).slice(0, 10);

/** Photo -> barcode -> catalogue product; without a known barcode, the on-device recogniser names the snack. */
export const classifySnackFromImage = async (file: File, profile: UserProfile): Promise<ScanResult> => {
    const form = new FormData();
    form.append('image', file);
    avoidList(profile).forEach(a => form.append('allergy', a));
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

export const analyzeJournalEntry = async (text: string, profile: UserProfile): Promise<Omit<JournalEntry, 'id' | 'timestamp' | 'text'> & { rules: string[] }> => {
    const r = await post<{ mood: Mood; source: 'model' | 'keywords'; probabilities: Record<Mood, number>; suggestion: ApiSnack | null; rules_applied: string[] }>(
        '/api/mood', { text, profile: profileBody(profile), seed: Date.now() % 1e6 });
    if (!r.suggestion) throw new Error('No snack fits your diet and what you avoid yet. You can change them in Settings.');
    return { detectedMood: r.mood, moodSource: r.source === 'keywords' ? 'rules' : 'model', moodProbabilities: r.probabilities, suggestion: toSnack(r.suggestion), rules: r.rules_applied };
};

export const predictLabel = async (name: string, nutrients: NutrientInput): Promise<GeneratedSnack> => {
    const r = await post<{ name: string; nutrients: ApiNutrients; prediction: Prediction; reason: string }>('/api/predict', { name, nutrients });
    return toSnack({ name: r.name, nutrients: r.nutrients, prediction: r.prediction, reason: r.reason });
};

export type CompareInput = { code: string } | { name: string; nutrients: NutrientInput };

/** How a snack goes into a comparison: by barcode when it has one, otherwise by its nutrition per 100 g. */
export const compareInput = (s: GeneratedSnack): CompareInput | null => {
    if (s.code) return { code: s.code };
    const n = s.nutrition;
    if (!n) return null;
    return { name: s.name, nutrients: { energy_kcal: n.calories, fat: n.fat, saturated_fat: n.saturatedFat ?? 0, carbohydrates: n.carbs, sugars: n.sugar, proteins: n.protein, salt: n.salt ?? 0, fiber: n.fiber, fruits_veg_legumes: n.fruitsVegLegumes ?? null } };
};

export const compareSnacks = async (items: CompareInput[]): Promise<{ items: GeneratedSnack[]; bestIndex: number }> => {
    const r = await post<{ items: ApiSnack[]; best_index: number }>('/api/compare', { items });
    return { items: r.items.map(toSnack), bestIndex: r.best_index };
};

export type TasteFeature = { kind: 'cat' | 'brand' | 'word'; key: string; label: string; weight: number; from: string[] };
export type TasteSummary = { categories: TasteFeature[]; brands: TasteFeature[]; words: TasteFeature[]; fewer: TasteFeature[]; counts: Record<keyof TasteSignals, number> };

/** What the server makes of these signals: the same weights it uses to order picks. */
export const getTasteSummary = (taste: TasteSignals): Promise<TasteSummary> => post<TasteSummary>('/api/taste', taste);
