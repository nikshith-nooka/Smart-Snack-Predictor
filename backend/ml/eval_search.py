"""Measure Discover search on the committed query set (ml/search_queries.json): precision@10 and latency.

  before: the old search. Every query word must be a substring of the name or brand, best grade first.
  after:  GET /api/discover?q=...&sort=relevance (typo fixes, synonyms, brand and ingredient matches,
          "without X" through the avoid list, ranking that blends the match with the grade).

Relevance is judged by the rules written next to each query (see "about" in the query file), applied to the
product's own catalogue fields, never by the search code. precision@10 = relevant results in the first 10 / 10,
so a query that returns fewer than 10 results can't score full marks. Latency is the whole request in process
(after: through the API; before: the old filter and sort only), 5 runs per query after a warm-up.

Usage: python -m ml.eval_search      (from backend/, needs data/processed)
Writes ml/reports/search_eval.json.
"""
import json
import re
import time
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

from app import main

HERE = Path(__file__).resolve().parent
QUERIES = json.loads((HERE / "search_queries.json").read_text())["queries"]
OUT = HERE / "reports" / "search_eval.json"
RUNS = 5


def starts(words: list[str], text: str) -> bool:
    return any(re.search(rf"\b{re.escape(w)}", text) for w in words)


def relevant(rule: dict, row) -> bool:
    name, brand = str(row["name"]).lower(), str(row["brand"]).lower()
    text = name + " " + str(row["ingredients"]).lower()
    if "name_any" in rule and not starts(rule["name_any"], name):
        return False
    if "name_all" in rule and not all(starts(part.split("|"), name) for part in rule["name_all"]):
        return False
    if "brand_any" in rule and not any(b in brand for b in rule["brand_any"]):
        return False
    if "text_any" in rule and not starts(rule["text_any"], text):
        return False
    if "not_text" in rule and any(w in str(row["allergy_text"]) for w in rule["not_text"]):
        return False
    if "label" in rule and not bool(row[rule["label"]]):
        return False
    return True


def old_search(cat, q: str):
    """The search as it was before: substring AND over name + brand, one row per name, best grade first."""
    df = cat.browse
    for t in q.lower().split():
        df = df[df["search"].str.contains(t, regex=False)]
    df = df.drop_duplicates(subset="lname")
    return df.sort_values(["health_score"], ascending=False, kind="stable")


def main_() -> None:
    with TestClient(main.app) as client:
        cat = main.state["cat"]
        rows, lat_before, lat_after = [], [], []
        for item in QUERIES:
            q = item["q"]
            old_search(cat, q)
            client.get("/api/discover", params={"q": q, "sort": "relevance", "limit": 10})  # warm-up
            for _ in range(RUNS):
                t = time.perf_counter()
                before = old_search(cat, q).head(10)
                lat_before.append((time.perf_counter() - t) * 1000)
                t = time.perf_counter()
                r = client.get("/api/discover", params={"q": q, "sort": "relevance", "limit": 10}).json()
                lat_after.append((time.perf_counter() - t) * 1000)
            after = [cat.get(i["code"]) for i in r["items"]]
            p_before = sum(relevant(item, cat.distinct.loc[c]) for c in before["code"]) / 10
            p_after = sum(relevant(item, cat.distinct.loc[row["code"]]) for row in after) / 10
            rows.append({"q": q, "type": item["type"], "p10_before": p_before, "p10_after": p_after,
                         "results_before": int(len(old_search(cat, q))), "results_after": r["total"], "understood": r["search"],
                         "top3_after": [row["name"] for row in after[:3]]})
        pct = lambda xs, p: round(float(np.percentile(xs, p)), 1)
        by_type = {}
        for t in dict.fromkeys(r["type"] for r in rows):
            sub = [r for r in rows if r["type"] == t]
            by_type[t] = {"queries": len(sub), "p10_before": round(np.mean([r["p10_before"] for r in sub]), 3),
                          "p10_after": round(np.mean([r["p10_after"] for r in sub]), 3)}
        report = {
            "queries": len(rows),
            "precision_at_10": {"before": round(np.mean([r["p10_before"] for r in rows]), 3),
                                "after": round(np.mean([r["p10_after"] for r in rows]), 3)},
            "by_type": by_type,
            "latency_ms": {"before": {"p50": pct(lat_before, 50), "p95": pct(lat_before, 95)},
                           "after": {"p50": pct(lat_after, 50), "p95": pct(lat_after, 95), "max": pct(lat_after, 100)}},
            "per_query": rows,
        }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k != "per_query"}, indent=2))
    for r in rows:
        print(f"{r['q']:26} {r['p10_before']:.1f} -> {r['p10_after']:.1f}   {r['top3_after']}")


if __name__ == "__main__":
    main_()
