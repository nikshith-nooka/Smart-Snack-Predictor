import pandas as pd

from ml.build_dataset import NUTRIENTS, OFF_NUTRIENT_COLS, clean_nutrients, finalize_off, is_snack


def row(**over):
    base = {"energy_kcal": 500, "fat": 25, "saturated_fat": 10, "carbohydrates": 60, "sugars": 30,
            "fiber": 3, "proteins": 6, "salt": 0.5}
    return {**base, **over}


def test_clean_drops_impossible_values():
    df = pd.DataFrame([
        row(),                                   # valid
        row(fat=120),                            # > 100 g
        row(saturated_fat=40),                   # saturated > total fat
        row(sugars=70),                          # sugars > carbs
        row(energy_kcal=2100),                   # kJ entered as kcal
        row(energy_kcal=50),                     # energy far below macros
        row(proteins=None),                      # required nutrient missing
        row(fiber=None),                         # fiber optional -> kept
    ])
    out = clean_nutrients(df)
    assert list(out.index) == [0, 7]


def test_is_snack_matches_group_or_exact_category_tag():
    df = pd.DataFrame({
        "pnns_groups_1": ["Sugary snacks", "Beverages", "Beverages", None],
        "categories_tags": ["", "en:snacks,en:sweet", "en:snacks-free-foo", None],
    })
    assert is_snack(df).tolist() == [True, True, False, False]


def off_row(code, name, grade="c", **nut):
    r = {"code": code, "product_name": name, "brands": "Acme", "categories_tags": "en:snacks",
         "pnns_groups_1": "Salty snacks", "pnns_groups_2": "Nuts", "labels_tags": "en:vegan",
         "ingredients_analysis_tags": "", "allergens": "en:nuts", "traces_tags": "", "ingredients_text": "peanuts",
         "nutriscore_grade": grade, "image_small_url": "", "image_url": "", "countries_tags": ""}
    for off_col, canon in OFF_NUTRIENT_COLS.items():
        r[off_col] = str(row(**nut)[canon])
    return r


def test_finalize_dedupes_and_flags():
    df = pd.DataFrame([
        off_row("1", "Peanuts"),
        off_row("1", "Peanuts again"),     # duplicate barcode
        off_row("2", "Peanuts"),           # same product, different barcode
        off_row("3", "Crisps", grade="not-applicable", fat=30, fiber=None),
    ])
    out = finalize_off(df)
    assert out["code"].tolist() == ["1", "2", "3"]
    assert out["duplicate"].tolist() == [False, True, False]  # kept for lookup, excluded from training
    assert out["vegan"].all() and out["vegetarian"].all()
    assert pd.isna(out.loc[2, "nutriscore_grade"])  # non a-e grades become missing, not a label
    assert set(NUTRIENTS) <= set(out.columns)
