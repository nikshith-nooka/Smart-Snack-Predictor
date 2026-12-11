# Datasets

Everything here is rebuilt by two scripts (run from `backend/`):

```bash
python -m ml.download        # raw files -> backend/data/raw/   (~1.6 GB, resumable)
python -m ml.build_dataset   # cleaned parquet -> backend/data/processed/
```

`backend/data/` is git-ignored. Counts and hashes below are from the build on **2026-12-10**.

## Sources

| File | Source | Licence | Version / date | Size | SHA-256 |
|---|---|---|---|---|---|
| `openfoodfacts.csv.gz` | [Open Food Facts](https://world.openfoodfacts.org/data) full CSV export (`en.openfoodfacts.org.products.csv.gz`) | Database: ODbL 1.0; images: CC BY-SA | Daily export, downloaded 2026-12-10 (no versioned URL; the hash identifies the copy used) | 1,561,805,911 B | `9e3834866cca24a8af0be7d537fc09a2eda030d5f5ba4f6eccf185727c1e49e4` |
| `usda_sr_legacy.zip` | USDA FoodData Central, SR Legacy CSV (`FoodData_Central_sr_legacy_food_csv_2018-04.zip`) | Public domain (CC0) | April 2018 release (server Last-Modified 2023-10-25) | 6,074,592 B | `b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0` |
| `goemotions_train.parquet` | GoEmotions, `simplified` config, Hugging Face `google-research-datasets/go_emotions` | Apache-2.0 | repo commit `add492243ff905527e67aeb8b80c082af02207c3` | 2,767,678 B | `b7d74279616ae7c9b8374ab62ea9f9d6504d36a577bb17f745d720dc2b0d4e76` |
| `goemotions_validation.parquet` | same | Apache-2.0 | same | 350,063 B | `d46ad5633c4fa41829d22d549743a7bf858d94129536a02af7280c281db5e63a` |
| `goemotions_test.parquet` | same | Apache-2.0 | same | 346,630 B | `fd0953e535ba2569edc6a1daaa1133f8e4b9071691d540c9bab812fda132bc26` |

The Open Food Facts export changes every day. Rebuilding later gives slightly different counts. Keep the hash with any reported result.

Attribution: product data © Open Food Facts contributors, available under the Open Database License. The derived `snacks.parquet` is a derivative database under the same licence.

## Open Food Facts → `snacks.parquet`

Read as a stream in 200k-row chunks (only 25 of the 211 columns), so memory stays small.

1. **Snack filter**: `pnns_groups_1` ∈ {Sugary snacks, Salty snacks}, or `categories_tags` contains exactly `en:snacks`. 4,954,788 rows scanned → **475,005** snack rows.
2. **Required nutrients** (per 100 g): energy (kcal), fat, saturated fat, carbohydrates, sugars, protein, salt. Fibre is optional.
3. **Physically impossible values removed**:
   - any gram value < 0 or > 100; energy outside 0–900 kcal
   - saturated fat > fat + 0.5; sugars > carbohydrates + 0.5
   - fat + carbohydrates + protein + salt + fibre > 105 g
   - energy more than 25 % + 40 kcal away from 9·fat + 4·carbs + 4·protein + 2·fibre (catches kJ typed as kcal)
4. Product name of at least 2 characters; `nutriscore_grade` kept only if it is a–e (`unknown` / `not-applicable` become missing).
5. **Duplicates**: exact barcode repeats dropped. Rows with the same name + brand + rounded nutrients (the same product under another barcode) are **flagged** `duplicate=True`. They stay in the catalogue so scans and lookups find every barcode. They are excluded from training (it would leak between train and test) and from suggestions.

Result: **354,052** barcodes, **344,036** distinct products, **335,818** distinct products with an official grade (the training pool).

| Grade (distinct, labelled) | A | B | C | D | E |
|---|---|---|---|---|---|
| Products | 9,317 | 7,912 | 32,228 | 100,888 | 185,473 |

Heavily skewed: 55.2 % are E, which is what always predicting E would score.

Columns kept: barcode, name, first brand, PNNS group/sub-group, category tags, diet flags (vegan / vegetarian from label and ingredient-analysis tags, used to filter; `vegan_label` / `vegetarian_label` from the label only, used for the ticks on a product page; gluten-free from the label only), allergen and trace tags, ingredient text, image URL, official grade, the 8 nutrients, `fruits_veg_legumes` (% from `fruits-vegetables-legumes_100g`, values outside 0–100 dropped), `serving_g` (`serving_quantity`, 1–1000 g), `duplicate`.

Fill rates over all 354,052 rows: fibre 66.7 %, fruit/veg/legumes 44.7 %, serving size 44.1 %, ingredient text 66.7 %, image URL 81.2 %, **allergen tags 11.4 %**, vegan 10.9 % (label only 5.2 %), vegetarian 18.5 % (label only 6.7 %), gluten-free 7.7 %.

The two label-only columns were added on 2026-12-11 by rebuilding from the same raw file (hash above): every other column of both parquet files is identical to the previous build.

Groups: Sugary snacks 237,455; Salty snacks 60,224; unknown 41,509; Cereals and potatoes 8,990; others < 2,200 each.

**Known data problems**
- Allergen tags are missing on most products. The app therefore also matches allergy words (with FR/DE/ES/IT/NL/PT translations) in names, category tags and ingredient text, and still says "check the label".
- Categorisation is noisy: `en:snacks` covers flour, tofu and tinned vegetables, and some of those also carry snack PNNS groups. Suggestions are limited to the Sugary/Salty snack groups plus dried fruit, minus a documented list of non-snack categories (`app/catalogue.py`).
- Names are in many languages, and some ingredient lists are incomplete (e.g. Nutella 3017620422003 lists only "sugar, palm oil"). A product page flags a list as possibly incomplete when it has fewer than 3 items, or when one of the user's allergy words appears in the name or categories but not in the ingredients. A product with no allergen tags shows "Not provided", never "none".
- **Language.** The export has no language column for names (its header has `product_name`, `abbreviated_product_name` and `generic_name`; no `lang`, `product_name_en` or `generic_name_en`). The app therefore treats a name as English when the product is sold in an English-speaking market, the name is plain ASCII, and it contains none of a short list of common French/Spanish/Italian/German/Dutch food words (`FOREIGN_NAME_WORDS` in `app/catalogue.py`, e.g. *de, au, chocolat, confiture, galletas, cioccolato, mit, schokolade, smaak*). This marks 111,882 of 354,052 barcodes English (was 113,720 with market + ASCII alone). It misses foreign names without a listed word and wrongly drops a few English names with loanwords ("Dulce de leche", "Pico de gallo"). Suggestions, alternatives and variations use English names whenever any English candidate exists; search covers everything.

## USDA SR Legacy → `whole_foods.parquet`

Used by the pantry feature. Nutrients 1008 (energy kcal), 1004, 1258, 1005, 2000, 1079, 1003 and 1093 (sodium; salt = sodium × 2.5 / 1000). Categories that are not snack ingredients are excluded: baby foods, restaurant/fast foods, meals, American Indian/Alaska Native foods, spices and herbs, fats and oils. Same plausibility rules as above. `fruits_veg_legumes` = 100 for the fruit, vegetable and legume categories, otherwise 0.

7,793 foods → **4,705** kept. Many raw foods have no sugars or saturated-fat value and are dropped, so a few common items (e.g. fresh eggs, plain milk) only match a processed variant.

## GoEmotions → mood labels (in `ml/train_mood.py`)

GoEmotions' 28 emotions are mapped to the app's moods. Examples whose labels map to more than one mood, or only to unmapped emotions, are dropped.

| App mood | GoEmotions labels |
|---|---|
| Happy | joy, amusement, love, gratitude, admiration, approval, pride, optimism, caring |
| Energetic | excitement, desire |
| Calm | relief |
| Stressed | nervousness, fear, anger, annoyance |
| Sad | sadness, grief, disappointment, remorse |
| Neutral | neutral |
| Tired | *no GoEmotions label; the model cannot predict it* |

| Split | Raw | Kept | Happy | Neutral | Stressed | Sad | Energetic | Calm |
|---|---|---|---|---|---|---|---|---|
| train | 43,410 | 35,103 | 14,670 | 13,268 | 3,742 | 2,337 | 991 | 95 |
| validation | 5,426 | 4,363 | 1,873 | 1,648 | 449 | 272 | 112 | 9 |
| test | 5,427 | 4,375 | 1,800 | 1,664 | 500 | 280 | 123 | 8 |

GoEmotions is Reddit comments, not journal entries. Calm has only 95 training examples.
