"""Discovery: search (typos, synonyms, "without X", ranking), Discover "For you" diversity, healthier swaps,
collections, Home picks as a GET, and the category edge cases. Runs on the small fixture catalogue."""
import os
import re
import shutil
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.catalogue import COLLECTIONS, NOT_SNACK_NAMES, SIDE_CATEGORIES, Catalogue, display_category, swap_why
from app.kitchen import SEASONS, norm, seasonal_collection
from app.models import NutriScoreModel
from app.search import parse
from app.taste import Signal, Taste, words

FIXTURES = Path(__file__).resolve().parent / "fixtures"


@pytest.fixture(scope="module")
def client():
    from app.main import app, state
    old = os.environ.get("SNACK_DATA_DIR")
    os.environ["SNACK_DATA_DIR"] = str(FIXTURES)
    try:
        with TestClient(app) as c:
            state["vision"] = None
            yield c
    finally:
        if old is None:
            os.environ.pop("SNACK_DATA_DIR")
        else:
            os.environ["SNACK_DATA_DIR"] = old


@pytest.fixture(scope="module")
def cat(client) -> Catalogue:
    from app.main import state
    return state["cat"]


@pytest.fixture(scope="module")
def kitchen(client):
    from app.main import state
    return state["kitchen"]


def discover(client, **params) -> dict:
    r = client.get("/api/discover", params=params)
    assert r.status_code == 200, r.text
    return r.json()


# ---------- reading a query ----------
@pytest.mark.parametrize("q,terms,without,diets", [
    ("crisps without palm oil or milk", ["crisps"], ["palm oil", "milk"], []),
    ("nut-free cookies", ["cookies"], ["nut"], []),
    ("chips no peanuts", ["chips"], ["peanut"], []),
    ("gluten free crackers", ["crackers"], [], ["Gluten-Free"]),
    ("no bake energy bites", ["no", "bake", "energy", "bites"], [], []),  # "no" only counts before an allergen
    ("the best snacks with chocolate", ["best", "chocolate"], [], []),
])
def test_queries_split_into_words_and_things_to_leave_out(q, terms, without, diets):
    p = parse(q)
    assert (p.terms, p.without, p.diets) == (terms, without, diets)


def test_a_typo_is_corrected_and_the_answer_says_so(client, cat):
    word = Counter(w for n in cat.browse["lname"] for w in set(re.findall(r"[a-z]{7,}", n))).most_common(1)[0][0]
    typo = word[:2] + word[3:]  # one letter missing
    r = discover(client, q=typo, sort="relevance", limit=48)
    assert r["search"]["corrected"] == {typo: word}
    assert r["total"] > 0
    assert all(word in (i["name"] + " " + i["brand"]).lower() or i["nutrients"] for i in r["items"])
    exact = discover(client, q=word, sort="relevance", limit=48)
    assert r["total"] == exact["total"]


def test_nonsense_is_not_corrected_into_something_else(client):
    r = discover(client, q="zzxqvw", sort="relevance")
    assert r["total"] == 0 and r["search"]["corrected"] == {}


@pytest.mark.parametrize("q,syn", [("biscuits", "cookie"), ("cookies", "biscuit"), ("crisps", "chip")])
def test_synonyms_find_both_words(client, cat, q, syn):
    r = discover(client, q=q, sort="relevance", limit=48)
    names = " ".join(i["name"].lower() for i in r["items"])
    if cat.browse["lname"].str.contains(rf"\b{syn}").any():
        assert syn in names
        assert r["search"]["synonyms"].get(q)


@pytest.mark.parametrize("q,terms,without,corrected", [
    ("choclate witout sugar", ["choclate"], ["sugar"], {"witout": "without"}),
    ("crisps withot palm oil", ["crisps"], ["palm oil"], {"withot": "without"}),
    ("snacks wihtout milk", [], ["milk"], {"wihtout": "without"}),
    ("within reach bars", ["within", "reach", "bars"], [], {}),  # a real word near "without" is left alone
])
def test_a_misspelt_without_still_leaves_things_out(q, terms, without, corrected):
    p = parse(q)
    assert (p.terms, p.without, p.corrected) == (terms, without, corrected)


