# Security and threat model

Smart Snack Predictor is a single FastAPI process that serves a React app and a JSON API under `/api`. It has no database, no API keys, no server-side accounts and no third-party calls from the browser (the journal's voice input runs its speech model in the browser; on the live site its files come through the Worker's allowlisted `/api/ml/` route). The live app puts a Cloudflare Worker in front of it ([The live app](#the-live-app)). This page covers what data exists, where it lives, where trust changes hands, and how each risk is handled. The code is in `backend/app/security.py` (shared guards) and `backend/app/main.py` (per-endpoint checks). The tests are in `backend/tests/test_security.py`.

## What data exists and where it lives

| Data | Where | Notes |
|---|---|---|
| Accounts: name, email, salt, PBKDF2 hash | Browser `localStorage` (`ss.accounts`) | Never sent to the server. PBKDF2-SHA-256 with 150,000 rounds and a 16-byte random salt (Web Crypto, `frontend/src/lib/accounts.ts`). |
| Profile, log, journal, saved snacks, history, taste signals | Browser `localStorage`, one key prefix per account (`ss.u.<id>.*`) | Stored as plain JSON and **not encrypted**. The password only gates the account in the app's UI. Anyone who can open the browser profile or its developer tools can read every account's data on that device. The README and Settings say this. |
| Offline copies of snack pages, photos and the last Home picks | Service worker caches in the browser | Catalogue data, but the addresses they are kept under hold the diet, allergies and taste ids of the request. Deleting the account (or guest data) deletes them; logging out deletes the Home picks. |
| Profile and taste ids sent with a request | Request only (query string or JSON body) | Used to filter and rank, then dropped. The server keeps no user data. |
| Scan photos | Request only, in memory | Decoded, read for barcodes or recognised, then dropped. They are never written to disk. |
| Catalogue, recipes, models | `backend/data/processed`, `backend/recipes`, `backend/models` | Public datasets (Open Food Facts, USDA) and trained models. Loaded read-only at startup. |
| Product photo cache | `backend/data/photo_cache/` (gitignored) | Open Food Facts images, fetched once by the proxy. |

The API itself has no secrets to protect. There is no key, token or password in the code or the config. The live app has one, `SNACK_PROXY_SECRET`, kept only in the two hosts' secret settings. `backend/.env.example` only names the optional settings, plus `GEMINI_API_KEY`, which only the offline comparison script `ml.compare_gemini` uses (empty in the example, never read by the API).

## Trust boundaries

1. **Browser → API.** Everything in a request is untrusted: query strings, JSON bodies, uploaded files, and the client address used for rate limits.
2. **API → Open Food Facts.** The product-photo proxy is the only outbound request the server makes. Its answers are untrusted bytes.
3. **Dataset → API.** The catalogue comes from Open Food Facts exports, which anyone can edit. Fields such as `image_url`, names and ingredients are treated as data, never as code or as a URL to fetch freely.
4. **Browser storage.** It is under the user's control (and that of anyone else using the same browser profile). The server never relies on it.

## Risks and how each is handled

| Risk | Handling |
|---|---|
| **SSRF through the photo proxy.** A bad `image_url` in the catalogue, or a redirect, makes the server fetch an internal address. | `/api/product-photo/{code}` takes only a barcode (`^\d{4,14}$`), never a URL. The URL comes from the catalogue and must be `https://images.openfoodfacts.org/...`: parsed with `urlsplit`, exact host match, no port, no user info (`photo_url_ok`). Redirects are not followed, and the final URL is checked again. Connect timeout 10 s (the TLS handshake to Open Food Facts takes 3.5 to 6 s from some networks), read timeout 6 s. The body is read in chunks and dropped past 2 MB. Content-Type must be JPEG, PNG or WebP, and the first bytes must match it, so SVG or HTML is never served from our origin. After a network error, all fetches back off for 60 s. Not handled: DNS for `images.openfoodfacts.org` resolving to a private address (that would need control of Open Food Facts' DNS). |
| **Oversized or malformed input.** | Every query parameter and body field has a Pydantic type and bound: string lengths, list lengths, `Literal` choices, id patterns (`SnackId`, barcodes), nutrient ranges, and seeds up to 2³¹−1 (a larger seed used to crash numpy with a 500). JSON bodies are capped at 64 KB and uploads at 8 MB + form overhead. Both caps apply by Content-Length and by counting the bytes that actually arrive (`Guard`). |
| **Malicious uploads to the photo check.** | Scans run in the thread pool, not on the event loop, so a slow decode or the recogniser's first load can't stall other requests. The declared type must be `image/*`. Pillow must recognise the file as JPEG, PNG, WebP, GIF or BMP. The pixel count is checked before decoding (50 MP max), and Pillow's own decompression-bomb guard stays on. A file that can't be opened or is damaged gets 415, and one that is too large gets 413. |
| **Denial of service on expensive endpoints.** | In-process rate limits, per client address, in fixed one-minute windows: photo scan 20/min, everything that searches or ranks the catalogue (`/api/snacks`, `/api/discover`, `/api/lookup`, `/api/picks`, `/api/recommend`, `/api/pantry`, `/api/mood`, `/api/swaps`, `/api/collections`, `/api/compare`) 120/min together, product photos 600/min. Over the limit, the API answers 429 with `Retry-After`. Memory stays bounded because earlier windows are forgotten once 10,000 clients are tracked. Limits: each worker process counts on its own, and behind a reverse proxy every client shares the proxy's address. The live app's Worker sends an id per visitor instead (below). Another hosted setup should rate-limit at the proxy as well. This uses the standard library only, so no new dependency. |
| **Leaking internals in errors.** | One error shape: `{"detail": "<message for a person>", "status": <code>}`, plus `errors: [{field, message}]` on 422. The rejected input is not echoed back. An unexpected exception is logged on the server and answered with a plain 500 that has no stack trace or exception text. |
| **Cross-origin use of the API.** | CORS allows only `SNACK_CORS_ORIGINS` (default: the Vite dev server on localhost), methods GET and POST, and the `Content-Type` header. There are no cookies or credentials, so CSRF has nothing to ride on. |
| **XSS, clickjacking, MIME sniffing.** | Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`. API responses get `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. The built frontend (served by FastAPI or by `vite preview`) gets `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; ...; object-src 'none'; frame-ancestors 'none'`, with no `unsafe-inline` or `unsafe-eval`. The theme script that used to be inline in `index.html` is now `public/theme.js`. React escapes all text, and the app has no `dangerouslySetInnerHTML`. The build also carries the policy in a `<meta>` tag (without `frame-ancestors`, which only works as a header), so it holds on static hosts such as GitHub Pages that send no headers. A build with `VITE_API_URL` adds that one API origin to `connect-src` and `img-src`, nothing else. `npm run dev` sends no CSP, because hot reload needs inline scripts. `/docs` (Swagger UI from a CDN) gets only `frame-ancestors 'none'`. |
| **Path traversal** in `/api/photos/*` and the SPA fallback. | `StaticFiles` refuses paths outside its folder. The SPA route resolves the path and serves a file only if it is inside `frontend/dist`. Cache file names are barcodes, digits only. |
| **Information in the health endpoint.** | `/api/health` returns only `status` and the catalogue and whole-food counts: no versions, paths or settings. |
| **Personal data in logs.** | Logs are JSON lines on stdout (`backend/app/logs.py`). Each request gets one line with the method, the endpoint's function name (`discover`, not the path), the status and the time taken. There is no client address, path, query string or body, so diet, allergies and snack ids never reach a log. Uvicorn's access log, which printed the query string, is switched off in code and by `--no-access-log` in the Docker image. httpx's request lines, which hold full URLs, are kept below INFO. An unexpected error logs its stack trace with the endpoint name only. `backend/tests/test_ops.py` checks that a request with a diet and an allergy leaves neither in the logs. |
| **Weak local passwords, shared devices.** | Passwords need at least 8 characters and are hashed with PBKDF2 (150,000 rounds). A wrong email and a wrong password get the same answer. Because the data is not encrypted and has no server copy, the password protects against someone casually opening another person's account in the app, not against someone with access to the browser's files. There is no password reset. Settings and the README say so. |
| **Vulnerable dependencies.** | CI runs `pip-audit -r requirements.txt` and `npm audit --omit=dev --audit-level=high` on every push. Python packages are pinned. The audit results at the time of writing are below. |

## The live app

https://smartsnack.nikshith.cv adds two parts in front of the API ([diagram](architecture.svg)):

- **Cloudflare Worker** (`cloudflare/worker.js`) serves the pages with the same Content Security Policy plus HSTS. It passes on only `GET`, `HEAD` and `POST` to `/api/*`, without cookies or the visitor's address, and marks every answer except photos `no-store`.
- **The Space's front** (`deploy/huggingface/space.py`) refuses `/api/*` with 403 unless the request carries `SNACK_PROXY_SECRET`, compared in constant time. It closes Gradio's own routes. If the secret is not set, the check is off and anyone can call the Space directly.
- **Rate limits per visitor:** the Worker sends a keyed hash (HMAC-SHA-256, keyed with the secret) of the visitor's address. The limits use it, and no address is sent or logged. The Space holds the secret too, so this keeps addresses out of logs; it is not protection against Hugging Face itself. The Space ignores the header when no secret is set. A visitor with many IPv6 addresses can still get several allowances.
- **Not covered:** what the hosts log themselves. Diet and allergies are in the address of GET requests, so a host that logs addresses could see them.

## Settings

All settings are optional environment variables, listed with their defaults in `backend/.env.example`. The API reads them from the environment and starts with no `.env` file at all. To use a file, run `uvicorn app.main:app --env-file .env` (uvicorn's standard extras include the loader). `.env` is gitignored.

## Dependency audit (V2.5)

- Python, `pip-audit` on `requirements.txt` and `requirements-vision.txt` (pinned, `--no-deps`), and on the installed backend environment: no known vulnerabilities, before and after.
- npm, `npm audit --omit=dev` (what ships to the browser): 0 vulnerabilities, before and after.
- npm, all dependencies including build and test tools: 7 before (2 critical, 5 moderate), 4 moderate after.
  - Fixed: `vitest` 3 → 5. This removes the critical `tinypool` prototype-pollution advisory (GHSA-5gmw-xhrv-c9v3) and the moderate `@vitest/mocker` advisories.
  - Remaining, recorded: `glob` and `minimatch` (moderate: ReDoS and glob-pattern edge cases), pulled in by `workbox-build` through `vite-plugin-pwa` at build time only. They run on our own build patterns, never on user input, and are not in the shipped app. npm's only offered fix is downgrading `vite-plugin-pwa` to 1.1.0, so they wait for an upstream release.

## Dependency audit (V3.0)

- npm, `npm audit --omit=dev`: 0 vulnerabilities. All dependencies including build and test tools: 4 moderate, the same `glob` and `minimatch` advisories through `vite-plugin-pwa`'s build-time `workbox-build` as above. Adding `@playwright/test` (a dev dependency) added none.
- Python, `pip-audit` on `requirements.txt` and `requirements-vision.txt` (pinned, `--no-deps`) and on the installed backend environment (152 packages): no known vulnerabilities. CI runs `pip-audit -r requirements.txt` with dependency resolution on every push.

## Dependency audit (17 December 2026)

- npm, `npm audit --omit=dev`: 0. All dependencies: the same 4 moderate `glob` and `minimatch` advisories, build time only.
- Python, `pip-audit` on the resolved packages of `requirements.txt` (37), `requirements-vision.txt` (67) and the Space's `requirements.txt` with Gradio (73): no known vulnerabilities.

## Out of scope here

The hosts' own platforms. Another hosted setup should add TLS with HSTS and rate limits at the proxy (steps in [deploy.md](deploy.md)). The Docker image already runs as a non-root user (uid 1000) with read-only code, models and data (only the photo cache is writable) and `--no-access-log`. CI scans both images with Trivy and fails on fixable HIGH or CRITICAL findings.
