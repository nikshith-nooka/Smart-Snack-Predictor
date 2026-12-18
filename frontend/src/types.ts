export type DietaryPreference = "None" | "Vegetarian" | "Vegan" | "Gluten-Free" | "Keto";
export type ActivityLevel = "Sedentary" | "Lightly Active" | "Moderately Active" | "Very Active";
export type Goal = "Lose Weight" | "Maintain Weight" | "Gain Muscle" | "Eat Healthier";
export type Mood = "Happy" | "Stressed" | "Tired" | "Neutral" | "Sad" | "Energetic" | "Calm";
/** Discover categories, as the backend names them. */
export type Category = "homemade" | "sweets" | "chocolate" | "biscuits" | "pastries" | "nuts" | "crisps" | "dried-fruit";
export type SortOrder = "best" | "protein" | "fibre" | "less_sugar" | "fewer_calories" | "widely_sold" | "for_you" | "relevance";
export type Budget = "low" | "medium" | "high";

export interface Challenge {
  id: string;
  description: string;
  goal: number;
  progress: number;
  reward: number;
  isCompleted: boolean;
  type: 'log' | 'healthy' | 'avoid_unhealthy' | 'protein_goal';
}

export interface UserProfile {
  name: string;
  /** Optional body details, only used for the daily calorie estimate. */
  age: number | null;
  height: number | null; // cm
  weight: number | null; // kg
  activityLevel: ActivityLevel;
  dietaryPreferences: DietaryPreference[];
  allergies: string[];
  /** Ingredients left out for any reason ("palm oil"); filtered like allergy words. */
  exclusions: string[];
  goals: Goal[];
  favouriteCategories: Category[];
  /** Stored only: the snack data has no prices. */
  budget: Budget | null;
  pantryItems: string[];
  /** True once onboarding was finished or skipped. */
  setupDone: boolean;
}

export type SnackClassification = "Healthy" | "Unhealthy";
export type Grade = "A" | "B" | "C" | "D" | "E";

/** One nutrient's push on the predicted grade (positive impact = towards E). */
export interface Explanation {
  feature: string;
  label: string;
  unit: string;
  value: number | null;
  typical: number;
  /** FSA front-of-pack level per 100 g (fibre/protein: EU "high" claims only); null when no threshold applies. */
  level?: "high" | "medium" | "low" | null;
  impact: number;
  direction: "worse" | "better" | "neutral";
}

/** Output of the local Nutri-Score model. */
export interface Prediction {
  grade: Grade;
  score: number; // 0-100, from the expected grade
  probabilities: Record<Grade, number>;
  explanation: Explanation[];
  model_version: string;
}

export interface GeneratedSnack {
  name: string;
  classification: SnackClassification; // rule: model grade A/B = Healthy
  reason: string;
  /** Predicted grade, present even on light list results that carry no full prediction. */
  grade: Grade;
  code?: string;              // Open Food Facts barcode, when the snack is a catalogue product
  brand?: string;
  imageUrl?: string;
  prediction?: Prediction;
  officialGrade?: Grade | null;
  nutrition?: Nutrition;      // per 100 g
  servingG?: number | null;
  snackId?: string;           // recipe, estimate or USDA food id: opens /snack/<snackId>
  kind?: 'product' | 'recipe' | 'estimate' | 'food' | 'pairing';
  subgroup?: string;          // Open Food Facts sub-group ("Nuts", "Sweets")
  pantryUses?: string[];      // pantry items a recipe uses
  allergyConflicts?: string[];
  /** Barcodes listed under this name in Open Food Facts (Discover's "widely sold" order). */
  listings?: number;
  /** Discover category, from the server's rules ("nuts", "crisps", "homemade"...). */
  category?: Category;
  /** Which of the person's own signals lifted this pick ("Because you saved Natural Almonds"), when one did. */
  personalReason?: string;
}

/** What the scanner saw in a photo without a known barcode. */
export interface PhotoGuess {
  label: string;
  probability: number;
  snack: GeneratedSnack | null;
}

