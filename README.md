# Smart Snack Predictor

Snack suggestions, nutrition grades and mood journaling that run entirely on your machine. No API key, no account, no cloud AI: every result comes from a trained model, a real nutrition dataset or a written rule.

| Feature | What answers it now |
|---|---|
| Dashboard suggestion, Snack generator | 5 ideas mixing homemade snacks (USDA MyPlate Kitchen recipes, ones your pantry covers first) and packaged snacks from 249k Open Food Facts products. Diet and allergy filters and craving / activity / mood / time-of-day rules apply to both; everything is ranked by the Nutri-Score model |
| Snack detail (`/snack/:id`) | Takes a recipe id, a barcode or any snack name. Recipes show ingredients, steps, servings, nutrition per serving and per 100 g, allergens and the recipe photo. Names are matched to a recipe, a USDA food or a product, with "Closest match for …" shown when it is not exact and a plain "couldn't find" when nothing is close. Every snack gets a grade, Healthy/Unhealthy and a reason |
| Check & Compare (new) | Grade your own nutrition label; compare 2–4 snacks side by side |
| Scan | A barcode in the photo (zxing-cpp) wins. Otherwise a local photo recogniser (SigLIP, zero-shot over 191 snacks) names the snack, then nutrition → grade → Healthy/Unhealthy. Below 60 % confidence it says "We're not sure what this is" and shows its top 3 guesses. See [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md) |
| Pantry | Recipes your pantry covers (salt, oil, water and spices assumed), then graded pairs of your items; each opens a detail page |
| Journal | Local mood classifier (GoEmotions) → one Healthy snack, explained for that mood |
| Challenges, coins, streak, log, analytics | Deterministic rules and `localStorage` |

## Run it

Requirements: Python 3.12, Node 20+ (tested with Node 26), about 3 GB of free disk for the raw data.

```bash
# 1. Backend environment
cd backend
python3.12 -m venv .venv            # or: uv venv -p 3.12 .venv
.venv/bin/pip install -r requirements.txt

# 2. Data and models (one time; downloads ~2.5 GB, then works offline)
.venv/bin/python -m ml.download          # resumable
.venv/bin/python -m ml.build_dataset     # ~5 min
.venv/bin/python -m ml.download_vision   # photo recogniser weights, 776 MB
.venv/bin/python -m ml.build_recipes     # USDA dishes table (the recipes themselves are committed)
# optional: re-fetch the MyPlate recipe pages (slow, ~1 h, from the Internet Archive)
# .venv/bin/python -m ml.download_recipes && .venv/bin/python -m ml.build_recipes
.venv/bin/python -m ml.train_nutriscore  # ~1 min (the committed model is already trained)
.venv/bin/python -m ml.train_mood        # ~1 min (committed too)

# 3a. Development: two terminals
.venv/bin/uvicorn app.main:app --port 8000          # in backend/
cd ../frontend && npm install && npm run dev         # http://localhost:5173 (proxies /api)

# 3b. Or one server: build the frontend, FastAPI serves it
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn app.main:app --port 8000   # http://localhost:8000
```

The trained models, the recipe base (`backend/recipes/`, with photos) and the recogniser's measurements are committed. The product catalogue (~60 MB, ODbL), the USDA dish table and the recogniser weights (776 MB) are not, so the download and build steps must run before the API starts. Without the recogniser weights everything else still works; a photo then only reads barcodes.

Tests:

```bash
cd backend && .venv/bin/python -m pytest          # 45 tests: cleaning rules, no-leakage, model, every endpoint, recipes, photo scan
cd frontend && npm test && npm run build          # rule helpers (Vitest), tsc --noEmit, vite build
```

No environment variables are needed. `backend/.env.example` lists the one optional key, used only by the Gemini comparison script below.

## Architecture

