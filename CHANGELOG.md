# Changelog

All notable changes to Smart Snack Predictor. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project has no tagged releases yet, so each section is a milestone on the `dev` branch, newest first. Measured numbers are in the [README](README.md#results) and the reports it links to.

## [Audit] - 2026-12-17

A full check of the code, the hosting and the documents. Not on the live app until it is published again.

### Fixed
- While the hosted model wakes up after a quiet spell, every screen says "Waking up the model (~30 s)" with a Retry button, and keeps retrying by itself. It never shows the server's message as an error, also after it stops retrying.
- On the live site, a missing file now answers 404 instead of the app's page, which the service worker could have kept as that file.
- Deleting your account or guest data now also deletes the offline copies. Their addresses held your diet and allergies. Logging out deletes the last Home picks, so the next person doesn't see them.
- Offline, Home shows the newest picks it received. It used to show the oldest of the last three.
- Snack pages and photo scans work with more than 20 things to avoid, or one longer than 40 characters.
- The setup questions and Settings say when an allergy is too long or the list is too big, instead of every page failing later. The pantry stops at 30 items for the same reason.
- A damaged PNG gets "We couldn't open that file" instead of a server error.

### Changed
- The search limit (120 a minute) now covers the routes that rank the catalogue too. They cost the most and had no limit.
- Settings, the README and `docs/` list everything that is sent to the server.
- `docs/architecture.svg` shows the live hosting, and `docs/request-flow.svg` follows one request.

## [Hosted] - 2026-12-16

Live at https://smartsnack.nikshith.cv on free plans: Cloudflare for the pages, a Hugging Face ZeroGPU Space for the API.

### Added
- `cloudflare/` and `deploy/huggingface/`: everything needed to publish both halves by hand, with guides.
- A "waking up" notice while the free service starts after a quiet spell. Pages then load by themselves.

### Changed
- Wording about where data goes is now true for the hosted version too: requests and photos go to Smart Snack's server and aren't kept there. `docs/deploy.md` says exactly what the hosts see.

## [V3.0] - 2026-12-15

End-to-end tests, documentation and release readiness.

### Added
- Playwright end-to-end suite (`frontend/e2e`, `npm run e2e`): 15 tests against the production build served by `vite preview` and the real API on the fixture catalogue, with 9 of them run again on a Pixel 7 viewport. They cover sign-up and setup with a diet and allergies, Discover typo fixes and "without X", a snack page with healthier swaps per 100 g, saving and unsaving, logging with the Log, Home and Stats, Your taste, snack ideas and the mood journal, a barcode photo scan and the answer when photo naming is not available, comparing two snacks, an offline reload, and the photo placeholder. Every test fails on a console error, an uncaught page error or a Content Security Policy violation. No test calls a third-party service.
- An `End-to-end tests` CI job with a cached Chromium. The Playwright report is uploaded only when it fails.
- `SNACK_VISION=off` turns the photo recogniser off even when its weights are installed.
- `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, fresh screenshots in `docs/screenshots/` and a regenerated `docs/architecture.svg`.

### Changed
- The product photo proxy's connect timeout is now 10 s (was 3 s). The TLS handshake with Open Food Facts takes 3.5 to 6 s from some networks, so every product photo used to fall back to "No photo". The 6 s read timeout, the 2 MB cap, the type and first-bytes checks, the no-redirect rule, the host allow-list and the 60 s back-off are unchanged.
- Snack photos show a quiet placeholder until the image arrives, and say "No photo" only when there is none or it can't be fetched.
- A photo scan with no barcode on a server without the photo recogniser now says that naming a snack from a photo isn't available there, instead of only asking for a sharper photo.
- The README leads with what the app does for a person, and links each measured number to its report.

### Fixed
- Photo scans ran on the event loop, so decoding a photo and loading the recogniser (several seconds the first time) stalled every other request. The end-to-end suite caught this. Scans now run in the thread pool.

### Removed
- Four unused icon components.

## [V2.6] - 2026-12-15

Containers, CI and operations.

### Added
- `backend/Dockerfile` (multi-stage, Python 3.12 slim, non-root, health check) and `frontend/Dockerfile` (nginx-unprivileged), with `.dockerignore` files and `docker-compose.yml` for a local run.
- CI split into backend, frontend and Docker jobs with dependency caching. The Docker job builds both images, checks that the API turns healthy on the fixture catalogue and scans both images with Trivy. Grouped weekly Dependabot updates.
- JSON line logs, one line per request with the endpoint name, status and time. No client address, path or query string is logged.
- A degraded start: without the catalogue files the API still starts, `/api/health` answers 503 and the log names the missing file.
- `VITE_API_URL` and `BASE_PATH` for hosting the app away from the API, with the API origin added to the page's CSP meta tag. `docs/deploy.md` describes hosting steps, and `deploy/fly.toml` is an unused example. Nothing deploys automatically.

### Fixed
- Swap reasons keep two decimals for amounts under 1 g, so a small value never reads as 0 g.
- Cached snack pages are looked up on the API's origin.

## [V2.5] - 2026-12-15

Security hardening. The threat model is in [docs/security.md](docs/security.md).

### Added
- Settings from the environment (`backend/.env.example`), in-process rate limits, request body limits, security headers and one error shape.
- A strict Content Security Policy for the built app. The theme script moved out of `index.html` so `script-src 'self'` holds.

### Changed
- The product photo proxy takes only a barcode, fetches only from `https://images.openfoodfacts.org`, never follows redirects, caps the body at 2 MB and checks the content type and first bytes.
- Uploads are checked for type and pixel count before decoding.
- `vitest` 3 to 5, which clears the critical `tinypool` advisory.

### Fixed
- A misspelt "without" in a search is read correctly, and spelling fixes are passed on to the search notes.
- Swap reasons lead with "per 100 g".
- Snacks without a known category are labelled "Packaged food".
- Seeds are bounded (a very large seed caused a 500) and compare barcodes are validated.

## [V2.4] - 2026-12-15

Offline app.

### Added
- An installable PWA: the app shell is precached, and the last 60 snack pages, 120 photos and the last Home picks are cached at runtime.
- An offline banner, offline fallbacks built from saved, opened and logged snacks, an update prompt and an install card.
- Snacks logged offline are marked and get their swap ideas once the app is back online.
- App icons (192 px, 512 px, maskable, Apple touch) and a favicon.

## [V2.3] - 2026-12-15

Search, healthier swaps and collections.

### Added
- Query parsing ("without X", "X-free"), spelling fixes from the catalogue's own words, UK/US synonyms and field-weighted matching, with notes on the page saying what was fixed or added.
- A judged set of 30 queries with written relevance rules. Precision at 10 went from 0.573 to 0.990 ([search_eval.json](backend/ml/reports/search_eval.json)).
- Healthier swaps on a snack's page and in the Log: up to 3 snacks of the same kind with a strictly better grade that fit the diet and avoid list, each explained with numbers from the data.
- Collections, each a written rule: High protein grade A, Under 100 kcal, Vegan & nut-free, Lunchbox friendly and Seasonal homemade.
- A Discover "For you" order that spreads look-alike snacks apart, with a measurement of near-duplicates before and after.

## [V2.2] - 2026-12-15

Faster, more varied recommendations.

### Added
- Picks are spread across different kinds of snack instead of near-copies.
- A recommender evaluation over 360 synthetic profiles ([recs_eval.json](backend/ml/reports/recs_eval.json)), with no rule violations across its requests.

### Changed
- Recommendations answer in about 0.08 s instead of 0.7–1.1 s.

## [V2.1] - 2026-12-15

Your taste.

### Added
- Taste learned from what a person saves, logs, opens and marks "not for me", kept per account in the browser and sent with each request. It nudges picks, ideas and Discover's "For you" order and never brings back anything the diet, allergies, avoid list or goals leave out.
- Settings → Your taste, with a reset for each signal. Snack tiles show a "Because you saved …" line and a "Not for me" button.

## [Stage 1 redesign] - 2026-12-14

### Added
- Local accounts with PBKDF2-hashed passwords and per-account storage, a guest mode, and a welcome, sign-up and four-question setup flow.
- A design system with light and dark themes, bundled typefaces, toasts, bottom tabs on phones and a top bar on larger screens.
- Discover with category, search and sort, ingredient exclusions in the profile, saved snacks and a suggestion history.
- Charts on a Stats page that loads on demand.
- Cached product photos served through the API.
- A small fixture catalogue (600 products) and the first CI workflow: backend tests, frontend checks and dependency audits.

## [Offline rebuild] - 2026-12-10 to 2026-12-14

The original app sent every request to a hosted third-party service and needed an API key. This rebuild replaced it with a local FastAPI backend and real data.

### Added
- Datasets built from Open Food Facts and USDA FoodData Central (`backend/ml`), with a dataset description in [DATASET.md](DATASET.md).
- A Nutri-Score model (HistGradientBoosting, test accuracy 0.954) and a mood model (TF-IDF and logistic regression on GoEmotions plus a keyword layer), each with a model card.
- 193 USDA MyPlate Kitchen snack recipes with photos and typical-ingredient estimates, and a pantry matcher.
- A local photo recogniser (SigLIP, zero-shot) behind barcode reading.
- A head-to-head comparison script against the original hosted service's answers.
- Backend tests, the README and an architecture diagram.

### Removed
- The calls to the hosted service and the API key they needed.

## [Initial version] - 2026-10-14

- The first prototype, which got its suggestions from a hosted third-party service.
