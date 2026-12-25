# Running, settings and tests

The full guide to running Smart Snack Predictor locally, its settings, Docker images, deployment and test suites. The short version is in the [README](../README.md#run-it-locally).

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

The API settings are listed in [`backend/.env.example`](../backend/.env.example). To use a file: `cp .env.example .env`, fill in what you change, and start with `uvicorn app.main:app --env-file .env`.

### Docker

```bash
docker compose up --build    # API on http://localhost:7860, app on http://localhost:8080; docker compose down to stop
```

No `.env` is needed. `backend/Dockerfile` builds the API image (Python 3.12 slim, non-root, port `PORT`=7860, health check on `/api/health`). It copies the processed catalogue when `backend/data/processed` exists; without it the API starts degraded. `--build-arg VISION=1` adds the photo recogniser. `frontend/Dockerfile` serves the built app with nginx. Measured on this machine: API image 1.07 GB (278 MB compressed), about 15 s from start to healthy with the full catalogue, about 1.8 GB of memory; web image 116 MB. Nothing here deploys automatically.

### Deployment

The live app is published by hand: `npm run deploy` in `frontend/` for the pages and the Worker ([cloudflare/README.md](../cloudflare/README.md)), and `publish.py` for the API ([deploy/huggingface/README.md](../deploy/huggingface/README.md)). [docs/deploy.md](deploy.md) says what the hosts see and covers the other options (GitHub Pages, a Docker Space, Fly.io), which are not in use. The accounts database is backed up by hand with `npx wrangler@4 d1 export smartsnack --remote --output ~/code/nikshith/_backups/smartsnack-$(date +%F).sql`, to a folder outside the repository (the file holds emails and password hashes); see [cloudflare/README.md](../cloudflare/README.md).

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

**End-to-end** ([`frontend/e2e`](../frontend/e2e), [`playwright.config.ts`](../frontend/playwright.config.ts)): Playwright builds the app, serves it with `vite preview` (with its CSP and service worker) and starts the API on the fixture catalogue. Nothing calls a third party: the photo proxy is pointed at a closed local port, so product photos show their placeholder, and `SNACK_VISION=off`. 16 tests on a 1440 px desktop and 9 of them again on a Pixel 7, each asserting what the person sees, not just that a page loads:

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

GitHub Actions ([ci.yml](../.github/workflows/ci.yml)) runs four jobs on every push and pull request: backend tests and `pip-audit`; the frontend type check, tests, build and `npm audit --omit=dev --audit-level=high`, with the built `dist` uploaded as an artifact; the end-to-end suite with a cached Chromium, uploading the Playwright report only when it fails; and a Docker job that builds both images (never pushed), checks that the API container turns healthy on the fixture catalogue, and scans both images with Trivy, failing on fixable HIGH or CRITICAL findings. Dependabot opens grouped weekly updates for pip, npm, GitHub Actions and the Docker base images.

**Dependency audit (17 December 2026):** `npm audit --omit=dev` (what ships to the browser): 0 vulnerabilities. All npm dependencies, including build and test tools: 4 moderate, all in `glob` and `minimatch` pulled in by `vite-plugin-pwa` at build time (see [docs/security.md](security.md#dependency-audit-v25)). `pip-audit` on `requirements.txt`, `requirements-vision.txt` and the Space's `requirements.txt`, each with everything it pulls in: no known vulnerabilities.

**Last full check (17 December 2026):** the test commands above and both Docker images were run on this version. Not run again: the data downloads and builds (step 2 of [Run it](#run-it)), training, the evaluation scripts, the `VISION=1` image and the publish commands.