def test_a_typo_a_misspelt_without_and_a_synonym_in_one_query(client, cat):
    """"choclate biscits witout milk": two spelling fixes, a synonym of a fixed word, and an avoid word, all named."""
    r = discover(client, q="choclate biscits witout milk", sort="relevance", limit=48)
    s = r["search"]
    assert s["corrected"] == {"witout": "without", "choclate": "chocolate", "biscits": "biscuits"}
    assert s["without"] == ["milk"]
    right = discover(client, q="chocolate biscuits", allergy=["milk"], sort="relevance", limit=48)
    assert r["total"] == right["total"] > 0
    assert [i["code"] for i in r["items"]] == [i["code"] for i in right["items"]]
    if cat.browse["lname"].str.contains(r"\bcookie").any():
        assert s["synonyms"].get("biscuits") == ["cookies"]


def test_brand_and_ingredient_words_match(client, cat):
    b = cat.browse
    brand = b[b["brand"].str.len() > 3]["brand"].map(lambda x: x.split(",")[0].strip().lower()).value_counts().index[0]
    r = discover(client, q=brand, limit=48)
    assert r["total"] > 0 and all(brand.split()[0] in (i["brand"] or "").lower() or brand.split()[0] in i["name"].lower() for i in r["items"])
    # an ingredient-only word: in some ingredient lists but in no name or brand
    ing = Counter(w for t in b["ingredients"].str.lower() for w in set(re.findall(r"[a-z]{6,}", t)))
    only = next(w for w, _ in ing.most_common() if not b["search"].str.contains(w).any())
    hits = discover(client, q=only, limit=48)
    expected = b[b["ingredients"].str.lower().str.contains(rf"\b{only}")].drop_duplicates(subset="lname")
    assert hits["total"] == len(expected)


def test_without_goes_through_the_avoid_list(client, cat):
    every = discover(client, q="chocolate", limit=48)
    without = discover(client, q="chocolate without milk", limit=48)
    assert without["search"]["without"] == ["milk"]
    assert 0 < without["total"] < every["total"]
    same = discover(client, q="chocolate", allergy=["milk"], limit=48)
    assert [i["code"] for i in without["items"]] == [i["code"] for i in same["items"]]
    for i in without["items"]:
        row = cat.get(i["code"])
        assert "milk" not in row["allergy_text"] and "en:milk" not in row["allergens"]


def test_best_match_puts_name_matches_before_ingredient_matches(client, cat):
    r = discover(client, q="peanut", sort="relevance", limit=48)
    named = [bool(re.search(r"\bpeanut", i["name"].lower())) for i in r["items"]]
    assert any(named) and not all(named)
    assert named == sorted(named, reverse=True)  # every name match first
    first = [i for i, n in zip(r["items"], named) if n]
    scores = [i["health_score"] for i in first if re.search(r"\bpeanuts?\b", i["name"].lower())]
    assert scores[:3] == sorted(scores[:3], reverse=True) or len(scores) < 3


# ---------- Discover "For you" diversity ----------
def strong_taste(cat, word: str) -> Taste:
    b = cat.browse
    rows = b[b["lname"].str.contains(rf"\b{word}")].head(5)
    return Taste([Signal("saved", r["code"], r["name"], r["brand"], r["category"]) for _, r in rows.iterrows()])


def neighbours_sharing(df: pd.DataFrame) -> int:
    ws = [words(n, b) for n, b in zip(df["name"], df["brand"])]
    return sum(bool(ws[i] & ws[i + 1]) for i in range(len(ws) - 1))


