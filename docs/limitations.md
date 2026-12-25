# Limitations and future work

The full list of known limits, and what is planned.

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
