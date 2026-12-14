"""Load the trained models once and expose prediction + explanation."""
import itertools
import math
import re
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from threadpoolctl import ThreadpoolController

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


# UK FSA front-of-pack thresholds per 100 g (food): (low if <=, high if >).
FSA = {"sugars": (5, 22.5), "fat": (3, 17.5), "saturated_fat": (1.5, 5), "salt": (0.3, 1.5)}


def nutrient_level(feature: str, value: float | None, kcal: float | None) -> str | None:
    """'high' / 'medium' / 'low' per the FSA thresholds; fibre and protein only 'high', per the EU
    "high fibre" (>= 6 g/100 g) and "high protein" (>= 20 % of energy) claims; None otherwise."""
    if value is None:
        return None
    if feature in FSA:
        low, high = FSA[feature]
        return "low" if value <= low else "high" if value > high else "medium"
    if feature == "fiber":
        return "high" if value >= 6 else None
    if feature == "proteins" and kcal:
        return "high" if 4 * value >= 0.2 * kcal else None
    return None


def reason_text(pred: dict) -> str:
    """One line for a snack card, e.g. "Low in sugar, high in fibre", from the model's own explanation.
    High/low follow the FSA thresholds (nutrient_level); medium values are not mentioned."""
    parts = []
    # Lead with the factors pointing the same way as the grade (towards E for D/E, towards A for A/B).
    lead = "worse" if pred["grade"] in "DE" else "better" if pred["grade"] in "AB" else None
    for e in sorted(pred["explanation"], key=lambda e: (e["direction"] != lead, -abs(e["impact"]))):
        if e["direction"] == "neutral" or e.get("level") not in {"high", "low"} or len(parts) == 2:
            continue
        parts.append(f"{e['level']} in {PLAIN[e['feature']]}")
    return ", ".join(parts).capitalize() if parts else "Nothing stands out as high or low"


class NutriScoreModel:
    def __init__(self, path: Path = MODELS_DIR / "nutriscore.joblib"):
        art = joblib.load(path)
        self.model, self.features, self.version = art["model"], art["features"], art["version"]
        self.reference = art["reference"]
        # Made after loading, so it sees scikit-learn's OpenMP. Spinning up OpenMP threads costs ~40 ms a call,
        # far more than predicting a few hundred rows on one thread.
        self.openmp = ThreadpoolController()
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
        if len(X) > 5000:  # the whole catalogue at startup: use every core
            return self.model.predict_proba(X)
        with self.openmp.limit(limits=1, user_api="openmp"):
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
        kcal = x[self.features.index("energy_kcal")] if "energy_kcal" in self.features else None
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
                "level": nutrient_level(f, None if np.isnan(x[j]) else float(x[j]), kcal),
                "typical": round(float(self.ref[j]), 1),
                "impact": round(impact, 3),
                "direction": "worse" if impact > 0.05 else "better" if impact < -0.05 else "neutral",
            })
        return sorted(out, key=lambda r: -abs(r["impact"]))


# Clear mood words, checked before the model (see MODEL_CARD_MOOD.md). The model has no Tired class
# and almost no Calm data, so these words decide when present. Matched as word starts.
MOOD_WORDS = {
    "Stressed": ["stress", "anxious", "anxiety", "overwhelm", "deadline", "panic", "worried", "worrying", "nervous",
                 "freaking out", "under pressure", "tense"],
    "Tired": ["tired", "exhausted", "sleepy", "drained", "fatigue", "worn out", "no energy", "knackered", "shattered",
              "barely slept", "running on empty", "can't keep my eyes open"],
    "Calm": ["calm", "relaxed", "relaxing", "peaceful", "chilled", "chilling", "at ease", "serene", "unwind"],
}
NEGATION = re.compile(r"\b(?:not|never|no|isn't|wasn't|aren't|don't|didn't|doesn't|nothing|hardly|no longer)\W+(?:\w+\W+){0,2}$")


def mood_keywords(text: str) -> set[str]:
    """Moods whose words appear in the text and are not negated ("not tired" does not count)."""
    t = text.lower().replace("’", "'")
    hits = set()
    for mood, words in MOOD_WORDS.items():
        for w in words:
            for m in re.finditer(r"\b" + re.escape(w), t):
                if not NEGATION.search(t[:m.start()]):
                    hits.add(mood)
    return hits


def apply_mood_rules(model_mood: str, hits: set[str]) -> str:
    """Priority Stressed > Tired > Sad > others. Stressed/Tired words override the model; a Calm word
    overrides it unless the model says Stressed or Sad."""
    for mood in ("Stressed", "Tired"):
        if mood in hits:
            return mood
    if "Calm" in hits and model_mood not in {"Stressed", "Sad"}:
        return "Calm"
    return model_mood


class MoodModel:
    def __init__(self, path: Path = MODELS_DIR / "mood.joblib"):
        self.model = joblib.load(path)
        self.labels = list(self.model.classes_) + ["Tired"]

    def predict(self, text: str) -> dict:
        p = self.model.predict_proba([text])[0]
        classes = list(self.model.classes_)
        model_mood = classes[int(p.argmax())]
        mood = apply_mood_rules(model_mood, mood_keywords(text))
        return {"mood": mood, "source": "model" if mood == model_mood else "keywords",
                "probabilities": {c: round(float(v), 4) for c, v in zip(classes, p)}}
