# Audit: Smart Snack Predictor

Audited 18 December 2026 against `main` at `74803f3`. Every status has the evidence next to it.
Labels: ✅ VERIFIED · ⚠️ PARTIAL · ❌ BROKEN/MISSING · ❓ NOT VERIFIED.

## a. Claimed vs actual

| Claim | Actual | Status |
|---|---|---|
| Health grade comes from a trained model | `POST /api/predict` → `NutriScoreModel.predict` (`backend/app/models.py:68`) → `models/nutriscore.joblib`, loaded once at startup. Live response carries `model_version: hist_gradient_boosting-2026-12-10` | ✅ |
| "212 backend tests pass" (17 Dec report) | 169 passed, **43 skipped**. 35 endpoint tests in `tests/test_api.py` skip unless the 1.6 GB catalogue is built, in CI too | ⚠️ |
| Accounts with sign up / log in | Accounts exist only in this browser's localStorage (`frontend/src/lib/accounts.ts:1`). PBKDF2-hashed, but no server, no cross-device login | ⚠️ |
| Saved history | `/history` exists, stored in localStorage per account. Nothing in a database | ⚠️ |

## b. How the AI works

| Feature | Produced by | Evidence |
|---|---|---|
| Health grade A–E + score | **Trained model**: HistGradientBoosting on Open Food Facts, label = official Nutri-Score grade | `ml/train_nutriscore.py`, `models/nutriscore_metrics.json` |
| "Why" explanation | Exact Shapley values computed from the same model (512 masked rows) | `models.py:83` |
| Mood | **Trained model** (TF-IDF + LogisticRegression on GoEmotions), **overridden by keyword rules** for Stressed/Tired/Calm. Response says `source: model` or `keywords` | `models.py:140-182` |
| Photo recognition | Separate vision model, optional (`SNACK_VISION`) | `MODEL_CARD_VISION.md`, not re-checked here ❓ |
| Gemini | Not called by the app. Only `ml/compare_gemini.py`, an offline comparison script | `backend/.env.example` |

**Dataset:** Open Food Facts full export (ODbL 1.0), 335,818 distinct graded products; USDA SR Legacy (CC0); GoEmotions (Apache-2.0). Hashes in `DATASET.md`.

**Nutri-Score metrics** (seed 42, 70/15/15 stratified split, test set used once):

| Model (validation) | Accuracy | Macro-F1 |
|---|---|---|
| Logistic regression | 0.818 | 0.703 |
| Random forest | 0.944 | 0.879 |
| **HistGradientBoosting (selected)** | 0.954 | 0.892 |
| Selected, on **test** | **0.954** | **0.891** (ROC-AUC 0.995, within one grade 0.991) |

**Mood metrics (test, 4,375 rows):** accuracy 0.693, macro-F1 0.519. That's weak and should be shown as such.

**Honest limitation:** Nutri-Score is a published formula over these same nutrients. The model learns to reproduce the official grade, including OFF's category-specific rules, and it isn't a new discovery. The fair baseline is the formula itself, which isn't in `metrics.json`. There's no majority-class baseline either. The majority class is `e`, at 55%.

Retraining not re-run (needs a 1.6 GB download) ❓. Model loads and predicts locally and in production ✅.

## c. Stack

| Layer | What | Status |
|---|---|---|
| Frontend | React 19 + Vite + React Router, PWA | ✅ |
| Backend | FastAPI (`backend/app/main.py`), Hugging Face Space `nikki-nooka-smart-snack-api` | ✅ |
| Proxy / hosting | Cloudflare Worker `nikshith-smartsnack`, config generated from git (`cloudflare/prepare.mjs`), deploy is manual (`npm run deploy`) | ✅ |
| Database | none (localStorage + parquet catalogue) | ❌ |
| Auth | browser-only accounts | ⚠️ |

## d. Routes (production, fresh logged-out browser, open URL then refresh)

| URL | Lands on | Works directly | Works on refresh | Expected |
|---|---|---|---|---|
| `/` | `/` | ✅ | ✅ | |
| `/login`, `/signup` | same | ✅ | ✅ | |
| `/dashboard` | `/` | ❌ | ❌ | `/login`, then back to `/home` |
| `/discover` (feature) | `/` | ❌ | ❌ | usable logged out (hybrid rule) |
| `/history` | `/` | ❌ | ❌ | `/login?next=/history` |
| `/about` | `/` | ❌ | ❌ | route does not exist |
| `/zz-unknown` | `/` | ❌ | ❌ | 404 page (the 404 route is inside the logged-in area) |
| `/sitemap.xml` | 404 | ❌ | | |
| `/robots.txt` | 200 | ✅ | | |

