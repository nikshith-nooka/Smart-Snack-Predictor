# Smart Snack Predictor

Snack suggestions, nutrition grades, photo scanning and mood journaling that run entirely on your own machine. There is no API key, no account and no cloud AI. Every result comes from a trained model, a real nutrition dataset or a written rule, and the app tells you which.

## What it does

| Feature | How it works |
|---|---|
| Dashboard suggestion, snack generator | Ideas that mix homemade snacks (USDA MyPlate Kitchen recipes, the ones your pantry covers first) with packaged snacks from Open Food Facts. Diet and allergy filters plus craving, activity, mood and time-of-day rules apply to both. Everything is ranked by the Nutri-Score model. |
| Snack detail | Takes a recipe id, a barcode or any snack name and matches it to a recipe, a USDA food or a product. If the match is not exact it says "Closest match for …". Every snack gets a grade (A–E), Healthy/Unhealthy and a one-line reason. |
| Check and compare | Grade your own nutrition label, or compare 2–4 snacks side by side. |
| Scan | A barcode in the photo (zxing-cpp) wins. If there is no known barcode, a local photo recogniser (SigLIP, zero-shot over 191 snacks) names the snack, then looks up its nutrition and grade. Below 60 % confidence it says it is not sure and shows its top 3 guesses. |
| Pantry | Recipes your pantry covers (salt, oil, water and spices assumed), then graded pairings of your items. |
| Journal | A local mood classifier picks one Healthy snack and explains it in terms of that mood. |
| Challenges, coins, streak, log, analytics | Deterministic rules, stored in the browser's `localStorage`. |

## Architecture

![Architecture: React pages and API client in the browser call the FastAPI app, which uses the catalogue, kitchen, models and photo recogniser, all loaded from files in backend/](docs/architecture.svg)

*The browser calls FastAPI over `/api/*`. The backend loads parquet tables, recipe JSON and model files into memory at startup. The photo recogniser loads on the first scan that has no known barcode.*

There is no SQL database. Storage is:

- **Server:** files under `backend/`, read into pandas when the API starts. These are `data/processed/*.parquet` (Open Food Facts snacks, USDA SR Legacy whole foods, USDA FNDDS dishes), `recipes/recipes.json`, `estimates.json` and `photos/`, and `models/*.joblib` plus the `models/siglip/` weights.
- **Browser:** `localStorage` holds the profile, snack log, coins, challenges, journal entries and theme. The server keeps no user data. The profile is sent with each request that needs it and is not stored.

| Path | Contents |
|---|---|
| `frontend/` | React 19, TypeScript, Vite, Tailwind (built locally), React Router |
| `frontend/src/components/AppPages.tsx` | All pages |
| `frontend/src/lib/api.ts` | Client for `/api/*` |
| `frontend/src/lib/rules.ts` | Healthy rule, calorie goal, streak, weekly challenges |
| `frontend/src/contexts/AppContext.tsx` | App state, saved to `localStorage` |
| `backend/app/main.py` | FastAPI endpoints. Serves `frontend/dist` when it has been built |
| `backend/app/catalogue.py` | Product catalogue, diet and allergy filters, recommender, pantry pairings |
| `backend/app/kitchen.py` | Recipes, typical-ingredient estimates and USDA foods: name lookup, pantry cover, homemade ideas |
| `backend/app/models.py` | Nutri-Score and mood models, Shapley explanations, mood keyword layer |
| `backend/app/vision.py` | Photo recogniser (SigLIP zero-shot) and its snack vocabulary |
| `backend/ml/` | Offline scripts: download, build datasets and recipes, train, evaluate |

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status, model version, mood labels, catalogue and whole-food counts |
| GET | `/api/lookup?q=&diet=&allergy=` | Recipe id or any snack name → recipe, estimate, USDA food or product detail, with match quality. 404 when nothing is close |
| GET | `/api/snacks?q=&limit=` | Search the catalogue |
| GET | `/api/snacks/{barcode}?diet=&allergy=` | Product detail: prediction, explanation, alternatives, variations, allergy conflicts |
| POST | `/api/predict` | Grade a nutrition label you type in |
| POST | `/api/compare` | Grade 2–4 barcodes or labels and pick the best |
| POST | `/api/recommend` | Profile plus craving, activity, mood or time of day → ranked homemade and packaged snacks |
| POST | `/api/scan` | Image (8 MB max) → barcodes → products. With no known barcode: recognised snack, confidence, top 3 guesses |
| POST | `/api/pantry` | Pantry items → covered recipes, then graded pairings |
| POST | `/api/mood` | Journal text → mood, probabilities, one Healthy snack |
| GET | `/api/photos/{file}` | Recipe photos (static files) |
| GET | `/{path}` | The built frontend and its client-side routes (only when `frontend/dist` exists) |

