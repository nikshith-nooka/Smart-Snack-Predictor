# Model card: Nutri-Score grade classifier

`backend/models/nutriscore.joblib` (3.2 MB), version `hist_gradient_boosting-2026-12-10`. Trained by `python -m ml.train_nutriscore`. Full numbers are in `backend/models/nutriscore_metrics.json`.

## What it does

It predicts the Nutri-Score grade (A–E) of a snack from its per-100 g nutrition label. The app uses it to grade catalogue products, user-typed labels and pantry mixes, and to rank suggestions. "Healthy" in the UI is a rule on top of it: predicted A or B is Healthy, C–E is Unhealthy.

It **approximates** a published nutrient-profiling algorithm from the nutrition panel. It is not the official Nutri-Score, and it gives no medical advice. Where Open Food Facts has an official grade, the UI shows it next to the prediction.

## Data

Open Food Facts snacks, as described in [DATASET.md](DATASET.md): 335,818 distinct products with an official grade. Near-duplicate barcodes were removed before splitting.

- **Features (9)**: energy kcal, fat, saturated fat, carbohydrates, sugars, fibre, protein, salt (all per 100 g), and fruit/veg/legumes %. Fibre is missing for 33 % of rows and fruit/veg/legumes for 55 %; the model handles missing values natively.
- **Label**: the official `nutriscore_grade`.
- **No leakage**: no Nutri-Score score or grade column is a feature. The training script and a test both assert this.
- **Split**: stratified 70 / 15 / 15 (seed 42): 235,072 train, 50,373 validation, 50,373 test.

## Selection (validation set only)

| Candidate | Accuracy | Macro-F1 | ROC-AUC (OvR macro) | Within one grade | Fit time |
|---|---|---|---|---|---|
| Logistic regression (balanced) | 0.818 | 0.703 | 0.958 | 0.986 | 1.5 s |
| Random forest (200 trees, balanced) | 0.944 | 0.879 | 0.994 | 0.992 | 5.2 s |
| **HistGradientBoosting (balanced)** | **0.954** | **0.892** | **0.995** | **0.992** | 8.8 s |

Selected: HistGradientBoosting (highest validation macro-F1). It was then refit on train + validation.

Validation per class (selected model, trained on train only):

| Grade | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| A | 0.832 | 0.901 | 0.865 | 1,397 |
| B | 0.727 | 0.854 | 0.786 | 1,187 |
| C | 0.859 | 0.899 | 0.879 | 4,834 |
| D | 0.955 | 0.934 | 0.945 | 15,134 |
| E | 0.989 | 0.981 | 0.985 | 27,821 |

## Test results (held-out 50,373 products, evaluated once for the chosen model)

| Metric | Value |
|---|---|
| Accuracy | **0.954** (always predicting E: 0.552) |
| Macro-F1 | **0.891** |
| ROC-AUC, one-vs-rest macro | 0.995 |
| Within one grade | 0.991 |
| Same, fruit/veg/legumes blanked | accuracy 0.947, macro-F1 0.876 |

| Grade | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| A | 0.821 | 0.908 | 0.863 | 1,398 |
| B | 0.723 | 0.865 | 0.788 | 1,187 |
| C | 0.854 | 0.891 | 0.872 | 4,834 |
| D | 0.956 | 0.934 | 0.945 | 15,133 |
| E | 0.990 | 0.982 | 0.986 | 27,821 |

Confusion matrix (rows = official, columns = predicted):

| | A | B | C | D | E |
|---|---|---|---|---|---|
| **A** | 1270 | 83 | 39 | 4 | 2 |
| **B** | 66 | 1027 | 79 | 15 | 0 |
| **C** | 157 | 181 | 4309 | 182 | 5 |
| **D** | 42 | 125 | 566 | 14137 | 263 |
| **E** | 11 | 4 | 51 | 446 | 27309 |

The "blanked" row is the realistic case for a user typing a label, who rarely knows the fruit/veg %. It uses the same model and test rows with that feature removed.

Note on the protocol: the training script was run three times on the identical training pool. The changes were a catalogue-only dedupe change and then saving extra validation metrics. No modelling choice was made from test results, and the saved model file was byte-identical each time.

## Explanations

Each prediction lists per-nutrient contributions: exact Shapley values of the expected grade (0 = A … 4 = E) against a "typical snack" (the training median). All 2^9 = 512 nutrient subsets are evaluated, so the contributions add up to the full difference between this product and the typical snack (`test_explanation_adds_up_to_gap_from_typical_snack`). Because the typical snack is already near E, the "why" of a product graded E can be small. The reason line leads with factors pointing the same way as the grade. The ▲/▼ direction comes from these contributions, but the words High/Medium/Low follow the UK FSA front-of-pack thresholds per 100 g (sugars ≤5 / >22.5 g, fat ≤3 / >17.5 g, saturates ≤1.5 / >5 g, salt ≤0.3 / >1.5 g), not the comparison with the typical snack; fibre and protein are only ever called "high", per the EU claims (fibre ≥6 g/100 g, protein ≥20 % of energy). Medium values are left out of the one-line reason.

## Limitations

- B is the weakest class (precision 0.72): B products are often predicted A or C.
- Trained on packaged snacks. Pantry mixes of whole foods (USDA) are scored by the same model, which is outside its training distribution. The UI says so.
- Open Food Facts grades come from contributor data and the Nutri-Score version in force when computed. Some labels are wrong, and the model learns them too.
- Inputs missing from a typed label (fibre, fruit/veg %) lower accuracy slightly (see the blanked row).
- Sugar-free sweets and gum can be graded A, because the Nutri-Score itself rewards them. The model reproduces that.
- Not monotonic by construction. One test checks that raising sugar does not improve the score for a reference label, but that is not a guarantee for every input.
