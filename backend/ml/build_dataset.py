"""Build the processed datasets from backend/data/raw.

Outputs (backend/data/processed/):
  snacks.parquet      Open Food Facts snack products, cleaned, per 100 g
  whole_foods.parquet USDA SR Legacy foods, same nutrient columns

Usage: python -m ml.build_dataset            (from backend/)
"""
import csv
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

DATA = Path(__file__).resolve().parents[1] / "data"
RAW, PROCESSED = DATA / "raw", DATA / "processed"

# Canonical nutrient columns (per 100 g) used everywhere: dataset, model, API.
NUTRIENTS = ["energy_kcal", "fat", "saturated_fat", "carbohydrates", "sugars", "fiber", "proteins", "salt"]
REQUIRED = [n for n in NUTRIENTS if n != "fiber"]  # fiber is often missing; the model imputes it
# Optional Nutri-Score input (% fruit, vegetables, legumes). Sparse in Open Food Facts; NaN when absent.
FVL = "fruits_veg_legumes"
FEATURES = NUTRIENTS + [FVL]

OFF_NUTRIENT_COLS = {
    "energy-kcal_100g": "energy_kcal",
    "fat_100g": "fat",
    "saturated-fat_100g": "saturated_fat",
    "carbohydrates_100g": "carbohydrates",
    "sugars_100g": "sugars",
    "fiber_100g": "fiber",
    "proteins_100g": "proteins",
    "salt_100g": "salt",
}
OFF_TEXT_COLS = [
    "code", "product_name", "brands", "categories_tags", "pnns_groups_1", "pnns_groups_2",
    "labels_tags", "ingredients_analysis_tags", "allergens", "traces_tags", "ingredients_text",
    "nutriscore_grade", "image_small_url", "image_url", "countries_tags", "serving_quantity",
    "fruits-vegetables-legumes_100g",
]
SNACK_GROUPS = {"Sugary snacks", "Salty snacks"}
GRADES = list("abcde")


def is_snack(df: pd.DataFrame) -> pd.Series:
    return df["pnns_groups_1"].isin(SNACK_GROUPS) | df["categories_tags"].fillna("").str.contains(r"(?:^|,)en:snacks(?:,|$)")


def clean_nutrients(df: pd.DataFrame) -> pd.DataFrame:
    """Coerce nutrients to numbers and drop physically impossible rows."""
    df = df.copy()
    for col in NUTRIENTS:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df.dropna(subset=REQUIRED)
    grams = [c for c in NUTRIENTS if c != "energy_kcal"]
    ok = (
        df[grams].fillna(0).ge(0).all(axis=1)
        & df[grams].fillna(0).le(100).all(axis=1)
        & df["energy_kcal"].between(0, 900)
        & (df["saturated_fat"] <= df["fat"] + 0.5)
        & (df["sugars"] <= df["carbohydrates"] + 0.5)
        & (df[["fat", "carbohydrates", "proteins", "salt"]].sum(axis=1) + df["fiber"].fillna(0) <= 105)
        # energy must roughly match macros (4/9/4/2 kcal per g); catches kJ entered as kcal and typos
        & (abs(df["energy_kcal"] - (9 * df["fat"] + 4 * df["carbohydrates"] + 4 * df["proteins"] + 2 * df["fiber"].fillna(0)))
           <= 0.25 * df["energy_kcal"] + 40)
    )
    return df[ok]


def has_tag(series: pd.Series, *tags: str) -> pd.Series:
    pattern = "|".join(rf"(?:^|,){t}(?:,|$)" for t in tags)
    return series.fillna("").str.contains(pattern)


def numeric_between(df: pd.DataFrame, col: str, lo: float, hi: float) -> pd.Series:
    """Optional numeric column; values outside [lo, hi] (or a missing column) become NaN."""
    x = pd.to_numeric(df[col], errors="coerce") if col in df else pd.Series(np.nan, index=df.index)
    return x.where(x.between(lo, hi)).astype("float32")


def finalize_off(df: pd.DataFrame) -> pd.DataFrame:
    df = df.rename(columns=OFF_NUTRIENT_COLS)
    df = clean_nutrients(df)
    df["product_name"] = df["product_name"].fillna("").str.strip()
    df = df[df["product_name"].str.len() >= 2]
    df["nutriscore_grade"] = df["nutriscore_grade"].where(df["nutriscore_grade"].isin(GRADES))
    df["code"] = df["code"].astype(str).str.strip()
    df = df.drop_duplicates(subset="code")
    # Same product entered under several barcodes would leak between train and test. Every barcode
    # stays in the catalogue (so scans find it); repeats are flagged and left out of training.
    key = df["product_name"].str.lower() + "|" + df["brands"].fillna("").str.lower() + "|" + df[NUTRIENTS].round(1).fillna(-1).astype(str).agg("|".join, axis=1)
    duplicate = key.duplicated()

    analysis = df["ingredients_analysis_tags"]
    labels = df["labels_tags"]
    out = pd.DataFrame({
        "code": df["code"],
        "name": df["product_name"].str.slice(0, 120),
        "brand": df["brands"].fillna("").str.split(",").str[0].str.strip().str.slice(0, 60),
        "group": df["pnns_groups_1"].fillna(""),
        "subgroup": df["pnns_groups_2"].fillna(""),
        "categories": df["categories_tags"].fillna(""),
        "vegan": has_tag(labels, "en:vegan") | has_tag(analysis, "en:vegan"),
        "vegetarian": has_tag(labels, "en:vegetarian", "en:vegan") | has_tag(analysis, "en:vegetarian", "en:vegan"),
        "gluten_free": has_tag(labels, "en:no-gluten", "en:gluten-free"),
        # Printed on the pack (labels only), for the diet ticks; vegan/vegetarian above also use OFF's ingredient analysis.
        "vegan_label": has_tag(labels, "en:vegan"),
        "vegetarian_label": has_tag(labels, "en:vegetarian", "en:vegan"),
        "allergens": df["allergens"].fillna(""),
        "traces": df["traces_tags"].fillna(""),
        "ingredients": df["ingredients_text"].fillna("").str.slice(0, 1500),
        "image_url": df["image_small_url"].fillna(df["image_url"]).fillna(""),
        "countries": df["countries_tags"].fillna(""),
        "nutriscore_grade": df["nutriscore_grade"],
        "duplicate": duplicate,
        **{n: df[n].astype("float32") for n in NUTRIENTS},
        FVL: numeric_between(df, "fruits-vegetables-legumes_100g", 0, 100),
        "serving_g": numeric_between(df, "serving_quantity", 1, 1000),
    })
    return out.reset_index(drop=True)


