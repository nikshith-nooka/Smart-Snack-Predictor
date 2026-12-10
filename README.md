# Smart Snack Predictor

Snack suggestions, nutrition grades and mood journaling that run entirely on your machine. There is no API key, no account and no LLM. The original Google AI Studio version sent every request to Gemini; each of those calls is now a trained model, a real dataset or a written rule. See [PROJECT_AUDIT.md](PROJECT_AUDIT.md) and [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

| Feature | What answers it now |
|---|---|
| Dashboard suggestion, Snack generator | Recommender over 249k Open Food Facts snacks: diet and allergy filters, craving / activity / mood / time-of-day rules, ranked by the Nutri-Score model |
| Snack detail | Real per-100 g nutrition, ingredients and allergen tags from Open Food Facts; model grade, probabilities and per-nutrient reasons; official grade alongside; better-graded alternatives |
| Check & Compare (new) | Grade your own nutrition label; compare 2–4 snacks side by side |
| Scan | Barcode read from a photo or camera frame (zxing-cpp, on the server), or typed; looked up in the local catalogue |
| Pantry | Items matched to USDA whole foods; singles and pairs graded by the model |
| Journal | Local mood classifier (GoEmotions) → snack suggestion |
| Challenges, coins, streak, log, analytics | Deterministic rules and `localStorage` |

## Run it

Requirements: Python 3.12, Node 20+ (tested with Node 26), about 3 GB of free disk for the raw data.

```bash
# 1. Backend environment
cd backend
python3.12 -m venv .venv            # or: uv venv -p 3.12 .venv
.venv/bin/pip install -r requirements.txt

# 2. Data and models (one time; downloads ~1.6 GB, then works offline)
.venv/bin/python -m ml.download          # resumable
.venv/bin/python -m ml.build_dataset     # ~5 min
.venv/bin/python -m ml.train_nutriscore  # ~1 min (the committed model is already trained)
.venv/bin/python -m ml.train_mood        # ~1 min (committed too)

# 3a. Development: two terminals
.venv/bin/uvicorn app.main:app --port 8000          # in backend/
cd ../frontend && npm install && npm run dev         # http://localhost:5173 (proxies /api)

# 3b. Or one server: build the frontend, FastAPI serves it
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn app.main:app --port 8000   # http://localhost:8000
```

The trained models are committed (`backend/models/`). The product catalogue is not (it is ~60 MB and ODbL-licensed), so `ml.download` and `ml.build_dataset` must run before the API starts.

Tests:

```bash
cd backend && .venv/bin/python -m pytest          # 26 tests: cleaning rules, no-leakage, model, every endpoint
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
  ml/                download, build_dataset, train_nutriscore, train_mood, compare_gemini
  models/            nutriscore.joblib, mood.joblib, *_metrics.json
  data/              raw/ and processed/ (git-ignored)
```

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status, model version, catalogue size |
| GET | `/api/snacks?q=&limit=` | Search the catalogue |
| GET | `/api/snacks/{barcode}?diet=&allergy=` | Product detail, prediction, explanation, alternatives, allergy conflicts |
| POST | `/api/predict` | Grade a user-entered label |
| POST | `/api/compare` | 2–4 barcodes or labels |
| POST | `/api/recommend` | Profile + craving / activity / mood / time of day → ranked snacks |
| POST | `/api/scan` | Image (≤ 8 MB) → barcodes → products |
| POST | `/api/pantry` | Pantry items → graded singles and pairs |
| POST | `/api/mood` | Text → mood, probabilities, snack |

Pydantic rejects bad input with 422: negative or > 100 g nutrients, energy > 900 kcal, saturated fat > fat, sugars > carbohydrates, macros > 100 g, list and text lengths, unknown diets / moods. Unreadable images get 415.

**Offline check**: the API was run under `sandbox-exec` with all outbound network denied (a request to openfoodfacts.org from inside failed with "Operation not permitted"). Every endpoint above was then exercised, along with a browser walkthrough of every page with external hosts blocked. The only things that need the internet at runtime are product photos (they fall back to a placeholder) and the browser's own speech recognition.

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

Data: 354,052 snack barcodes (344,036 distinct products) and 4,705 USDA whole foods. See [DATASET.md](DATASET.md).

### Head-to-head with the original Gemini prompts

`backend/ml/compare_gemini.py` sends the original app's prompts (snack classification by name, journal mood) to `gemini-2.5-flash` on held-out data. It compares Gemini with the local models against the official grade and the GoEmotions labels. **It has not been run**: no Gemini API key was available. Put `GEMINI_API_KEY=...` in `backend/.env` and run `python -m ml.compare_gemini --n 200`; results are written to `backend/models/gemini_comparison.json`. Note that this sends product names and test texts to Google.

## Rules (not the model)

- **Healthy / Unhealthy**: predicted grade A or B → Healthy.
- **Diet filters**: vegan / vegetarian / gluten-free from manufacturer labels; keto = carbohydrates ≤ 10 g/100 g.
- **Allergies**: exclude products whose allergen or trace tags match, *or* whose name, category tags or ingredient text contain the allergy word or its FR/DE/ES/IT/NL/PT translation. This over-excludes on purpose ("nut" also hits "coconut").
- **Ranking**: 70 % model health score + 30 % preferences. Post-workout or Gain Muscle → protein; Lose Weight or evening → lower energy density; study/work, Stressed/Sad/Tired → lower sugar; morning or Tired → fibre. The top of the ranking is sampled so repeated requests vary.
- **Suggestions** come only from the Sugary/Salty snack groups and dried fruit, with ≥ 40 kcal/100 g, excluding supplements, flours, tinned food and similar categories.
- **Calorie goal**: Mifflin-St Jeor with the male/female constants averaged (the profile has no sex field) × activity factor, −500 kcal for Lose Weight, +300 for Gain Muscle. Logged calories = kcal/100 g × pack serving size (100 g when unknown).
- **Streak**: consecutive days on which every logged snack was Healthy.
- **Weekly challenges** (reset on Monday): log 5 snacks; 3 healthy snacks; then 3 high-protein snacks (≥ 10 g/100 g) for Gain Muscle, otherwise 5 healthy snacks in a row.

## Limitations

- The Nutri-Score model approximates the official algorithm from the label. It is weakest on grade B (F1 0.79). It is trained on packaged snacks, so pantry mixes are scored outside its training data.
- Open Food Facts data is crowd-sourced: product names in many languages, noisy categories, incomplete ingredient lists. Allergen tags are declared on only 11 % of products. **Allergy filtering is best-effort; always check the label.**
- The mood model is trained on Reddit comments, cannot detect Tired, and Calm is nearly never right.
- Pantry matching is keyword-based. Some common foods only match a processed variant (e.g. eggs → dried egg) because the raw USDA entry lacks sugar or saturated-fat values.
- Calorie and challenge logic are simple, documented rules, not dietary advice. Nothing here is medical advice.
- The frontend bundle is one 800 kB chunk (Recharts); it is not code-split.
