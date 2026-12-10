# Model card: journal mood classifier

`backend/models/mood.joblib` (3.0 MB). Trained by `python -m ml.train_mood`. Numbers are in `backend/models/mood_metrics.json`.

## What it does

It classifies a short free-text journal entry into one of the app's moods: Happy, Energetic, Calm, Stressed, Sad or Neutral. The detected mood then feeds a documented rule (Stressed/Sad → prefer lower sugar) in the snack recommender. The UI shows the class probabilities next to the result.

**It cannot predict Tired**: GoEmotions has no tiredness label. Tired can still be chosen by hand on the generator and log pages.

## Model

TF-IDF (word 1–2-grams, `min_df=2`, sublinear tf) → logistic regression (`class_weight="balanced"`). C was chosen on the validation split from {0.5, 1, 2, 4, 8}. Validation macro-F1: 0.486, 0.481, **0.493**, 0.487, 0.487, so C = 2. The model was refit on train + validation and evaluated once on test.

## Data

GoEmotions (Reddit comments, Apache-2.0), mapped to moods as in [DATASET.md](DATASET.md). 35,103 / 4,363 / 4,375 examples (train / validation / test) after mapping.

## Test results (4,375 examples)

Accuracy **0.693**, macro-F1 **0.519**.

| Mood | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| Happy | 0.844 | 0.703 | 0.767 | 1,800 |
| Neutral | 0.685 | 0.743 | 0.713 | 1,664 |
| Stressed | 0.543 | 0.604 | 0.572 | 500 |
| Sad | 0.514 | 0.589 | 0.549 | 280 |
| Energetic | 0.339 | 0.504 | 0.405 | 123 |
| Calm | 0.091 | 0.125 | **0.105** | 8 |

## Limitations

- **Calm is practically unusable** (F1 0.11; 95 training and 8 test examples).
- Energetic is weak (F1 0.41).
- Reddit comments are not diary entries. In a manual check, "Work was overwhelming today and I am anxious about the deadline tomorrow." came out Neutral (41 %), with Stressed second (19 %).
- English only. Bag-of-words: no negation handling beyond bigrams ("not happy").
- Text is processed locally and never leaves the machine.
