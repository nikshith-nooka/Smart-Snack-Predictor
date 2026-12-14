"""Every endpoint and the profile rules, against the small committed catalogue in tests/fixtures/
(built by ml.make_fixture). Runs everywhere, CI included; test_api.py adds the checks that need the full data."""
import io
import os
import re
from pathlib import Path

import numpy as np
import pytest
import zxingcpp
from fastapi.testclient import TestClient
from PIL import Image

from app.catalogue import ALLERGEN_WORDS, allergen_tags

FIXTURES = Path(__file__).resolve().parent / "fixtures"
LABEL = {"energy_kcal": 520, "fat": 30, "saturated_fat": 12, "carbohydrates": 55, "sugars": 40, "fiber": 2,
         "proteins": 6, "salt": 0.3}


@pytest.fixture(scope="module")
def client():
    from app.main import app, state
    old = os.environ.get("SNACK_DATA_DIR")
    os.environ["SNACK_DATA_DIR"] = str(FIXTURES)
    try:
        with TestClient(app) as c:
            state["vision"] = None  # photo recogniser off: these tests cover the barcode path
            yield c
    finally:
        if old is None:
            os.environ.pop("SNACK_DATA_DIR")
        else:
            os.environ["SNACK_DATA_DIR"] = old


@pytest.fixture(scope="module")
def cat(client):
    from app.main import state
    return state["cat"]


def png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def barcode_png(code: str) -> bytes:
    img = Image.fromarray(np.asarray(zxingcpp.create_barcode(code, zxingcpp.BarcodeFormat.EAN13).to_image(scale=4)))
    canvas = Image.new("L", (img.width + 80, img.height + 80), 255)
    canvas.paste(img, (40, 40))
    return png(canvas)


