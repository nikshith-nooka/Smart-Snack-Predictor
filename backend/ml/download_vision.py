"""Download the photo recogniser's weights (and, with --eval, the Food-101 test images).

  Model:  google/siglip-base-patch16-224 (Apache-2.0), ~0.8 GB -> backend/models/siglip/
  Eval:   Food-101 test split as Hugging Face parquet (ethz/food101 "validation"), ~1.3 GB
          -> backend/data/raw/food101/   (used only to measure accuracy, never for training)

Usage: python -m ml.download_vision [--eval]          (from backend/)
"""
import argparse
from pathlib import Path

from huggingface_hub import hf_hub_download, snapshot_download

BACKEND = Path(__file__).resolve().parents[1]
MODEL = "google/siglip-base-patch16-224"
MODEL_REV = "7fd15f0689c79d79e38b1c2e2e2370a7bf2761ed"
MODEL_FILES = ["config.json", "preprocessor_config.json", "model.safetensors", "spiece.model", "tokenizer_config.json",
               "special_tokens_map.json"]
FOOD101 = "ethz/food101"
FOOD101_REV = "83488de741c1bd1ce27aa6a2b33e19c7bdf92ca9"


def main(eval_data: bool) -> None:
    snapshot_download(MODEL, revision=MODEL_REV, local_dir=BACKEND / "models" / "siglip",
                      allow_patterns=MODEL_FILES)
    print("model ready in backend/models/siglip")
    if eval_data:
        for i in range(3):
            hf_hub_download(FOOD101, f"data/validation-0000{i}-of-00003.parquet", repo_type="dataset",
                            revision=FOOD101_REV, local_dir=BACKEND / "data" / "raw" / "food101")
        print("Food-101 test split ready in backend/data/raw/food101")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--eval", action="store_true", help="also download the Food-101 test split")
    main(ap.parse_args().eval)
