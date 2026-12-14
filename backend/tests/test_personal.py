"""Personal taste, diversity, the avoid-list index and display categories, on the small fixture catalogue."""
import os
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.catalogue import Catalogue, allergy_conflicts, display_category
from app.taste import Signal, Taste, words

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SEEDS = range(40)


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


def signal(cat: Catalogue, kind: str, code: str) -> Signal:
    r = cat.get(code)
    return Signal(kind, code, r["name"], r["brand"], r["category"])


def picks(cat, taste=None, **kw):
    """Every product picked over many seeds (5 a time)."""
    args = dict(diets=[], allergies=[], goals=[], limit=5) | kw
    return pd.concat([cat.recommend(seed=s, taste=taste, **args) for s in SEEDS])


def nuts_code(cat) -> str:
    b = cat.browse
    return b[(b["category"] == "nuts") & b["name"].str.contains("Peanut", case=False)].iloc[0]["code"]


# ---------- taste changes the order ----------
@pytest.mark.parametrize("kind", ["saved", "logged"])
def test_a_saved_or_logged_snack_lifts_similar_ones(cat, kind):
    code = nuts_code(cat)
    before = (picks(cat)["category"] == "nuts").mean()
    taste = Taste([signal(cat, kind, code)])
    after = (picks(cat, taste)["category"] == "nuts").mean()
    assert after > before
    # Discover "for you": the top of the list shares something with the snack
    top = cat.discover(sort="for_you", taste=taste).head(10)
    best = cat.discover(sort="best").head(10)
    shares = lambda df: sum(taste.raw(r["name"], r["brand"], r["category"]) > 0 for _, r in df.iterrows())
    assert shares(top) > shares(best)


def test_dismissed_never_returns_and_pushes_its_kind_down(cat):
    base = picks(cat)
    gone = base["code"].value_counts().index[0]  # the most often picked product
    taste = Taste([signal(cat, "dismissed", gone)])
    after = picks(cat, taste)
    assert gone not in set(after["code"])
    assert gone not in set(cat.discover(sort="for_you", taste=taste)["code"])
    kind = cat.get(gone)["category"]
    assert (after["category"] == kind).mean() <= (base["category"] == kind).mean()


def test_taste_bonus_is_capped_below_a_grade_step():
    t = Taste([Signal("saved", str(i), "Salted almonds", "Brand", "nuts") for i in range(50)])
    assert 0 < Taste.bonus(t.raw("Salted almonds", "Brand", "nuts")) <= 0.1 < 0.7 * 25 / 100


# ---------- the rules always win ----------
def test_liking_a_peanut_snack_never_brings_peanuts_back(cat):
    code = nuts_code(cat)
    taste = Taste([signal(cat, k, code) for k in ("saved", "logged", "logged", "viewed")])
    got = picks(cat, taste, allergies=["peanuts"], diets=["Vegetarian"], goals=["Eat Healthier"])
    assert len(got)
    assert all(not allergy_conflicts(r, ["peanuts"]) for _, r in got.iterrows())
    assert got["vegetarian"].all()
    healthy = cat.distinct[cat.allowed(["Vegetarian"], ["peanuts"]) & cat.distinct["predicted_grade"].isin(["A", "B"]).to_numpy()]
    if len(healthy) >= 5:
        assert got["predicted_grade"].isin(["A", "B"]).all()


def test_index_matches_a_full_scan(cat):
    d = cat.distinct
    for avoid in (["peanuts"], ["milk", "eggs"], ["tree nuts", "gluten"], ["palm oil"], ["coconut", "soy"], ["sesame", "ei-"],
                  ["sea salt", "e"], ["wheat flour"], ["Shellfish", "Fish"]):
        for diets in ([], ["Vegan"], ["Keto", "Gluten-Free"]):
            assert (cat.constraint_mask(d, diets, avoid) == cat.constraint_mask_scan(d, diets, avoid)).all(), (avoid, diets)


# ---------- diversity ----------
def pool(rows):
    return pd.DataFrame(rows, columns=["name", "brand", "category", "rank"])


def test_diversity_penalty_spreads_brands_categories_and_names():
    rows = [(f"Salted almonds {i}", "Nutty Co", "nuts", 0.95) for i in range(8)] + \
           [("Almonds natural", "Other", "nuts", 0.94), ("Natural almonds", "Third", "nuts", 0.94)] + \
           [("Rice crackers", "Crunch", "crisps", 0.85), ("Dried mango", "Sun", "dried-fruit", 0.85),
            ("Oat biscuits", "Bake", "biscuits", 0.85), ("Fruit gums", "Chew", "sweets", 0.85)]
    p = pool(rows)
    for seed in range(30):
        got = Catalogue.diverse(p, 5, seed)
        assert got["brand"].duplicated().sum() == 0
        assert (got["category"] == "nuts").sum() <= 2
        assert sum(frozenset(words(n)) == frozenset({"almond", "natural"}) for n in got["name"]) <= 1
    plain = [Catalogue.diverse(p, 5, s, penalties=False) for s in range(30)]
    assert np.mean([g["brand"].duplicated().sum() for g in plain]) > 1


def test_without_penalties_the_odds_follow_rank():
    p = pool([("A thing", "x", "", 0.9), ("B thing", "y", "", 0.45)])
    first = [Catalogue.diverse(p, 1, s, penalties=False).iloc[0]["name"] for s in range(2000)]
    share = first.count("A thing") / len(first)
    assert abs(share - 0.9 ** 4 / (0.9 ** 4 + 0.45 ** 4)) < 0.03  # rank^4 odds, as before diversity