```
frontend/  React 19 + TypeScript + Vite, Tailwind built locally (no CDN), React Router (BrowserRouter)
  src/components/AppPages.tsx   all pages (original UI kept)
  src/lib/api.ts                client for /api/*; returns the shapes the Gemini functions returned, plus model fields
  src/lib/rules.ts              grade → Healthy rule, calorie goal, streak, weekly challenges
backend/   FastAPI + Pydantic
  app/main.py        endpoints; serves frontend/dist when built
  app/models.py      model loading, prediction, Shapley explanations
  app/catalogue.py   catalogue, constraints, recommender and pantry rules
  app/kitchen.py     recipes, typical-ingredient estimates and USDA foods: lookup by name, pantry cover, homemade ideas
  app/vision.py      photo recogniser (SigLIP zero-shot) and its snack vocabulary
  ml/                download, build_dataset, train_nutriscore, train_mood, download_vision, eval_vision,
                     download_recipes, build_recipes, compare_gemini
  models/            nutriscore.joblib, mood.joblib, *_metrics.json (siglip/ weights git-ignored)
  recipes/           recipes.json, estimates.json, photos/ (USDA MyPlate Kitchen, with attribution)
  data/              raw/ and processed/ (git-ignored)
```

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status, model version, catalogue size |
| GET | `/api/snacks?q=&limit=` | Search the catalogue |
| GET | `/api/snacks/{barcode}?diet=&allergy=` | Product detail, prediction, explanation, alternatives, allergy conflicts |
| GET | `/api/lookup?q=&diet=&allergy=` | Recipe id or any snack name → recipe / estimate / USDA food / product detail, with how close the match is (404 when nothing is) |
| GET | `/api/photos/{file}` | Recipe photos |
| POST | `/api/predict` | Grade a user-entered label |
| POST | `/api/compare` | 2–4 barcodes or labels |
| POST | `/api/recommend` | Profile + craving / activity / mood / time of day → 5 ranked snacks, homemade and packaged |
| POST | `/api/scan` | Image (≤ 8 MB) → barcodes → products; no barcode → recognised snack, confidence, top 3 guesses |
| POST | `/api/pantry` | Pantry items → covered recipes, then graded singles and pairs |
| POST | `/api/mood` | Text → mood, probabilities, snack |

Pydantic rejects bad input with 422: negative or > 100 g nutrients, energy > 900 kcal, saturated fat > fat, sugars > carbohydrates, macros > 100 g, list and text lengths, unknown diets / moods. Unreadable images get 415.

**Offline check** (done before the recipes and photo recogniser were added; both read only local files at runtime): the API was run under `sandbox-exec` with all outbound network denied (a request to openfoodfacts.org from inside failed with "Operation not permitted"). Every endpoint above was then exercised, along with a browser walkthrough of every page with external hosts blocked. The only things that need the internet at runtime are product photos (they fall back to a placeholder) and the browser's own speech recognition.

**Photos differ from the original.** The Gemini app wrote an image prompt for every snack and showed a generated picture. Here, a recipe shows its own MyPlate photo (stored locally), a packaged product shows its Open Food Facts photo (loaded from Open Food Facts), and anything else shows a "No image available" placeholder. Nothing is generated, so a picture is always of the real thing or absent.

## Results

Nutri-Score model, held-out test set of 50,373 products (details: [MODEL_CARD_NUTRISCORE.md](MODEL_CARD_NUTRISCORE.md)):

| Model (validation) | Accuracy | Macro-F1 |
|---|---|---|
| Always "E" | 0.552 | — |
| Logistic regression | 0.818 | 0.703 |
| Random forest | 0.944 | 0.879 |
| **HistGradientBoosting** (selected) | 0.954 | 0.892 |
| **HistGradientBoosting, test** | **0.954** | **0.891** |
| HistGradientBoosting, test, fruit/veg % blanked | 0.947 | 0.876 |

Test per-class F1: A 0.863 · B 0.788 · C 0.872 · D 0.945 · E 0.986. ROC-AUC (OvR macro) 0.995; 99.1 % of predictions are within one grade.

Mood model, GoEmotions test set of 4,375 comments (details: [MODEL_CARD_MOOD.md](MODEL_CARD_MOOD.md)): accuracy 0.693, macro-F1 0.519. Per-class F1: Happy 0.77 · Neutral 0.71 · Stressed 0.57 · Sad 0.55 · Energetic 0.41 · **Calm 0.11** · **Tired: not predictable**.

