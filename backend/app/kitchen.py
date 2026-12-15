"""Homemade snacks: the USDA MyPlate Kitchen recipe base, typical-ingredient estimates for snacks no
public table covers, and USDA foods "as eaten". Free-text lookup across all of them and the catalogue.

Grades come from the same Nutri-Score model as products; every other step here is a written rule.
"""
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer

from app.catalogue import CRAVING_NUTRIENTS, CRAVINGS, NUTRIENTS, Catalogue, allergen_tags, allergy_conflicts, preference, swap_why
from app.models import NutriScoreModel, reason_text
from app.search import Matcher, Query, parse, relevance
from app.taste import Taste

RECIPES = Path(__file__).resolve().parents[1] / "recipes"
PROCESSED = Path(__file__).resolve().parents[1] / "data" / "processed"

# Lookup thresholds (cosine similarity of TF-IDF vectors, 0-1), checked on hand-made queries in tests.
GOOD_MATCH = 0.75   # take the first source, in priority order, that reaches this
CLOSE_MATCH = 0.35  # otherwise the best match above this, shown as "Closest match"

# English allergen words for recipe ingredients (word starts), mapped to Open Food Facts tags.
RECIPE_ALLERGENS = {
    "en:milk": r"milk|cheese|yogh?urt|butter(?!nut)|cream|whey|ghee|paneer|queso|ricotta|mozzarella|cheddar|parmesan|feta",
    "en:gluten": r"(?<!rice )(?<!almond )(?<!corn )(?<!coconut )(?<!chickpea )flour|wheat|bread|tortilla|pasta|cracker|oat|"
                 r"barley|rye|couscous|bulgur|pita|bagel|muffin|graham|pretzel|noodle|biscuit|crumb|panko|semolina|cereal|granola|roll",
    "en:eggs": r"eggs?\b|mayonnaise",
    "en:peanuts": r"peanut",
    "en:nuts": r"almond|walnut|pecan|cashew|pistachio|hazelnut|macadamia|nut butter|mixed nuts",
    "en:soybeans": r"soy|tofu|edamame|miso",
    "en:sesame-seeds": r"sesame|tahini",
    "en:fish": r"fish|tuna|salmon|sardine|anchov|tilapia|cod\b",
    "en:crustaceans": r"shrimp|prawn|crab|lobster",
}
MEAT = re.compile(r"\b(?:chicken|beef|pork|turkey|ham|bacon|sausage|pepperoni|salami|fish|tuna|salmon|sardine|anchov|"
                  r"shrimp|prawn|crab|lobster|gelatin|lard|meat)", re.I)
ANIMAL = re.compile(r"\b(?:milk|cheese|yogh?urt|butter(?!nut)|cream|whey|ghee|paneer|queso|ricotta|egg|honey|mayonnaise)", re.I)
# Pantry staples a recipe may use without the user listing them.
STAPLES = re.compile(r"\b(?:water|ice|salt|pepper|oil|cooking spray|nonstick spray|cinnamon|nutmeg|cumin|paprika|chili powder|"
                     r"garlic powder|onion powder|oregano|basil|thyme|parsley flakes|italian seasoning|seasoning|spices?|"
                     r"dried herbs|vanilla|extract|baking soda|baking powder|cloves?, ground|ginger, ground|turmeric|allspice)\b", re.I)
UNIT_WORDS = (r"\b(?:cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|g|quarts?|pints?|cans?|packages?|"
              r"pkg|slices?|cloves?|pinch|dash|medium|large|small|whole|containers?|jars?|bags?|boxes?|bunch|stalks?|heads?|"
              r"sprigs?|pieces?|fluid|fl|of)\b")
DESCRIPTORS = (r"\b(?:chopped|diced|sliced|minced|fresh|frozen|canned|drained|rinsed|peeled|cored|shredded|grated|cooked|"
               r"uncooked|low-fat|lowfat|fat-free|nonfat|reduced-fat|reduced-sodium|low-sodium|no-salt-added|unsalted|plain|"
               r"lightly|finely|thinly|coarsely|cut|into|halved|quartered|optional|divided|ripe|packed|softened|melted|"
               r"beaten|thawed|crushed|ground|dried|prepared|mixed|assorted|about|or|and|a|an|the|to|taste|for|serving|"
               r"each|vanilla|unsweetened|sweetened|natural|organic|light|creamy|crunchy|smooth|old-fashioned|quick|rolled)\b")


