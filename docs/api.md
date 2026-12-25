# API reference

The FastAPI routes served under `/api/*`, their input checks, error shape and rate limits.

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

Every error has the same shape, `{"detail": "<message>", "status": <code>}`, plus `errors: [{field, message}]` on a 422; an unexpected failure is a plain 500 without internals. JSON bodies are capped at 64 KB. Photo scans (20 a minute), everything that searches or ranks the catalogue (all other routes except `/api/health`, `/api/predict`, `/api/taste` and recipe photos: 120 together) and product photos (600) are rate-limited per client and answer 429 with `Retry-After` past the limit. Responses carry `nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and a Content Security Policy (strict `'self'` for the built app). The threat model is in [docs/security.md](security.md).