def recommend(client, profile, seed=0, **extra):
    r = client.post("/api/recommend", json={"profile": profile, "limit": 5, "seed": seed, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def item_text(client, cat, item) -> str:
    """Name plus ingredients of a suggestion, whichever source it came from."""
    if item["kind"] == "product":
        row = cat.get(item["code"])
        return (row["name"] + " " + row["ingredients"] + " " + row["categories"]).lower()
    d = client.get("/api/lookup", params={"q": item["id"]}).json()
    return (d["name"] + " " + " ".join(d["ingredients_list"])).lower()


# ---------- the allergy chips offered in onboarding ----------

@pytest.mark.parametrize("chip,tags", [
    ("Peanuts", {"en:peanuts"}), ("Tree nuts", {"en:nuts"}), ("Milk", {"en:milk"}), ("Eggs", {"en:eggs"}),
    ("Gluten", {"en:gluten"}), ("Soy", {"en:soybeans"}), ("Sesame", {"en:sesame-seeds"}), ("Fish", {"en:fish"}),
    ("Shellfish", {"en:crustaceans", "en:molluscs"}),
])
def test_every_onboarding_allergy_maps_to_its_allergen(chip, tags):
    assert allergen_tags([chip])[0] == tags


def test_milk_allergy_covers_cheese_and_yogurt():
    words = allergen_tags(["milk"])[1]
    assert {"cheese", "yogurt", "yoghurt"} <= set(words)


# ---------- endpoints ----------

def test_health(client):
    r = client.get("/api/health").json()
    assert r["status"] == "ok" and r["products"] == 600 and r["whole_foods"] > 1000


def test_search_lookup_and_detail(client, cat):
    name = cat.distinct.iloc[0]["name"]
    hits = client.get("/api/snacks", params={"q": name.split()[0], "limit": 5}).json()
    assert hits and all(h["predicted_grade"] in "ABCDE" for h in hits)
    code = cat.distinct.index[0]
    d = client.get(f"/api/snacks/{code}").json()
    assert d["code"] == code and d["prediction"]["grade"] in "ABCDE" and d["source"] == "Open Food Facts"
    apple = client.get("/api/lookup", params={"q": "apple"}).json()
    assert apple["kind"] in ("food", "recipe", "estimate") and apple["prediction"]["grade"] in "ABCDE"
    assert client.get("/api/lookup", params={"q": "zqxj vbnmw"}).status_code == 404


def test_predict_and_compare(client, cat):
    assert client.post("/api/predict", json={"nutrients": LABEL}).json()["prediction"]["grade"] in "ABCDE"
    assert client.post("/api/predict", json={"nutrients": {**LABEL, "sugars": 60}}).status_code == 422
    a, b = cat.distinct.index[:2]
    body = client.post("/api/compare", json={"items": [{"code": a}, {"code": b}, {"name": "Mine", "nutrients": LABEL}]}).json()
    scores = [i["prediction"]["score"] for i in body["items"]]
    assert scores[body["best_index"]] == max(scores)


def test_pantry_and_mood(client):
    r = client.post("/api/pantry", json={"items": ["banana", "almonds", "qwertyuiop"]}).json()
    assert r["unmatched"] == ["qwertyuiop"] and r["items"]
    m = client.post("/api/mood", json={"text": "so stressed about my exam"}).json()
    assert m["mood"] == "Stressed" and m["suggestion"]["prediction"]["grade"] in "AB"


def test_scan_barcode_warns_about_allergies(client, cat):
    peanut = cat.df[cat.df["code"].str.fullmatch(r"\d{13}") & cat.df["ingredients"].str.lower().str.contains("peanut")].index[0]
    r = client.post("/api/scan", files={"image": ("b.png", barcode_png(peanut), "image/png")}, data={"allergy": ["Peanuts"]})
    assert r.status_code == 200
    product = r.json()["products"][0]
    assert product["code"] == peanut and "peanut" in product["allergy_conflicts"]
    plain = client.post("/api/scan", files={"image": ("b.png", barcode_png(peanut), "image/png")}).json()
    assert plain["products"][0]["allergy_conflicts"] == []


def test_scan_rejects_pixel_bombs(client, monkeypatch):
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 1000)
    r = client.post("/api/scan", files={"image": ("big.png", png(Image.new("RGB", (100, 100))), "image/png")})
    assert r.status_code == 413


def test_no_barcode_and_no_recogniser_says_so(client):
    r = client.post("/api/scan", files={"image": ("w.png", png(Image.new("RGB", (64, 64), "white")), "image/png")})
    assert r.status_code == 422 and "barcode" in r.json()["detail"]


# ---------- the profile reaches the engine ----------

@pytest.mark.parametrize("allergy,key", [("Peanuts", "en:peanuts"), ("Milk", "en:milk")])
def test_allergies_filter_every_suggestion(client, cat, allergy, key):
    for seed in range(6):
        for item in recommend(client, {"allergies": [allergy]}, seed)["items"]:
            text = item_text(client, cat, item)
            hits = [w for w in ALLERGEN_WORDS[key] if re.search(rf"\b{re.escape(w)}", text)]
            assert not hits, (item["name"], hits)


def test_diets_filter_every_suggestion(client, cat):
    for item in recommend(client, {"dietaryPreferences": ["Keto"]})["items"]:
        assert item["nutrients"]["carbohydrates"] <= 10
    for item in recommend(client, {"dietaryPreferences": ["Vegan"]}, seed=2)["items"]:
        if item["kind"] == "product":
            assert cat.get(item["code"])["vegan"]
        else:
            assert client.get("/api/lookup", params={"q": item["id"]}).json()["diet"]["vegan"]


def test_eat_healthier_goal_keeps_only_a_and_b(client):
    for seed in range(5):
        body = recommend(client, {"goals": ["Eat Healthier"]}, seed, craving="something sweet")
        assert all(i["prediction"]["grade"] in "AB" for i in body["items"]), [(i["name"], i["prediction"]["grade"]) for i in body["items"]]
    assert "Only health grades A and B (goal)" in body["rules_applied"]
    assert "Only health grades A and B (goal)" not in recommend(client, {})["rules_applied"]


def test_gain_muscle_prefers_protein(client):
    def protein(goals):
        return np.mean([i["nutrients"]["proteins"] for s in range(6) for i in recommend(client, {"goals": goals}, s)["items"]])
    assert protein(["Gain Muscle"]) > protein([])


def test_profile_inputs_are_bounded(client):
    assert client.post("/api/recommend", json={"profile": {"allergies": ["x" * 41]}}).status_code == 422
    assert client.post("/api/pantry", json={"items": ["y" * 61]}).status_code == 422
    assert client.get("/api/lookup", params={"q": "apple", "allergy": "z" * 41}).status_code == 422


# ---------- discover, exclusions, product photos ----------

def test_discover_filters_sorts_and_pages(client, cat):
    body = client.get("/api/discover", params={"sort": "less_sugar", "limit": 10}).json()
    sugars = [i["nutrients"]["sugars"] for i in body["items"]]
    assert sugars == sorted(sugars) and body["total"] >= len(body["items"]) == 10
    nuts = client.get("/api/discover", params={"category": "nuts"}).json()["items"]
    assert nuts and all(i["subgroup"] == "Nuts" for i in nuts)
    page2 = client.get("/api/discover", params={"sort": "less_sugar", "limit": 10, "offset": 10}).json()["items"]
    assert not {i["code"] for i in page2} & {i["code"] for i in body["items"]}
    widely = client.get("/api/discover", params={"sort": "widely_sold"}).json()["items"]
    assert [i["listings"] for i in widely] == sorted((i["listings"] for i in widely), reverse=True)
    home = client.get("/api/discover", params={"category": "homemade", "q": "banana"}).json()["items"]
    assert home and all(i["kind"] == "recipe" and "banana" in client.get("/api/lookup", params={"q": i["id"]}).text.lower() for i in home)
    vegan = client.get("/api/discover", params={"diet": "Vegan"}).json()["items"]
    assert all(cat.get(i["code"])["vegan"] for i in vegan)
    assert client.get("/api/discover", params={"category": "pizza"}).status_code == 422
    assert client.get("/api/discover", params={"sort": "price"}).status_code == 422


def test_ingredient_exclusions_filter_suggestions_and_discover(client, cat):
    word = "chocolate"
    assert any(word in item_text(client, cat, i) for s in range(4) for i in recommend(client, {}, s, craving="chocolate")["items"])
    for seed in range(4):
        body = recommend(client, {"exclusions": [word]}, seed, craving="chocolate")
        assert all(word not in item_text(client, cat, i) for i in body["items"])
    assert f"Leaving out anything listing: {word}" in body["rules_applied"]
    found = client.get("/api/discover", params={"allergy": word, "limit": 48}).json()["items"]
    assert all(word not in cat.get(i["code"])["allergy_text"] for i in found)


def test_product_photo_is_fetched_once_and_cached(client, cat, monkeypatch, tmp_path):
    import httpx
    from app import main
    code = cat.df[cat.df["image_url"].str.startswith(main.PHOTO_HOST)].index[0]
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        return httpx.Response(200, content=b"\xff\xd8jpeg", headers={"content-type": "image/jpeg"})
    monkeypatch.setattr(main, "PHOTO_CACHE", tmp_path)
    monkeypatch.setattr(main.httpx, "get", fake_get)
    summary = client.get(f"/api/snacks/{code}").json()
    assert summary["image_url"] == f"/api/product-photo/{code}"
    for _ in range(2):
        r = client.get(summary["image_url"])
        assert r.status_code == 200 and r.content == b"\xff\xd8jpeg"
    assert calls == [cat.get(code)["image_url"]]
    no_photo = cat.df[cat.df["image_url"] == ""].index
    if len(no_photo):
        assert client.get(f"/api/product-photo/{no_photo[0]}").status_code == 404


def test_product_photo_backs_off_when_the_host_is_down(client, cat, monkeypatch, tmp_path):
    import httpx
    from app import main
    codes = cat.df[cat.df["image_url"].str.startswith(main.PHOTO_HOST)].index[:2]
    calls = []

    def down(url, **kw):
        calls.append(url)
        raise httpx.ConnectError("reset")
    monkeypatch.setattr(main, "PHOTO_CACHE", tmp_path)
    monkeypatch.setattr(main.httpx, "get", down)
    monkeypatch.setitem(main.state, "photo_host_down_until", 0)
    assert [client.get(f"/api/product-photo/{c}").status_code for c in codes] == [404, 404]
    assert len(calls) == 1  # the second photo doesn't wait on the dead host