# ---------- reasons name the real signal ----------
def test_reasons_come_from_the_signal_used():
    labels = {"nuts": "Nuts & seeds"}
    t = Taste([Signal("saved", "1", "Natural Almonds", "Blue", "nuts")])
    assert t.reason("Roasted almonds", "Other", "nuts", labels) == "Because you saved Natural Almonds"
    assert t.reason("Fruit gums", "Chew", "sweets", labels) is None
    t = Taste([Signal("viewed", "1", "Natural Almonds", "", "nuts")])
    assert t.reason("Roasted almonds", "", "nuts", labels) == "Because you looked at Natural Almonds"
    t = Taste([Signal("logged", "1", "Cashews", "", "nuts"), Signal("logged", "2", "Pistachio kernels", "", "nuts")])
    assert t.reason("Brazil kernels", "", "nuts", labels) in {"Because you logged Pistachio kernels", "You often pick nuts & seeds"}
    assert t.reason("Hazelnut", "", "nuts", labels) == "You often pick nuts & seeds"
    t = Taste([Signal("dismissed", "1", "Natural Almonds", "", "nuts")])
    assert t.reason("Roasted almonds", "", "nuts", labels) is None


def test_vectorised_taste_matches_row_by_row(cat):
    code = nuts_code(cat)
    t = Taste([signal(cat, "saved", code), signal(cat, "dismissed", cat.browse.iloc[3]["code"])])
    d = cat.distinct.head(200)
    fast = cat.taste_raw(t, d["pos"].to_numpy())
    slow = np.array([t.raw(r["name"], r["brand"], r["category"]) for _, r in d.iterrows()])
    assert np.allclose(fast, slow, atol=1e-5) or (np.abs(fast - slow) > 1e-5).mean() < 0.02  # a name with "nut" and "nuts" counts twice


# ---------- API ----------
def test_recommend_and_discover_carry_reasons(client, cat):
    code = nuts_code(cat)
    body = {"profile": {}, "limit": 5, "seed": 3, "taste": {"saved": [code], "logged": [code]}}
    r = client.post("/api/recommend", json=body).json()
    assert any(i.get("personal_reason") for i in r["items"])
    assert any("nudged" in x for x in r["rules_applied"])
    plain = client.post("/api/recommend", json={"profile": {}, "limit": 5, "seed": 3}).json()
    assert not any(i.get("personal_reason") for i in plain["items"])
    d = client.get(f"/api/discover?sort=for_you&saved={code}&limit=5").json()
    assert d["items"][0]["personal_reason"]
    assert all(i["category"] for i in d["items"])


def test_taste_summary_and_bad_ids(client, cat):
    code = nuts_code(cat)
    s = client.post("/api/taste", json={"saved": [code], "logged": [code], "dismissed": [cat.browse.iloc[0]["code"]]}).json()
    assert s["counts"] == {"saved": 1, "logged": 1, "viewed": 0, "dismissed": 1}
    assert s["categories"][0]["label"] == "Nuts & seeds" and s["categories"][0]["from"]
    assert s["fewer"]
    assert client.post("/api/taste", json={"saved": ["../etc"]}).status_code == 422
    assert client.post("/api/taste", json={"saved": ["1"] * 51}).status_code == 422
    assert client.post("/api/taste", json={"saved": ["nope-not-a-snack"]}).json()["counts"]["saved"] == 0


# ---------- display categories ----------
@pytest.mark.parametrize("name,subgroup,tags,expected", [
    ("Umeya, Nori Rice Crackers", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes,en:puffed-rice-cakes", "crisps"),
    ("Popped edamame chips, sea salt", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes", "crisps"),
    ("Seaweed wrapped rice cracker", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes", "crisps"),
    ("Peppercorn Brown Rice Crackers", "Biscuits and cakes", "en:snacks,en:salty-snacks,en:biscuits-and-cakes,en:crackers-appetizers", "crisps"),
    ("Pear Sauce", "Sweets", "en:plant-based-foods,en:spreads,en:sweet-spreads,en:fruit-and-vegetable-preserves", "dried-fruit"),
    ("Apple + Pear Sauce", "Sweets", "en:snacks", "dried-fruit"),
    ("Roundy's, applesauce, raspberry", "Fruits", "en:snacks,en:compotes,en:applesauces", "dried-fruit"),
    ("Apple applesauce dairy free muffin", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes", "biscuits"),
    ("Kavli, golden rye crispbread", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes", "crisps"),
    ("Graham crackers", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes", "biscuits"),
    ("Chocolate chip cookies", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits", "biscuits"),
    ("Haetae, Korean Traditional Roll Cookies, Seaweed", "Biscuits and cakes", "en:snacks,en:sweet-snacks,en:biscuits-and-cakes", "biscuits"),
    ("Animal crackers Chocolate", "Appetizers", "en:snacks,en:salty-snacks,en:appetizers,en:crackers-appetizers", "biscuits"),
    ("Chase Candy Company, Cherry Slices", "Appetizers", "en:snacks,en:salty-snacks,en:appetizers", "sweets"),
    ("Sea salt potato chips", "Appetizers", "en:snacks,en:salty-snacks,en:crisps", "crisps"),
    ("Dry roasted peanuts", "Nuts", "en:nuts", "nuts"),
    ("Fruit pastilles", "Sweets", "en:snacks,en:confectioneries", "sweets"),
    ("Mystery snack", "unknown", "en:snacks", ""),
])
def test_display_category(name, subgroup, tags, expected):
    df = pd.DataFrame({"name": [name], "subgroup": [subgroup], "categories": [tags]})
    assert display_category(df).iloc[0] == expected
