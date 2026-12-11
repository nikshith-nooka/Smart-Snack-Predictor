"""Load the trained models once and expose prediction + explanation."""
import itertools
import math
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

MODELS_DIR = Path(__file__).resolve().parents[1] / "models"
GRADE_LABELS = ["A", "B", "C", "D", "E"]
NUTRIENT_LABELS = {
    "energy_kcal": ("Energy", "kcal"), "fat": ("Fat", "g"), "saturated_fat": ("Saturated fat", "g"),
    "carbohydrates": ("Carbohydrates", "g"), "sugars": ("Sugars", "g"), "fiber": ("Fibre", "g"),
    "proteins": ("Protein", "g"), "salt": ("Salt", "g"), "fruits_veg_legumes": ("Fruit, veg & legumes", "%"),
}


# Plain words for the card line ("low in sugar"), keyed by feature.
PLAIN = {"energy_kcal": "calories", "fat": "fat", "saturated_fat": "saturated fat", "carbohydrates": "carbs",
         "sugars": "sugar", "fiber": "fibre", "proteins": "protein", "salt": "salt", "fruits_veg_legumes": "fruit & veg"}


def reason_text(pred: dict) -> str:
    """One line for a snack card, e.g. "Low in sugar, high in fibre", from the model's own explanation."""
    parts = []
    # Lead with the factors pointing the same way as the grade (towards E for D/E, towards A for A/B).
    lead = "worse" if pred["grade"] in "DE" else "better" if pred["grade"] in "AB" else None
    for e in sorted(pred["explanation"], key=lambda e: (e["direction"] != lead, -abs(e["impact"]))):
        if e["direction"] == "neutral" or e["value"] is None or len(parts) == 2:
            continue
        level = "high" if e["value"] > e["typical"] else "low"
        parts.append(f"{level} in {PLAIN[e['feature']]}")
    return ", ".join(parts).capitalize() if parts else "A fairly typical snack"


class NutriScoreModel:
    def __init__(self, path: Path = MODELS_DIR / "nutriscore.joblib"):
        art = joblib.load(path)
        self.model, self.features, self.version = art["model"], art["features"], art["version"]
        self.reference = art["reference"]
        # classes_ are 'a'..'e'; ranks 0 (best) .. 4 (worst)
        self.ranks = np.array(["abcde".index(c) for c in art["classes"]], dtype=float)
        self.classes = [c.upper() for c in art["classes"]]
        # Shapley set-up: row i of masks = which features take the product's value (bit order = feature order).
        n = len(self.features)
        self.ref = np.array([self.reference[f] for f in self.features], dtype=float)
        self.masks = np.array(list(itertools.product([False, True], repeat=n)))
        size = self.masks.sum(axis=1)
        fact = [math.factorial(k) for k in range(n + 1)]
        self.weights = np.array([fact[k] * fact[n - k - 1] / fact[n] if k < n else 0.0 for k in size])

    def frame(self, rows: list[dict] | pd.DataFrame) -> pd.DataFrame:
        df = pd.DataFrame(rows) if not isinstance(rows, pd.DataFrame) else rows
        return df.reindex(columns=self.features).astype(float)

    def proba(self, X: pd.DataFrame) -> np.ndarray:
        return self.model.predict_proba(X)

    def summarize(self, proba: np.ndarray) -> dict[str, np.ndarray]:
        """Predicted grade, expected rank (0=A..4=E) and a 0-100 health score derived from it."""
        expected = proba @ self.ranks
        return {
            "grade": np.array(self.classes)[proba.argmax(axis=1)],
            "expected_rank": expected,
            "score": np.round(100 * (1 - expected / 4)).astype(int),
        }

    def predict(self, nutrients: dict) -> dict:
        X = self.frame([nutrients])
        p = self.proba(X)
        s = self.summarize(p)
        return {
            "grade": str(s["grade"][0]),
            "score": int(s["score"][0]),
            "probabilities": {c: round(float(v), 4) for c, v in zip(self.classes, p[0])},
            "explanation": self.explain(X, float(s["expected_rank"][0])),
            "model_version": self.version,
        }

    def explain(self, X: pd.DataFrame, expected: float) -> list[dict]:
        """Exact Shapley values of the expected grade (0=A..4=E) against the typical snack.

        Every subset of nutrients is set to the product's values and the rest to the typical
        snack's (2^9 = 512 rows), so contributions add up to the full gap between this product
        and a typical one, even when the prediction is saturated at A or E.
        Positive impact = pushes the grade towards E."""
        x = X.iloc[0].to_numpy(dtype=float)
        rows = np.where(self.masks, x, self.ref)
        v = self.proba(pd.DataFrame(rows, columns=self.features)) @ self.ranks
        out = []
        for j, f in enumerate(self.features):
            off = np.flatnonzero(~self.masks[:, j])
            on = off | (1 << (len(self.features) - 1 - j))
            impact = float((self.weights[off] * (v[on] - v[off])).sum())
            name, unit = NUTRIENT_LABELS[f]
            out.append({
                "feature": f, "label": name, "unit": unit,
                "value": None if np.isnan(x[j]) else round(float(x[j]), 2),
                "typical": round(float(self.ref[j]), 1),
                "impact": round(impact, 3),
                "direction": "worse" if impact > 0.05 else "better" if impact < -0.05 else "neutral",
            })
        return sorted(out, key=lambda r: -abs(r["impact"]))


class MoodModel:
    def __init__(self, path: Path = MODELS_DIR / "mood.joblib"):
        self.model = joblib.load(path)
        self.labels = list(self.model.classes_)

    def predict(self, text: str) -> dict:
        p = self.model.predict_proba([text])[0]
        classes = list(self.model.classes_)
        return {"mood": classes[int(p.argmax())], "probabilities": {c: round(float(v), 4) for c, v in zip(classes, p)}}
