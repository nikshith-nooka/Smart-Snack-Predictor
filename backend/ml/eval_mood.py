"""Compare the mood model alone with model + keyword rules (app.models.apply_mood_rules).

Two test sets: the GoEmotions test split (as in train_mood) and tests/mood_everyday.jsonl,
40 everyday sentences written by hand before the rules were evaluated.

Usage: python -m ml.eval_mood            (from backend/)
"""
from pathlib import Path

import pandas as pd
from sklearn.metrics import classification_report

from app.models import MoodModel, apply_mood_rules, mood_keywords
from ml.train_mood import load

MOODS = ["Happy", "Energetic", "Calm", "Stressed", "Sad", "Tired", "Neutral"]


def report(name: str, df: pd.DataFrame, m: MoodModel) -> None:
    model = m.model.predict(df["text"])
    rules = [apply_mood_rules(p, mood_keywords(t)) for p, t in zip(model, df["text"])]
    labels = [x for x in MOODS if x in set(df["mood"])]  # macro-F1 over moods present in the set
    print(f"\n## {name} ({len(df):,} examples)\n\n| Mood | Support | F1 model | F1 model+rules |\n|---|---|---|---|")
    r = [classification_report(df["mood"], p, labels=labels, output_dict=True, zero_division=0) for p in (model, rules)]
    for lbl in labels:
        print(f"| {lbl} | {int(r[0][lbl]['support'])} | {r[0][lbl]['f1-score']:.3f} | {r[1][lbl]['f1-score']:.3f} |")
    print(f"| **Macro-F1** | | {r[0]['macro avg']['f1-score']:.3f} | {r[1]['macro avg']['f1-score']:.3f} |")
    acc = [(df["mood"].to_numpy() == pd.Series(p).to_numpy()).mean() for p in (model, rules)]
    print(f"| **Accuracy** | | {acc[0]:.3f} | {acc[1]:.3f} |")
    changed = sum(a != b for a, b in zip(model, rules))
    print(f"\nRules changed {changed:,} predictions; {sum(b == 'Tired' for b in rules):,} became Tired.")
    if len(df) <= 100:
        for t, y, a, b in zip(df["text"], df["mood"], model, rules):
            if b != y:
                print(f"- wrong: {t!r} -> {b} (expected {y}, model said {a})")


def main() -> None:
    m = MoodModel()
    report("GoEmotions test split", load("test"), m)
    report("Everyday sentences", pd.read_json(Path(__file__).resolve().parents[1] / "tests" / "mood_everyday.jsonl", lines=True), m)


if __name__ == "__main__":
    main()