def test_for_you_spreads_out_a_strong_taste(cat):
    taste = strong_taste(cat, "almond")
    plain = cat.discover(sort="for_you", taste=taste, diversity=False).head(24)
    spread = cat.discover(sort="for_you", taste=taste).head(24)
    assert neighbours_sharing(spread) < neighbours_sharing(plain)
    # the same snacks are on offer, only the order of the first pages changes
    assert set(cat.discover(sort="for_you", taste=taste)["code"]) == set(cat.discover(sort="for_you", taste=taste, diversity=False)["code"])
    # deterministic, so pages don't shuffle between requests
    assert list(spread["code"]) == list(cat.discover(sort="for_you", taste=taste).head(24)["code"])


def test_for_you_pages_do_not_repeat_or_skip(client, cat):
    taste_ids = list(cat.browse[cat.browse["lname"].str.contains("almond")]["code"][:5])
    pages = [discover(client, sort="for_you", saved=taste_ids, limit=24, offset=o)["items"] for o in (0, 24, 48)]
    codes = [i["code"] for p in pages for i in p]
    assert len(codes) == len(set(codes))
    full = cat.discover(sort="for_you", taste=strong_taste(cat, "almond"))
    assert codes == list(full["code"][:len(codes)])


def test_for_you_spreads_out_recipes_too(kitchen):
    recipes = kitchen.recipes[kitchen.recipes["kind"] == "recipe"]
    word = Counter(w for n in recipes["name"] for w in words(n)).most_common(1)[0][0]
    rows = recipes[recipes["name"].map(lambda n: word in words(n))].head(5)
    taste = Taste([Signal("saved", r["id"], r["name"], "", "homemade") for _, r in rows.iterrows()])
    plain = kitchen.discover(sort="for_you", taste=taste, diversity=False).head(24).assign(brand="")
    spread = kitchen.discover(sort="for_you", taste=taste).head(24).assign(brand="")
    assert neighbours_sharing(spread) < neighbours_sharing(plain)


def test_homemade_ideas_rarely_share_a_name_word(kitchen, monkeypatch):
    def shared_pairs():
        n = 0
        for seed in range(60):
            ws = [words(x) for x in kitchen.suggest(diets=[], allergies=[], goals=[], limit=3, seed=seed)["name"]]
            n += sum(bool(a & b) for i, a in enumerate(ws) for b in ws[i + 1:])
        return n
    with_penalty = shared_pairs()
    plain = Catalogue.diverse
    monkeypatch.setattr(Catalogue, "diverse", staticmethod(lambda pool, limit, seed, penalties=True: plain(pool, limit, seed, False)))
    assert with_penalty < shared_pairs() / 2


# ---------- healthier swaps ----------
def test_swap_reasons_use_the_real_numbers():
    this = {"sugars": 20.0, "saturated_fat": 5.0, "salt": 0.9, "energy_kcal": 480.0, "fiber": None, "proteins": 6.0}
    swap = {"sugars": 12.0, "saturated_fat": 4.8, "salt": 0.6, "energy_kcal": 450.0, "fiber": 3.0, "proteins": 6.0}
    why = swap_why(this, "D", swap, "B")
    assert why["text"] == "Grade B vs D. Per 100 g: 40% less sugar and 33% less salt"
    assert why["facts"][0] == {"nutrient": "sugars", "label": "sugar", "unit": "g", "this": 20.0, "swap": 12.0, "change": 40, "text": "40% less sugar"}
    assert why["missing"] == [{"nutrient": "fiber", "label": "fibre", "on": "this"}]  # said, not guessed
    assert swap_why(this, "D", {**this, "sugars": 0.0}, "C")["facts"][0]["text"] == "no sugar"
    flat = swap_why(this, "C", this, "B")
    assert flat["facts"] == [] and flat["text"] == "Grade B vs C. Per 100 g, no single nutrient differs by 10% or more"


