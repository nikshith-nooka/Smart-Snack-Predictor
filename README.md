# Smart Snack Predictor

Smart Snack Predictor grades any snack from A to E per 100 g, suggests snacks that fit your diet and allergies, and offers a healthier swap of the same kind.

[Live site](https://smartsnack.nikshith.cv) · [![CI](https://github.com/nikshith-nooka/Smart-Snack-Predictor/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nikshith-nooka/Smart-Snack-Predictor/actions/workflows/ci.yml)

![Home on a desktop: today's homemade idea, calories logged today, and snacks picked for you with their grades](docs/screenshots/desktop-home-light.webp)

## What it does

- **Grades a snack.** Each snack page shows a health grade from A to E, why it got that grade, nutrition per 100 g, ingredients and allergens. The catalogue has 344,036 packaged snacks from Open Food Facts, plus USDA whole foods and 193 homemade MyPlate recipes.
- **Suggests snacks that fit you.** Your diet (vegan, vegetarian, gluten-free, keto), allergies and ingredients to avoid are filters, not hints. Ideas can follow a craving, an activity, a mood or what is in your pantry.
- **Offers healthier swaps** of the same kind with a better grade, explained with the data's own numbers ("Grade C vs D, 55% less salt per 100 g").
- **Finds snacks by search or scan.** Search forgives typos ("choclate"), treats UK and US words alike (crisps and chips) and reads "without palm oil". A barcode can be scanned from a photo or typed in.
- **Works offline** once opened: saved snacks, your log, settings and recently opened snack pages stay available.
- **Keeps your data in your browser.** An account is optional and adds only your name, email, a salted password hash and your suggestion history on the server.

Nutrition facts are never invented. When a value is missing, the app says so, and allergy filtering is always described as best-effort. No API key is needed.

Every screen, with screenshots, is described in [docs/features.md](docs/features.md). The written rules behind suggestions, search, swaps and collections are in [docs/rules.md](docs/rules.md).

## How it works

| Part | What runs |
|---|---|
| Frontend | React 19, TypeScript, Vite and Tailwind, built as an installable offline app (`frontend/`) |
| API | FastAPI on Python 3.12. It loads the catalogue (parquet), recipes and models into memory at startup (`backend/app/`) |
| Health grade | A HistGradientBoosting model (scikit-learn) trained on Open Food Facts' Nutri-Score labels |
| Mood from a journal entry | Keyword rules, then TF-IDF plus logistic regression trained on GoEmotions |
| Photo scan | zxing-cpp reads barcodes. An optional SigLIP zero-shot recogniser names a snack from a photo |
| Suggestions, swaps, search, taste | Written rules and rankings, shown in the app |
| Accounts and history | A Cloudflare Worker with a D1 database (`cloudflare/`). Optional |
| Live hosting | Cloudflare serves the pages and passes `/api/*` to a Hugging Face Space. Published by hand |

```mermaid
flowchart LR
  B["Browser: React PWA<br/>localStorage, service worker"] -->|HTTPS| W["Cloudflare Worker"]
  W -->|/api/auth, /api/history| D[("Cloudflare D1<br/>users, sessions, history")]
  W -->|other /api/* + secret| S["Hugging Face Space<br/>FastAPI"]
  S --> M["Catalogue parquet, recipes,<br/>grade and mood models, SigLIP"]
  S -->|product photos| O["Open Food Facts"]
```

On your own computer there is no Cloudflare and no secret: the browser calls the same FastAPI app directly over `/api/*`.

More detail: [docs/architecture.md](docs/architecture.md) (diagrams, storage, what each file holds), [docs/api.md](docs/api.md) (every route), [docs/security.md](docs/security.md) (threat model).

## Results

Every number below was measured. The method, the full tables and what each number does not show are in [docs/results.md](docs/results.md) and the linked reports.

| What | Result | Source |
|---|---|---|
| Health grade matches the official Nutri-Score | 95.4 % on 50,373 held-out products (99.1 % within one grade) | [MODEL_CARD_NUTRISCORE.md](MODEL_CARD_NUTRISCORE.md) |
| …but the published formula itself, on the same inputs | **beats the model** on a 50k-row sample: 95.1 % vs 92.8 % accuracy, macro-F1 0.818 vs 0.787 | [Baselines](docs/results.md#baselines-does-the-model-beat-the-formula) |
| Suggestions breaking a diet, allergy or avoid rule | 0 of 3,600 picks over 360 test profiles | [recs_eval.json](backend/ml/reports/recs_eval.json) |
| Search precision at 10 (30 judged queries) | 0.990, up from 0.573 | [search_eval.json](backend/ml/reports/search_eval.json) |
| Photo recogniser, Food-101 test set | 91.5 % top-1 | [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md) |
| Mood from a journal entry, GoEmotions test set | 0.693 accuracy, macro-F1 0.519 (weak on Calm) | [MODEL_CARD_MOOD.md](MODEL_CARD_MOOD.md) |
| Suggestions request | p50 173 ms, p95 222 ms (in process; 82 / 106 ms on an earlier idle-machine run, see the results page) | [recs_eval.json](backend/ml/reports/recs_eval.json) |
| Lighthouse, production build | Accessibility 100, Best Practices 100 | [docs/results.md](docs/results.md) |

Caveats that matter:

- On the 50,000-row sample the published Nutri-Score formula beats the trained model. The formula has not been scored on the full test split, so whether the full model beats it is not verified.
- The 360 recommender profiles are synthetic.
- The search queries and their judging rules were written by the same person who built the search, so treat that number as a regression check rather than a benchmark.

## Run it locally

<a id="run-it"></a>

Requirements: Python 3.12 and Node 20 or later. The full catalogue needs about 3 GB of free disk.

**Try it on the 600-product test catalogue** (no data download):

```bash
cd backend
python3.12 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
SNACK_DATA_DIR=tests/fixtures .venv/bin/uvicorn app.main:app --port 8000

# in a second terminal
cd frontend && npm install && npm run dev      # http://localhost:5173, proxies /api to :8000
```

**With the full catalogue** (downloads about 2.5 GB once, then everything runs offline). Run these in `backend/` before starting the API without `SNACK_DATA_DIR`:

```bash
.venv/bin/python -m ml.download          # raw Open Food Facts, USDA and GoEmotions files
.venv/bin/python -m ml.build_dataset     # data/processed/snacks.parquet and whole_foods.parquet
.venv/bin/python -m ml.build_recipes     # data/processed/dishes.parquet
```

**Docker:**

```bash
docker compose up --build    # app on http://localhost:8080, API on http://localhost:7860
```

Without a built catalogue the API starts degraded and says which file is missing.

**Tests:**

```bash
cd backend && .venv/bin/python -m pytest
cd frontend && npx tsc --noEmit && npm test && npm run build
cd frontend && npm run e2e               # first time: npx playwright install chromium; needs npm ci in cloudflare/
cd cloudflare && npm ci && npm test
```

No environment variables or `.env` file are needed. `npm run dev` alone gives guest mode; accounts need the Worker in front of the API. The steps for that, the optional photo recogniser, every setting, the Docker images, deployment and what each test suite checks are in [docs/development.md](docs/development.md). Hosting is covered in [docs/deploy.md](docs/deploy.md).

## Project layout

```text
backend/
  app/           FastAPI endpoints, catalogue, search, taste, models, security
  ml/            offline scripts: download, build datasets, train, evaluate (reports in ml/reports/)
  models/        trained models and their metrics files
  recipes/       MyPlate recipe base and photos
  tests/         pytest suite and the 600-product fixture catalogue
frontend/
  src/           React app: pages, design system components, browser storage, API client
  e2e/           Playwright journeys
cloudflare/      the live site's Worker: pages, /api/* pass-through, accounts and history on D1
deploy/          Hugging Face Space files, and an unused Fly.io config
docs/            the guides listed below, diagrams and screenshots
```

## More documentation

| File | Contents |
|---|---|
| [docs/features.md](docs/features.md) | Every feature and screen, the screenshot gallery, the AI map and the design notes |
| [docs/rules.md](docs/rules.md) | The written rules: diets, allergies, ranking, taste, search, swaps, collections, categories |
| [docs/architecture.md](docs/architecture.md) | Architecture and request-flow diagrams, storage, file-by-file map |
| [docs/api.md](docs/api.md) | API routes, validation, error shape, rate limits |
| [docs/development.md](docs/development.md) | Full run guide, settings, Docker, deployment, tests and CI |
| [docs/results.md](docs/results.md) | All measured results with methods and caveats |
| [docs/limitations.md](docs/limitations.md) | Full list of limitations, and future work |
| [docs/deploy.md](docs/deploy.md), [docs/security.md](docs/security.md), [docs/AUDIT.md](docs/AUDIT.md) | Hosting guide, threat model, audit |
| [DATASET.md](DATASET.md), [MODEL_CARD_NUTRISCORE.md](MODEL_CARD_NUTRISCORE.md), [MODEL_CARD_MOOD.md](MODEL_CARD_MOOD.md), [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md) | Dataset sheet and model cards |
| [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) | Change history, how to contribute, how to report a security issue |

## Data and licences

The repository has no licence file for its own code yet, so all rights are reserved by default. The data and models it uses come with their own terms:

- **Open Food Facts:** product data © Open Food Facts contributors, available under the [Open Database License (ODbL 1.0)](https://opendatacommons.org/licenses/odbl/1-0/). Product images are CC BY-SA 3.0 (© Open Food Facts contributors). The derived `snacks.parquet` is a derivative database under the same licence. Product photos are fetched by the backend when first shown and cached locally; they are not committed. Snack pages credit Open Food Facts.
- **USDA FoodData Central** (SR Legacy and FNDDS): public domain (CC0).
- **USDA MyPlate Kitchen recipes and photos:** the three welcome-screen photos (`frontend/src/assets/photos/`: Apple Wedges with Pumpkin Almond Butter, Avocado Breakfast Bruschetta, Banana Cocoa Yogurt Pops) are re-encoded copies of MyPlate Kitchen recipe photos. Used with the attribution MyPlate Kitchen's terms require. Every recipe page shows "USDA MyPlate Kitchen", the recipe title and source, "Available at MyPlate.gov/MyPlateKitchen", the access date, and **"Not an endorsement by USDA"**. This project is not affiliated with or endorsed by USDA.
- **GoEmotions** (mood training data): Apache-2.0.
- **Models in this repository** (`backend/models/nutriscore.joblib`, `mood.joblib`): trained here with scikit-learn (BSD-3-Clause) on the Open Food Facts and GoEmotions data above; the grade model learned from Open Food Facts' Nutri-Score labels, so Open Food Facts is credited for it as well.
- **SigLIP** (`google/siglip-base-patch16-224`, photo recogniser weights): Apache-2.0. Downloaded by `ml.download_vision`, never committed.
- **zxing-cpp** (barcode reading): Apache-2.0.
- **Fonts:** IBM Plex Sans and IBM Plex Mono, SIL Open Font License 1.1, bundled through Fontsource.

File versions and checksums are listed in [DATASET.md](DATASET.md).

## Limitations

- **Allergy filtering is best-effort. Always check the label.** Open Food Facts is crowd-sourced, and allergen tags are declared on only 11 % of products.
- The Nutri-Score model approximates the official algorithm from the label. It is weakest on grade B (F1 0.79).
- The mood model is trained on Reddit comments. Tired comes only from keywords, and Calm is rarely right.
- The photo recogniser knows 191 snacks. It grades a typical version of the food per 100 g, not the item or portion in the photo.
- Calorie and challenge logic are simple documented rules, not dietary advice. Nothing here is medical advice.
- Only suggestion history syncs between devices. There is no password reset.
- The live API sleeps after about two days without visitors, and waking it takes a few minutes.
- The API is one process. It suits one person or a small household, not heavy concurrent traffic.

The full list and the planned work are in [docs/limitations.md](docs/limitations.md).

## Licence

The repository has no licence file for its own code yet, so all rights are reserved by default. The data and models keep their own terms, listed under [Data and licences](#data-and-licences).
