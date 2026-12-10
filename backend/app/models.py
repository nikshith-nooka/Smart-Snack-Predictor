"""Load the trained models once and expose prediction + explanation."""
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


def reason_text(pred: dict) -> str:
    """One line for a snack card, built only from the model's own explanation."""
    parts = []
    for e in pred["explanation"]:
        if e["direction"] == "neutral" or e["value"] is None or len(parts) == 2:
            continue
        level = "high" if e["value"] > e["typical"] else "low"
        parts.append(f"{level} {e['label'].lower()} ({e['value']:g} {e['unit']} vs typical {e['typical']:g})")
    top = max(pred["probabilities"].values())
    text = f"Model predicts Nutri-Score {pred['grade']} ({top:.0%})"
    return text + (": " + ", ".join(parts) if parts else "")


class NutriScoreModel:
    def __init__(self, path: Path = MODELS_DIR / "nutriscore.joblib"):
        art = joblib.load(path)
        self.model, self.features, self.version = art["model"], art["features"], art["version"]
        self.reference = art["reference"]
        # classes_ are 'a'..'e'; ranks 0 (best) .. 4 (worst)
        self.ranks = np.array(["abcde".index(c) for c in art["classes"]], dtype=float)
        self.classes = [c.upper() for c in art["classes"]]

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
        """One-at-a-time attribution: replace each nutrient by the typical snack's value and
        measure how the expected grade moves. Positive impact = pushes the grade towards E."""
        probes = pd.concat([X] * len(self.features), ignore_index=True)
        for i, f in enumerate(self.features):
            probes.loc[i, f] = self.reference[f]
        shifted = self.proba(probes) @ self.ranks
        out = []
        for i, f in enumerate(self.features):
            value = X.iloc[0][f]
            impact = expected - float(shifted[i])
            name, unit = NUTRIENT_LABELS[f]
            out.append({
                "feature": f, "label": name, "unit": unit,
                "value": None if pd.isna(value) else round(float(value), 2),
                "typical": round(float(self.reference[f]), 2),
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
