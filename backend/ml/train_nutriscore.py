"""Train the Nutri-Score grade (A-E) classifier from per-100 g nutrients.

Features are the 8 per-100 g nutrients plus the optional fruit/veg/legumes %. The official Nutri-Score grade is the
label; no score or grade column is ever a feature.

Usage: python -m ml.train_nutriscore                  (from backend/; needs ml.download + ml.build_dataset)
       python -m ml.train_nutriscore --sample 50000   (no download step: streams the first 50,000 snack rows of the
                                                       Open Food Facts export and stops; writes models/sample/ only)
"""
import argparse
import csv
import gzip
import json
import time
import urllib.request
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.dummy import DummyClassifier
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ml import nutriscore_formula
from ml.build_dataset import FEATURES, FVL, GRADES, OFF_NUTRIENT_COLS, OFF_TEXT_COLS, PROCESSED, finalize_off, is_snack
from ml.download import SOURCES, UA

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


def label_metrics(y: pd.Series, pred: np.ndarray) -> dict:
    """For baselines that give a grade but no probabilities (so no ROC-AUC)."""
    return {
        "accuracy": accuracy_score(y, pred),
        "macro_f1": f1_score(y, pred, average="macro", labels=GRADES, zero_division=0),
        "within_one_grade": float(np.mean(np.abs(pd.Series(pred).map(GRADES.index).values - y.map(GRADES.index).values) <= 1)),
    }


def baselines(train: pd.DataFrame, test: pd.DataFrame) -> dict:
    """What the model has to beat, on the same test rows: always guessing the commonest grade, and the published
    Nutri-Score formula (general-food table, same nine inputs; see ml/nutriscore_formula.py)."""
    y = test["nutriscore_grade"]
    majority = DummyClassifier(strategy="most_frequent").fit(train[FEATURES], train["nutriscore_grade"])
    return {
        "majority_class": {**label_metrics(y, majority.predict(test[FEATURES])), "predicts": str(majority.classes_[majority.class_prior_.argmax()])},
        "nutriscore_formula_2023_general": label_metrics(y, nutriscore_formula.grade(test)),
    }


class CountingReader:
    """Counts the compressed bytes actually downloaded."""
    def __init__(self, f):
        self.f, self.bytes = f, 0

    def read(self, size: int = -1) -> bytes:
        b = self.f.read(size)
        self.bytes += len(b)
        return b


def stream_sample(rows: int) -> pd.DataFrame:
    """The first `rows` snack rows of the live Open Food Facts export, read straight off the gzip stream: the
    download stops as soon as there are enough (about a tenth of the file for 50,000). Not a random sample: the
    export is ordered by barcode, so it says the pipeline works end to end, not how the full model scores."""
    req = urllib.request.Request(SOURCES["openfoodfacts.csv.gz"], headers=UA)
    parts, kept = [], 0
    with urllib.request.urlopen(req, timeout=120) as resp, gzip.GzipFile(fileobj=(counted := CountingReader(resp))) as gz:
        reader = pd.read_csv(gz, sep="\t", usecols=OFF_TEXT_COLS + list(OFF_NUTRIENT_COLS), dtype=str, chunksize=50_000,
                             quoting=csv.QUOTE_NONE, on_bad_lines="skip", encoding="utf-8", encoding_errors="replace")
        for chunk in reader:
            parts.append(chunk[is_snack(chunk)])
            kept += len(parts[-1])
            print(f"  downloaded {counted.bytes / 1e6:.0f} MB of {int(resp.headers['Content-Length']) / 1e6:.0f} MB, {kept:,} snack rows", flush=True)
            if kept >= rows:
                break
    return finalize_off(pd.concat(parts, ignore_index=True).head(rows))


def main(sample: int | None = None) -> None:
    out_dir = MODELS / "sample" if sample else MODELS
    df = stream_sample(sample) if sample else pd.read_parquet(PROCESSED / "snacks.parquet")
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

    base = baselines(trval, test)
    for name, m in base.items():
        print(f"baseline {name:32s} test " + "  ".join(f"{k}={v:.3f}" for k, v in m.items() if isinstance(v, float)))

    metrics = {
        "trained_at": time.strftime("%Y-%m-%d"),
        **({"sample": {"snack_rows_streamed": sample, "note": "first rows of the export, not random; pipeline check only"}} if sample else {}),
        "features": FEATURES,
        "fvl_fill_rate": float(df[FVL].notna().mean()),
        "label": "nutriscore_grade (official Open Food Facts value)",
        "split": {"train": len(train), "validation": len(val), "test": len(test), "seed": SEED},
        "class_counts": df["nutriscore_grade"].value_counts().sort_index().to_dict(),
        "validation": results,
        "selected_model": best,
        "test": test_metrics,
        "test_fvl_blanked": no_fvl,
        "test_baselines": base,
        "test_per_class": {g: report[g] for g in GRADES},
        "test_confusion_matrix": {"labels": GRADES, "matrix": confusion_matrix(test["nutriscore_grade"], pred, labels=GRADES).tolist()},
    }
    out_dir.mkdir(exist_ok=True)
    joblib.dump({
        "model": final,
        "features": FEATURES,
        "classes": list(final.classes_),
        # Reference point for explanations: a typical labelled snack.
        "reference": trval[FEATURES].median().to_dict(),
        "version": f"{best}-{metrics['trained_at']}",
    }, out_dir / "nutriscore.joblib", compress=3)
    (out_dir / "nutriscore_metrics.json").write_text(json.dumps(metrics, indent=2, default=float))
    print(f"saved {out_dir / 'nutriscore.joblib'} ({(out_dir / 'nutriscore.joblib').stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sample", type=int, metavar="ROWS", help="stream this many snack rows instead of the built dataset")
    main(ap.parse_args().sample)