Pydantic rejects bad input with 422. Examples are negative nutrients or nutrients over 100 g, energy over 900 kcal, saturated fat above fat, sugars above carbohydrates, and unknown diets or moods. An unreadable image gets 415.

## Run it

Requirements: Python 3.12, Node 20+, and about 3 GB of free disk for the raw data.

```bash
# 1. Backend environment
cd backend
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 2. Data and weights (one time; downloads about 2.5 GB, then everything runs offline)
.venv/bin/python -m ml.download          # raw Open Food Facts, USDA and GoEmotions files (resumable)
.venv/bin/python -m ml.build_dataset     # data/processed/snacks.parquet and whole_foods.parquet (~5 min)
.venv/bin/python -m ml.build_recipes     # data/processed/dishes.parquet
git checkout -- recipes/recipes.json     # see the note below
.venv/bin/python -m ml.download_vision   # photo recogniser weights, ~0.8 GB → models/siglip/

# 3a. Development: two terminals
.venv/bin/uvicorn app.main:app --port 8000          # in backend/
cd ../frontend && npm install && npm run dev         # http://localhost:5173 (proxies /api to :8000)

# 3b. Or one server: build the frontend and let FastAPI serve it
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn app.main:app --port 8000   # http://localhost:8000
```

- The trained models (`models/*.joblib`), the recipe base with photos and all metrics files are committed. The processed catalogue, the USDA dish table and the recogniser weights are not, so step 2 must run before the API starts.
- Note on `ml.build_recipes`: it builds the recipe base from MyPlate pages saved by `ml.download_recipes` (slow, about an hour, from the Internet Archive). Without those pages it still writes `dishes.parquet`, but it also rewrites `recipes.json` as an empty list. That is why the `git checkout` line restores the committed recipes. To rebuild the recipes themselves, run `python -m ml.download_recipes` first and skip that line.
- Without the recogniser weights the app still works. A photo then only reads barcodes.
- Retraining is optional: `python -m ml.train_nutriscore` and `python -m ml.train_mood` take about a minute each.
- No environment variables are needed.

Tests:

```bash
cd backend && .venv/bin/python -m pytest      # cleaning rules, no leakage, models, every endpoint, recipes, photo scan
cd frontend && npm test && npm run build      # rule helpers (Vitest), type check, production build
```

## Results

**Nutri-Score model** (HistGradientBoosting on 8 per-100 g nutrients plus fruit/veg %). Held-out test set of 50,373 products, evaluated once. Details in [MODEL_CARD_NUTRISCORE.md](MODEL_CARD_NUTRISCORE.md).

| Model | Accuracy | Macro-F1 |
|---|---|---|
| Always "E" (validation) | 0.552 | n/a |
| Logistic regression (validation) | 0.818 | 0.703 |
| Random forest (validation) | 0.944 | 0.879 |
| HistGradientBoosting (validation, selected) | 0.954 | 0.892 |
| **HistGradientBoosting, test** | **0.954** | **0.891** |
| HistGradientBoosting, test, fruit/veg % blanked | 0.947 | 0.876 |

Test per-class F1: A 0.863, B 0.788, C 0.872, D 0.945, E 0.986. ROC-AUC (one-vs-rest, macro) is 0.995, and 99.1 % of predictions are within one grade.

**Mood model** (TF-IDF plus logistic regression, trained on GoEmotions). Details in [MODEL_CARD_MOOD.md](MODEL_CARD_MOOD.md).

- GoEmotions test set (4,375 comments), model alone: accuracy 0.693, macro-F1 0.519. Per-class F1: Happy 0.77, Neutral 0.71, Stressed 0.57, Sad 0.55, Energetic 0.41, Calm 0.11. GoEmotions has no tiredness label, so the model cannot predict Tired.
- A keyword layer runs on top of the model. Stressed and Tired words override the model. A Calm word overrides it unless the model says Stressed or Sad. Negated words ("not tired") do not count. On the GoEmotions test set this costs a little (macro-F1 0.512, accuracy 0.689). On 40 hand-written everyday sentences it lifts macro-F1 from 0.490 to 0.756 and accuracy from 0.500 to 0.750. Those sentences were written by the same person who chose the keywords, so treat that as a sanity check rather than a benchmark.

