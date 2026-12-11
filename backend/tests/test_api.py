"""Endpoint tests against the real trained models and processed catalogue (skipped if not built yet)."""
import io
from pathlib import Path

import numpy as np
import pytest
import zxingcpp
from fastapi.testclient import TestClient
from PIL import Image

from app.catalogue import ALLERGEN_WORDS

BACKEND = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(
    not (BACKEND / "models" / "nutriscore.joblib").exists() or not (BACKEND / "data" / "processed" / "snacks.parquet").exists(),
    reason="run ml.build_dataset and ml.train_nutriscore first",
)

LABEL = {"energy_kcal": 520, "fat": 30, "saturated_fat": 12, "carbohydrates": 55, "sugars": 40, "fiber": 2,
         "proteins": 6, "salt": 0.3}


@pytest.fixture(scope="module")
def client():
    from app.main import app
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def cat(client):
    from app.main import state
    return state["cat"]


def png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


# ---------- model ----------

def test_model_features_exclude_labels(client):
    from app.main import state
    feats = state["model"].features
    assert not [f for f in feats if "nutriscore" in f or "grade" in f or "score" in f]


def test_model_predicts_valid_distribution(client):
    from app.main import state
    p = state["model"].predict(LABEL)
    assert p["grade"] in "ABCDE"
    assert abs(sum(p["probabilities"].values()) - 1) < 1e-3
    assert {e["feature"] for e in p["explanation"]} == set(state["model"].features)


def test_explanation_adds_up_to_gap_from_typical_snack(client):
    from app.main import state
    m = state["model"]
    p = m.predict(LABEL)
    expected = m.summarize(m.proba(m.frame([LABEL])))["expected_rank"][0]
    typical = m.summarize(m.proba(m.frame([m.reference])))["expected_rank"][0]
    assert abs(sum(e["impact"] for e in p["explanation"]) - (expected - typical)) < 0.01


def test_more_sugar_never_improves_score(client):
    from app.main import state
    m = state["model"]
    low = m.predict({**LABEL, "sugars": 5})["score"]
    high = m.predict({**LABEL, "sugars": 50})["score"]
    assert high <= low


# ---------- endpoints ----------

def test_health(client):
    r = client.get("/api/health").json()
    assert r["status"] == "ok" and r["products"] > 1000 and r["whole_foods"] > 1000


def test_search(client):
    r = client.get("/api/snacks", params={"q": "chocolate", "limit": 5})
    assert r.status_code == 200 and 0 < len(r.json()) <= 5
    assert client.get("/api/snacks", params={"q": "c"}).status_code == 422
    assert client.get("/api/snacks", params={"q": "chocolate", "limit": 500}).status_code == 422


def test_suggestions_prefer_english_names(client, cat):
    r = client.post("/api/recommend", json={"profile": {"dietaryPreferences": [], "allergies": [], "goals": []}, "limit": 5, "seed": 1})
    names = [i["name"] for i in r.json()["items"]]
    assert names and all(cat.df.loc[i["code"], "english"] for i in r.json()["items"]), names


def test_cravings_match_the_label(client, cat):
    def items(craving):
        r = client.post("/api/recommend", json={"profile": {"dietaryPreferences": [], "allergies": [], "goals": []},
                                                "craving": craving, "limit": 5, "seed": 1})
        return [cat.df.loc[i["code"]] for i in r.json()["items"]]
    assert all(p["sugars"] >= 10 for p in items("something sweet"))  # was pretzels and BBQ snacks
    assert all(p["salt"] >= 0.75 for p in items("salty"))
    assert all(any(w in p["name"].lower() for w in ("choc", "cocoa", "cacao")) for p in items("chocolate"))


def test_product_detail(client, cat):
    code = cat.df[cat.df["nutriscore_grade"].notna()].index[0]
    r = client.get(f"/api/snacks/{code}", params={"allergy": ["milk"], "diet": ["Vegan"]})
    assert r.status_code == 200
    d = r.json()
    assert d["code"] == code and d["official_grade"] in list("ABCDE")
    assert d["prediction"]["grade"] in "ABCDE" and d["reason"] and "model" not in d["reason"].lower() and "typical" not in d["reason"]
    for alt in d["alternatives"]:
        assert alt["health_score"] > d["health_score"]
    assert client.get("/api/snacks/00000000000000").status_code == 404
    assert client.get("/api/snacks/not-a-code").status_code == 422
    assert client.get(f"/api/snacks/{code}", params={"diet": ["Paleo"]}).status_code == 422


def test_predict(client):
    r = client.post("/api/predict", json={"name": "Bar", "nutrients": LABEL})
    assert r.status_code == 200 and r.json()["prediction"]["grade"] in "ABCDE"
    no_fiber = {k: v for k, v in LABEL.items() if k != "fiber"}
    assert client.post("/api/predict", json={"nutrients": no_fiber}).status_code == 200


