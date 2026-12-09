# Project Audit — Smart Snack Predictor

Audit of the repository as of commit `055b9ad` (`main`), before the ML rebuild.

## 1. Existing architecture

A single-page React 19 + TypeScript app built with Vite. There is no backend. Every "intelligent" feature calls Google Gemini directly from the browser.

```
index.html  (Tailwind via CDN, import map to esm.sh)
└── index.tsx → AppProvider (contexts/AppContext.tsx: theme + user state in localStorage)
    └── App.tsx (HashRouter, sidebar / bottom nav)
        └── components/AppPages.tsx (all 12 pages + shared UI, 1,255 lines)
            └── services/geminiService.ts (8 Gemini calls)
```

| File | Lines | Role |
|---|---|---|
| `components/AppPages.tsx` | 1255 | Every page, every shared component |
| `services/geminiService.ts` | 330 | All Gemini prompts and response schemas |
| `contexts/AppContext.tsx` | 189 | Theme, profile, snack log, coins, streak, challenges, journal; persisted to `localStorage` |
| `constants.tsx` | 81 | Inline SVG icons |
| `types.ts` | 78 | Shared types |
| `App.tsx` | 99 | Routes and layout |
| `index.html` | 159 | Tailwind CDN config, theme CSS, import map |
| `vite.config.ts` | 23 | Injects `GEMINI_API_KEY` into the client bundle |
| `metadata.json` | 8 | Google AI Studio metadata (requests camera + microphone) |

## 2. Existing features and how each works

| Route | Feature | Implementation |
|---|---|---|
| `/` | Landing page | Static |
| `/onboarding` | Profile: name, age, height, weight, goals, diet, activity, allergies | Local form → `localStorage` |
| `/dashboard` | "Smart suggestion", calories today, coins, streak, active challenge | Suggestion = Gemini call; stats = local |
| `/generator` | Snack ideas from craving / activity / mood | Gemini returns 5 names + "Healthy/Unhealthy" + reason |
| `/snack/:name` | Detail: ingredients, recipe, nutrition, alternatives, allergy conflicts, photo | Gemini text call + Gemini image generation, re-run on every visit |
| `/scanner` | Classify a snack photo | Gemini vision call |
| `/pantry` | Snack ideas from pantry ingredients | Gemini call |
| `/journal` | Mood detection from free text / speech + snack suggestion | Web Speech API + Gemini call |
| `/challenges` | Weekly challenges with coin rewards | Gemini call, hardcoded fallback |
| `/log` | Snack history | Local |
| `/analytics` | Healthy/unhealthy pie, mood pie, timeline | Local, Recharts |
| `/settings` | Edit profile, theme | Local |

## 3. Application workflow (current)

1. User fills in the profile → stored in `localStorage`.
2. User describes a craving → the prompt with the profile is sent to `gemini-2.5-flash` → 5 snack names with a label from the LLM.
3. Clicking a snack sends a second prompt → the LLM produces ingredients, recipe and **nutrition numbers** → a third call generates an image.
4. "Log" stores the LLM output locally; analytics aggregate the logged LLM labels.

No step involves a trained model, a dataset or a verifiable nutrition source.

## 4. Technologies

React 19, React Router 7, Recharts 3, `@google/genai`, Vite 6, TypeScript 5.8, Tailwind (CDN runtime). No lockfile, no lint config, no tests, no README.

## 5. AI / external API dependencies

All in `services/geminiService.ts`, all requiring `GEMINI_API_KEY`:

| Function | Model | Used by |
|---|---|---|
| `generateSnackSuggestions` | gemini-2.5-flash | Generator |
| `getSnackDetails` | gemini-2.5-flash | Snack detail |
| `generateSnackImage` | gemini-2.5-flash-image | Snack detail |
| `getDashboardSuggestion` | gemini-2.5-flash | Dashboard |
| `classifySnackFromImage` | gemini-2.5-flash (vision) | Scanner |
| `generatePantrySnacks` | gemini-2.5-flash | Pantry |
| `generateWeeklyChallenges` | gemini-2.5-flash | Challenges, dashboard |
| `analyzeJournalEntry` | gemini-2.5-flash | Journal |

Hardcoded responses: the dashboard falls back to "Apple Slices with Peanut Butter" on any error; challenges fall back to two fixed challenges. Runtime CDN dependencies: `cdn.tailwindcss.com` and `esm.sh` (import map), so the page does not even render offline.

## 6. Missing or incomplete functionality

- **No ML model and no dataset.** "Healthy / Unhealthy" and every nutrition number are LLM text, not measurements or predictions.
- Nutrition for the same snack changes between visits (detail page re-queries Gemini every time, including from the log).
- `protein_goal` challenge type is declared but never progresses.
- "Healthy streak" is labelled *days* but counts consecutive healthy logs.
- Daily calorie goal is a hardcoded `2200`, unrelated to the profile's age/height/weight/activity.
- Profile height, weight, age and activity level are collected but only age is used (in one prompt).
- `index.html` links `/index.css`, which does not exist.
- No README, no setup instructions, no `.env.example`.