**Photo recogniser** (zero-shot `google/siglip-base-patch16-224`). Details in [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md).

- Food-101 test set (25,250 photos, its 101 classes): top-1 91.5 %.
- The 55 Food-101 classes in the app's 208-label vocabulary: top-1 90.0 %, top-3 97.4 %.
- 40 public-domain real photos: top-1 87.5 %. This is a small sample.
- At the 0.60 "not sure" threshold, 95 % of the held-out Food-101 photos it names are right.

**Data:** 354,052 snack barcodes (344,036 distinct products), 4,705 USDA whole foods, 193 MyPlate snack recipes and 32 typical-ingredient estimates. See [DATASET.md](DATASET.md).

**Offline check:** the API was run with all outbound network access denied, and every endpoint plus every page was exercised. At runtime only Open Food Facts product photos (which fall back to a placeholder) and the browser's own speech recognition use the internet. This check was done before the recipes and the photo recogniser were added. Both read only local files.

## Rules (not the model)

- **Healthy / Unhealthy:** predicted grade A or B means Healthy.
- **Diet filters:** vegan, vegetarian and gluten-free come from manufacturer labels. Keto means carbohydrates ≤ 10 g per 100 g.
- **Allergies:** a product is excluded if its allergen or trace tags match, or if its name, category tags or ingredient text contain the allergy word or its FR/DE/ES/IT/NL/PT translation. This over-excludes on purpose ("nut" also hits "coconut").
- **Ranking:** 70 % model health score plus 30 % preferences. Post-workout or Gain Muscle favours protein. Lose Weight or evening favours lower energy density. Study/work, Stressed, Sad or Tired favours lower sugar. Morning or Tired favours fibre. The top of the ranking is sampled, so repeated requests vary.
- **Homemade ideas:** up to 2 of 5 suggestions are recipes, more when your pantry fully covers them. Recipes pass the same diet, allergy and craving filters.
- **Calorie goal:** Mifflin-St Jeor with the male and female constants averaged (the profile has no sex field), times an activity factor. Lose Weight subtracts 500 kcal and Gain Muscle adds 300.
- **Streak and challenges:** a streak counts consecutive days on which every logged snack was Healthy. Weekly challenges reset on Monday.

## Data sources and licences

- **Open Food Facts:** product data © Open Food Facts contributors, available under the [Open Database License (ODbL 1.0)](https://opendatacommons.org/licenses/odbl/1-0/). Product images are CC BY-SA. The derived `snacks.parquet` is a derivative database under the same licence. Product photos are loaded from Open Food Facts at runtime and are not stored here.
- **USDA FoodData Central** (SR Legacy and FNDDS): public domain (CC0).
- **USDA MyPlate Kitchen recipes and photos:** used with the attribution MyPlate Kitchen's terms require. Every recipe page shows "USDA MyPlate Kitchen", the recipe title and source, "Available at MyPlate.gov/MyPlateKitchen", the access date, and **"Not an endorsement by USDA"**. This project is not affiliated with or endorsed by USDA.
- **GoEmotions** (mood training data): Apache-2.0.
- **SigLIP** (`google/siglip-base-patch16-224`, photo recogniser weights): Apache-2.0.

File versions and checksums are listed in [DATASET.md](DATASET.md).

## Limitations

- The Nutri-Score model approximates the official algorithm from the label. It is weakest on grade B (F1 0.79). It is trained on packaged snacks, so pantry mixes are scored outside its training data.
- Open Food Facts is crowd-sourced: names in many languages, noisy categories and incomplete ingredient lists. Allergen tags are declared on only 11 % of products. **Allergy filtering is best-effort. Always check the label.**
- The mood model is trained on Reddit comments. Tired comes only from keywords, and Calm is rarely right.
- The photo recogniser knows 191 snacks. It grades a typical version of the food per 100 g, not the item or portion in the photo.
- Recipe nutrition per 100 g is estimated by weighing ingredients with USDA portion data (median 11 % off MyPlate's published calories). Recipe allergens are detected from ingredient wording.
- Pantry matching is keyword-based. Some common foods only match a processed variant (for example fresh eggs → dried egg) because the raw USDA entry lacks sugar or saturated-fat values.
- Calorie and challenge logic are simple documented rules, not dietary advice. Nothing here is medical advice.
- The frontend bundle is a single chunk of about 800 kB (Recharts). It is not code-split.
