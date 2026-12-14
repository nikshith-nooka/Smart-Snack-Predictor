"""Run many synthetic profiles through /api/recommend and measure what people would get.

Profiles: 5 diets x 6 allergy sets x 4 goals x 3 exclusions = 360, each asked twice (two seeds); the second
time with a taste (3 saved, 2 logged, 2 dismissed products) so the rules are also checked with personal ranking.

Reported:
- hard-rule violations, checked independently of the app's indexes: diet labels, keto carbs, allergy and
  exclusion words by scanning each pick's own text (Catalogue.constraint_mask_scan / Kitchen.allowed),
  Eat Healthier grades, and dismissed snacks coming back. Must be 0.
- index vs full scan: for every diet x avoid combination the indexed filter must equal the old text scan.
- grade distribution of the picks, near-duplicate rate (pairs of picks in one answer with the same name words
  or the same brand), same-category rate, catalogue coverage, latency p50/p95 of the whole request.
- the same picks with the diversity penalty switched off, for comparison.

Discover "For you" (first page of 24), for strong tastes: 5 snacks sharing one name word saved or logged (five
kinds of almonds), over the 40 most common name words, with and without the spread (Catalogue.spread): near-duplicate
pairs (as above), pairs sharing any name word, neighbours sharing a name word, how much of the page carries the
taste's word, and the mean health score. The same for homemade recipes over recipe name words.

Usage: python -m ml.eval_recs            (from backend/, needs data/processed)
Writes ml/reports/recs_eval.json.
"""
import itertools
import json
import time
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from app import main
from app.taste import brand_key, words

DIETS = [[], ["Vegan"], ["Vegetarian"], ["Gluten-Free"], ["Keto"]]
ALLERGIES = [[], ["Peanuts"], ["Milk"], ["Tree nuts", "Peanuts"], ["Gluten", "Soy"], ["Eggs", "Sesame", "Fish"]]
GOALS = [[], ["Eat Healthier"], ["Lose Weight"], ["Gain Muscle"]]
EXCLUSIONS = [[], ["palm oil"], ["coconut"]]
LIMIT = 5
OUT = Path(__file__).resolve().parent / "reports" / "recs_eval.json"


def pairs_rate(items: list[dict], same) -> tuple[int, int]:
    pairs = list(itertools.combinations(items, 2))
    return sum(same(a, b) for a, b in pairs), len(pairs)


def near_dup(a: dict, b: dict) -> bool:
    wa, wb = words(a["name"], a.get("brand") or ""), words(b["name"], b.get("brand") or "")
    return (wa and wa == wb) or a["name"].lower() == b["name"].lower() or \
        (bool(brand_key(a.get("brand") or "")) and brand_key(a.get("brand") or "") == brand_key(b.get("brand") or ""))


def summarise(answers: list[list[dict]], latencies: list[float] | None, pickable: int) -> dict:
    items = [i for a in answers for i in a]
    grades = Counter(i["predicted_grade"] for i in items)
    dup = [pairs_rate(a, near_dup) for a in answers]
    same_cat = [pairs_rate(a, lambda x, y: bool(x.get("category")) and x.get("category") == y.get("category")) for a in answers]
    products = {i["code"] for i in items if i.get("code")}
    out = {
        "answers": len(answers), "items": len(items),
        "grades": {g: round(grades[g] / len(items), 3) for g in "ABCDE"},
        "near_duplicate_pair_rate": round(sum(d for d, _ in dup) / max(1, sum(n for _, n in dup)), 4),
        "answers_with_a_near_duplicate": round(np.mean([d > 0 for d, _ in dup]), 4),
        "same_category_pair_rate": round(sum(d for d, _ in same_cat) / max(1, sum(n for _, n in same_cat)), 4),
        "distinct_products": len(products), "catalogue_coverage": round(len(products) / pickable, 4),
        "with_personal_reason": round(np.mean([bool(i.get("personal_reason")) for i in items]), 3),
    }
    if latencies:
        out["latency_ms"] = {"p50": round(float(np.percentile(latencies, 50)), 1), "p95": round(float(np.percentile(latencies, 95)), 1),
                             "max": round(float(np.max(latencies)), 1)}
    return out