def test_swaps_are_better_graded_same_category_and_fit_the_rules(client, cat):
    b = cat.browse
    checked = 0
    for _, row in b[b["predicted_grade"].isin(["D", "E"])].head(25).iterrows():
        r = client.get(f"/api/snacks/{row['code']}", params={"allergy": ["Milk"]}).json()
        for s in r["swaps"]:
            other = cat.get(s["code"])
            assert other["category"] == row["category"]
            assert other["predicted_grade"] < row["predicted_grade"]
            assert cat.constraint_mask_scan(cat.distinct.loc[[s["code"]]], [], ["Milk"]).iloc[0]
            assert s["why"]["text"].startswith(f"Grade {other['predicted_grade']} vs {row['predicted_grade']}")
            for f in s["why"]["facts"]:  # every number is the catalogue's own value
                assert f["this"] == round(float(row[f["nutrient"]]), 2) and f["swap"] == round(float(other[f["nutrient"]]), 2)
            checked += 1
    assert checked >= 10


def test_swaps_endpoint_for_products_and_recipes(client, cat, kitchen):
    code = cat.browse[cat.browse["predicted_grade"] == "E"].iloc[0]["code"]
    r = client.get(f"/api/swaps/{code}").json()
    assert r["grade"] == "E" and r["swaps"]
    best = cat.browse[cat.browse["predicted_grade"] == "A"].iloc[0]["code"]
    assert client.get(f"/api/swaps/{best}").json()["swaps"] == []  # nothing beats an A
    rec = kitchen.recipes[(kitchen.recipes["kind"] == "recipe") & (kitchen.recipes["predicted_grade"] > "A")].iloc[0]
    out = client.get(f"/api/swaps/{rec['id']}").json()
    assert all(s["predicted_grade"] < rec["predicted_grade"] for s in out["swaps"])
    assert client.get("/api/swaps/not-a-snack").status_code == 404


# ---------- collections ----------
def test_collections_list_their_rules_and_counts(client):
    out = client.get("/api/collections", params={"month": 12}).json()
    assert [c["id"] for c in out] == [*COLLECTIONS, "seasonal"]
    for c in out:
        assert c["rule"] and c["title"] and c["count"] >= 0
    assert out[-1]["season"] == "winter" and "parsnip" in out[-1]["rule"]


def test_every_collection_item_meets_its_rule(client, cat):
    def items(cid):
        r = discover(client, collection=cid, limit=48)
        assert r["collection"]["id"] == cid
        return [cat.get(i["code"]) for i in r["items"]]
    nut = lambda row: cat.constraint_mask_scan(cat.distinct.loc[[row["code"]]], [], ["Peanuts", "Tree nuts"]).iloc[0]
    for row in items("high-protein-a"):
        assert 4 * row["proteins"] >= 0.2 * row["energy_kcal"] and row["predicted_grade"] == "A"
    for row in items("under-100-kcal"):
        assert row["serving_g"] * row["energy_kcal"] / 100 < 100
    for row in items("vegan-nut-free"):
        assert row["vegan_label"] and nut(row)
    for row in items("lunchbox"):
        assert nut(row) and row["predicted_grade"] in "AB" and row["serving_g"] <= 50
    assert client.get("/api/discover", params={"collection": "made-up"}).status_code == 422


@pytest.mark.parametrize("month", [1, 4, 7, 10])
def test_seasonal_recipes_use_produce_in_season(client, kitchen, month):
    season, rule, produce = seasonal_collection(month)
    r = discover(client, collection="seasonal", month=month, limit=48)
    assert r["collection"]["season"] == season and r["items"]
    for i in r["items"]:
        text = norm(kitchen.recipes.loc[i["id"], "ingredients_text"])  # "strawberries" -> "strawberry"
        assert any(re.search(rf"\b{norm(p)}\b", text) for p in produce), i["name"]
    year_round = set.intersection(*(set(p) for _, p in SEASONS.values()))
    assert not year_round  # apples, bananas and the like are not a sign of the season