@pytest.mark.parametrize("bad", [
    {**LABEL, "fat": -1},
    {**LABEL, "saturated_fat": 40},          # > fat
    {**LABEL, "sugars": 60},                 # > carbohydrates
    {**LABEL, "energy_kcal": 2000},
    {**LABEL, "fat": 60, "carbohydrates": 60},  # > 100 g per 100 g
    {k: v for k, v in LABEL.items() if k != "salt"},
])
def test_predict_rejects_invalid_labels(client, bad):
    assert client.post("/api/predict", json={"nutrients": bad}).status_code == 422


def test_compare(client, cat):
    a, b = cat.df.index[:2]
    r = client.post("/api/compare", json={"items": [{"code": a}, {"code": b}, {"name": "Mine", "nutrients": LABEL}]})
    assert r.status_code == 200
    body = r.json()
    scores = [i["prediction"]["score"] for i in body["items"]]
    assert scores[body["best_index"]] == max(scores)
    assert client.post("/api/compare", json={"items": [{"code": a}]}).status_code == 422
    assert client.post("/api/compare", json={"items": [{"code": a}, {}]}).status_code == 422
    assert client.post("/api/compare", json={"items": [{"code": a}, {"code": "999999999999"}]}).status_code == 404


def test_recommend_respects_constraints(client, cat):
    r = client.post("/api/recommend", json={"profile": {"dietaryPreferences": ["Vegan"], "allergies": ["peanuts"]},
                                            "craving": "something salty", "limit": 5})
    assert r.status_code == 200
    items = r.json()["items"]
    assert len(items) == 5
    for it in items:
        row = cat.get(it["code"])
        assert row["vegan"] and "en:peanuts" not in row["allergens"] + row["traces"]
        text = (row["ingredients"] + row["name"] + row["categories"]).lower()  # allergen tags are often missing
        assert not [w for w in ALLERGEN_WORDS["en:peanuts"] if w in text]
    assert any("Vegan" in rule for rule in r.json()["rules_applied"])


def test_mood_suggestions_respect_allergies_in_other_languages(client, cat):
    for seed in range(15):
        r = client.post("/api/mood", json={"text": "worried and stressed about work", "seed": seed,
                                           "profile": {"allergies": ["Peanuts"]}}).json()
        row = cat.get(r["suggestion"]["code"])
        text = (row["ingredients"] + row["name"] + row["categories"]).lower()
        assert not [w for w in ALLERGEN_WORDS["en:peanuts"] if w in text], row["name"]


def test_recommend_validation(client):
    assert client.post("/api/recommend", json={"limit": 50}).status_code == 422
    assert client.post("/api/recommend", json={"mood": "Hangry"}).status_code == 422
    assert client.post("/api/recommend", json={"time_of_day": "midnight"}).status_code == 422
    assert client.post("/api/recommend", json={"time_of_day": "morning", "limit": 1}).status_code == 200


def test_scan_reads_barcode(client, cat):
    code = next(c for c in cat.df.index if len(c) == 13 and c.isdigit())
    img = Image.fromarray(np.asarray(zxingcpp.create_barcode(code, zxingcpp.BarcodeFormat.EAN13).to_image(scale=4)))
    canvas = Image.new("L", (img.width + 80, img.height + 80), 255)  # quiet zone around the code
    canvas.paste(img, (40, 40))
    r = client.post("/api/scan", files={"image": ("b.png", png(canvas), "image/png")})
    assert r.status_code == 200
    assert r.json()["barcodes"] == [code] and r.json()["products"][0]["code"] == code


def test_scan_errors(client):
    blank = png(Image.new("RGB", (200, 200), "white"))
    assert client.post("/api/scan", files={"image": ("b.png", blank, "image/png")}).status_code == 422
    assert client.post("/api/scan", files={"image": ("b.txt", b"not an image", "text/plain")}).status_code == 415
    assert client.post("/api/scan").status_code == 422


def test_pantry(client):
    r = client.post("/api/pantry", json={"items": ["banana", "almonds", "qwertyuiop"]})
    assert r.status_code == 200
    body = r.json()
    assert body["unmatched"] == ["qwertyuiop"] and body["items"]
    assert all(i["prediction"]["grade"] in "ABCDE" for i in body["items"])
    nuts = client.post("/api/pantry", json={"items": ["banana", "almonds"], "profile": {"allergies": ["nuts"]}}).json()
    assert all("Almond" not in i["name"] for i in nuts["items"])
    assert client.post("/api/pantry", json={"items": []}).status_code == 422


def test_mood(client):
    r = client.post("/api/mood", json={"text": "I'm so anxious and stressed about tomorrow's exam"})
    assert r.status_code == 200
    body = r.json()
    assert body["mood"] == "Stressed" and "Tired" not in body["probabilities"]
    assert body["suggestion"]["code"]
    assert client.post("/api/mood", json={"text": "hi"}).status_code == 422


@pytest.mark.skipif(not (BACKEND.parent / "frontend" / "dist" / "index.html").exists(), reason="frontend not built")
def test_spa_fallback_and_no_traversal(client):
    assert "<!DOCTYPE html>" in client.get("/dashboard").text
    leak = client.get("/..%2f..%2fbackend%2fapp%2fmain.py").text
    assert "FastAPI" not in leak and "<!DOCTYPE html>" in leak
    assert client.get("/api/unknown").status_code == 404
