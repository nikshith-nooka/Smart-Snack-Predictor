# Architecture

How the live app and a local run are put together, where data is stored, and what each folder holds.

![Live architecture: the React PWA keeps user data in browser storage and calls a Cloudflare Worker over HTTPS; the Worker serves the pages, caches photos and passes /api/* with a secret to a Hugging Face Space, whose front checks the secret before the FastAPI app uses the catalogue and recipes, the grade and mood models and the photo recogniser, and fetches product photos from Open Food Facts](architecture.svg)

*The live app. On your own computer there is no Cloudflare and no secret: the browser calls the same FastAPI app directly over `/api/*`. The backend loads parquet tables, recipe JSON and model files into memory at startup. The photo recogniser is optional locally and loads on the first scan that has no known barcode. Product photos are the API's only outbound request. CI runs the tests, the end-to-end suite and the image builds; nothing deploys automatically.*

One request, from tapping **Show me ideas** to the answer:

![Request flow: the app posts diet, allergies, craving, mood and taste to the Cloudflare Worker, which adds the secret and a scrambled visitor id; the Space front checks the secret; FastAPI checks the input and the rate limit, the catalogue filters and ranks, the grade model grades each pick with reasons, and the answer returns without being stored; if the Space is asleep the Worker answers 503 and the app tries again every 5 seconds](request-flow.svg)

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

The catalogue has no SQL database; the accounts database (D1) has its schema in [cloudflare/migrations](../cloudflare/migrations). Storage is:

- **Server:** files under `backend/`, read into pandas when the API starts. These are `data/processed/*.parquet` (Open Food Facts snacks, USDA SR Legacy whole foods, USDA FNDDS dishes), `recipes/recipes.json`, `estimates.json` and `photos/`, and `models/*.joblib` plus the `models/siglip/` weights.
- **Server (Cloudflare D1, only with an account):** `users` (name, email, salted PBKDF2 hash), `sessions` (hashed tokens, 30 days), `history` (the suggestion sets you were shown) and `auth_attempts` (rate-limit counters). The schema is in [cloudflare/migrations](../cloudflare/migrations).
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
