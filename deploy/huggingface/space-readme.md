---
title: Smart Snack API
emoji: 🥕
colorFrom: green
colorTo: yellow
sdk: gradio
sdk_version: 6.33.1
python_version: 3.12.12
app_file: space.py
pinned: false
license: odbl
short_description: The service behind smartsnack.nikshith.cv
preload_from_hub:
  - google/siglip-base-patch16-224 config.json,preprocessor_config.json,model.safetensors,spiece.model,tokenizer_config.json,special_tokens_map.json 7fd15f0689c79d79e38b1c2e2e2370a7bf2761ed
---

The service behind [Smart Snack](https://smartsnack.nikshith.cv). Code: https://github.com/nikshith-nooka/Smart-Snack-Predictor.

- `snacks.parquet` is made from Open Food Facts, © Open Food Facts contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- USDA FoodData Central and MyPlate Kitchen: public domain.
- Photo recogniser: google/siglip-base-patch16-224, Apache-2.0.