def page_stats(pages: list[tuple[str, pd.DataFrame]]) -> dict:
    """Diversity of Discover pages, each with the taste word it was made for."""
    near, shared, adjacent, share, score = [], [], [], [], []
    for word, df in pages:
        items = [{"name": n, "brand": b} for n, b in zip(df["name"], df.get("brand", pd.Series("", index=df.index)).fillna(""))]
        ws = [words(i["name"], i["brand"]) for i in items]
        near.append(pairs_rate(items, near_dup))
        pairs = list(itertools.combinations(range(len(ws)), 2))
        shared.append((sum(bool(ws[a] & ws[b]) for a, b in pairs), len(pairs)))
        adjacent.append((sum(bool(ws[i] & ws[i + 1]) for i in range(len(ws) - 1)), max(0, len(ws) - 1)))
        share.append(np.mean([word in w for w in ws]) if ws else 0)
        score.append(df["health_score"].mean())
    rate = lambda xs: round(sum(d for d, _ in xs) / max(1, sum(n for _, n in xs)), 4)
    return {"pages": len(pages), "near_duplicate_pair_rate": rate(near), "shared_word_pair_rate": rate(shared),
            "neighbours_sharing_a_word": rate(adjacent), "page_share_with_taste_word": round(float(np.mean(share)), 3),
            "mean_health_score": round(float(np.mean(score)), 1)}


def discover_diversity(client, cat, k) -> dict:
    """First page of Discover "For you" for strong single-word tastes, with and without the spread."""
    from app.schemas import TasteSignals
    rng = np.random.default_rng(1)
    out, lat = {}, []
    for kind in ("packaged", "homemade"):
        pool = cat.browse if kind == "packaged" else k.recipes[k.recipes["kind"] == "recipe"]
        brands = pool["brand"] if kind == "packaged" else pd.Series("", index=pool.index)
        pw = [words(n, b) for n, b in zip(pool["name"], brands)]
        counts = Counter(w for ws in pw for w in ws)
        top = [w for w, c in counts.most_common(60) if c >= 6][:40]
        ids = pool["code"].to_numpy() if kind == "packaged" else pool["id"].to_numpy()
        on, off = [], []
        for w in top:
            having = [i for i, ws in zip(ids, pw) if w in ws]
            pick = rng.choice(having, 5, replace=False).tolist()
            sig = TasteSignals(saved=pick[:3], logged=pick[3:])
            taste = main.taste_of(sig)
            if kind == "packaged":
                on.append((w, cat.discover(sort="for_you", taste=taste).head(24)))
                off.append((w, cat.discover(sort="for_you", taste=taste, diversity=False).head(24)))
                t = time.perf_counter()
                client.get("/api/discover", params={"sort": "for_you", "limit": 24, "saved": sig.saved, "logged": sig.logged})
                lat.append((time.perf_counter() - t) * 1000)
            else:
                on.append((w, k.discover(sort="for_you", taste=taste).head(24)))
                off.append((w, k.discover(sort="for_you", taste=taste, diversity=False).head(24)))
        out[kind] = {"taste_words": top, "with_spread": page_stats(on), "without_spread": page_stats(off)}
    out["packaged"]["latency_ms"] = {"p50": round(float(np.percentile(lat, 50)), 1), "p95": round(float(np.percentile(lat, 95)), 1)}
    return out