# "Seasonal homemade": produce typically in season in the US, by season, from the USDA SNAP-Ed Seasonal Produce
# Guide. Produce listed in all four seasons (apples, bananas, carrots, celery, lemons...) is left out, so the
# collection changes with the season. Words are matched against each recipe's core ingredients (spices excluded).
SEASONS = {
    "winter": ("December to February", ["avocado", "beet", "brussels sprout", "cabbage", "collard green", "grapefruit", "kale",
                                        "kiwi", "leek", "orange", "parsnip", "pear", "pineapple", "potato", "pumpkin", "rutabaga",
                                        "sweet potato", "turnip", "winter squash"]),
    "spring": ("March to May", ["apricot", "asparagus", "avocado", "broccoli", "cabbage", "collard green", "garlic", "kale", "kiwi",
                                "lettuce", "lime", "mushroom", "onion", "pea", "pineapple", "radish", "rhubarb", "spinach",
                                "strawberry", "swiss chard", "turnip"]),
    "summer": ("June to August", ["apricot", "avocado", "beet", "bell pepper", "blackberry", "blueberry", "cantaloupe", "cherry",
                                  "corn", "cucumber", "eggplant", "garlic", "green bean", "honeydew", "lima bean", "lime", "mango",
                                  "okra", "peach", "plum", "raspberry", "strawberry", "summer squash", "tomatillo", "tomato",
                                  "watermelon", "zucchini"]),
    "autumn": ("September to November", ["beet", "bell pepper", "broccoli", "brussels sprout", "cabbage", "cauliflower",
                                         "collard green", "cranberry", "garlic", "ginger", "grape", "green bean", "kale", "kiwi",
                                         "lettuce", "lime", "mango", "mushroom", "onion", "parsnip", "pear", "pea", "pineapple",
                                         "potato", "pumpkin", "radish", "raspberry", "rutabaga", "spinach", "sweet potato",
                                         "swiss chard", "turnip", "winter squash"]),
}
SEASON_OF_MONTH = {12: "winter", 1: "winter", 2: "winter", 3: "spring", 4: "spring", 5: "spring",
                   6: "summer", 7: "summer", 8: "summer", 9: "autumn", 10: "autumn", 11: "autumn"}


def seasonal_collection(month: int) -> tuple[str, str, list[str]]:
    """(season, rule shown in the app, produce words) for a month (1-12)."""
    season = SEASON_OF_MONTH[month]
    months, produce = SEASONS[season]
    rule = (f"Homemade recipes that use at least one fruit or vegetable typically in season in the US in {season} "
            f"({months}): {', '.join(produce)}. Based on the USDA SNAP-Ed Seasonal Produce Guide; produce sold all year "
            "(apples, bananas, carrots, celery, lemons) is not counted.")
    return season, rule, produce


def norm(s: str) -> str:
    """Lower case, letters only, simple plural -> singular ("berries" -> "berry", "apples" -> "apple")."""
    out = []
    for w in re.findall(r"[a-z]+", s.lower()):
        if len(w) > 4 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 3 and w.endswith("es") and w[-3] in "sxh":
            w = w[:-2]
        elif len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.append(w)
    return " ".join(out)


def core_ingredient(line: str) -> str:
    """'1 1/2 cups low-fat vanilla yogurt (or plain)' -> 'yogurt'."""
    s = re.sub(r"\(.*?\)", " ", line.lower()).split(",")[0]
    s = re.sub(r"[\d/½⅓⅔¼¾⅛.]+", " ", s)
    s = re.sub(UNIT_WORDS, " ", s)
    s = re.sub(DESCRIPTORS, " ", s)
    return norm(s)


def tags_from_text(text: str) -> str:
    return ",".join(t for t, rx in RECIPE_ALLERGENS.items() if re.search(rf"\b(?:{rx})", text, re.I))


