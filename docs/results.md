# Results

Every measured number, how it was measured and what it does not show. The summary table is in the [README](../README.md#results).

## Measured, not claimed

Every number below was measured; the details, the method and what each number does not show are in [Results](../README.md#results) and the linked reports.

| What | Result | Source |
|---|---|---|
| Health grade matches the official Nutri-Score | 95.4 % on 50,373 held-out products (99.1 % within one grade) | [MODEL_CARD_NUTRISCORE.md](../MODEL_CARD_NUTRISCORE.md) |
| …but the published formula itself, on the same inputs | **beats the model** on a 50k-row sample: 95.1 % vs 92.8 % accuracy, macro-F1 0.818 vs 0.787 | [Baselines](#baselines-does-the-model-beat-the-formula) |
| Suggestions breaking a diet, allergy or avoid rule | 0 of 3,600 picks over 360 test profiles | [recs_eval.json](../backend/ml/reports/recs_eval.json) |
| Search precision at 10 (30 judged queries) | 0.990, up from 0.573 | [search_eval.json](../backend/ml/reports/search_eval.json) |
| Photo recogniser, Food-101 test set | 91.5 % top-1 | [MODEL_CARD_VISION.md](../MODEL_CARD_VISION.md) |
| Mood from a journal entry, GoEmotions test set | 0.693 accuracy, macro-F1 0.519 (weak on Calm) | [MODEL_CARD_MOOD.md](../MODEL_CARD_MOOD.md) |
| Suggestions request | p50 173 ms, p95 222 ms (in process; 82 / 106 ms on an earlier idle-machine run, see below) | [recs_eval.json](../backend/ml/reports/recs_eval.json) |
| Lighthouse, production build | Accessibility 100, Best Practices 100 | [Results](../README.md#results) |

**Nutri-Score model** (HistGradientBoosting on 8 per-100 g nutrients plus fruit/veg %). Held-out test set of 50,373 products, evaluated once. Details in [MODEL_CARD_NUTRISCORE.md](../MODEL_CARD_NUTRISCORE.md).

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

Measured with `python -m ml.train_nutriscore --sample 50000` (the first 50,000 snack rows of the 2026-12-18 export, 69 MB of 1,574 MB downloaded; same cleaning, split and candidates as the full run; test split 5,831 products). Saved in [models/sample/nutriscore_metrics.json](../backend/models/sample/nutriscore_metrics.json).

| Test split of the sample | Accuracy | Macro-F1 | Within one grade |
|---|---|---|---|
| Majority class (always "e") | 0.570 | 0.145 | 0.868 |
| **Nutri-Score formula, general table** | **0.951** | **0.818** | 0.985 |
| HistGradientBoosting trained on the sample | 0.928 | 0.787 | 0.988 |

**On this sample the formula beats the trained model.** The full-data model scores 0.954 / 0.891 on its own test split, but the formula has not been scored on that split yet (it needs the full 1.6 GB download), so whether the full model beats it is **not verified**. `python -m ml.train_nutriscore` now writes both baselines into `nutriscore_metrics.json` (`test_baselines`) on every full run. The sample is the start of an export sorted by barcode, not a random draw.

**Mood model** (TF-IDF plus logistic regression, trained on GoEmotions). Details in [MODEL_CARD_MOOD.md](../MODEL_CARD_MOOD.md).

- GoEmotions test set (4,375 comments), model alone: accuracy 0.693, macro-F1 0.519. Per-class F1: Happy 0.77, Neutral 0.71, Stressed 0.57, Sad 0.55, Energetic 0.41, Calm 0.11. GoEmotions has no tiredness label, so the model cannot predict Tired.
- A keyword layer runs on top of the model. Stressed and Tired words override the model. A Calm word overrides it unless the model says Stressed or Sad. Negated words ("not tired") do not count. On the GoEmotions test set this costs a little (macro-F1 0.512, accuracy 0.689). On 40 hand-written everyday sentences it lifts macro-F1 from 0.490 to 0.756 and accuracy from 0.500 to 0.750. Those sentences were written by the same person who chose the keywords, so treat that as a sanity check rather than a benchmark.

**Photo recogniser** (zero-shot `google/siglip-base-patch16-224`). Details in [MODEL_CARD_VISION.md](../MODEL_CARD_VISION.md).

- Food-101 test set (25,250 photos, its 101 classes): top-1 91.5 %.
- The 55 Food-101 classes in the app's 208-label vocabulary: top-1 90.0 %, top-3 97.4 %.
- 40 public-domain real photos: top-1 87.5 %. This is a small sample.
- At the 0.60 "not sure" threshold, 95 % of the held-out Food-101 photos it names are right.

**Recommender** (`python -m ml.eval_recs`, report in [backend/ml/reports/recs_eval.json](../backend/ml/reports/recs_eval.json)). 360 synthetic profiles (5 diets × 6 allergy sets × 4 goals × 3 excluded ingredients), each asked twice, the second time with a taste (3 saved, 2 logged, 2 dismissed products), 5 picks per answer:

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

**Search** (`python -m ml.eval_search`, queries and judging rules in [backend/ml/search_queries.json](../backend/ml/search_queries.json), report in [backend/ml/reports/search_eval.json](../backend/ml/reports/search_eval.json)). 30 queries: 8 with typos, 6 using the other country's word, 4 brands, 3 ingredients, 5 "without X" or "X-free" and 4 plain. A result counts as relevant when it meets the query's written rule (for example, name contains chocolate and cookie or biscuit; for "without" queries, the avoided word must not appear anywhere in its text). Before = the old search (every word as a substring of name or brand, best grade first).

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

**Data:** 354,052 snack barcodes (344,036 distinct products), 4,705 USDA whole foods, 193 MyPlate snack recipes and 32 typical-ingredient estimates. See [DATASET.md](../DATASET.md).

**Offline check:** the API was run with all outbound network access denied, and every endpoint plus every page was exercised. At runtime only Open Food Facts product photos (which fall back to a placeholder) use the internet; since December 2026 the journal's voice input also downloads its speech model once (through the Worker on the live site). This check was done before the recipes and the photo recogniser were added. Both read only local files.
