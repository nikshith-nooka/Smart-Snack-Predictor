# Implementation Plan — Smart Snack Predictor

Follows `PROJECT_AUDIT.md`. Owner decisions: keep every existing feature; replace Gemini with real data, local models and documented rules; model target is the Nutri-Score grade (A–E).

## 1. Product requirements

The user can, without any API key or account:

| # | Workflow | Backed by |
|---|---|---|
| 1 | Create a profile (goals, diet, allergies, body stats) | Local storage |
| 2 | Get a snack suggestion on the dashboard | Recommender (model + rules) |
| 3 | Describe a craving / activity / mood and get 5 snacks | Recommender (model + rules) |
| 4 | Open a snack: real nutrition, ingredients, allergen warnings, predicted grade, reasons, alternatives, variations | Catalogue + Nutri-Score model |
| 5 | Enter their own nutrition label and get a predicted grade with explanation | Nutri-Score model |
| 6 | Compare 2–4 snacks side by side | Catalogue + model |
| 7 | Scan a barcode (upload, camera, or typed) | Barcode decoder + catalogue + model |
| 8 | List pantry items and get snack pairings they can assemble | USDA whole foods + model |
| 9 | Write or dictate a journal entry, get a detected mood and a snack | Mood classifier + rule |
| 10 | Weekly challenges, coins, streak | Deterministic rules |
| 11 | Log snacks, view analytics | Local storage |

Essential: 2–7, 11. Secondary: 1, 8, 9, 10. Removed: nothing user-facing (owner decision); removed internals are the Gemini SDK, AI image generation, CDN Tailwind and the `esm.sh` import map.

What every result shows, and labels separately:
- **Nutrition facts** — values from the dataset (per 100 g).
- **Model prediction** — predicted grade and class probabilities.
- **Why** — the nutrients that pushed the prediction up or down.
- **Your constraints** — diet / allergen rules applied (rule-based, not the model).
- **Official grade** — shown alongside when the product has one.

No medical claims. Allergen data comes from manufacturer-declared tags and is shown with a "check the label" notice.

## 2. Architecture

```
Smart-Snack-Predictor/
├── frontend/                 React 19 + TS + Vite, Tailwind built locally
│   └── src/{pages,components,lib}/ …  (AppPages.tsx split per page)
├── backend/
│   ├── app/                  FastAPI: main.py, schemas.py, inference, recommender, barcode
│   ├── ml/                   offline scripts: download, build_dataset, train_nutriscore, train_mood
│   ├── data/                 raw/ + processed/ (git-ignored, rebuilt by scripts)
│   ├── models/               nutriscore.joblib, mood.joblib, metrics json (committed if small)
│   └── tests/
└── docs: README, PROJECT_AUDIT, IMPLEMENTATION_PLAN, DATASET, MODEL_CARD
```

Runtime has no outbound network calls except product photo URLs, which degrade to a placeholder offline. Browser speech input (Web Speech API) is optional and browser-provided.

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status, model versions, catalogue size |
| GET | `/api/snacks?q=&limit=` | Search catalogue |
| GET | `/api/snacks/{barcode}` | Product detail + prediction + explanation + alternatives |
| POST | `/api/predict` | Predict grade for user-entered nutrition |
| POST | `/api/compare` | 2–4 barcodes or nutrition sets |
| POST | `/api/recommend` | Profile + craving/activity/mood/time → ranked snacks |
| POST | `/api/scan` | Image upload → barcode → product |
| POST | `/api/pantry` | Pantry items → assembled pairings |
| POST | `/api/mood` | Text → mood + probabilities + snack |

Pydantic validates all inputs (non-negative nutrients, per-100 g bounds, list lengths, image size/type).

## 3. Data

| Source | Use | License | Size |
|---|---|---|---|
| Open Food Facts CSV export | Snack catalogue + Nutri-Score labels | ODbL (data), CC BY-SA (images) | 1.56 GB gz, streamed once, filtered to snacks |
| USDA FoodData Central SR Legacy | Whole-food nutrition for pantry | Public domain (CC0) | 6 MB |
| GoEmotions (Google) | Journal mood classifier | Apache-2.0 | ~5 MB |

Snack filter: `pnns_groups_1` in {Sugary snacks, Salty snacks} or `categories_tags` contains `en:snacks`. Cleaning: drop rows without a grade or core nutrients, physically impossible values (any macro > 100 g/100 g, energy > 900 kcal), duplicates by barcode. Details go in `DATASET.md`.

## 4. Models

**Nutri-Score grade (A–E).** Features: energy, fat, saturated fat, carbohydrates, sugars, fibre, protein, salt (per 100 g), plus estimated fruit/veg/nut % when present. Excluded: any Nutri-Score score/grade column (leakage). Split: 70/15/15 stratified, deduplicated by barcode. Candidates: logistic regression, random forest, HistGradientBoosting. Select on validation macro F1; report test accuracy, per-class precision/recall/F1, confusion matrix, one-vs-rest ROC-AUC. Explanations: per-feature contributions (tree SHAP-style via the chosen model or permutation on the single row, whichever the selected model supports cleanly).

**Mood.** TF-IDF (word 1–2 grams) + logistic regression on GoEmotions, labels mapped to the app's moods. GoEmotions has no "tired" label, so the model cannot predict Tired; documented, and Tired stays selectable manually elsewhere.

## 5. Recommendation rules (documented, not the model)

- Hard filters: diet labels (vegan, vegetarian, gluten-free; keto = carbs ≤ 10 g/100 g) and allergen tags from the profile.
- Craving → category / nutrient filter (sweet, salty, crunchy, chocolate, …).
- Activity / goal → nutrient preference (post-workout or Gain Muscle → protein; Lose Weight → lower energy density).
- Ranking: model probability of grade A/B, then goal preference.

## 6. Phases and commits

| Phase | Commit |
|---|---|
| 1 Audit | `docs: add project audit` ✅ `89c01fe` |
| 2 Plan | `docs: add implementation plan` |
| 3 Data | `data: add reproducible nutrition dataset pipeline` |
| 4 ML | `ml: train and evaluate nutri-score and mood models` |
| 5 Backend | `backend: implement local ML inference API` |
| 6 Frontend | `frontend: replace Gemini with local backend` |
| 7–8 Integration, QA | `test: …` |
| 9 Docs | `docs: finalize setup and model documentation` |

## 7. Tests

- `pytest`: data cleaning rules, no-leakage check on feature list, model loads and predicts, every endpoint (happy path + validation errors).
- Frontend: `tsc --noEmit`, `vite build`, Vitest for API client and pure helpers.
- Offline check: run backend with network disabled and hit every endpoint.