Every page has the title "Smart Snack" and one shared meta description ❌.

## e. Bugs

1. **Logged-out deep links are lost.** Repro: in a private window open `https://smartsnack.nikshith.cv/history` and you land on `/`. Cause: `Protected` sends to `/` and keeps no `from` (`frontend/src/App.tsx:88`).
2. **No 404 when logged out.** Repro: open `/zz-unknown` and you land on `/`. Cause: `<Route path="*">` sits inside `<Protected>` (`App.tsx:132`).
3. **API endpoint tests never run.** `tests/test_api.py:14` checks `data/processed` only, though `tests/fixtures` holds a catalogue the API can load.
4. `POST /api/predict` is the only catalogue endpoint without a rate limit (`main.py:344`).

No console errors on any route above ✅.

## f. Security

| Check | Result | Status |
|---|---|---|
| Secrets in all 556 commits | none found (history-wide scan) | ✅ |
| CORS | origin allow-list (`SNACK_CORS_ORIGINS`), no header for a foreign origin | ✅ |
| Input validation | Pydantic bounds, 422 with `{detail, status, errors[]}` | ✅ |
| HF Space reachable directly | 403, only the Worker (shared secret) gets through | ✅ |
| `pip-audit` (pinned) | no known vulnerabilities | ✅ |
| `npm audit --omit=dev` | 0 | ✅ |
| `npm audit` (build tools) | 4 moderate via `vite-plugin-pwa` (glob, minimatch, workbox-build), fix needs a major upgrade | ⚠️ |

## g. Deployment

`https://smartsnack.nikshith.cv` ✅ 200, API health ✅ (354,052 products), predict ✅ (1.3 s warm). Cold start of the HF Space not measured this run ❓. The Worker shows a "waking up" message when it happens. Not linked from the portfolio ❌.

## h. Fix plan

| # | Pri | Fix | Size | Status |
|---|---|---|---|---|
| 1 | P0 | Logged-out protected URL → `/login?next=…`, back to it after login | S | ✅ VERIFIED: e2e `routing.e2e.ts` |
| 2 | P0 | 404 page for unknown URLs, logged in or out | S | ✅ VERIFIED: e2e, logged in and out |
| 3 | P1 | Hybrid access: Discover / Ideas / Scan / snack pages work logged out (guest), `/history` and `/saved` need an account | M | Superseded (D1 plan): guests keep every page; an account only adds saved history |
| 4 | P1 | Server accounts (Cloudflare D1; was Supabase) replace browser-only accounts; local guest data kept | M | ⚠️ PARTIAL: D1 accounts in the Worker (`cloudflare/account.js`), tested locally (10 Worker tests, e2e); not deployed yet |
| 5 | P1 | D1 `history` table, every query scoped to the session's user; `/history` reads it | M | ⚠️ PARTIAL: D1 `history`, per-user queries, user A/B test passes locally; not deployed yet |
| 6 | P1 | `/about` page (model, dataset, metrics, limitations) | S | ✅ VERIFIED: e2e; metrics checked against `models/*_metrics.json` in Vitest |
| 7 | P1 | Per-page `<title>` and meta description; `sitemap.xml` | S | ✅ VERIFIED locally: e2e; ❓ live until redeploy |
| 8 | P1 | Endpoint tests run on the fixture catalogue when the full one is absent | S | ✅ VERIFIED: 209 passed, 3 skipped (2 need the full catalogue, 1 vision weights) |
| 9 | P1 | Majority-class and official-formula baselines in `nutriscore_metrics.json` | S | ⚠️ PARTIAL: measured on a 50k-row sample (formula beats model); full-data run ❓ |
| 10 | P1 | Label each result "Trained model" vs "Keyword rule" (mood) in the UI | S | ✅ VERIFIED: e2e `sources.e2e.ts` |
| 11 | P1 | Shared design system (after the theme is chosen) | L | ❌ waiting for the theme pick |
| 12 | P2 | Rate-limit `/api/predict` | S | ❌ not started |
| 13 | P2 | `vite-plugin-pwa` major upgrade (dev-only advisories) | S | ❌ not started |
| 14 | P2 | README: routes table, metrics, live link, limitations | S | ⚠️ PARTIAL: accounts, baselines, limitations and run steps updated; routes table to do |
