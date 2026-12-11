# Model card: journal mood classifier

`backend/models/mood.joblib` (3.0 MB). Trained by `python -m ml.train_mood`. Numbers are in `backend/models/mood_metrics.json`.

## What it does

It classifies a short free-text journal entry into one of the app's moods: Happy, Energetic, Calm, Stressed, Sad or Neutral. The detected mood then feeds a documented rule (Stressed/Sad/Tired → prefer lower sugar) in the snack recommender.

**The model alone cannot predict Tired**: GoEmotions has no tiredness label. A keyword layer (below) covers it.

## Keyword layer (before the model)

`app/models.py` (`MOOD_WORDS`, `mood_keywords`, `apply_mood_rules`). Words are matched as word starts, case-insensitive:

- **Stressed**: stress…, anxious, anxiety, overwhelm…, deadline, panic, worried, worrying, nervous, freaking out, under pressure, tense
- **Tired**: tired, exhausted, sleepy, drained, fatigue…, worn out, no energy, knackered, shattered, barely slept, running on empty, can't keep my eyes open
- **Calm**: calm…, relaxed, relaxing, peaceful, chilled, chilling, at ease, serene, unwind

A word does not count when one of *not, never, no, isn't, wasn't, aren't, don't, didn't, doesn't, nothing, hardly, no longer* comes up to three words before it ("not tired", "I'm not stressed anymore").

Priority when several apply: **Stressed > Tired > Sad > others**. A Stressed or Tired word overrides the model. A Calm word overrides the model unless the model says Stressed or Sad. Otherwise the model's answer stands. The API reports `"source": "keywords"` or `"model"`; the probabilities are always the model's own.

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

## Model alone vs model + keywords

`python -m ml.eval_mood` (from `backend/`). Macro-F1 is over the moods present in each set.

**GoEmotions test split (4,375).** The keywords change 30 predictions (7 to Tired, which this set never contains) and cost a little:

| Mood | Support | F1 model | F1 model + keywords |
|---|---|---|---|
| Happy | 1,800 | 0.767 | 0.766 |
| Energetic | 123 | 0.405 | 0.405 |
| Calm | 8 | 0.105 | 0.080 |
| Stressed | 500 | 0.572 | 0.565 |
| Sad | 280 | 0.549 | 0.548 |
| Neutral | 1,664 | 0.713 | 0.710 |
| **Macro-F1** | | **0.519** | **0.512** |
| Accuracy | | 0.693 | 0.689 |

**Everyday sentences (40, `backend/tests/mood_everyday.jsonl`).** Written by hand and committed before the keywords were evaluated, but by the same person who chose the keywords, so treat this as a sanity check, not a benchmark:

| Mood | Support | F1 model | F1 model + keywords |
|---|---|---|---|
| Happy | 6 | 0.909 | 0.909 |
| Energetic | 5 | 0.500 | 0.571 |
| Calm | 7 | 0.250 | 0.727 |
| Stressed | 6 | 0.600 | 0.727 |
| Sad | 5 | 0.800 | 0.800 |
| Tired | 6 | 0.000 | 1.000 |
| Neutral | 5 | 0.370 | 0.556 |
| **Macro-F1** | | **0.490** | **0.756** |
| Accuracy | | 0.500 | 0.750 |

Still wrong with keywords (10 of 40): stress without a stress word ("My boss keeps piling on tasks…", "Exam in two hours and my mind is racing"), all three Energetic sentences without "excited" ("I'm buzzing", "full of energy", "let's go"), "Got the job! I can't stop smiling" (Neutral), "Quiet evening with a book" (Neutral), "I feel at ease today" (model says Sad, which outranks the Calm word), "I'm heartbroken" (Stressed), and "I'm not stressed anymore" (Neutral; negation removes Stressed but nothing adds Calm).

## Limitations

- **Calm is still weak.** The model has 8 Calm test examples (F1 0.11); the keywords do not help there (0.08). On everyday sentences they help (0.25 → 0.73), measured on 7 sentences.
- **Tired comes only from keywords**; a tired sentence without one of the words above is not detected.
- Energetic is weak (F1 0.41 on GoEmotions; 3 of 5 everyday sentences missed).
- Reddit comments are not diary entries; many everyday sentences come out Neutral.
- English only. Negation handling is a short word list, not grammar.
- Text is processed locally and never leaves the machine.