## 7. Technical problems

- **React hooks violation:** `DashboardPage` calls `useMemo` after a conditional `return` (`AppPages.tsx:305-312`).
- **State mutation:** `updateChallengeProgress` mutates challenge objects in place (`c.progress += 1`) before `setChallenges`.
- **Invalid SVG:** `Spinner` uses `viewBox="0 0 24"` (`AppPages.tsx:48`).
- Duplicate dependency sources: `package.json` *and* an `esm.sh` import map with caret ranges, so production may load different versions than development.
- Tailwind's CDN build is for prototyping, not production.
- All 12 pages in one 1,255-line file.
- Errors are logged to the console and replaced with generic messages; camera failure silently closes the view.
- `ProfileForm` shows "Profile updated successfully!" during onboarding.
- Module-level `SpeechRecognition` instance created at import time.

## 8. Security concerns

- **API key shipped to the browser.** `vite.config.ts` inlines `GEMINI_API_KEY` into the client bundle via `define`. Anyone who opens the deployed site can read and abuse the key.
- User free text is interpolated straight into LLM prompts (prompt injection; low impact here but uncontrolled).
- Unpinned third-party code loaded from `esm.sh` and `cdn.tailwindcss.com` at runtime.
- `metadata.json` requests camera and microphone permissions.
- Allergy warnings come from an LLM; a missed allergen is a safety issue, and the UI presents it with authority.

## 9. Worth retaining

- Product idea: help people choose better snacks given their goals and dietary constraints.
- Profile onboarding (goals, diet, allergies) — useful input for constraint filtering.
- Snack log and analytics stored locally — useful and needs no AI.
- Light/dark theme, responsive layout with sidebar and mobile bottom nav.
- Typed models in `types.ts` as a starting point.

## 10. Requires replacement or removal

Decision (owner): **every existing feature is kept**; each Gemini call is replaced by real data, a locally trained model, or a documented rule.

| Feature | Gemini today | Replacement |
|---|---|---|
| Generator | LLM invents 5 snacks | Recommender over the product catalogue: craving / activity / mood map to documented filters; ranked by the Nutri-Score model; profile diet and allergens filter |
| Snack detail | LLM nutrition, recipe, alternatives, allergy check | Real per-100 g nutrition, ingredients and allergen tags from Open Food Facts; model grade + explanation; alternatives = better-graded products in the same category; variations = similar products |
| Snack image | Gemini image generation | Product photo URL from Open Food Facts when online; placeholder offline |
| Dashboard suggestion | LLM pick | Same recommender, time-of-day rule |
| Scanner | Gemini vision | Barcode read from the photo or camera, looked up in the local catalogue, then scored by the model; manual barcode entry as fallback |
| Pantry | LLM recipes | Pantry items matched to USDA whole foods; pairs combined into snacks; combined nutrition scored by the model |
| Journal | LLM mood detection | Locally trained text classifier (TF-IDF + linear model) on a public emotion dataset, mapped to the app's moods; mood → snack by a documented rule |
| Challenges / coins | LLM challenges | Deterministic weekly challenges from profile goals; `protein_goal` implemented |
| Log, analytics, settings | none | Kept; nutrition now comes from the dataset |

## 11. Proposed final architecture

```
frontend/  React + TypeScript + Vite (Tailwind built locally, no CDN, no API key)
   │  fetch /api/*
backend/   FastAPI + Pydantic
   ├── app/        inference API (loads model once at startup)
   ├── ml/         dataset download, cleaning, training, evaluation (offline scripts)
   ├── data/       processed snack catalogue (SQLite) — built by scripts, git-ignored
   └── models/     saved scikit-learn pipeline + metrics.json
```

- **Dataset:** Open Food Facts (Open Database License), filtered to snack categories, using per-100 g nutrients, diet labels and allergen tags.
- **Model:** scikit-learn classifier predicting the Nutri-Score grade (A–E) from per-100 g nutrients. The official score and grade columns are the label only, never features (no leakage). Candidates: logistic regression baseline, random forest, gradient boosting (`HistGradientBoostingClassifier`). Selection by macro F1 on a held-out test set.
- **Why this target:** most user-entered or unlabelled snacks lack an official grade; the model estimates it from the nutrition label alone. This is an approximation of a published nutrient-profiling system, and the docs will say so.
- **Second model (journal):** TF-IDF + linear classifier for mood from free text, trained on a public, licensed emotion dataset.
- **Whole foods (pantry):** USDA FoodData Central (public domain) for single ingredients.
- **Explanations:** per-prediction feature contributions plus plain nutrient facts, labelled separately from rule-based dietary filters.
- **Endpoints:** `GET /api/health`, `POST /api/predict`, `POST /api/compare`, `POST /api/recommend`, `GET /api/snacks` (search), `GET /api/snacks/{barcode}`, `POST /api/pantry`, `POST /api/mood`.
- **Offline:** after `train` builds the model and catalogue, nothing calls the network at runtime.