export interface ScanResult {
  /** The snack, when a barcode matched or the recogniser is sure. */
  snack: GeneratedSnack | null;
  fromBarcode: boolean;
  /** Recogniser output: null when a barcode was found. */
  photo: { isFood: boolean; sure: boolean; guesses: PhotoGuess[] } | null;
}

/** Per 100 g. */
export interface Nutrition {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number | null; // null when not declared
  sugar: number;
  saturatedFat?: number;
  salt?: number;
  fruitsVegLegumes?: number | null; // %
}

/** Why a swap is healthier, in the catalogue's own numbers per 100 g. Missing values are named, never guessed. */
export interface SwapWhy {
  grade: Grade;
  vsGrade: Grade;
  /** "Grade B vs D. Per 100 g: 40% less sugar" */
  text: string;
  facts: { nutrient: string; label: string; unit: string; this: number; swap: number; change: number; text: string }[];
  missing: { nutrient: string; label: string; on: 'this' | 'swap' | 'both' }[];
}

export interface Swap {
  snack: GeneratedSnack;
  why: SwapWhy;
}

/** A rule-based collection; `rule` is shown word for word. */
export interface Collection {
  id: string;
  title: string;
  rule: string;
  kind: 'packaged' | 'homemade';
  count?: number;
  season?: string;
}

/** What the search understood: typo fixes, synonyms used, things left out. */
export interface SearchNotes {
  terms: string[];
  corrected: Record<string, string>;
  synonyms: Record<string, string[]>;
  without: string[];
  diets: string[];
}

export interface SnackDetails extends GeneratedSnack {
  ingredients: string[];
  instructions: string[];
  nutrition: Nutrition;
  alternatives: string[];
  variations: string[];
  allergyConflicts: string[];
  alternativeItems?: GeneratedSnack[];
  variationItems?: GeneratedSnack[];
  diet?: { vegan: boolean; vegetarian: boolean; gluten_free: boolean };
  allergensDeclared?: string[];
  ingredientsIncomplete?: boolean;
  source?: string;
  /** Free-text lookups: what the name matched. */
  match?: { query: string; name: string; exact: boolean };
  servings?: number | null;
  servingSize?: string;
  perServing?: Partial<Nutrition>;
  description?: string;
  /** Healthier swaps in the same category, each with its reason. */
  swaps?: Swap[];
}

export interface LoggedSnack {
  id: string;
  snack: SnackDetails;
  timestamp: string;
  mood: Mood;
  satisfaction: number; // 1-5
  /** Logged while offline: kept on this device like every entry; its swap ideas load once the app is back online. */
  offline?: boolean;
}

export interface JournalEntry {
  id: string;
  text: string;
  detectedMood: Mood;
  suggestion: GeneratedSnack;
  timestamp: string;
  moodProbabilities?: Partial<Record<Mood, number>>;
  moodSource?: 'model' | 'rules'; // missing on entries saved before it was recorded
}

export interface SavedSnack {
  snack: GeneratedSnack;
  savedAt: string;
}

/** One batch of suggestions, kept so people can find an idea again. */
export interface HistoryEntry {
  id: string;
  at: string;
  source: 'Home' | 'Ideas' | 'Journal' | 'Scan' | 'Pantry';
  /** What was asked ("something salty, after the gym") or what was seen. */
  label: string;
  items: GeneratedSnack[];
  /** Rules the server applied (diet, allergies, goals...). */
  rules?: string[];
  mood?: Mood;
}

/** A snack marked "not for me" or opened, kept per account to learn taste. */
export interface TasteEvent {
  snack: GeneratedSnack;
  at: string;
}

/** Saved and logged snacks older than these times are no longer used for taste (the snacks themselves stay). */
export interface TasteResets {
  saved?: string;
  logged?: string;
}

/** What is sent to the server: snack ids per signal, newest first. */
export interface TasteSignals {
  saved: string[];
  logged: string[];
  viewed: string[];
  dismissed: string[];
}
