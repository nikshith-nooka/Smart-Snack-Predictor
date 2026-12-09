"""Train the journal mood classifier on GoEmotions (Apache-2.0).

GoEmotions' 28 labels are mapped to the app's moods. Examples whose labels map to
more than one mood, or only to unmapped labels, are dropped. GoEmotions has no
'tired' label, so the model cannot predict Tired.

Usage: python -m ml.train_mood            (from backend/)
"""
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix, f1_score
from sklearn.pipeline import make_pipeline

BACKEND = Path(__file__).resolve().parents[1]
RAW, MODELS = BACKEND / "data" / "raw", BACKEND / "models"

GOEMOTIONS_LABELS = [
    "admiration", "amusement", "anger", "annoyance", "approval", "caring", "confusion", "curiosity", "desire",
    "disappointment", "disapproval", "disgust", "embarrassment", "excitement", "fear", "gratitude", "grief", "joy",
    "love", "nervousness", "optimism", "pride", "realization", "relief", "remorse", "sadness", "surprise", "neutral",
]
MOOD_MAP = {
    "Happy": ["joy", "amusement", "love", "gratitude", "admiration", "approval", "pride", "optimism", "caring"],
    "Energetic": ["excitement", "desire"],
    "Calm": ["relief"],
    "Stressed": ["nervousness", "fear", "anger", "annoyance"],
    "Sad": ["sadness", "grief", "disappointment", "remorse"],
    "Neutral": ["neutral"],
}
LABEL_TO_MOOD = {GOEMOTIONS_LABELS.index(lbl): mood for mood, lbls in MOOD_MAP.items() for lbl in lbls}


def to_moods(df: pd.DataFrame) -> pd.DataFrame:
    """Keep rows whose labels map to exactly one mood."""
    moods = df["labels"].map(lambda ls: {LABEL_TO_MOOD[i] for i in ls if i in LABEL_TO_MOOD})
    keep = moods.map(len) == 1
    return pd.DataFrame({"text": df.loc[keep, "text"], "mood": moods[keep].map(lambda s: next(iter(s)))})


def load(split: str) -> pd.DataFrame:
    return to_moods(pd.read_parquet(RAW / f"goemotions_{split}.parquet"))


def build(c: float):
    return make_pipeline(
        TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True, strip_accents="unicode"),
        LogisticRegression(C=c, class_weight="balanced", max_iter=2000),
    )


def main() -> None:
    train, val, test = load("train"), load("validation"), load("test")
    print(f"examples  train={len(train):,}  val={len(val):,}  test={len(test):,}")
    print(train["mood"].value_counts().to_string())

    # Model selection on the validation split only.
    scores = {}
    for c in [0.5, 1, 2, 4, 8]:
        model = build(c).fit(train["text"], train["mood"])
        scores[c] = f1_score(val["mood"], model.predict(val["text"]), average="macro")
        print(f"C={c:<4} val macro-F1={scores[c]:.3f}")
    best_c = max(scores, key=scores.get)

    # Refit on train+val with the chosen C; evaluate once on the untouched test split.
    model = build(best_c).fit(pd.concat([train["text"], val["text"]]), pd.concat([train["mood"], val["mood"]]))
    pred = model.predict(test["text"])
    labels = list(model.classes_)
    report = classification_report(test["mood"], pred, labels=labels, output_dict=True, zero_division=0)
    print(classification_report(test["mood"], pred, labels=labels, zero_division=0))

    MODELS.mkdir(exist_ok=True)
    joblib.dump(model, MODELS / "mood.joblib", compress=3)
    metrics = {
        "model": "TF-IDF (1-2 grams) + LogisticRegression (class_weight=balanced)",
        "selected_C": best_c,
        "validation_macro_f1_by_C": scores,
        "test_size": len(test),
        "test_accuracy": report["accuracy"],
        "test_macro_f1": report["macro avg"]["f1-score"],
        "per_class": {k: report[k] for k in labels},
        "labels": labels,
        "confusion_matrix": confusion_matrix(test["mood"], pred, labels=labels).tolist(),
        "mood_map": MOOD_MAP,
        "not_predictable": ["Tired"],
    }
    (MODELS / "mood_metrics.json").write_text(json.dumps(metrics, indent=2, default=float))
    print(f"saved mood.joblib  test accuracy={metrics['test_accuracy']:.3f}  macro-F1={metrics['test_macro_f1']:.3f}")


if __name__ == "__main__":
    np.random.seed(0)
    main()
