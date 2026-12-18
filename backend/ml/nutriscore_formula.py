"""The official Nutri-Score (2023 update, general foods) computed from the same nine inputs the model sees.

Used as a baseline in ml.train_nutriscore: if a trained model can't beat the published formula, it should say so.
Simplification (deliberate, documented in the README): only the general-food table. Open Food Facts also applies
separate tables for fats/oils/nuts, cheese, red meat and beverages, which need the product's category; the model does
not get the category either, so both are compared on equal inputs.

Points per the 2022 scientific committee update (in force since 2024):
  negative: energy (kJ) 0-10, sugars 0-15, saturated fat 0-10, salt 0-20
  positive: protein 0-7, fibre 0-5, fruit/veg/legumes 0-5
  score = N - P, except when N >= 11: protein is not counted.
  grade: A <= 0, B 1-2, C 3-10, D 11-18, E >= 19
"""
import numpy as np
import pandas as pd

KCAL_TO_KJ = 4.184
ENERGY_KJ = [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350]
SUGARS = [3.4, 6.8, 10, 14, 17, 20, 24, 27, 31, 34, 37, 41, 44, 48, 51]
SAT_FAT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
SALT = [0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8, 3.0, 3.2, 3.4, 3.6, 3.8, 4.0]
PROTEIN = [2.4, 4.8, 7.2, 9.6, 12, 14, 17]
FIBRE = [3.0, 4.1, 5.2, 6.3, 7.4]
GRADE_CUTS = [0, 2, 10, 18]  # score <= 0 A, <= 2 B, <= 10 C, <= 18 D, else E


def points(values: pd.Series, thresholds: list[float]) -> np.ndarray:
    """Number of thresholds strictly exceeded; a missing value scores 0."""
    v = values.to_numpy(dtype=float)
    return np.where(np.isnan(v), 0, np.searchsorted(thresholds, v, side="left")).astype(int)


def fvl_points(pct: pd.Series) -> np.ndarray:
    v = pct.to_numpy(dtype=float)
    return np.select([v > 80, v > 60, v > 40], [5, 2, 1], default=0)


def score(df: pd.DataFrame) -> np.ndarray:
    negative = (points(df["energy_kcal"] * KCAL_TO_KJ, ENERGY_KJ) + points(df["sugars"], SUGARS)
                + points(df["saturated_fat"], SAT_FAT) + points(df["salt"], SALT))
    fibre, fvl = points(df["fiber"], FIBRE), fvl_points(df["fruits_veg_legumes"])
    protein = np.where(negative >= 11, 0, points(df["proteins"], PROTEIN))
    return negative - (protein + fibre + fvl)


def grade(df: pd.DataFrame) -> np.ndarray:
    """Lower-case grade 'a'..'e' per row, like Open Food Facts' nutriscore_grade."""
    return np.array(list("abcde"))[np.searchsorted(GRADE_CUTS, score(df), side="left")]


if __name__ == "__main__":
    # A chocolate bar: 520 kcal (2176 kJ, 6), sugars 40 (11), saturated fat 12 (10), salt 0.3 (1) -> N 28, so protein
    # is not counted; fibre 2 (0) -> score 28 -> E. Plain water-like row: all zero -> A.
    rows = pd.DataFrame([
        dict(energy_kcal=520, sugars=40, saturated_fat=12, salt=0.3, proteins=6, fiber=2, fruits_veg_legumes=np.nan),
        dict(energy_kcal=0, sugars=0, saturated_fat=0, salt=0, proteins=0, fiber=0, fruits_veg_legumes=0),
        # Edge: values exactly on a threshold score the lower band (sugars 3.4 -> 0 points).
        dict(energy_kcal=80, sugars=3.4, saturated_fat=1, salt=0.2, proteins=2.4, fiber=3.0, fruits_veg_legumes=40),
    ])
    assert score(rows).tolist() == [28, 0, 0], score(rows)
    assert grade(rows).tolist() == ["e", "a", "a"]
    print("nutriscore_formula self-check passed")
