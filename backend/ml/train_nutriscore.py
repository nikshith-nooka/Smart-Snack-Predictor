"""Train the Nutri-Score grade (A-E) classifier from per-100 g nutrients.

Features are the 8 per-100 g nutrients plus the optional fruit/veg/legumes %. The official Nutri-Score grade is the
label; no score or grade column is ever a feature.

Usage: python -m ml.train_nutriscore            (from backend/)
"""
import json
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ml.build_dataset import FEATURES, FVL, GRADES, PROCESSED

MODELS = Path(__file__).resolve().parents[1] / "models"
SEED = 42


def candidates() -> dict:
    impute = lambda: SimpleImputer(strategy="median", add_indicator=True)  # noqa: E731
    return {
        "logistic_regression": make_pipeline(impute(), StandardScaler(),
                                             LogisticRegression(C=1.0, class_weight="balanced", max_iter=3000)),
        "random_forest": make_pipeline(impute(), RandomForestClassifier(
            n_estimators=200, min_samples_leaf=3, max_depth=24, class_weight="balanced", n_jobs=-1, random_state=SEED)),
        # Handles missing fiber natively, so no imputer.
        "hist_gradient_boosting": HistGradientBoostingClassifier(
            max_iter=400, learning_rate=0.08, max_leaf_nodes=63, class_weight="balanced",
            early_stopping=True, validation_fraction=0.1, random_state=SEED),
    }


def labelled(df: pd.DataFrame) -> pd.DataFrame:
    """Distinct products with an official grade (near-duplicate barcodes removed)."""
    return df[df["nutriscore_grade"].isin(GRADES) & ~df["duplicate"]]


def split(df: pd.DataFrame):
    """70/15/15 stratified split of labelled rows."""
    train, rest = train_test_split(df, test_size=0.30, stratify=df["nutriscore_grade"], random_state=SEED)
    val, test = train_test_split(rest, test_size=0.50, stratify=rest["nutriscore_grade"], random_state=SEED)
    return train, val, test


def evaluate(model, X, y) -> dict:
    proba = model.predict_proba(X)
    pred = model.classes_[proba.argmax(axis=1)]
    return {
        "accuracy": accuracy_score(y, pred),
        "macro_f1": f1_score(y, pred, average="macro"),
        "roc_auc_ovr_macro": roc_auc_score(y, proba, multi_class="ovr", average="macro", labels=model.classes_),
        # A grade off by one is a smaller error than A vs E.
        "within_one_grade": float(np.mean(np.abs(pd.Series(pred).map(GRADES.index).values - y.map(GRADES.index).values) <= 1)),
    }


def main() -> None:
    df = pd.read_parquet(PROCESSED / "snacks.parquet")
    df = labelled(df)
    assert not [f for f in FEATURES if "nutriscore" in f or "nutrition" in f], "label leaked into features"
    train, val, test = split(df)
    print(f"labelled={len(df):,}  train={len(train):,}  val={len(val):,}  test={len(test):,}")
    print(df["nutriscore_grade"].value_counts().sort_index().to_string())

    results = {}
    for name, model in candidates().items():
        t = time.time()
        model.fit(train[FEATURES], train["nutriscore_grade"])
        results[name] = {**evaluate(model, val[FEATURES], val["nutriscore_grade"]), "fit_seconds": round(time.time() - t, 1)}
        print(f"{name:24s} val " + "  ".join(f"{k}={v:.3f}" for k, v in results[name].items()))
        val_report = classification_report(val["nutriscore_grade"], model.predict(val[FEATURES]), labels=GRADES,
                                           output_dict=True, zero_division=0)
        results[name]["per_class"] = {g: val_report[g] for g in GRADES}
    best = max(results, key=lambda n: results[n]["macro_f1"])
    print(f"selected: {best} (highest validation macro-F1)")

    # Refit the chosen model on train+val; touch the test split exactly once.
    final = candidates()[best]
    trval = pd.concat([train, val])
    final.fit(trval[FEATURES], trval["nutriscore_grade"])
    test_metrics = evaluate(final, test[FEATURES], test["nutriscore_grade"])
    pred = final.predict(test[FEATURES])
    report = classification_report(test["nutriscore_grade"], pred, labels=GRADES, output_dict=True, zero_division=0)
    print(classification_report(test["nutriscore_grade"], pred, labels=GRADES, zero_division=0))
    print("test " + "  ".join(f"{k}={v:.3f}" for k, v in test_metrics.items()))
    # Users typing a label rarely know the fruit/veg %: same model, same test rows, that feature blanked.
    no_fvl = evaluate(final, test[FEATURES].assign(**{FVL: np.nan}), test["nutriscore_grade"])
    print("test, fruit/veg/legumes blanked " + "  ".join(f"{k}={v:.3f}" for k, v in no_fvl.items()))

    metrics = {
        "trained_at": time.strftime("%Y-%m-%d"),
        "features": FEATURES,
        "fvl_fill_rate": float(df[FVL].notna().mean()),
        "label": "nutriscore_grade (official Open Food Facts value)",
        "split": {"train": len(train), "validation": len(val), "test": len(test), "seed": SEED},
        "class_counts": df["nutriscore_grade"].value_counts().sort_index().to_dict(),
        "validation": results,
        "selected_model": best,
        "test": test_metrics,
        "test_fvl_blanked": no_fvl,
        "test_per_class": {g: report[g] for g in GRADES},
        "test_confusion_matrix": {"labels": GRADES, "matrix": confusion_matrix(test["nutriscore_grade"], pred, labels=GRADES).tolist()},
    }
    MODELS.mkdir(exist_ok=True)
    joblib.dump({
        "model": final,
        "features": FEATURES,
        "classes": list(final.classes_),
        # Reference point for explanations: a typical labelled snack.
        "reference": trval[FEATURES].median().to_dict(),
        "version": f"{best}-{metrics['trained_at']}",
    }, MODELS / "nutriscore.joblib", compress=3)
    (MODELS / "nutriscore_metrics.json").write_text(json.dumps(metrics, indent=2, default=float))
    print(f"saved nutriscore.joblib ({(MODELS / 'nutriscore.joblib').stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
