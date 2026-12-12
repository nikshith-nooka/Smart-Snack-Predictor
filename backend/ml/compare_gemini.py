"""Head-to-head: the original app's Gemini prompts vs the local models, on held-out data.

Needs GEMINI_API_KEY in backend/.env (or the environment). Without it the script exits
without doing anything. Uses the Gemini REST API directly; no SDK.

  Snacks: the original getSnackDetails prompt classifies each test-split product as
          Healthy/Unhealthy from its name. Truth = official Nutri-Score A/B -> Healthy.
          Ours = the local model's grade through the same A/B rule.
  Mood:   the original analyzeJournalEntry prompt on GoEmotions test texts (mapped moods).
  Photos: the original classifySnackFromImage prompt on --photos (<label>__<n>.jpg + meta.json, as for
          ml.eval_vision): does the name Gemini gives contain the true label, vs the local recogniser's top-1.
  Recipes: the original getSnackDetails prompt for MyPlate recipe names: Gemini's calories per serving
          and Healthy/Unhealthy vs MyPlate's published calories and our grade.

Usage: python -m ml.compare_gemini [--n 200] [--photos DIR]            (from backend/)
"""
import argparse
import base64
import json
import os
import time
import urllib.request
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from ml.build_dataset import FEATURES, PROCESSED
from ml.train_mood import load as load_moods
from ml.train_nutriscore import labelled, split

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


def gemini(key: str, prompt: str, schema: dict, image: bytes | None = None) -> dict:
    parts = [{"text": prompt}] + ([{"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(image).decode()}}] if image else [])
    body = {"contents": [{"parts": parts}],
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
PHOTO_SCHEMA = {"type": "OBJECT", "properties": {"name": {"type": "STRING"}, "classification": {"type": "STRING", "enum": ["Healthy", "Unhealthy"]},
                                             "reason": {"type": "STRING"}}, "required": ["name", "classification", "reason"]}
DETAIL_SCHEMA = {"type": "OBJECT", "properties": {"classification": {"type": "STRING", "enum": ["Healthy", "Unhealthy"]},
                                              "calories": {"type": "NUMBER"}}, "required": ["classification", "calories"]}
MOOD_SCHEMA = {"type": "OBJECT", "properties": {"detectedMood": {"type": "STRING", "enum": MOODS}}, "required": ["detectedMood"]}


def photos_vs_gemini(key: str, folder: Path) -> dict:
    from PIL import Image

    from app.vision import PhotoRecognizer
    meta = json.loads((folder / "meta.json").read_text())
    rec = PhotoRecognizer()
    gem_hits = ours_hits = 0
    rows = []
    for m in meta:
        data = (folder / m["file"]).read_bytes()
        g = gemini(key, "Identify the snack in this image. Is it generally considered healthy or unhealthy? Provide a brief "
                        "reason for your classification. Respond in JSON format.", PHOTO_SCHEMA, image=data)
        o = rec.predict(Image.open(folder / m["file"]))
        gem_ok = m["label"].rstrip("s").lower() in g["name"].lower()
        gem_hits += gem_ok
        ours_hits += o["label"] == m["label"]
        rows.append({"file": m["file"], "truth": m["label"], "gemini": g["name"], "ours": o["label"], "ours_sure": o["sure"]})
    return {"n": len(meta), "gemini_name_contains_label": gem_hits / len(meta), "local_top1": ours_hits / len(meta), "rows": rows}


def recipes_vs_gemini(key: str, n: int) -> dict:
    recipes = [r for r in json.loads((BACKEND / "recipes" / "recipes.json").read_text())][:n]
    art = joblib.load(BACKEND / "models" / "nutriscore.joblib")
    rows = []
    for r in recipes:
        g = gemini(key, f'Provide a detailed breakdown for the snack: "{r["name"]}". Give calories per serving. Return a JSON object.', DETAIL_SCHEMA)
        x = pd.DataFrame([{**r["per_100g"], "fruits_veg_legumes": r["fruits_veg_legumes"]}])[FEATURES]
        ours = art["model"].predict(x)[0] in ("a", "b")
        rows.append({"name": r["name"], "myplate_kcal": r["per_serving"]["energy_kcal"], "gemini_kcal": g["calories"],
                     "gemini_healthy": g["classification"] == "Healthy", "ours_healthy": bool(ours)})
    err = [abs(x["gemini_kcal"] / x["myplate_kcal"] - 1) for x in rows if x["myplate_kcal"]]
    return {"n": len(rows), "gemini_median_abs_calorie_error_vs_myplate": float(np.median(err)) if err else None,
            "healthy_agreement_gemini_vs_ours": float(np.mean([x["gemini_healthy"] == x["ours_healthy"] for x in rows])), "rows": rows}


def main(n: int, photos: Path | None = None) -> None:
    key = api_key()
    if not key:
        raise SystemExit("No GEMINI_API_KEY in backend/.env; head-to-head comparison is pending a key.")

    df = pd.read_parquet(PROCESSED / "snacks.parquet")
    _, _, test = split(labelled(df))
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
    result = {"date": time.strftime("%Y-%m-%d"), "gemini_model": "gemini-2.5-flash", "snacks": snack, "mood": mood,
              "recipes": recipes_vs_gemini(key, min(n, 100))}
    if photos:
        result["photos"] = photos_vs_gemini(key, photos)
    (BACKEND / "models" / "gemini_comparison.json").write_text(json.dumps(result, indent=2))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--photos", type=Path, help="folder of labelled snack photos (see ml.eval_vision)")
    args = ap.parse_args()
    main(args.n, args.photos)
