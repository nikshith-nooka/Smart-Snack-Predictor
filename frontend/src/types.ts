
export type DietaryPreference = "None" | "Vegetarian" | "Vegan" | "Gluten-Free" | "Keto";
export type ActivityLevel = "Sedentary" | "Lightly Active" | "Moderately Active" | "Very Active";
export type Goal = "Lose Weight" | "Maintain Weight" | "Gain Muscle" | "Eat Healthier";
export type Mood = "Happy" | "Stressed" | "Tired" | "Neutral" | "Sad" | "Energetic" | "Calm";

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
  age: number;
  height: number; // in cm
  weight: number; // in kg
  dietaryPreferences: DietaryPreference[];
  allergies: string[];
  activityLevel: ActivityLevel;
  goals: Goal[];
  pantryItems: string[];
  challenges: Challenge[];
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
  // Fields added by the local backend
  code?: string;              // Open Food Facts barcode, when the snack is a catalogue product
  brand?: string;
  imageUrl?: string;
  prediction?: Prediction;
  officialGrade?: Grade | null;
  nutrition?: Nutrition;      // per 100 g
  servingG?: number | null;
  snackId?: string;           // recipe, estimate or USDA food id: opens /snack/<snackId>
  kind?: 'product' | 'recipe' | 'estimate' | 'food' | 'pairing';
  pantryUses?: string[];      // pantry items a recipe uses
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

export type ImageClassificationResult = GeneratedSnack;

/** Per 100 g. */
export interface Nutrition {
  calories: number;
  protein: number; // in grams
  carbs: number; // in grams
  fat: number; // in grams
  fiber: number | null; // in grams; null when not declared
  sugar: number; // in grams;
  saturatedFat?: number;
  salt?: number;
  fruitsVegLegumes?: number | null; // %
}

export interface SnackDetails extends GeneratedSnack {
  photoPrompt?: string;
  imageUrl?: string;
  ingredients: string[];
  instructions: string[];
  nutrition: Nutrition;
  alternatives: string[];
  variations: string[];
  allergyConflicts: string[];
  // Fields added by the local backend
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
}

export interface LoggedSnack {
  id: string;
  snack: SnackDetails;
  timestamp: string;
  mood: Mood;
  satisfaction: number; // 1-5
}

export interface JournalEntry {
    id: string;
    text: string;
    detectedMood: Mood;
    suggestion: GeneratedSnack;
    timestamp: string;
    moodProbabilities?: Partial<Record<Mood, number>>;
}
