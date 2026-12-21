# Smart Snack Predictor

![Smart Snack Predictor: health grades A to E per 100 g](docs/banner.svg)

[![CI](https://github.com/nikshith-nooka/Smart-Snack-Predictor/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nikshith-nooka/Smart-Snack-Predictor/actions/workflows/ci.yml)
[![Live](https://img.shields.io/badge/live-smartsnack.nikshith.cv-2e7d32)](https://smartsnack.nikshith.cv)
[![Licence](https://img.shields.io/badge/licence-not%20chosen%20yet-lightgrey)](#data-sources-and-licences)

**In short:**

- Gives any snack a health grade from A to E, with the per-100 g numbers behind it and a healthier swap of the same kind.
- Suggests snacks that fit your diet and leave out what you avoid, for a craving, a mood, an activity or your pantry.
- Scan a barcode, search by name, or ask the help box on the About page; your data stays in your browser unless you make an account.

Know your snack before the first bite. Smart Snack gives every snack a health grade from A to E, suggests snacks that fit your diet and skip what you're allergic to, explains each suggestion with numbers per 100 g, and points to a healthier swap of the same kind. Scan a barcode, search by name, or tell it what you're craving or how you feel.

Run it on your own machine and your diet, log, journal and photos stay on it (only product photos are fetched from Open Food Facts, and the journal's optional microphone runs a Whisper tiny speech model inside your browser, downloaded once). The hosted version at https://smartsnack.nikshith.cv uses Cloudflare for the pages and Hugging Face for the snack service ([what that means for your data](docs/deploy.md#what-the-hosted-version-sees)). No API key is needed. An account is optional: it keeps your suggestion history on the site's server (Cloudflare D1) so it follows you to another device, and everything else stays in the browser. suggestions come from a real nutrition dataset (Open Food Facts and USDA), grades and moods from small models trained on that data, and everything else from written rules that the app shows you. Nutrition facts are never invented. When a value is missing, the app says so, and allergy filtering is always described as best-effort.

![Home on a desktop: today's homemade idea, calories logged today, and snacks picked for you with their grades](docs/screenshots/desktop-home-light.webp)

## Features

- **Health grades for 344,036 packaged snacks** from Open Food Facts, plus USDA whole foods and 193 homemade MyPlate recipes. Each snack page shows the grade, why it got it, nutrition per 100 g, ingredients and allergens.
- **Snack ideas that fit you**: diet (vegan, vegetarian, gluten-free, keto), allergies and ingredients to avoid are filters, not suggestions. Ideas can follow a craving, an activity, a mood or what's in your pantry.
- **Healthier swaps** of the same kind with a better grade, explained with the data's own numbers ("Grade C vs D, 55% less salt per 100 g").
- **Search that forgives typos** ("choclate"), understands UK and US words (crisps and chips) and reads "without palm oil".
- **Scan** a barcode from a photo, or type it. With the optional photo recogniser installed, a photo of the snack itself works too.
- **Your taste**: what you save, log and open gently reorders suggestions, never past a better grade, and you can see and reset what it learned.
- **Works offline** once opened: saved snacks, your log, settings and recently opened snack pages stay available.
- **Private by design**: your log, settings, journal and taste are kept in your browser; an account adds only your name, email, a salted password hash and your suggestion history on the server. What a request needs (diet, allergies, snack ids, journal text, a scanned photo) is sent with it, and the API neither keeps nor logs it.
- Light and dark themes, phone and desktop layouts, keyboard and screen-reader friendly.

**Built with:** React 19, TypeScript, Vite and Tailwind; FastAPI, pandas and scikit-learn on Python 3.12; SigLIP (PyTorch, Transformers) for photos and zxing-cpp for barcodes; Cloudflare Workers and a Hugging Face Space for the live app; pytest, Vitest and Playwright for tests.

## Screenshots

| | |
|---|---|
| ![Welcome screen with three homemade snack photos and their grades](docs/screenshots/desktop-welcome-light.webp) | ![Discover search for "choclate without peanut": the page says it fixed the spelling and left out peanut](docs/screenshots/desktop-discover-light.webp) |
| ![A snack page's healthier swaps, each with its grade and per-100 g numbers](docs/screenshots/desktop-snack-light.webp) | ![Snack ideas for a crunchy craving while tired](docs/screenshots/desktop-ideas-light.webp) |
| ![Two snacks compared side by side per 100 g, with the healthiest pick marked](docs/screenshots/desktop-compare-light.webp) | ![A barcode photo scan that found the exact product](docs/screenshots/desktop-scan-light.webp) |
| ![Settings, Your taste: what the app learned from saved and opened snacks, with resets](docs/screenshots/desktop-taste-light.webp) | ![Home in the dark theme](docs/screenshots/desktop-home-dark.webp) |

| | | | |
|---|---|---|---|
| ![Home on a phone](docs/screenshots/phone-home-light.webp) | ![Discover on a phone](docs/screenshots/phone-discover-light.webp) | ![A snack page on a phone, with an allergy alert](docs/screenshots/phone-snack-light.webp) | ![The snack log with a swap idea](docs/screenshots/phone-log-light.webp) |
| ![Home on a phone, dark theme](docs/screenshots/phone-home-dark.webp) | ![Saved snacks, dark theme](docs/screenshots/phone-saved-dark.webp) | ![A snack page in the dark theme on a desktop](docs/screenshots/desktop-snack-dark.webp) | |

Screenshots are of the real app on the full catalogue (desktop 1440 px wide, phone 390 px), with product photos from Open Food Facts (CC BY-SA).

## Measured, not claimed

Every number below was measured; the details, the method and what each number does not show are in [Results](#results) and the linked reports.

| What | Result | Source |
|---|---|---|
| Health grade matches the official Nutri-Score | 95.4 % on 50,373 held-out products (99.1 % within one grade) | [MODEL_CARD_NUTRISCORE.md](MODEL_CARD_NUTRISCORE.md) |
| …but the published formula itself, on the same inputs | **beats the model** on a 50k-row sample: 95.1 % vs 92.8 % accuracy, macro-F1 0.818 vs 0.787 | [Baselines](#baselines-does-the-model-beat-the-formula) |
| Suggestions breaking a diet, allergy or avoid rule | 0 of 3,600 picks over 360 test profiles | [recs_eval.json](backend/ml/reports/recs_eval.json) |
| Search precision at 10 (30 judged queries) | 0.990, up from 0.573 | [search_eval.json](backend/ml/reports/search_eval.json) |
| Photo recogniser, Food-101 test set | 91.5 % top-1 | [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md) |
| Mood from a journal entry, GoEmotions test set | 0.693 accuracy, macro-F1 0.519 (weak on Calm) | [MODEL_CARD_MOOD.md](MODEL_CARD_MOOD.md) |
| Suggestions request | p50 173 ms, p95 222 ms (in process; 82 / 106 ms on an earlier idle-machine run, see below) | [recs_eval.json](backend/ml/reports/recs_eval.json) |
| Lighthouse, production build | Accessibility 100, Best Practices 100 | [Results](#results) |

## Quick start

**Docker**:

```bash
docker compose up --build
# app on http://localhost:8080, API on http://localhost:7860
```

The API image includes the catalogue when `backend/data/processed` has been built (step 2 of [Run it](#run-it)). Without it the API starts degraded and says which file is missing. To try the images on the 600-product test catalogue instead, as CI does:

```bash
docker build -t smart-snack-api backend
docker run --rm -p 7860:7860 -e SNACK_DATA_DIR=/fixtures -v "$PWD/backend/tests/fixtures:/fixtures:ro" smart-snack-api
```

**Local, with the full catalogue** (about 2.5 GB downloaded once, then everything runs offline): see [Run it](#run-it). The short version:

```bash
cd backend && python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m ml.download && .venv/bin/python -m ml.build_dataset && .venv/bin/python -m ml.build_recipes
.venv/bin/uvicorn app.main:app --port 8000
cd ../frontend && npm install && npm run dev      # http://localhost:5173
```

**Just to try it, without the download**: start the API on the test catalogue with `SNACK_DATA_DIR=tests/fixtures .venv/bin/uvicorn app.main:app --port 8000` in `backend/`.

## What it does

The journey is welcome → create an account, log in or continue as a guest → four optional setup questions (favourite kinds of snack, diet, things to avoid, goals) → Home. Every answer can be changed later in Settings, and results follow the change straight away.

| Feature | How it works |
|---|---|
| Accounts | Optional, served by the site's Cloudflare Worker from a D1 database ([cloudflare/account.js](cloudflare/account.js)). Passwords are hashed with PBKDF2-SHA-256 (100,000 rounds, the most Workers allow, and a 16-byte salt per user). The session is an `HttpOnly; Secure; SameSite=Lax` `__Host-` cookie, and only its SHA-256 is stored, so no token is ever visible to page scripts or `localStorage`. Every query is a prepared statement, and every history route returns only the caller's rows. Sign-up and log-in are rate limited (per address and per email), and every POST must come from the site's own origin. Download my data, log out and delete my account (which deletes the server rows too) are in Settings. There is no password reset yet. A guest needs no account at all. |
| Home | Greeting, search, category chips, a daily homemade idea, today's calories (or an invitation to add body stats), streak and coins, your picks (each with a "Not for me" button, and a line such as "Because you saved Natural Almonds" when your own activity lifted it), rails for your favourite categories, widely sold snacks, recently suggested and saved snacks. |
| Your taste | Learned from what you save, log, open and mark "not for me", kept per account in the browser and sent with each request (the server stores none of it). It nudges Picked for you, Ideas and Discover's "For you" order towards the categories, brands and name words you favour, and never brings back anything your diet, allergies, avoid list or goals leave out. Settings → Your taste shows what was learned and where it came from, with a reset for each signal and for all of it. Download my data includes it. |
| Discover | Search by name, brand or ingredient, with spelling fixes ("choclate" → chocolate), UK/US words treated alike (crisps and chips, biscuits and cookies) and "without X" or "X-free" sent through the avoid-list filter. The page says what it fixed or added. Filter by category (homemade or one of 7 packaged groups) or by a collection, sort by best match, grade, protein, fibre, sugar, calories, how widely sold or "For you" (which spreads look-alike snacks apart), and optionally match your diet and avoid list. |
| Collections | High protein grade A, Under 100 kcal, Vegan & nut-free, Lunchbox friendly and Seasonal homemade. Each is a written rule, shown above its results. |
| Healthier swaps | On a snack's page, and in the Log for snacks you logged: up to 3 snacks of the same kind with a strictly better grade that fit your diet and avoid list, each explained with numbers from the data, such as "Grade C vs D, 55% less salt and 20% less saturated fat per 100 g". A missing value is named, never guessed. |
| Offline | Installable app (Chrome or Edge's install button, or the card on Home and in Settings). Saved snacks, history, the log, settings and Your taste work without a connection; the last 60 snack pages and 120 photos you opened stay viewable; Home shows the last picks it received, marked "Saved earlier, may be out of date"; a typed barcode opens a snack you viewed before. Snacks logged offline are counted in a banner and get their swap ideas when you're back online. |
| Snack ideas | Ideas that mix homemade snacks (USDA MyPlate Kitchen recipes, the ones your pantry covers first) with packaged snacks from Open Food Facts. Diet and allergy filters plus craving, activity, mood and time-of-day rules apply to both. Everything is ranked by the Nutri-Score model. |
| Snack detail | Takes a recipe id, a barcode or any snack name and matches it to a recipe, a USDA food or a product. If the match is not exact it says "Closest match for …". Shows the photo, grade scale, a "Why this snack" list built from the model's explanation plus your diet and avoid-list checks, ingredients, steps for recipes, nutrition per 100 g, allergens, similar snacks, and buttons to log, save or compare. |
| Saved and history | Heart any snack to save it. Every set of ideas you are shown (Home, Ideas, Journal, Scan, Pantry) is kept in a history: signed in, on your account (the last 50 are shown, on any device); as a guest, the last 30 in this browser. |
| Check and compare | Grade your own nutrition label, or compare 2–4 snacks side by side. |
| Scan | A barcode in the photo (zxing-cpp) wins. If there is no known barcode, a local photo recogniser (SigLIP, zero-shot over 191 snacks) names the snack, then looks up its nutrition and grade. Below 60 % confidence it says it is not sure and shows its top 3 guesses. |
| Pantry | Recipes your pantry covers (salt, oil, water and spices assumed), then graded pairings of your items. |
| Journal | A local mood classifier picks one Healthy snack and explains it in terms of that mood. |
| Challenges, coins, streak, log, stats | Deterministic rules, stored in the browser's `localStorage`. |

## Architecture

![Live architecture: the React PWA keeps user data in browser storage and calls a Cloudflare Worker over HTTPS; the Worker serves the pages, caches photos and passes /api/* with a secret to a Hugging Face Space, whose front checks the secret before the FastAPI app uses the catalogue and recipes, the grade and mood models and the photo recogniser, and fetches product photos from Open Food Facts](docs/architecture.svg)

*The live app. On your own computer there is no Cloudflare and no secret: the browser calls the same FastAPI app directly over `/api/*`. The backend loads parquet tables, recipe JSON and model files into memory at startup. The photo recogniser is optional locally and loads on the first scan that has no known barcode. Product photos are the API's only outbound request. CI runs the tests, the end-to-end suite and the image builds; nothing deploys automatically.*

One request, from tapping **Show me ideas** to the answer:

![Request flow: the app posts diet, allergies, craving, mood and taste to the Cloudflare Worker, which adds the secret and a scrambled visitor id; the Space front checks the secret; FastAPI checks the input and the rate limit, the catalogue filters and ranks, the grade model grades each pick with reasons, and the answer returns without being stored; if the Space is asleep the Worker answers 503 and the app tries again every 5 seconds](docs/request-flow.svg)

The same, as text:

```mermaid
flowchart LR
  B["Browser: React PWA<br/>localStorage, service worker,<br/>help box, Whisper tiny (voice)"] -->|HTTPS| W["Cloudflare Worker<br/>nikshith-smartsnack"]
  W -->|/api/auth, /api/history| D[("Cloudflare D1<br/>users, sessions, history")]
  W -->|/api/ml/* model files| H["Hugging Face Hub + jsDelivr<br/>(allowlisted, cached)"]
  W -->|other /api/* + secret| S["Hugging Face Space<br/>FastAPI"]
  S --> M["Catalogue parquet, recipes,<br/>grade and mood models, SigLIP"]
  S -->|product photos| O["Open Food Facts"]
```

The catalogue has no SQL database; the accounts database (D1) has its schema in [cloudflare/migrations](cloudflare/migrations). Storage is:

- **Server:** files under `backend/`, read into pandas when the API starts. These are `data/processed/*.parquet` (Open Food Facts snacks, USDA SR Legacy whole foods, USDA FNDDS dishes), `recipes/recipes.json`, `estimates.json` and `photos/`, and `models/*.joblib` plus the `models/siglip/` weights.
- **Server (Cloudflare D1, only with an account):** `users` (name, email, salted PBKDF2 hash), `sessions` (hashed tokens, 30 days), `history` (the suggestion sets you were shown) and `auth_attempts` (rate-limit counters). The schema is in [cloudflare/migrations](cloudflare/migrations).
- **Browser:** `localStorage` holds the signed-in user's name and email (never a token) and, per account, the profile, snack log, coins, challenges, journal entries, saved snacks and suggestion history, plus the theme. Data saved by older versions moves to the guest space once. **Delete my account** (or **Clear guest data**) removes all of it, and the offline copies too. The Python API keeps no user data; D1 keeps only the account rows above. The profile is sent with each request that needs it and is not stored.
- **Photo cache:** Open Food Facts product photos are fetched by the backend the first time they are shown and kept in `backend/data/photo_cache/` (gitignored), so the browser never calls Open Food Facts directly.

| Path | Contents |
|---|---|
| `frontend/` | React 19, TypeScript, Vite, Tailwind (built locally), React Router |
| `frontend/src/components/AppPages.tsx` | The app's pages (Home, Discover, Ideas, detail, Saved, History, Log, Scan, Pantry, Journal, Compare, Challenges, Settings, More) |
| `frontend/src/components/Onboarding.tsx` | Welcome, sign-up and log-in, setup questions |
| `frontend/src/components/ui.tsx` | Design system components: buttons, cards, chips, grade badge and scale, snack tiles, skeletons, empty and error states, toasts |
| `frontend/src/components/StatsPage.tsx` | Charts, loaded only when opened |
| `frontend/src/lib/accounts.ts` | Per-account storage in the browser, sign-up checks |
| `frontend/src/lib/server.ts` | Accounts and saved history on the server (`/api/auth/*`, `/api/history`) |
| `cloudflare/account.js` | The Worker's account, session and history routes on D1 |
| `frontend/src/lib/api.ts` | Client for `/api/*` |
| `frontend/src/lib/offline.ts`, `components/Offline.tsx` | Online state, offline fallbacks (saved and recent snacks, cached pages), the offline banner, update and install prompts |
| `frontend/src/lib/rules.ts` | Healthy rule, calorie goal, streak, weekly challenges, "Why this snack" reasons, saved and history helpers |
| `frontend/src/contexts/AppContext.tsx` | App state, saved to `localStorage` |
| `backend/app/main.py` | FastAPI endpoints. Serves `frontend/dist` when it has been built |
| `backend/app/search.py` | Search: query parsing (without X, X-free), spelling fixes, synonyms, field-weighted matching |
| `backend/app/catalogue.py` | Product catalogue, collections, healthier swaps, display categories, the avoid-list word index, diet and allergy filters, recommender with diversity, pantry pairings |
| `backend/app/taste.py` | Personal taste: signals → weights on categories, brands and name words, the rank bonus and the "because you…" reasons |
| `backend/app/kitchen.py` | Recipes, typical-ingredient estimates and USDA foods: name lookup, pantry cover, homemade ideas |
| `backend/app/models.py` | Nutri-Score and mood models, Shapley explanations, mood keyword layer |
| `backend/app/vision.py` | Photo recogniser (SigLIP zero-shot) and its snack vocabulary |
| `backend/app/logs.py` | JSON log lines on stdout, without client addresses, paths or query strings |
| `backend/app/security.py` | Settings from the environment, rate limits, request size limits, security headers and CSP, the error shape |
| `cloudflare/` | The live site's Worker (pages, `/api/*` pass-through, photo cache) and its build script |
| `deploy/huggingface/` | The live API's Space: start-up file, packages, publish script |
| `docs/` | Hosting guide, security notes, diagrams, screenshots |
| `backend/ml/` | Offline scripts: download, build datasets and recipes, train, evaluate (`eval_recs.py` checks the recommender; its report is in `ml/reports/`) |

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status and catalogue and whole-food counts (no versions or settings) |
| GET | `/api/lookup?q=&diet=&allergy=` | Recipe id or any snack name → recipe, estimate, USDA food or product detail, with match quality. 404 when nothing is close |
| GET | `/api/snacks?q=&limit=` | Search the catalogue |
| GET | `/api/discover?q=&category=&collection=&month=&sort=&diet=&allergy=&limit=&offset=&seed=&saved=&logged=&viewed=&dismissed=` | Browse: `category` is `homemade` or a packaged group; `collection` is one of `/api/collections`; `sort` is `relevance` (default in the app when there is a query), `best`, `protein`, `fibre`, `less_sugar`, `fewer_calories`, `widely_sold`, `shuffle` or `for_you` (which also reads the taste signals: snack ids, up to 50 each). Returns items, total, categories, sorts, `search` (spelling fixes, synonyms, without-words) and `collection` |
| GET | `/api/collections?month=` | The collections, each with its rule and count; the seasonal one names its season and produce |
| GET | `/api/picks?diet=&allergy=&exclude=&goal=&pantry=&time_of_day=&limit=&seed=&saved=&logged=&viewed=&dismissed=` | Home's picks as a GET (so the browser can keep the last answer for offline use), with `generated_at` |
| GET | `/api/swaps/{id}?diet=&allergy=` | Healthier swaps for a product, recipe or USDA food, with the numbers behind each. 404 for an unknown id |
| GET | `/api/product-photo/{barcode}` | The product's Open Food Facts front photo, fetched once and cached on disk. Only `https://images.openfoodfacts.org`, no redirects, 10 s to connect and 6 s to read, 2 MB cap, JPEG/PNG/WebP only. The app shows a placeholder until the photo arrives. 404 when there is none or Open Food Facts can't be reached (then it waits 60 s before trying again) |
| GET | `/api/snacks/{barcode}?diet=&allergy=` | Product detail: prediction, explanation, alternatives, variations, healthier swaps, allergy conflicts |
| POST | `/api/predict` | Grade a nutrition label you type in |
| POST | `/api/compare` | Grade 2–4 barcodes or labels and pick the best |
| POST | `/api/recommend` | Profile plus craving, activity, mood or time of day, and optional `taste` signals → ranked homemade and packaged snacks, each with a `personal_reason` when taste lifted it |
| POST | `/api/taste` | Taste signals → what was learned: liked categories, brands and name words (with the snacks they came from) and what to show fewer of |
| POST | `/api/scan` | Image (JPEG, PNG, WebP, GIF or BMP; 8 MB and 50 megapixels max) plus optional allergies → barcodes → products. With no known barcode: recognised snack, confidence, top 3 guesses, or 422 saying photo naming isn't available when the recogniser is not installed or `SNACK_VISION=off`. Each card lists allergy conflicts |
| POST | `/api/pantry` | Pantry items → covered recipes, then graded pairings |
| POST | `/api/mood` | Journal text → mood, probabilities, one Healthy snack |
| GET | `/api/photos/{file}` | Recipe photos (static files) |
| GET | `/{path}` | The built frontend and its client-side routes (only when `frontend/dist` exists) |

Pydantic rejects bad input with 422. Examples are negative nutrients or nutrients over 100 g, energy over 900 kcal, saturated fat above fat, sugars above carbohydrates, unknown diets or moods, and allergy or ingredient words that are empty or too long (40 and 60 characters, at most 20 and 30 words; the `allergy` parameter of the GET routes and `/api/scan` takes both lists together, 50 words of up to 60 characters). The profile's `exclusions` (ingredients you'd rather skip) filter results exactly like allergies. An unreadable image gets 415, and an image too large to decode safely gets 413.

Every error has the same shape, `{"detail": "<message>", "status": <code>}`, plus `errors: [{field, message}]` on a 422; an unexpected failure is a plain 500 without internals. JSON bodies are capped at 64 KB. Photo scans (20 a minute), everything that searches or ranks the catalogue (all other routes except `/api/health`, `/api/predict`, `/api/taste` and recipe photos: 120 together) and product photos (600) are rate-limited per client and answer 429 with `Retry-After` past the limit. Responses carry `nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and a Content Security Policy (strict `'self'` for the built app). The threat model is in [docs/security.md](docs/security.md).

## Run it

Requirements: Python 3.12, Node 20+, and about 3 GB of free disk for the raw data.

```bash
# 1. Backend environment
cd backend
python3.12 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt        # API, models, barcode reading, plus pytest
.venv/bin/pip install -r requirements-vision.txt     # optional: photo recogniser (torch, ~2 GB)

# 2. Data and weights (one time; downloads about 2.5 GB, then everything runs offline)
.venv/bin/python -m ml.download          # raw Open Food Facts, USDA and GoEmotions files (resumable)
.venv/bin/python -m ml.build_dataset     # data/processed/snacks.parquet and whole_foods.parquet (~5 min)
.venv/bin/python -m ml.build_recipes     # data/processed/dishes.parquet
.venv/bin/python -m ml.download_vision   # photo recogniser weights, ~0.8 GB → models/siglip/

# 3a. Development: two terminals
.venv/bin/uvicorn app.main:app --port 8000          # in backend/
cd ../frontend && npm install && npm run dev         # http://localhost:5173 (proxies /api to :8000; guest mode only)
# With accounts: run the Worker and a local D1 in front of the API, and point the app at it
#   cd cloudflare && npm ci && API_URL=http://127.0.0.1:8000 node dev.mjs     # http://127.0.0.1:8788
#   cd frontend && API_URL=http://127.0.0.1:8788 npm run dev
# Other ports: PORT=5201 API_URL=http://127.0.0.1:8101 npm run dev

# 3b. Or one server: build the frontend and let FastAPI serve it
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn app.main:app --port 8000   # http://localhost:8000
```

- The trained models (`models/*.joblib`), the recipe base with photos and all metrics files are committed. The processed catalogue, the USDA dish table and the recogniser weights are not, so step 2 must run before the API starts.
- Note on `ml.build_recipes`: it always writes `dishes.parquet`. The recipe base itself (`recipes/recipes.json`) is committed; the script only rebuilds it when MyPlate pages saved by `python -m ml.download_recipes` are present (slow, about an hour, from the Internet Archive). Without them it keeps the committed recipes.
- Without `requirements-vision.txt` or the recogniser weights the app still works. A photo then only reads barcodes.
- Retraining is optional: `python -m ml.train_nutriscore` and `python -m ml.train_mood` take about a minute each.
- To check the whole training pipeline without the 1.6 GB download: `python -m ml.train_nutriscore --sample 50000` streams the first 50,000 snack rows (about 70 MB), trains and evaluates the same way and writes only `models/sample/`, never the served model.
- The offline app (service worker, install prompt) exists only in a production build: 3b, or `npm run build && npm run preview` (preview proxies `/api` to `API_URL`, default `http://127.0.0.1:8000`). `npm run dev` leaves it off.
- If the catalogue files are missing, the API still starts: `/api/health` answers 503 `{"status": "degraded"}`, the other `/api/*` routes answer 503, and the log says which file is missing.
- Logs are JSON lines on stdout (`time`, `level`, `logger`, `message`, plus `method`, `endpoint`, `status` and `ms` for each request). They hold no client address, query string, path or request body, so no diet, allergy or snack choice ends up in a log. Uvicorn's own access log is switched off for the same reason.

### Settings

No environment variables or `.env` file are needed. Every setting is optional:

| Variable | Default | What it does |
|---|---|---|
| `SNACK_DATA_DIR` | `backend/data/processed` | Folder of processed parquet files to load (the tests point it at `tests/fixtures`) |
| `SNACK_WARM_VISION` | off | `1` loads the photo recogniser in the background at startup, so the first photo scan is as quick as the rest |
| `SNACK_VISION` | on | `off` never loads the photo recogniser, even when its weights are installed: photo scans read barcodes only and say so (the end-to-end tests use this) |
| `SNACK_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Other origins allowed to call the API, comma-separated (a hosted frontend's origin) |
| `SNACK_RATE_LIMIT_SCAN`, `_SEARCH`, `_PHOTO` | 20, 120, 600 | Requests per minute per client address |
| `SNACK_PROXY_SECRET` | empty | Live hosting only, never in a file: the shared password between the Cloudflare Worker and the Space. `deploy/huggingface/publish.py --new-secret` makes it and shows it nowhere. Without it the Space answers anyone |
| `GEMINI_API_KEY` | empty | Only for the optional comparison script `ml.compare_gemini`. The app never reads it |
| `PORT` | 7860 | Port of the API in the Docker image (and of `npm run dev`/`preview`, 5173/4173, in the frontend) |
| `API_URL` | `http://127.0.0.1:8000` | Where `npm run dev` and `npm run preview` proxy `/api` |
| `BASE_PATH` | `/` | Frontend build: the sub-path the app is served from (`/Smart-Snack-Predictor/` on GitHub Pages) |
| `VITE_API_URL` | empty, same origin | Frontend build: the API's origin when it is hosted elsewhere. Also added to the page's Content Security Policy |

The API settings are listed in [`backend/.env.example`](backend/.env.example). To use a file: `cp .env.example .env`, fill in what you change, and start with `uvicorn app.main:app --env-file .env`.

### Docker

```bash
docker compose up --build    # API on http://localhost:7860, app on http://localhost:8080; docker compose down to stop
```

No `.env` is needed. `backend/Dockerfile` builds the API image (Python 3.12 slim, non-root, port `PORT`=7860, health check on `/api/health`). It copies the processed catalogue when `backend/data/processed` exists; without it the API starts degraded. `--build-arg VISION=1` adds the photo recogniser. `frontend/Dockerfile` serves the built app with nginx. Measured on this machine: API image 1.07 GB (278 MB compressed), about 15 s from start to healthy with the full catalogue, about 1.8 GB of memory; web image 116 MB. Nothing here deploys automatically.

### Deployment

The live app is published by hand: `npm run deploy` in `frontend/` for the pages and the Worker ([cloudflare/README.md](cloudflare/README.md)), and `publish.py` for the API ([deploy/huggingface/README.md](deploy/huggingface/README.md)). [docs/deploy.md](docs/deploy.md) says what the hosts see and covers the other options (GitHub Pages, a Docker Space, Fly.io), which are not in use. The accounts database is backed up by hand with `npx wrangler@4 d1 export smartsnack --remote --output ~/code/nikshith/_backups/smartsnack-$(date +%F).sql`, to a folder outside the repository (the file holds emails and password hashes); see [cloudflare/README.md](cloudflare/README.md).

### Tests

```bash
cd backend && .venv/bin/python -m pytest      # cleaning rules, no leakage, models, every endpoint, recipes, photo scan, security
cd frontend && npx tsc --noEmit && npm test && npm run build   # type check, Vitest, production build
cd frontend && npm run e2e                    # Playwright journeys, desktop and Pixel 7 (first time: npx playwright install chromium; needs npm ci in cloudflare/)
cd cloudflare && npm ci && npm test           # Worker: cookie flags, session rotation, user A can't read user B's history, CSRF, validation, rate limits
LIVE_URL=https://smartsnack.nikshith.cv npm run test:live   # in cloudflare/: the same checks over HTTPS, at most once per 15 minutes
```

The end-to-end suite also runs axe on every screen in light and dark (0 serious or critical issues allowed), checks that no screen scrolls sideways at 320 px, and checks the help box offline. CI writes JUnit XML for every test job and uploads it as an artifact.

`backend/tests/test_smoke.py` runs against a small fixture catalogue in `backend/tests/fixtures/` (600 products, rebuilt with `python -m ml.make_fixture`), so it needs none of the gitignored data. Tests that need the full catalogue skip without it.

**End-to-end** ([`frontend/e2e`](frontend/e2e), [`playwright.config.ts`](frontend/playwright.config.ts)): Playwright builds the app, serves it with `vite preview` (with its CSP and service worker) and starts the API on the fixture catalogue. Nothing calls a third party: the photo proxy is pointed at a closed local port, so product photos show their placeholder, and `SNACK_VISION=off`. 16 tests on a 1440 px desktop and 9 of them again on a Pixel 7, each asserting what the person sees, not just that a page loads:

| Journey | What it checks |
|---|---|
| Sign-up and setup | A short password is refused; diet, allergy, other allergy and avoid-list answers drive Discover's filter, survive a reload and show in Settings |
| Discover search | "choclate without peanut" names the spelling fix and the left-out word, returns fewer snacks than "chocolate", and no shown name mentions peanut; "crisps" also finds "chips" |
| Snack page and swaps | Calories match the API; up to 3 swaps, each with a better grade than E and per-100 g numbers; a swap opens its own page |
| Saved | Save from the snack page, kept after a reload, shown on Saved and Home; unsave from the tile empties the list |
| Log and stats | The logged mood and calories appear in the Log, with a better-graded swap idea; Home and Stats count it; deleting empties the log |
| Your taste | Two saves show in Settings with where each lean came from; Forget resets the count and keeps the saved list |
| Ideas and journal | Vegan ideas for a craving and mood (the first one's page confirms vegan), kept in History; a stressed journal entry gets one A or B snack |
| Scan | A barcode photo finds the exact product; a photo without one gets the honest "naming a snack from a photo isn't available" answer, and a typed barcode still works |
| Compare | Two snacks side by side per 100 g, with the grade A one marked as the healthiest pick |
| History on the account | Ideas shown while signed in are saved (POST returns 201) and appear in a second, empty browser after logging in there; no session token is readable by page scripts or kept in `localStorage`; a guest is told history stays in the browser |
| Routing | Deep links to protected pages go to log-in and back afterwards; `?next` never leaves the site; real 404 page; /about, sitemap and robots |
| Offline | After one online visit, an offline reload still shows the app, the offline banner, saved snacks, the log and an opened snack page in full; search says it needs a connection |
| Deleting data | Clear guest data also deletes the offline copies, whose addresses hold the diet and allergies |
| Photos | A slow photo never holds up the page: the placeholder shows until it arrives; a missing one says "No photo" |

Every test fails on a console error, an uncaught page error or a Content Security Policy violation (one shared fixture in `e2e/app.ts`).

GitHub Actions ([ci.yml](.github/workflows/ci.yml)) runs four jobs on every push and pull request: backend tests and `pip-audit`; the frontend type check, tests, build and `npm audit --omit=dev --audit-level=high`, with the built `dist` uploaded as an artifact; the end-to-end suite with a cached Chromium, uploading the Playwright report only when it fails; and a Docker job that builds both images (never pushed), checks that the API container turns healthy on the fixture catalogue, and scans both images with Trivy, failing on fixable HIGH or CRITICAL findings. Dependabot opens grouped weekly updates for pip, npm, GitHub Actions and the Docker base images.

**Dependency audit (17 December 2026):** `npm audit --omit=dev` (what ships to the browser): 0 vulnerabilities. All npm dependencies, including build and test tools: 4 moderate, all in `glob` and `minimatch` pulled in by `vite-plugin-pwa` at build time (see [docs/security.md](docs/security.md#dependency-audit-v25)). `pip-audit` on `requirements.txt`, `requirements-vision.txt` and the Space's `requirements.txt`, each with everything it pulls in: no known vulnerabilities.

**Last full check (17 December 2026):** the test commands above and both Docker images were run on this version. Not run again: the data downloads and builds (step 2 of [Run it](#run-it)), training, the evaluation scripts, the `VISION=1` image and the publish commands.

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

### Baselines: does the model beat the formula?

Nutri-Score is a published formula over the same nutrients the model reads, so the honest question is whether learning it beats computing it. `ml/nutriscore_formula.py` computes the 2023 general-food formula from the model's nine inputs (no product category, like the model). It agrees with Open Food Facts' own grade on 96.2 % of the general foods in the test fixture, and on only 26 % of nuts, seeds and oils, which Open Food Facts scores with a separate table.

Measured with `python -m ml.train_nutriscore --sample 50000` (the first 50,000 snack rows of the 2026-12-18 export, 69 MB of 1,574 MB downloaded; same cleaning, split and candidates as the full run; test split 5,831 products). Saved in [models/sample/nutriscore_metrics.json](backend/models/sample/nutriscore_metrics.json).

| Test split of the sample | Accuracy | Macro-F1 | Within one grade |
|---|---|---|---|
| Majority class (always "e") | 0.570 | 0.145 | 0.868 |
| **Nutri-Score formula, general table** | **0.951** | **0.818** | 0.985 |
| HistGradientBoosting trained on the sample | 0.928 | 0.787 | 0.988 |

**On this sample the formula beats the trained model.** The full-data model scores 0.954 / 0.891 on its own test split, but the formula has not been scored on that split yet (it needs the full 1.6 GB download), so whether the full model beats it is **not verified**. `python -m ml.train_nutriscore` now writes both baselines into `nutriscore_metrics.json` (`test_baselines`) on every full run. The sample is the start of an export sorted by barcode, not a random draw.

**Mood model** (TF-IDF plus logistic regression, trained on GoEmotions). Details in [MODEL_CARD_MOOD.md](MODEL_CARD_MOOD.md).

- GoEmotions test set (4,375 comments), model alone: accuracy 0.693, macro-F1 0.519. Per-class F1: Happy 0.77, Neutral 0.71, Stressed 0.57, Sad 0.55, Energetic 0.41, Calm 0.11. GoEmotions has no tiredness label, so the model cannot predict Tired.
- A keyword layer runs on top of the model. Stressed and Tired words override the model. A Calm word overrides it unless the model says Stressed or Sad. Negated words ("not tired") do not count. On the GoEmotions test set this costs a little (macro-F1 0.512, accuracy 0.689). On 40 hand-written everyday sentences it lifts macro-F1 from 0.490 to 0.756 and accuracy from 0.500 to 0.750. Those sentences were written by the same person who chose the keywords, so treat that as a sanity check rather than a benchmark.

**Photo recogniser** (zero-shot `google/siglip-base-patch16-224`). Details in [MODEL_CARD_VISION.md](MODEL_CARD_VISION.md).

- Food-101 test set (25,250 photos, its 101 classes): top-1 91.5 %.
- The 55 Food-101 classes in the app's 208-label vocabulary: top-1 90.0 %, top-3 97.4 %.
- 40 public-domain real photos: top-1 87.5 %. This is a small sample.
- At the 0.60 "not sure" threshold, 95 % of the held-out Food-101 photos it names are right.

**Recommender** (`python -m ml.eval_recs`, report in [backend/ml/reports/recs_eval.json](backend/ml/reports/recs_eval.json)). 360 synthetic profiles (5 diets × 6 allergy sets × 4 goals × 3 excluded ingredients), each asked twice, the second time with a taste (3 saved, 2 logged, 2 dismissed products), 5 picks per answer:

| Check | Result |
|---|---|
| Hard-rule violations (diet labels, keto carbs, allergy and excluded words re-checked by scanning each pick's text, Eat Healthier grades, dismissed snacks coming back) | **0** of 3,600 picks |
| Avoid-list index vs the old full-text scan | 0 differing rows over 90 diet × avoid combinations × the full catalogue |
| Grades of the picks | A 94.6 %, B 4.7 %, C 0.7 %, D/E 0 % |
| Answers containing a near-duplicate (same name words or same brand) | 0 % (packaged picks: 0 % with the diversity penalty, 6.7 % without) |
| Pairs of packaged picks in the same category | 10.1 % with the diversity penalty, 45.5 % without |
| Picks carrying a personal reason, when a taste was sent | 42 % |
| Catalogue coverage | 734 distinct products, 1.0 % of the 77,064 English-named suggestible ones (picks come from the best-ranked end; snack-only products now count) |
| Latency of the whole `/api/recommend` request (in process) | p50 82 ms, p95 106 ms on an idle machine; p50 173 ms, p95 222 ms in the final run, with other heavy jobs on the same machine |

**Discover "For you" diversity** (same report, key `discover_for_you`). 40 product pages (24 snacks each) and 21 recipe pages (12 each), each with a taste built from one of the most common name words, ordered with and without the spread:

| Check | Products, spread | Products, ranking only | Recipes, spread | Recipes, ranking only |
|---|---|---|---|---|
| Near-duplicate pairs on a page (same name words or brand) | 1.1 % | 2.2 % | 0 % | 0 % |
| Pairs sharing any name word | 14.3 % | 39.6 % | 12.8 % | 40.3 % |
| Neighbours sharing a name word | 2.2 % | 58.2 % | 0 % | 57.4 % |
| Share of the page carrying the taste word | 17.3 % | 30.6 % | 7.3 % | 10.7 % |
| Mean health score | 99.7 | 99.6 | 99.9 | 100.0 |

The taste still shows (well above its share of the catalogue), but it no longer fills the page with one kind of snack. A packaged For you page takes p50 110 ms, p95 133 ms.

**Search** (`python -m ml.eval_search`, queries and judging rules in [backend/ml/search_queries.json](backend/ml/search_queries.json), report in [backend/ml/reports/search_eval.json](backend/ml/reports/search_eval.json)). 30 queries: 8 with typos, 6 using the other country's word, 4 brands, 3 ingredients, 5 "without X" or "X-free" and 4 plain. A result counts as relevant when it meets the query's written rule (for example, name contains chocolate and cookie or biscuit; for "without" queries, the avoided word must not appear anywhere in its text). Before = the old search (every word as a substring of name or brand, best grade first).

| Queries | Precision at 10, before | After |
|---|---|---|
| All 30 | 0.573 | **0.990** |
| Typos | 0.125 | 0.975 |
| Synonyms | 0.750 | 1.000 |
| Brands | 1.000 | 0.975 |
| Ingredients | 1.000 | 1.000 |
| Without X / X-free | 0.140 | 1.000 |
| Plain | 1.000 | 1.000 |

Latency per search (in process, full catalogue, 5 runs per query): p50 7.1 ms, p95 17.8 ms, max 26 ms (the old search: p50 4.8 ms, p95 7.1 ms). The rules were written by the same person who built the search, so treat this as a regression check rather than a benchmark.

**Offline app:** checked on the production build in Chrome: offline → reload → Home showed saved and recent snacks plus the last picks marked "Saved earlier", recently opened snack pages and photos opened from the cache, Discover showed the offline message, a snack logged offline was counted in the banner, a typed barcode opened a cached product (and an unknown one said it needs a connection), and back online the swap ideas for it loaded. Lighthouse 13 on the production build: Accessibility 100, Best Practices 100 (mobile and desktop); the manifest has 192 and 512 px icons plus a maskable one, and the service worker controls the page, which is what Chrome needs to offer install.

**Speed** (same requests before and after, median of 5 after a warm-up, local machine, full catalogue):

| Request | Before | After |
|---|---|---|
| Recommend, no filters | 1,084 ms | 78 ms |
| Recommend, peanuts + milk | 845 ms | 78 ms |
| Recommend, tree nuts + gluten + palm oil | 905 ms | 86 ms |
| Recommend, vegan + soy + sesame + coconut | 714 ms | 71 ms |
| Discover, peanuts + milk | 86 ms | 20 ms |
| Product detail with allergies | 130 ms | 51 ms |
| First photo scan after startup | 9.5 s | 1.6 s (label embeddings cached next to the weights); 0.11 s with `SNACK_WARM_VISION=1` once the warm-up has finished |

Most of the old time was not the text scan: each one-row grade prediction started a pool of OpenMP threads (~40 ms a call, twice per card). Small predictions now run on one thread. Avoid-list words are answered from a word index built at startup (about 2.5 s more), and only the best-ranked rows get their text columns copied.

**Data:** 354,052 snack barcodes (344,036 distinct products), 4,705 USDA whole foods, 193 MyPlate snack recipes and 32 typical-ingredient estimates. See [DATASET.md](DATASET.md).

**Offline check:** the API was run with all outbound network access denied, and every endpoint plus every page was exercised. At runtime only Open Food Facts product photos (which fall back to a placeholder) use the internet; since December 2026 the journal's voice input also downloads its speech model once (through the Worker on the live site). This check was done before the recipes and the photo recogniser were added. Both read only local files.

## AI map

| Feature | Kind | What runs | Online or offline |
|---|---|---|---|
| Health grade A–E | Ours (trained) | HistGradientBoosting on per-100 g nutrients ([model card](MODEL_CARD_NUTRISCORE.md)) | Server |
| Mood from a journal entry | Rules, then ours (trained) | Keyword rules first, then a text classifier trained on GoEmotions ([model card](MODEL_CARD_MOOD.md)) | Server |
| Photo recogniser | Pretrained | SigLIP zero-shot over 191 snacks, only when the server has it installed ([model card](MODEL_CARD_VISION.md)) | Server |
| Barcode in a photo | Library | zxing-cpp | Server |
| Voice input (journal) | Pretrained | Whisper tiny (English, 8-bit) in the browser through transformers.js and ONNX Runtime | Downloads about 41 MB once, then offline |
| Ask about Smart Snack (About page) | Rules | BM25 retrieval over the app's own written answers; it answers about this app only and says when it doesn't know | Offline |
| Suggestions, swaps, search, taste, challenges | Rules | Written filters and rankings, shown in the app | Server (taste in the browser) |
| Gemini | Not used | No key is configured | n/a |

The help box was checked on 20 questions written for it (20 of 20 right, after tuning its keywords on those same questions) and on 10 it had not seen (8 right; the other 2 got "I don't have an answer", never a wrong one): [help.test.ts](frontend/src/lib/help.test.ts).

## Design

One set of colour tokens (CSS variables) drives a light and a dark theme, following the system setting unless you pick one. It uses Ledger, the theme shared by all my projects: cool neutrals, IBM Plex Sans with Plex Mono for numbers, and one accent per app (Smart Snack's is green, `#2E7D32` light / `#59C25F` dark). Text contrast meets WCAG AA in both themes: body text 16.6:1 (light) and 15.9:1 (dark), secondary text at least 7.7:1, the accent as text at least 4.8:1, and text on accent buttons at least 5.1:1. Errors always show a warning icon with words, never colour alone, and the error red (`#B42318` / `#FF8A7A`, 6.1:1 and 8.1:1 on the page) is clearly different from every app's accent (CIEDE2000 difference at least 12; 61 for Smart Snack's green). `python3 frontend/scripts/ledger_contrast.py` recomputes every pair and fails if a contrast drops below 4.5:1 or an accent gets too close to the error red. Keyboard focus is always visible, every control has a label, and reduced-motion settings are respected. Phones get a bottom tab bar with a raised Scan button; tablets and desktops get a top bar, and Discover gets a filter sidebar.

## Rules (not the model)

- **Healthy / Unhealthy:** predicted grade A or B means Healthy.
- **Diet filters:** vegan, vegetarian and gluten-free come from manufacturer labels. Keto means carbohydrates ≤ 10 g per 100 g.
- **Allergies:** a product is excluded if its allergen or trace tags match, or if its name, category tags or ingredient text contain the allergy word or its FR/DE/ES/IT/NL/PT translation. This over-excludes on purpose ("nut" also hits "coconut").
- **Ranking:** 70 % model health score plus 30 % preferences. Post-workout or Gain Muscle favours protein. Lose Weight or evening favours lower energy density. Study/work, Stressed, Sad or Tired favours lower sugar. Morning or Tired favours fibre. The top of the ranking is sampled, so repeated requests vary.
- **Your taste:** each saved snack counts 1, each logged one 0.8 (logging it again counts again), each opened one 0.25 and each "not for me" −1, spread over the snack's category, brand and name words. The sum goes through tanh and is scaled to at most ±0.1 of rank; one grade step is about 0.17, so a liked snack never jumps a whole grade. "Not for me" snacks are left out entirely. The reason on a card names the signal that added the most ("Because you saved …"), or "You often pick …" when two or more snacks in that category did.
- **Diversity:** picks are drawn with odds growing as rank⁴ (as before), then each pick lowers the odds of the rest from the same brand, the same category or sharing a name word, and rules out the same snack under another barcode. Discover's "For you" order (products and recipes) keeps its ranking but reorders the first 96 so that within any 4 neighbours a snack loses ground for sharing a brand or name words with one shown just before it; it is deterministic, so paging is stable.
- **Search:** words are matched in the name (whole word 1.0, start of a word 0.85), then the brand (0.75), then the ingredients (0.35). A word not in the catalogue is replaced by the closest common one (difflib); a rare word is also matched to a 50× more common spelling. Synonym pairs (crisps/chips, biscuits/cookies, sweets/candy, yoghurt/yogurt, flavour/flavor and a few more) count 0.95. "without X", "free from X", "no X" and "X-free" add X to the avoid list for that search; "gluten-free" uses the label. Best match ranks by 75 % text match plus 25 % health score.
- **Healthier swaps:** same Discover category (products) or similar ingredients (recipes), strictly better grade, passing your diet and avoid list, not the same product under another name; ordered by how similar they are. The explanation lists the two biggest differences of at least 10 % per 100 g in sugar, saturated fat, salt and calories (less) or fibre and protein (more).
- **Collections:** High protein, grade A = protein gives at least 20 % of the calories (the EU "high protein" claim) and grade A. Under 100 kcal = one pack serving under 100 kcal (only products that state a serving). Vegan & nut-free = vegan label and no peanut or tree-nut match. Lunchbox friendly = nut-free, grade A or B, serving of 50 g or less. Seasonal homemade = recipes whose main produce is in season this month (USDA SNAP-Ed seasonal produce guide; year-round produce doesn't count).
- **Categories:** Discover's packaged groups start from the Open Food Facts sub-group, then fixed rules move clear cases: fruit purees, compotes and apple sauce go to Fruit & dried fruit; crackers, crisps, popcorn, seaweed, nori and edamame snacks filed as sweet go to Crisps & savoury unless the name has a sweet word; candy and cookies filed as savoury go to Sweets or Biscuits. Products whose only tag is "snacks" get a category from explicit name words (chocolate, candy, cookies, dried fruit, crisps, nuts, trail mix); bars, meat snacks and drinks stay out. Crisps whose name has a sweet word (caramel popcorn) count as sweets. Cravings use these categories, so a salty craving never gets animal crackers (filed by Open Food Facts under salty appetizers). Spreads, preserves, nut butters, breakfast wheat biscuits and supplement concentrates are not suggested as snacks.
- **Homemade ideas:** up to 2 of 5 suggestions are recipes, more when your pantry fully covers them. Recipes pass the same diet, allergy and craving filters.
- **Goals:** Eat Healthier keeps only grades A and B when enough remain. Maintain Weight is used only for the calorie estimate.
- **Things to avoid:** ingredients you'd rather skip go through the same filter as allergies, and the "How we picked these" list names them.
- **Widely sold:** there is no popularity data, so "Widely sold" counts how many barcodes in Open Food Facts share the product's name.
- **Budget:** stored with your profile but not used. The snack data has no prices.
- **Calorie goal:** Mifflin-St Jeor with the male and female constants averaged (the profile has no sex field), times an activity factor. Lose Weight subtracts 500 kcal and Gain Muscle adds 300.
- **Streak and challenges:** a streak counts consecutive days on which every logged snack was Healthy. Weekly challenges reset on Monday.

## Data sources and licences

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

- The Nutri-Score model approximates the official algorithm from the label. It is weakest on grade B (F1 0.79). It is trained on packaged snacks, so pantry mixes are scored outside its training data.
- Open Food Facts is crowd-sourced: names in many languages, noisy categories and incomplete ingredient lists. Allergen tags are declared on only 11 % of products. **Allergy filtering is best-effort. Always check the label.**
- The mood model is trained on Reddit comments. Tired comes only from keywords, and Calm is rarely right.
- The photo recogniser knows 191 snacks. It grades a typical version of the food per 100 g, not the item or portion in the photo.
- Recipe nutrition per 100 g is estimated by weighing ingredients with USDA portion data (median 11 % off MyPlate's published calories). Recipe allergens are detected from ingredient wording.
- Pantry matching is keyword-based. Some common foods only match a processed variant (for example fresh eggs → dried egg) because the raw USDA entry lacks sugar or saturated-fat values.
- Calorie and challenge logic are simple documented rules, not dietary advice. Nothing here is medical advice.
- Only suggestion history syncs between devices; the log, journal, saved snacks and settings stay in the browser that made them, unencrypted in `localStorage`. There is no password reset. Accounts need the Cloudflare Worker: the Python API alone (Docker, or `npm run dev` without `cloudflare/dev.mjs`) offers guest mode only.
- Older versions kept accounts only in the browser. Signing up again with the same email on that browser brings the old data into the new account.
- Rate limits are per server process and per client address. The live app's Worker sends a scrambled id for each visitor, so they work there; behind any other shared proxy every visitor counts as one.
- The live API sleeps after about two days without visitors, and waking it takes a few minutes.
- The API is one process, and its requests are mostly CPU work that queues behind other requests (about 0.1 s each on the test catalogue). It suits one person or a small household, not heavy concurrent traffic.
- The first product photo from Open Food Facts can take several seconds (a slow TLS handshake from some networks). It is cached on disk afterwards, and the page never waits for it.
- The first photo result after startup takes about 1.5 s while the recogniser loads, unless `SNACK_WARM_VISION=1` is set.
- Taste is a simple weighting of categories, brands and name words, not a model trained on many people. It only knows what you did in this browser.
- Category rules fix the clear cases; Open Food Facts still files some products oddly (a protein powder can still sit in Chocolate). Snack-only products without a clear name word are still left out.
- Search spelling fixes come from the catalogue's own words, so a typo closer to another real word is fixed to that word, and the page says so. Precision was judged by written name rules, not by people.
- Offline mode needs the app to have been opened online once, and the install prompt only appears in browsers that offer it (Chrome, Edge, Android). Safari users add it from the share menu.

## Future work

- Choose a licence for the code (none yet, so all rights are reserved).

- Move the frontend to Tailwind 4, Vite 8 and TypeScript 7 (the open Dependabot update doesn't build without it).
- Retrain both scikit-learn models when moving to scikit-learn 1.10: the saved files load there, with a version warning.
- A mood model with better training data for Calm and Tired.
- Sync the log, journal and saved snacks too, and add a password reset (it needs an email sender).