# ---------- Home picks as a GET ----------
def test_picks_get_matches_recommend_and_says_when(client):
    body = {"profile": {"allergies": ["Peanuts"], "goals": ["Eat Healthier"]}, "limit": 5, "seed": 11, "time_of_day": "morning"}
    post = client.post("/api/recommend", json=body).json()
    get = client.get("/api/picks", params={"allergy": "Peanuts", "goal": "Eat Healthier", "limit": 5, "seed": 11,
                                            "time_of_day": "morning"}).json()
    assert [i["name"] for i in get["items"]] == [i["name"] for i in post["items"]]
    assert re.match(r"\d{4}-\d\d-\d\dT", get["generated_at"])


# ---------- category edge cases ----------
@pytest.mark.parametrize("name,expected", [
    ("Organic hit the trail mix", "nuts"), ("Roasted & salted deluxe mixed nuts", "nuts"), ("Sea salt kettle chips", "crisps"),
    ("Waffle pretzels", "crisps"), ("Raisins", "dried-fruit"), ("Meijer, freeze dried apples slices", "dried-fruit"),
    ("Banana chips", "dried-fruit"), ("Chocolate covered almonds", "chocolate"), ("Animal crackers", "biscuits"),
    ("Artisanal Carameled Popcorn", "sweets"), ("Sun dried tomato crackers", "crisps"),
    ("Natural style beef jerky", ""), ("Clean protein bar", ""), ("Performance energy gel", ""), ("Mystery snack", ""),
])
def test_products_tagged_only_snacks_get_a_category_from_their_name(name, expected):
    df = pd.DataFrame({"name": [name], "subgroup": ["unknown"], "categories": ["en:snacks"]})
    assert display_category(df).iloc[0] == expected


def test_products_tagged_only_snacks_can_be_suggested(tmp_path):
    for f in FIXTURES.glob("*.parquet"):
        shutil.copy(f, tmp_path / f.name)
    df = pd.read_parquet(tmp_path / "snacks.parquet")
    base = df[df["name"].str.len() > 3].iloc[0]
    extra = []
    for i, name in enumerate(["Organic trail mix", "Kettle chips, sea salt", "Beef jerky"]):
        r = base.copy()
        r["code"], r["name"], r["group"], r["subgroup"], r["categories"], r["duplicate"] = f"99900000000{i}", name, "unknown", "unknown", "en:snacks", False
        r["countries"], r["energy_kcal"] = "en:united-states", 450.0
        extra.append(r)
    pd.concat([df, pd.DataFrame(extra)], ignore_index=True).to_parquet(tmp_path / "snacks.parquet", index=False)
    cat = Catalogue(NutriScoreModel(), tmp_path)
    assert {"999000000000", "999000000001"} <= set(cat.browse["code"])
    assert "999000000002" not in set(cat.distinct["code"])  # jerky has no Discover category, so it stays out
    assert cat.get("999000000000")["category"] == "nuts"


def test_a_salty_craving_never_gets_sweet_snacks_like_animal_crackers(cat):
    for seed in range(20):
        got = cat.recommend(diets=[], allergies=[], goals=[], craving="salty", limit=5, seed=seed)
        assert set(got["category"]) <= SIDE_CATEGORIES["savoury"], got[["name", "category"]]
        assert not got["name"].str.contains("animal", case=False).any()
    sweet = pd.concat([cat.recommend(diets=[], allergies=[], goals=[], craving="sweet", limit=5, seed=s) for s in range(20)])
    assert set(sweet["category"]) <= SIDE_CATEGORIES["sweet"]
    animal = cat.browse[cat.browse["lname"].str.contains("animal crackers")]
    assert (animal["category"] == "biscuits").all()


@pytest.mark.parametrize("name,blocked", [
    ("Dunnes Stores Wheat Biscuits", True),  # breakfast cereal
    ("Wheat Bisks", True),
    ("Co Op Wholewheat Biscuits", True),
    ("Brown Rice Protein Concentrate, Chocolate Flavor", True),
    ("Frollini di farro spelt wheat biscuits", False),  # cookies
    ("Chocolate digestive biscuits", False),
])
def test_breakfast_cereal_and_supplements_are_not_snacks(name, blocked):
    assert bool(NOT_SNACK_NAMES.search(name)) is blocked