Photo recogniser (zero-shot SigLIP, details: [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md)): Food-101 test set top-1 91.5 % over its 101 classes; 90.0 % top-1 / 97.4 % top-3 on the 55 Food-101 classes in the app's 208-label vocabulary; 87.5 % top-1 on 40 public-domain real photos. At the 0.60 "not sure" threshold, 95 % of named held-out Food-101 photos are right.

Data: 354,052 snack barcodes (344,036 distinct products), 4,705 USDA whole foods, 193 MyPlate snack recipes and 32 typical-ingredient estimates. See [DATASET.md](DATASET.md).

### Head-to-head with the original Gemini prompts

`backend/ml/compare_gemini.py` sends the original app's prompts (snack classification by name, journal mood, and with `--photos DIR` photo classification and recipe details) to `gemini-2.5-flash` on held-out data. It compares Gemini with the local models against the official grade, the GoEmotions labels, the photo labels and MyPlate's published nutrition. **It has not been run**: no Gemini API key was available. Put `GEMINI_API_KEY=...` in `backend/.env` and run `python -m ml.compare_gemini --n 200`; results are written to `backend/models/gemini_comparison.json`. Note that this sends product names and test texts to Google.

## Rules (not the model)

- **Healthy / Unhealthy**: predicted grade A or B → Healthy.
- **Diet filters**: vegan / vegetarian / gluten-free from manufacturer labels; keto = carbohydrates ≤ 10 g/100 g.
- **Allergies**: exclude products whose allergen or trace tags match, *or* whose name, category tags or ingredient text contain the allergy word or its FR/DE/ES/IT/NL/PT translation. This over-excludes on purpose ("nut" also hits "coconut").
- **Ranking**: 70 % model health score + 30 % preferences. Post-workout or Gain Muscle → protein; Lose Weight or evening → lower energy density; study/work, Stressed/Sad/Tired → lower sugar; morning or Tired → fibre. The top of the ranking is sampled so repeated requests vary.
- **Homemade ideas**: up to 2 of the 5 are recipes, more when your pantry fully covers them; pantry-covered recipes come first. Recipes go through the same diet, allergy and craving filters (allergens are detected from the ingredient lines).
- **Suggestions** come only from the Sugary/Salty snack groups and dried fruit, with ≥ 40 kcal/100 g, excluding supplements, flours, tinned food and similar categories.
- **Calorie goal**: Mifflin-St Jeor with the male/female constants averaged (the profile has no sex field) × activity factor, −500 kcal for Lose Weight, +300 for Gain Muscle. Logged calories = kcal/100 g × pack serving size (100 g when unknown).
- **Streak**: consecutive days on which every logged snack was Healthy.
- **Weekly challenges** (reset on Monday): log 5 snacks; 3 healthy snacks; then 3 high-protein snacks (≥ 10 g/100 g) for Gain Muscle, otherwise 5 healthy snacks in a row.

## Limitations

- The Nutri-Score model approximates the official algorithm from the label. It is weakest on grade B (F1 0.79). It is trained on packaged snacks, so pantry mixes are scored outside its training data.
- Open Food Facts data is crowd-sourced: product names in many languages, noisy categories, incomplete ingredient lists. Allergen tags are declared on only 11 % of products. **Allergy filtering is best-effort; always check the label.**
- The mood model is trained on Reddit comments, cannot detect Tired, and Calm is nearly never right.
- The photo recogniser only knows 191 snacks and grades a typical version of the food per 100 g, not the item or portion in the photo. Gemini could name anything.
- Recipe nutrition per 100 g is estimated by weighing the ingredients with USDA portion data (median 10 % off MyPlate's own calories). Allergens are detected from ingredient wording.
- Pantry matching is keyword-based. Some common foods only match a processed variant (e.g. eggs → dried egg) because the raw USDA entry lacks sugar or saturated-fat values.
- Calorie and challenge logic are simple, documented rules, not dietary advice. Nothing here is medical advice.
- The frontend bundle is one 800 kB chunk (Recharts); it is not code-split.
