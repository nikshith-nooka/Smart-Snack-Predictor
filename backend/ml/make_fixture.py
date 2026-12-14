"""Write the small catalogue the tests use when the full data has not been built (CI, fresh clones).

  In:  data/processed/snacks.parquet, whole_foods.parquet, dishes.parquet (from ml.build_dataset and ml.build_recipes)
  Out: tests/fixtures/*.parquet: 600 snack products, every whole food, every USDA dish

The sample is fixed (seed 0) and keeps what the smoke tests need: English snack-group products,
products that list peanuts or milk, vegan-labelled ones, low-carb ones, and a few of each grade.

Usage: python -m ml.make_fixture          (from backend/)
"""
from pathlib import Path

import pandas as pd

BACKEND = Path(__file__).resolve().parents[1]
SRC = BACKEND / "data" / "processed"
OUT = BACKEND / "tests" / "fixtures"
ENGLISH = r"en:(?:united-states|united-kingdom|canada|australia)\b"


def main() -> None:
    df = pd.read_parquet(SRC / "snacks.parquet")
    pool = df[~df["duplicate"] & df["group"].isin(["Sugary snacks", "Salty snacks"]) & df["countries"].str.contains(ENGLISH)
              & df["name"].map(str.isascii) & (df["name"].str.len() >= 4) & (df["energy_kcal"] >= 40)]
    text = (pool["name"] + " " + pool["ingredients"]).str.lower()
    parts = [
        pool[text.str.contains("peanut")].sample(80, random_state=0),
        pool[text.str.contains("milk|cheese")].sample(80, random_state=0),
        pool[pool["vegan"]].sample(80, random_state=0),
        pool[pool["carbohydrates"] <= 10].sample(60, random_state=0),
        pool[pool["nutriscore_grade"].isin(["a", "b"])].sample(80, random_state=0),
        pool.sample(400, random_state=0),
    ]
    sample = pd.concat(parts).drop_duplicates(subset="code").head(600)
    OUT.mkdir(parents=True, exist_ok=True)
    sample.reset_index(drop=True).to_parquet(OUT / "snacks.parquet", index=False)
    for name in ("whole_foods", "dishes"):
        pd.read_parquet(SRC / f"{name}.parquet").to_parquet(OUT / f"{name}.parquet", index=False)
    print(f"{len(sample)} products -> {OUT}")


if __name__ == "__main__":
    main()
