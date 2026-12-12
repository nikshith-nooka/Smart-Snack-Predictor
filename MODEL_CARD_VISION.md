# Model card: snack photo recogniser

Used by **Scan** when a photo has no readable barcode. It names the snack, and the app then looks up its nutrition, grades it and says Healthy or Unhealthy. Code: `backend/app/vision.py`. Measurements: `backend/ml/eval_vision.py`, results in `backend/models/vision_metrics.json`.

## Model

| | |
|---|---|
| Model | [`google/siglip-base-patch16-224`](https://huggingface.co/google/siglip-base-patch16-224), revision `7fd15f0689c79d79e38b1c2e2e2370a7bf2761ed` |
| Licence | Apache-2.0 |
| Size | 776 MB on disk (not committed; `python -m ml.download_vision` fetches it into `backend/models/siglip/`) |
| How it is used | Zero-shot, no training on our side. Each label is written as three short captions ("a photo of {}.", "a close-up photo of {}, a snack.", "a photo of {}, a type of food."). Their text embeddings are averaged and compared with the photo's embedding, and a softmax runs over all labels. |
| Runs on | CPU, locally. The first scan loads the model (about 8 s on an Apple-silicon laptop). After that, a photo takes about 0.3 s, measured end to end in the browser. |

**Why not OpenAI CLIP.** Its model card says deployed use is out of scope. SigLIP's card has no such limit, and its licence allows commercial use.

## Vocabulary

There are 208 labels: 191 snacks and 17 "not food" labels (a person, a face, a dog, a page of text, a receipt, a landscape, an empty plate, a barcode, ...).

The snack labels cover:
- fruit and vegetables;
- nuts and seeds;
- dairy, breads and crackers;
- chips, sweets and bakery;
- drinks;
- fast food and street food;
- 25 Indian snacks (samosa, pakora, dhokla, jalebi, ...);
- the Food-101 classes that are snacks.

Each snack label maps to a USDA food (FNDDS or SR Legacy), one of our typical-ingredient estimates, or a MyPlate recipe. That entry supplies the nutrition the grade is computed from.

A photo can only be named as one of these 191 snacks. Anything else gets the closest label, or "We're not sure what this is".

## "Not sure" threshold

When the top label's probability is **below 0.60**, the app does not name the snack. Instead it says *"We're not sure what this is"* and shows the top 3 guesses, each of which can be opened. A top label from the "not food" list gives *"We couldn't spot a snack in this photo"*.

The threshold is calibrated on a random half of the Food-101 photos below. It is the lowest value at which the named snack is right at least 95 % of the time. It is then checked on the other half:

| Threshold | Photos named (calibration half) | Right when named |
|---|---|---|
| 0.30 | 98.7 % | 90.8 % |
| 0.50 | 92.8 % | 93.8 % |
| **0.60 (used)** | **88.3 %** | **95.4 %** |
| 0.70 | 83.5 % | 96.7 % |
| 0.80 | 77.0 % | 98.0 % |

On the held-out half (6,873 photos), 89.0 % of photos are named and 95.2 % of those are right. When the app says it is not sure, the true snack is among the 3 guesses 84.0 % of the time.

## Evaluation

### Food-101 test split

The data is [`ethz/food101`](https://huggingface.co/datasets/ethz/food101), revision `83488de741c1bd1ce27aa6a2b33e19c7bdf92ca9`: the "validation" split, which is the official 25,250-image test set. It is **used only for evaluation**, never for training. The Food-101 class names that are snacks were added to the vocabulary on purpose. No prompt was tuned on these photos. The 95 % target was chosen over an earlier 90 % because the real photos below turned out harder than Food-101.

| Setting | Photos | Top-1 | Top-3 | Top-5 |
|---|---|---|---|---|
| Standard zero-shot over the 101 Food-101 class names | 25,250 | **91.5 %** | — | 99.0 % |
| The app as shipped: the 55 Food-101 classes that are in its vocabulary, ranked against all 208 app labels | 13,750 | **90.0 %** | 97.4 % | 98.7 % |

The weakest classes in the app setting are cup cakes (68 %), breakfast burrito (72 %), chocolate cake (72 %), apple pie (74 %), ice cream (77 %) and chocolate mousse (81 %). Most errors are near neighbours: cupcake vs chocolate cake, mousse vs pudding.

Food-101 contains mostly dishes. It does not test packaged snacks, fruit, nuts or Indian snacks; the real photos below cover part of that gap.

### Real photos

Photos were searched on Wikimedia Commons, 2 per snack across 27 snacks, keeping only **public-domain or CC0** files. They are kept outside the repository and not redistributed; `meta.json` lists each file's title, licence and URL.

After looking at every photo, 14 of the 54 were dropped because they do not show the snack. Examples: a street scene filed under "hummus", a galaxy filed under "chocolate bar" (Milky Way), botanical drawings, a nutrition label, and a 17th-century painting. The model labelled most of those "not food", which is correct.

| Set | Photos | Top-1 | Top-3 | Named at 0.60 | Right when named |
|---|---|---|---|---|---|
| Real photos | 40 | **87.5 %** | 95.0 % | 90.0 % | 88.9 % |

All 5 misses are close calls:
- yogurt was read as ice cream and as chocolate milk;
- two plain "cookies" photos were read as chocolate chip cookies, which they are;
- a plate of mandarins was read as mandarin orange.

40 photos is a small sample. Read this as a sanity check, not a benchmark.

## Limits

- **Closed vocabulary.** A snack outside the 191 labels is named as the nearest one (with low confidence, it says "not sure"). Gemini could name anything.
- **No portion size.** The grade uses per-100 g nutrition of a typical version of the food, not the item in the photo.
- **Look-alikes.** Yogurt vs ice cream, cupcake vs cake, and the many brands of the same chip all look alike. A barcode, when there is one, always wins over the photo.
- **Packaged products** are recognised by type (e.g. "potato chips"), not by brand. Scanning the barcode gives the exact product.
- The not-food labels catch common non-food photos, but not every one.