class Kitchen:
    def __init__(self, model: NutriScoreModel, cat: Catalogue, recipes: Path = RECIPES, processed: Path = PROCESSED):
        self.model, self.cat = model, cat
        rec = json.loads((recipes / "recipes.json").read_text()) if (recipes / "recipes.json").exists() else []
        est = json.loads((recipes / "estimates.json").read_text())
        rows = [{"id": r["id"], "kind": "recipe", **r} for r in rec] + [{"kind": "estimate", **e} for e in est]
        df = pd.DataFrame(rows)
        for n in NUTRIENTS[:-1]:  # the last one, fruits_veg_legumes, is its own field
            df[n] = df["per_100g"].map(lambda d: d.get(n)).astype(float)
        df["fruits_veg_legumes"] = df["fruits_veg_legumes"].astype(float)
        df["ingredients_text"] = df["ingredients"].map(lambda xs: "; ".join(xs).lower())
        df["allergens"] = df["ingredients_text"].map(tags_from_text)
        df["vegetarian"] = ~df["ingredients_text"].str.contains(MEAT)
        df["vegan"] = df["vegetarian"] & ~df["ingredients_text"].str.contains(ANIMAL)
        df["gluten_free"] = ~df["allergens"].str.contains("en:gluten")
        df["cores"] = df["ingredients"].map(lambda xs: [core_ingredient(x) for x in xs])
        self.recipes = self.grade(df).set_index("id", drop=False)
        home = self.recipes[self.recipes["kind"] == "recipe"]
        self.matcher = Matcher(home["name"], None, home["ingredients_text"])  # rows in the same order as discover's

        foods = pd.concat([pd.read_parquet(processed / "dishes.parquet").assign(source="USDA FoodData Central (FNDDS)"),
                           cat.foods.drop(columns=["lname"], errors="ignore").assign(source="USDA FoodData Central (SR Legacy)")],
                          ignore_index=True)
        foods = foods.drop_duplicates(subset="name").reset_index(drop=True)
        foods["id"] = "usda-" + foods["fdc_id"].astype(str)
        self.foods = self.grade(foods).set_index("id", drop=False)

        # One TF-IDF space for every name; each source keeps its own rows.
        products = cat.df[cat.df["english"] & ~cat.df["duplicate"]]
        self.products = products
        self.vec = TfidfVectorizer(preprocessor=norm, ngram_range=(1, 2), sublinear_tf=True)
        self.vec.fit(pd.concat([self.recipes["name"], self.foods["name"], products["name"]]))
        self.X = {"recipe": self.vec.transform(self.recipes["name"].map(norm)),
                  "product": self.vec.transform(products["name"].map(norm)),
                  "food": self.vec.transform(self.foods["name"].map(lambda n: norm(re.sub(r",\s*(?:NFS|NS as to .*)$", "", n, flags=re.I)))),
                  # "Apple, raw" should answer "apple": the name before the first comma counts too.
                  "food_head": self.vec.transform(self.foods["name"].map(lambda n: norm(n.split(",")[0])))}

    def grade(self, df: pd.DataFrame) -> pd.DataFrame:
        s = self.model.summarize(self.model.proba(self.model.frame(df[NUTRIENTS])))
        return df.assign(predicted_grade=s["grade"], health_score=s["score"])

    # ---------- lookup ----------
    def best(self, source: str, q: str) -> tuple[int, float]:
        sims = (self.X[source] @ self.vec.transform([norm(q)]).T).toarray().ravel()
        if source == "product":  # prefer the plain product: "Oreo" before "Oreo thins mint limited edition"
            sims = sims - self.products["name"].str.len().to_numpy() / 1000
        if source == "food":  # the name before the first comma counts too; prefer general entries and raw foods
            head = (self.X["food_head"] @ self.vec.transform([norm(q)]).T).toarray().ravel() - 0.03
            sims = np.maximum(sims, head) + self.foods["name"].str.contains(r", NFS$|\braw\b").to_numpy() * 0.02
        i = int(sims.argmax()) if len(sims) else -1
        return i, float(sims[i]) if i >= 0 else 0.0

    def resolve(self, q: str, sources=("recipe", "food", "product")) -> dict | None:
        """Best match for free text: the first source (recipes, then USDA foods, then catalogue products) with
        a good match, else the best close match anywhere, else None. Exact recipe and food ids win outright.
        USDA comes before products so a plain name ("popcorn") means the typical food, not one brand's version;
        brand names ("oreo") only match products."""
        q = q.strip()
        if q in self.recipes.index:
            return {"kind": self.recipes.loc[q, "kind"], "row": self.recipes.loc[q], "score": 1.0}
        if q in self.foods.index:
            return {"kind": "food", "row": self.foods.loc[q], "score": 1.0}
        for src in sources:  # an exact name, in source order ("samosa": our estimate before USDA's)
            df = {"recipe": self.recipes, "food": self.foods}.get(src)
            exact = [] if df is None else df.index[df["name"].str.lower() == q.lower()]
            if len(exact):
                row = df.loc[exact[0]]
                return {"kind": row["kind"] if src == "recipe" else src, "row": row, "score": 1.0}
        hits = []
        for src in sources:
            i, score = self.best(src, q)
            if i < 0:
                continue
            row = {"recipe": self.recipes, "product": self.products, "food": self.foods}[src].iloc[i]
            hits.append({"kind": row["kind"] if src == "recipe" else src, "row": row, "score": min(1.0, score)})
            if score >= GOOD_MATCH:
                return hits[-1]
        top = max(hits, key=lambda h: h["score"], default=None)
        return top if top and top["score"] >= CLOSE_MATCH else None

    # ---------- profile constraints ----------
    def allowed(self, df: pd.DataFrame, diets: list[str], allergies: list[str]) -> pd.Series:
        m = pd.Series(True, index=df.index)
        for diet, col in (("Vegan", "vegan"), ("Vegetarian", "vegetarian"), ("Gluten-Free", "gluten_free")):
            if diet in diets:
                m &= df[col]
        if "Keto" in diets:
            m &= df["carbohydrates"] <= 10
        tags, words = allergen_tags(allergies)
        for t in tags:
            m &= ~df["allergens"].str.contains(t, regex=False)
        if words:
            text = df["ingredients_text"] + " " + df["name"].str.lower()
            m &= ~text.str.contains("|".join(map(re.escape, words)))
        return m

    # ---------- pantry ----------
    def pantry_cover(self, pantry: list[str]) -> pd.DataFrame:
        """Per recipe: which pantry items it uses and whether every non-staple ingredient is covered."""
        items = [(p, set(norm(p).split())) for p in pantry if norm(p)]
        rows = []
        for rid, r in self.recipes[self.recipes["kind"] == "recipe"].iterrows():
            used, covered = [], True
            for line, core in zip(r["ingredients"], r["cores"]):
                words = set(core.split())
                hit = [p for p, pw in items if words and (pw <= words or words <= pw)]
                used += hit
                if not hit and not STAPLES.search(line) and words:
                    covered = False
            rows.append({"id": rid, "uses": list(dict.fromkeys(used)), "covered": covered and bool(used)})
        return pd.DataFrame(rows, columns=["id", "uses", "covered"]).set_index("id")

    def pantry_recipes(self, pantry: list[str], diets: list[str], allergies: list[str], limit: int = 5) -> pd.DataFrame:
        cover = self.pantry_cover(pantry)
        df = self.recipes.loc[cover.index[cover["covered"].to_numpy(dtype=bool)]]
        df = df[self.allowed(df, diets, allergies)]
        return df.assign(uses=cover["uses"].reindex(df.index)).sort_values("health_score", ascending=False).head(limit)

    # ---------- suggestions ----------
    def suggest(self, *, diets, allergies, goals, pantry=(), craving="", activity="", mood="", time_of_day=None,
                limit=2, seed=0, taste: Taste | None = None) -> pd.DataFrame:
        """Homemade ideas: recipes fully covered by the pantry first, then the best-ranked recipes.
        Taste (see app.taste) leaves out recipes marked "not for me" and nudges the rank like it does for products."""
        df = self.recipes[self.recipes["kind"] == "recipe"]
        df = df[self.allowed(df, diets, allergies)]
        if taste:
            df = df[~df["id"].isin(taste.dismissed)]
        if "Eat Healthier" in goals:  # same rule as the catalogue: A and B only, when there are enough
            healthy = df[df["predicted_grade"].isin(["A", "B"])]
            df = healthy if len(healthy) >= limit else df
        c = craving.lower()
        patterns = [p for w, p in CRAVINGS.items() if w in c]
        free = [w for w in re.findall(r"[a-z]{4,}", c) if w not in CRAVINGS and w not in {"something", "anything"}]
        if patterns or free:
            text = df["name"].str.lower() + " " + df["ingredients_text"]
            df = df[text.str.contains("|".join(patterns + free))]
            for w, keep in CRAVING_NUTRIENTS.items():
                if w in c and w != "chocolate":
                    df = df[keep(df)]
        if df.empty:
            return df.assign(uses=[])
        rank = 0.7 * df["health_score"] / 100 + 0.3 * preference(df, goals, activity, mood, time_of_day)
        if taste:
            rank = rank + Taste.bonus(np.array([taste.raw(n, "", "homemade") for n in df["name"]]))
        cover = self.pantry_cover(list(pantry)) if pantry else None
        uses = cover["uses"].reindex(df.index) if cover is not None else pd.Series([[]] * len(df), index=df.index)
        full = cover["covered"].reindex(df.index).fillna(False).astype(bool) if cover is not None else pd.Series(False, index=df.index)
        df = df.assign(rank=rank, uses=uses, full=full)
        first = df[df["full"]].sort_values("rank", ascending=False).head(limit)
        rest = df[~df.index.isin(first.index)].sort_values("rank", ascending=False).head(max(limit * 6, 12))
        if len(first) >= limit or rest.empty:
            return first.head(limit)
        # Same odds as picks (rank^4) and the same diversity: a second recipe sharing a name word ("apple") needs a clearly better rank.
        k = min(limit - len(first), len(rest))
        chosen = Catalogue.diverse(rest.assign(brand="", category=""), k, seed)
        return pd.concat([first, rest.loc[chosen.index]])

    def discover(self, *, q: str = "", diets=(), allergies=(), sort: str = "best", seed: int | None = None,
                 taste: Taste | None = None, collection: str = "", month: int | None = None, diversity: bool = True,
                 query: Query | None = None) -> pd.DataFrame:
        """Browse the recipe base with the same search, filters and sort orders as the catalogue (Catalogue.discover).
        collection="seasonal" keeps recipes using produce in season in `month` (seasonal_collection)."""
        from app.catalogue import SORTS
        query = query or parse(q)
        df = self.recipes[self.recipes["kind"] == "recipe"]
        match, notes = self.matcher.match(query.terms)
        df = df.assign(match=match)
        if query.terms:
            df = df[df["match"] > 0]
        if collection == "seasonal" and month:
            df = df[self.in_season(df, seasonal_collection(month)[2])]
        df = df[self.allowed(df, list(dict.fromkeys([*diets, *query.diets])), [*allergies, *query.without])]
        notes = {**notes, "corrected": {**query.corrected, **notes["corrected"]}, "terms": query.terms, "without": query.without,
                 "diets": query.diets}
        if sort == "shuffle":
            out = df.sample(frac=1, random_state=seed or 0)
        elif sort == "for_you" and taste:
            df = df[~df["id"].isin(taste.dismissed)]
            bonus = Taste.bonus(np.array([taste.raw(n, "", "homemade") for n in df["name"]]))
            out = df.assign(for_you=0.7 * df["health_score"] / 100 + bonus).sort_values(["for_you", "health_score"], ascending=False)
            out = Catalogue.spread(out, "for_you") if diversity else out
        elif sort == "relevance" and query.terms:
            out = df.assign(relevance=relevance(df["match"].to_numpy(), df["health_score"].to_numpy())).sort_values(
                ["relevance", "health_score"], ascending=False, kind="stable")
        else:
            col, asc = SORTS.get(sort, SORTS["best"])
            col = "health_score" if col == "listings" else col  # recipes are not sold
            out = df.dropna(subset=[col]).sort_values([col, "health_score"], ascending=[asc, False], kind="stable")
        out.attrs["search"] = notes
        return out

    @staticmethod
    def in_season(df: pd.DataFrame, produce: list[str]) -> pd.Series:
        """Recipes with a core ingredient (spices and staples aside) naming one of these fruits or vegetables."""
        rx = re.compile(r"\b(?:" + "|".join(re.escape(norm(p)) for p in produce) + r")\b")
        return df.apply(lambda r: any(rx.search(core) for line, core in zip(r["ingredients"], r["cores"])
                                      if not STAPLES.search(line)), axis=1).astype(bool) if len(df) else pd.Series(dtype=bool)

    def swaps(self, row, grade: str, diets, allergies, exclude: str = "", limit: int = 3) -> pd.DataFrame:
        """Healthier homemade swaps for a recipe, estimate or USDA food: recipes with a strictly better grade that pass
        the person's diet and avoid list and are close in name (TF-IDF similarity above 0.1)."""
        df = self.recipes[(self.recipes["kind"] == "recipe") & (self.recipes["id"] != exclude) & (self.recipes["predicted_grade"] < grade)]
        df = df[self.allowed(df, diets, allergies)]
        if df.empty:
            return df
        sims = (self.X["recipe"][[self.recipes.index.get_loc(i) for i in df.index]] @ self.vec.transform([norm(row["name"])]).T).toarray().ravel()
        df = df.assign(sim=sims)
        return df[df["sim"] > 0.1].sort_values(["sim", "health_score"], ascending=False).head(limit)

    def related(self, name: str, score: int, healthier: bool, diets, allergies, exclude: str = "", limit: int = 3) -> pd.DataFrame:
        """Recipes close in name: better-graded ones as alternatives, at-least-as-good ones as variations."""
        df = self.recipes[(self.recipes["kind"] == "recipe") & (self.recipes["id"] != exclude)]
        df = df[(df["health_score"] > score + 10) if healthier else (df["health_score"] >= score - 5)]
        df = df[self.allowed(df, diets, allergies)]
        if df.empty:
            return df
        sims = (self.X["recipe"][[self.recipes.index.get_loc(i) for i in df.index]] @ self.vec.transform([norm(name)]).T).toarray().ravel()
        df = df.assign(sim=sims)
        df = df[df["sim"] > 0.1] if (df["sim"] > 0.1).any() else df.iloc[:0]
        return df.sort_values(["sim", "health_score"], ascending=False).head(limit)

    def swap_cards(self, row, grade: str, diets, allergies) -> list[dict]:
        mine = self.nutrients(row)
        return [{**self.summary(r, "recipe"), "why": swap_why(mine, grade, self.nutrients(r), r["predicted_grade"])}
                for _, r in self.swaps(row, grade, diets, allergies, exclude=row["id"]).iterrows()]

    # ---------- output ----------
    def nutrients(self, row) -> dict:
        return {n: None if pd.isna(row[n]) else round(float(row[n]), 2) for n in NUTRIENTS}

    def summary(self, row, kind: str) -> dict:
        """Card fields from the stored grade, without the per-item explanation (for long lists)."""
        out = {"code": None, "id": row["id"], "kind": kind, "name": row["name"], "brand": "", "nutrients": self.nutrients(row),
               "serving_g": float(row["serving_g"]) if kind == "recipe" else None,
               "predicted_grade": row.get("predicted_grade"),
               "health_score": None if pd.isna(row.get("health_score")) else int(row["health_score"]), "official_grade": None,
               "category": "homemade" if kind == "recipe" else None,
               "image_url": f"/api/photos/{row['photo']}" if kind == "recipe" and isinstance(row.get("photo"), str) else None}
        return out

    def card(self, row, kind: str) -> dict:
        out = self.summary(row, kind)
        pred = self.model.predict(out["nutrients"])
        return {**out, "predicted_grade": pred["grade"], "health_score": pred["score"], "prediction": pred, "reason": reason_text(pred)}

    def detail(self, row, kind: str, diets: list[str], allergies: list[str]) -> dict:
        c = self.card(row, kind)
        healthy = c["prediction"]["grade"] in "AB"
        rel = self.related(row["name"], c["health_score"], not healthy, diets, allergies, exclude=row["id"])
        rel_cards = [self.card(r, "recipe") for _, r in rel.iterrows()]
        if kind == "food":
            ingredients, steps = [row["name"]], []
            allergens = tags_from_text(row["name"])
            diet = None
        else:
            ingredients, steps = list(row["ingredients"]), list(row.get("instructions") or []) if kind == "recipe" else []
            allergens = row["allergens"]
            diet = {"vegan": bool(row["vegan"]), "vegetarian": bool(row["vegetarian"]), "gluten_free": bool(row["gluten_free"])}
        conflict_row = {"allergens": allergens, "traces": "", "ingredients": "; ".join(ingredients), "name": row["name"], "categories": ""}
        source = {"recipe": f"USDA MyPlate Kitchen. {row['name']}. Recipe source: {row['source']}. "
                            "Available at MyPlate.gov/MyPlateKitchen (archived copy, accessed December 2026). "
                            "Nutrition per 100 g estimated from USDA FoodData Central. Not an endorsement by USDA.",
                  "estimate": "Our estimate from a typical ingredient mix, using USDA FoodData Central values",
                  "food": row.get("source", "USDA FoodData Central")}[kind]
        out = {**c, "ingredients_list": ingredients, "instructions": steps, "ingredients_incomplete": False, "diet": diet,
               "allergens_declared": [t.split(":", 1)[1].replace("-", " ") for t in allergens.split(",") if t],
               "allergy_conflicts": allergy_conflicts(conflict_row, allergies),
               "alternatives": [] if healthy else rel_cards, "variations": rel_cards if healthy else [],
               "swaps": self.swap_cards(row, c["predicted_grade"], diets, allergies),
               "source": source}
        if kind == "recipe":
            out.update(servings=row["servings"], serving_size=row["serving_size"],
                       per_serving={k: None if v is None else round(v, 2) for k, v in row["per_serving"].items()},
                       description=row["description"])
        return out