def build_snacks() -> pd.DataFrame:
    src = RAW / "openfoodfacts.csv.gz"
    usecols = OFF_TEXT_COLS + list(OFF_NUTRIENT_COLS)
    parts, seen = [], 0
    reader = pd.read_csv(
        src, sep="\t", usecols=usecols, dtype=str, chunksize=200_000,
        quoting=csv.QUOTE_NONE, on_bad_lines="skip", encoding="utf-8", encoding_errors="replace",
    )
    for chunk in reader:
        seen += len(chunk)
        parts.append(chunk[is_snack(chunk)])
        print(f"  scanned {seen:,} rows, kept {sum(map(len, parts)):,} snack rows", flush=True)
    raw = pd.concat(parts, ignore_index=True)
    out = finalize_off(raw)
    labelled = out["nutriscore_grade"].notna()
    print(f"snacks: {len(raw):,} raw snack rows -> {len(out):,} clean barcodes, {(~out['duplicate']).sum():,} distinct products; "
          f"{(labelled & ~out['duplicate']).sum():,} distinct products with an official grade (training pool)")
    return out


USDA_NUTRIENT_IDS = {1008: "energy_kcal", 1004: "fat", 1258: "saturated_fat", 1005: "carbohydrates",
                     2000: "sugars", 1079: "fiber", 1003: "proteins", 1093: "sodium_mg"}
USDA_FVL_CATEGORIES = {"Fruits and Fruit Juices", "Vegetables and Vegetable Products", "Legumes and Legume Products"}
# Categories that are not plausible pantry snack ingredients.
USDA_EXCLUDED_CATEGORIES = {"Baby Foods", "Restaurant Foods", "Fast Foods", "Meals, Entrees, and Side Dishes",
                            "American Indian/Alaska Native Foods", "Spices and Herbs", "Fats and Oils"}


def build_whole_foods() -> pd.DataFrame:
    with zipfile.ZipFile(RAW / "usda_sr_legacy.zip") as z:
        def read(name: str) -> pd.DataFrame:
            path = next(p for p in z.namelist() if p.endswith("/" + name) or p == name)
            return pd.read_csv(z.open(path), low_memory=False)
        food, fn, cats = read("food.csv"), read("food_nutrient.csv"), read("food_category.csv")
    fn = fn[fn["nutrient_id"].isin(USDA_NUTRIENT_IDS)]
    wide = fn.pivot_table(index="fdc_id", columns="nutrient_id", values="amount", aggfunc="first").rename(columns=USDA_NUTRIENT_IDS)
    wide["salt"] = wide.pop("sodium_mg") * 2.5 / 1000  # EU convention: salt = sodium x 2.5
    food = food.merge(cats[["id", "description"]].rename(columns={"id": "food_category_id", "description": "category"}), on="food_category_id")
    df = food[["fdc_id", "description", "category"]].merge(wide.reset_index(), on="fdc_id")
    df = df[~df["category"].isin(USDA_EXCLUDED_CATEGORIES)]
    df = clean_nutrients(df)
    df[NUTRIENTS] = df[NUTRIENTS].astype("float32")
    # Whole fruit, vegetables and pulses count fully towards the Nutri-Score fruit/veg/legumes component.
    df[FVL] = np.where(df["category"].isin(USDA_FVL_CATEGORIES), 100.0, 0.0).astype("float32")
    print(f"whole foods: {len(df):,}")
    return df.rename(columns={"description": "name"}).reset_index(drop=True)


def main() -> None:
    PROCESSED.mkdir(parents=True, exist_ok=True)
    build_whole_foods().to_parquet(PROCESSED / "whole_foods.parquet", index=False)
    snacks = build_snacks()
    snacks.to_parquet(PROCESSED / "snacks.parquet", index=False)
    print(snacks["nutriscore_grade"].value_counts(dropna=False).sort_index().to_string())
    print(snacks[NUTRIENTS].describe().round(1).to_string())


if __name__ == "__main__":
    np.seterr(all="ignore")
    main()
