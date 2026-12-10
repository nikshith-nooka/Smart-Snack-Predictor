"""Head-to-head: the original app's Gemini prompts vs the local models, on held-out data.

Needs GEMINI_API_KEY in backend/.env (or the environment). Without it the script exits
without doing anything. Uses the Gemini REST API directly; no SDK.

  Snacks: the original getSnackDetails prompt classifies each test-split product as
          Healthy/Unhealthy from its name. Truth = official Nutri-Score A/B -> Healthy.
          Ours = the local model's grade through the same A/B rule.
  Mood:   the original analyzeJournalEntry prompt on GoEmotions test texts (mapped moods).

Usage: python -m ml.compare_gemini [--n 200]            (from backend/)
"""
import argparse
import json
import os
import time
import urllib.request
from pathlib import Path

import joblib
import pandas as pd

from ml.build_dataset import FEATURES, GRADES, PROCESSED
from ml.train_mood import load as load_moods
from ml.train_nutriscore import split

BACKEND = Path(__file__).resolve().parents[1]
URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
MOODS = ["Happy", "Stressed", "Tired", "Neutral", "Sad", "Energetic", "Calm"]


def api_key() -> str | None:
    env = BACKEND / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip() or None
    return os.environ.get("GEMINI_API_KEY")


def gemini(key: str, prompt: str, schema: dict) -> dict:
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema}}
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(json.load(r)["candidates"][0]["content"]["parts"][0]["text"])
        except OSError as err:
            print(f"  retry {attempt + 1}: {err}")
            time.sleep(5 * (attempt + 1))
    raise SystemExit("Gemini kept failing; stopping")


SNACK_SCHEMA = {"type": "OBJECT", "properties": {"classification": {"type": "STRING", "enum": ["Healthy", "Unhealthy"]}},
                "required": ["classification"]}
MOOD_SCHEMA = {"type": "OBJECT", "properties": {"detectedMood": {"type": "STRING", "enum": MOODS}}, "required": ["detectedMood"]}


def main(n: int) -> None:
    key = api_key()
    if not key:
        raise SystemExit("No GEMINI_API_KEY in backend/.env; head-to-head comparison is pending a key.")

    df = pd.read_parquet(PROCESSED / "snacks.parquet")
    _, _, test = split(df[df["nutriscore_grade"].isin(GRADES)])
    sample = test.sample(n=min(n, len(test)), random_state=0)
    art = joblib.load(BACKEND / "models" / "nutriscore.joblib")
    ours = art["model"].predict(sample[FEATURES])
    truth = sample["nutriscore_grade"].isin(["a", "b"])
    gem = []
    for i, (_, row) in enumerate(sample.iterrows()):
        name = f"{row['name']} ({row['brand']})" if row["brand"] else row["name"]
        out = gemini(key, f'Provide a detailed breakdown for the snack: "{name}". Return a JSON object.', SNACK_SCHEMA)
        gem.append(out["classification"] == "Healthy")
        print(f"  snack {i + 1}/{len(sample)}", end="\r")
    snack = {
        "n": len(sample),
        "gemini_agreement_with_official": float((pd.Series(gem, index=sample.index) == truth).mean()),
        "local_model_agreement_with_official": float((pd.Series(ours, index=sample.index).isin(["a", "b"]) == truth).mean()),
    }

    moods = load_moods("test").sample(n=min(n, 4375), random_state=0)
    mood_model = joblib.load(BACKEND / "models" / "mood.joblib")
    gem_m = [gemini(key, f'Analyze the following user journal entry for its primary mood.\n\nUser Journal Entry: "{t}"', MOOD_SCHEMA)["detectedMood"]
             for t in moods["text"]]
    mood = {
        "n": len(moods),
        "gemini_accuracy": float((pd.Series(gem_m, index=moods.index) == moods["mood"]).mean()),
        "local_model_accuracy": float((mood_model.predict(moods["text"]) == moods["mood"]).mean()),
    }
    result = {"date": time.strftime("%Y-%m-%d"), "gemini_model": "gemini-2.5-flash", "snacks": snack, "mood": mood}
    (BACKEND / "models" / "gemini_comparison.json").write_text(json.dumps(result, indent=2))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=200)
    main(ap.parse_args().n)