def main_() -> None:
    with TestClient(main.app) as client:
        cat, k = main.state["cat"], main.state["kitchen"]
        d = cat.distinct
        pickable = int((cat.pickable & d["english"].to_numpy()).sum())
        rng = np.random.default_rng(0)
        browse_codes = cat.browse["code"].to_numpy()

        # Index vs full text scan, and the A/B counts the Eat Healthier rule depends on (from the scan).
        mismatches, healthy_n = 0, {}
        for diets, allergies, excl in itertools.product(DIETS, ALLERGIES, EXCLUSIONS):
            avoid = list(dict.fromkeys(allergies + excl))
            scan = cat.constraint_mask_scan(d, diets, avoid).to_numpy()
            mismatches += int((scan != cat.allowed(diets, avoid)).sum())
            healthy_n[(tuple(diets), tuple(avoid))] = int((scan & cat.pickable & d["predicted_grade"].isin(["A", "B"]).to_numpy()).sum())

        violations: list[dict] = []
        answers, lat, plain_answers = [], [], []
        for n, (diets, allergies, goals, excl) in enumerate(itertools.product(DIETS, ALLERGIES, GOALS, EXCLUSIONS)):
            avoid = list(dict.fromkeys(allergies + excl))
            for personal in (False, True):
                taste = {}
                if personal:
                    s = rng.choice(browse_codes, 7, replace=False).tolist()
                    taste = {"saved": s[:3], "logged": s[3:5], "dismissed": s[5:]}
                body = {"profile": {"dietaryPreferences": diets, "allergies": allergies, "goals": goals, "exclusions": excl},
                        "limit": LIMIT, "seed": 2 * n + personal, "taste": taste}
                t = time.perf_counter()
                r = client.post("/api/recommend", json=body)
                lat.append((time.perf_counter() - t) * 1000)
                items = r.json()["items"]
                answers.append(items)
                for i in items:
                    why = []
                    if i["kind"] == "product":
                        row = d.loc[[i["code"]]]
                        if not cat.constraint_mask_scan(row, diets, avoid).iloc[0]:
                            why.append("diet or avoid list")
                        if "Eat Healthier" in goals and healthy_n[(tuple(diets), tuple(avoid))] >= LIMIT and i["predicted_grade"] not in "AB":
                            why.append("Eat Healthier grade")
                    else:
                        row = k.recipes.loc[[i["id"]]]
                        if not k.allowed(row, diets, avoid).iloc[0]:
                            why.append("diet or avoid list (recipe)")
                    if (i.get("code") or i.get("id")) in taste.get("dismissed", []):
                        why.append("dismissed snack came back")
                    if why:
                        violations.append({"profile": body["profile"], "snack": i["name"], "rules": why})
                if not personal:  # the same products without the diversity penalty
                    rows = cat.recommend(diets=diets, allergies=avoid, goals=goals, limit=LIMIT - sum(i["kind"] != "product" for i in items),
                                         seed=2 * n, diversity=False)
                    plain_answers.append([{"code": r_["code"], "name": r_["name"], "brand": r_["brand"], "category": r_["category"],
                                           "predicted_grade": r_["predicted_grade"]} for _, r_ in rows.iterrows()])

        products_only = [[i for i in a if i["kind"] == "product"] for a in answers[::2]]
        report = {
            "profiles": len(answers) // 2, "requests": len(answers), "limit": LIMIT,
            "hard_rule_violations": len(violations), "violation_examples": violations[:10],
            "index_vs_scan_mismatched_rows": mismatches, "index_vs_scan_combinations": len(healthy_n),
            "all": summarise(answers, lat, pickable),
            "without_taste": summarise(answers[::2], lat[::2], pickable),
            "with_taste": summarise(answers[1::2], lat[1::2], pickable),
            "products_with_diversity": summarise(products_only, None, pickable),
            "products_without_diversity": summarise(plain_answers, None, pickable),
            "pickable_english_products": pickable,
            "discover_for_you": discover_diversity(client, cat, k),
        }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k_: v for k_, v in report.items() if k_ != "violation_examples"}, indent=2))


if __name__ == "__main__":
    main_()
