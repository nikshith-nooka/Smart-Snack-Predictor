"""Snack catalogue (Open Food Facts) and whole foods (USDA), with model predictions precomputed.

Everything in here except the model call is a documented rule, and results say which is which.
"""
import html
import itertools
import re
from pathlib import Path

import numpy as np
import pandas as pd

from app.models import NUTRIENT_LABELS, NutriScoreModel

PROCESSED = Path(__file__).resolve().parents[1] / "data" / "processed"
NUTRIENTS = list(NUTRIENT_LABELS)

# Free-text allergy -> Open Food Facts allergen tags (EU 14 major allergens).
ALLERGEN_TAGS = {
    "peanut": ["en:peanuts"], "tree nut": ["en:nuts"], "nut": ["en:nuts", "en:peanuts"], "almond": ["en:nuts"], "cashew": ["en:nuts"],
    "hazelnut": ["en:nuts"], "walnut": ["en:nuts"], "pistachio": ["en:nuts"], "pecan": ["en:nuts"],
    "milk": ["en:milk"], "dairy": ["en:milk"], "lactose": ["en:milk"], "cheese": ["en:milk"],
    "gluten": ["en:gluten"], "wheat": ["en:gluten"], "barley": ["en:gluten"], "rye": ["en:gluten"], "oat": ["en:gluten"],
    "soy": ["en:soybeans"], "egg": ["en:eggs"], "sesame": ["en:sesame-seeds"], "fish": ["en:fish"],
    "shellfish": ["en:crustaceans", "en:molluscs"], "shrimp": ["en:crustaceans"], "crustacean": ["en:crustaceans"],
    "mollusc": ["en:molluscs"], "celery": ["en:celery"], "mustard": ["en:mustard"], "lupin": ["en:lupin"],
    "sulphite": ["en:sulphur-dioxide-and-sulphites"], "sulfite": ["en:sulphur-dioxide-and-sulphites"],
}

# Allergen words in the main Open Food Facts label languages (FR, DE, ES, IT, NL, PT), searched in
# names, category tags and ingredient text because most products declare no allergen tags.
ALLERGEN_WORDS = {
    "en:peanuts": ["peanut", "arachide", "cacahu", "erdnuss", "cacahuete", "maní", "arachidi", "pinda", "amendoim"],
    "en:nuts": ["almond", "hazelnut", "walnut", "cashew", "pistachio", "pecan", "macadamia", "amande", "noisette", "noix",
                "mandel", "haselnuss", "walnuss", "almendra", "avellana", "nuez", "mandorl", "nocciol", "noce", "amandel",
                "hazelno", "walno", "amêndoa", "avelã", "pistach"],
    "en:milk": ["milk", "lait", "milch", "leche", "latte", "melk", "leite", "lactose", "butter", "beurre", "cream", "crème",
                "sahne", "nata", "panna", "whey", "lactos", "fromage", "käse", "queso", "formaggio", "kaas", "queijo",
                "cheese", "yogurt", "yoghurt", "ghee", "paneer"],
    "en:gluten": ["wheat", "gluten", "blé", "weizen", "trigo", "frumento", "tarwe", "barley", "orge", "gerste", "cebada",
                  "orzo", "rye", "seigle", "roggen", "centeno", "segale", "spelt", "épeautre", "dinkel"],
    "en:soybeans": ["soy", "soja", "soia"],
    "en:eggs": ["egg", "oeuf", "œuf", "eier", "huevo", "uovo", "ei-", "vollei", "ovo"],
    "en:sesame-seeds": ["sesame", "sésame", "sesam", "sésamo", "sesamo"],
    "en:fish": ["fish", "poisson", "fisch", "pescado", "pesce", "vis", "peixe"],
    "en:crustaceans": ["shrimp", "prawn", "crab", "lobster", "crevette", "garnele", "gamba", "gamber"],
}

# Craving words -> regex over name + categories (rule, not model).
CRAVINGS = {
    "sweet": r"sweet|sugar|chocolate|candy|candies|confectioner|biscuit|cookie|cake|\bbars?\b",
    "salty": r"salty|salted|crisp|chip|cracker|pretzel|popcorn|nut|appetizer",
    "savory": r"crisp|chip|cracker|pretzel|popcorn|nut|appetizer|cheese",
    "crunchy": r"crisp|chip|cracker|pretzel|popcorn|nut|rice-cake|granola",
    "chocolate": r"chocolate|cocoa",
    "fruity": r"fruit|apple|berry|banana|mango|raisin|date",
    "nutty": r"nut|almond|peanut|cashew|hazelnut|seed",
    "chewy": r"chew|gummi|gummy|jelly|dried-fruit|date|fig",
    "creamy": r"cream|yogurt|yoghurt|pudding|custard",
}
SUGGESTION_GROUPS = {"Sugary snacks", "Salty snacks"}
# A sweet craving only looks at sweet snacks, a salty one only at salty snacks (pretzels are filed as "biscuits").
CRAVING_GROUPS = {"sweet": "Sugary snacks", "chocolate": "Sugary snacks", "chewy": "Sugary snacks",
                  "salty": "Salty snacks", "savory": "Salty snacks"}
# Category tags alone are unreliable (matzos are filed as sweet biscuits), so the taste must show in the label.
CRAVING_NUTRIENTS = {
    "sweet": lambda d: d["sugars"] >= 10,
    "chocolate": lambda d: d["name"].str.contains(r"choc|cocoa|cacao", case=False, na=False),
    "salty": lambda d: d["salt"] >= 0.75,
}
SUGGESTION_SUBGROUPS = {"Dried fruits"}
# Open Food Facts files some of these under snack groups; they are ingredients or meals, not snacks.
NOT_SNACK_CATEGORIES = ("salted-spreads|yeast-extract|dietary-supplements|sweeteners|food-additives|canned|frozen|flours|jams|soups|meals|yogurts"
                        "|milks|tofu|baking|cooking|breakfast-cereals|flakes|porridge|pancake|ground-almonds|almond-powder")
# Forms of a food nobody means when they list it in a pantry ("eggs" is not dried egg).
PROCESSED_FORMS = r"\b(?:dried|dry mix|flour|powder|dehydrated|canned|syrup|frozen|imitation|dessert|custards?|substitute|glazed|buttermilk|filled|smoked|cooked|dry|yolk)\b"
PROCESSED_CATEGORIES = {"Sweets", "Beverages", "Baked Products", "Breakfast Cereals", "Snacks"}
# Sold in an English-speaking market. Suggestions prefer these; search still covers every product.
ENGLISH_MARKETS = r"en:(?:united-states|united-kingdom|ireland|australia|new-zealand|canada|india|south-africa|singapore)\b"
# Common French/Spanish/Italian/German/Dutch words in product names. A name containing one is not treated
# as English even in an English-speaking market ("Confiture de fraises", "Galletas Maria").
FOREIGN_NAME_WORDS = re.compile(
    r"\b(?:de|du|des|au|aux|la|le|les|et|avec|sans|chocolat|lait|beurre|sucre|sel|noix|noisettes?|amandes?|fraises?"
    r"|framboises?|pommes?|citron|miel|confiture|saveur|gras|pur|pains?|barres?|gaufres|tarte|avoine|cajou|noir|blanc"
    r"|fromage|canard|foie|petits|galettes|con|sin|galletas|leche|sabor|fresa|almendras|di|alla|del|cioccolato"
    r"|fondente|gusto|classico|nocciole|mit|und|schokolade|oliven|kekse|vollmilch|zartbitter|nuss|salz|gesalzen"
    r"|met|en|smaak|koekjes|chocolade|zout|noten|pinda)\b|smaak|schoko|koek|mandel|meersalz|knusper|erdnuss|haselnuss|vollkorn|gebrannt|kichererbsen|waffeln|ristede|saltede|smaku|\bog\b")
# Ingredients and meal parts that OFF files under snack groups; never suggest them as a snack.
NOT_SNACK_NAMES = re.compile(r"\b(?:mix|filling|jam|yogh?urts?|tortillas?|frozen|ground|flour|flaked|slivered|sliced|blanched|powder|drinks?|shakes?|meal)\b", re.I)
# Name words too vague to make two products "the same kind of snack".
GENERIC_NAME_WORDS = {"with", "and", "the", "flavor", "flavored", "flavour", "flavoured", "organic", "natural", "original",
                      "classic", "mini", "minis", "snack", "snacks", "pack", "style", "free", "light", "family", "size",
                      "made", "real", "premium", "fine", "extra", "little", "value", "brand", "from", "pure", "gluten"}
# Discover categories -> Open Food Facts sub-groups ("homemade" is the recipe base, handled in app.kitchen).
CATEGORIES = {"sweets": ["Sweets"], "chocolate": ["Chocolate products"], "biscuits": ["Biscuits and cakes"],
              "pastries": ["Pastries"], "nuts": ["Nuts"], "crisps": ["Appetizers", "Salty and fatty products"],
              "dried-fruit": ["Dried fruits"]}
# Discover sort orders: (column, ascending). "widely_sold" = barcodes listed under the same name in Open Food Facts.
SORTS = {"best": ("health_score", False), "protein": ("proteins", False), "fibre": ("fiber", False),
         "less_sugar": ("sugars", True), "fewer_calories": ("energy_kcal", True), "widely_sold": ("listings", False)}
WORKOUT = re.compile(r"workout|gym|exercise|run|training|sport|lift|cardio|swim|cycling|hike|yoga")
FOCUS = re.compile(r"study|work|exam|focus|office|meeting|coding|reading")


def allergen_tags(allergies: list[str]) -> tuple[set[str], list[str]]:
    """Return (OFF allergen tags, words matched against ingredient text).

    Only ~11% of products declare allergen tags, so every allergy word is also searched in the
    ingredient text. Substring matching over-excludes ("nut" hits "coconut"); that is deliberate."""
    tags, words = set(), []
    for a in allergies:
        word = a.strip().lower().rstrip("s")
        # Keys match at a word start, longest first, and a matched key is used up: "peanut" must not pull in
        # "nut" (tree nuts), "hazelnut" must not pull in peanuts, and "tree nuts" means tree nuts only.
        hit, rest = set(), word
        for k in sorted(ALLERGEN_TAGS, key=len, reverse=True):
            if re.search(rf"\b{k}", rest):
                hit |= set(ALLERGEN_TAGS[k])
                rest = re.sub(rf"\b{k}\w*", " ", rest)
        tags |= hit
        words.append(word)
        words += [w for t in hit for w in ALLERGEN_WORDS.get(t, [])]
    return tags, list(dict.fromkeys(w for w in words if len(w) >= 3))


def ingredients_incomplete(row: pd.Series | dict, allergies: list[str]) -> bool:
    """True when a non-empty ingredient list looks cut short: fewer than 3 items, or one of the
    allergy words shows up in the name or categories but not in the ingredients (Nutella: "sugar, palm oil")."""
    text = row["ingredients"].lower()
    if not text.strip():
        return False
    if len([p for p in re.split(r"[,;]", text) if p.strip()]) < 3:
        return True
    _, words = allergen_tags(allergies)
    outside = row["name"].lower() + " " + row["categories"]
    return any(w in outside and w not in text for w in words)


def allergy_conflicts(row: pd.Series | dict, allergies: list[str]) -> list[str]:
    tags, words = allergen_tags(allergies)
    declared = set(filter(None, (row["allergens"] + "," + row["traces"]).split(",")))
    found = [t.split(":", 1)[1].replace("-", " ") for t in sorted(tags & declared)]
    text = row["ingredients"].lower() + " " + row["name"].lower() + " " + row["categories"]
    found += [w for w in words if w in text and w not in " ".join(found)]
    return found


def preference(df: pd.DataFrame, goals, activity: str = "", mood: str = "", time_of_day: str | None = None) -> pd.Series:
    """Preference in [0, 1] from rules (activity, goals, mood, time of day); ranking adds it to the model's score."""
    pref = pd.Series(0.0, index=df.index)
    a = activity.lower()
    if WORKOUT.search(a) or "Gain Muscle" in goals:
        pref += (df["proteins"].clip(0, 30) / 30)
    if "Lose Weight" in goals:
        pref += 1 - df["energy_kcal"].clip(0, 600) / 600
    if FOCUS.search(a) or mood in {"Stressed", "Sad", "Tired"}:
        pref += 1 - df["sugars"].clip(0, 50) / 50
    if mood == "Tired" or time_of_day == "morning":
        pref += df["fiber"].fillna(0).clip(0, 10) / 10
    if time_of_day == "evening":
        pref += 1 - df["energy_kcal"].clip(0, 600) / 600
    return pref / max(pref.max(), 1e-9) if len(pref) and pref.max() > 0 else pref


class Catalogue:
    def __init__(self, model: NutriScoreModel, processed: Path = PROCESSED):
        self.model = model
        df = pd.read_parquet(processed / "snacks.parquet")
        s = model.summarize(model.proba(model.frame(df[NUTRIENTS])))
        df["predicted_grade"], df["health_score"] = s["grade"], s["score"]
        for col in ("name", "brand"):  # some names carry HTML entities ("Hollie&#039;s")
            df[col] = df[col].map(html.unescape)
        df["search"] = (df["name"] + " " + df["brand"]).str.lower()
        df["tags"] = (df["name"] + " " + df["categories"] + " " + df["subgroup"]).str.lower()
        df["allergy_text"] = df["tags"] + " " + df["ingredients"].str.lower()
        # ponytail: the OFF export has no name-language field (no lang / product_name_en column), so
        # English = sold in an English-speaking market, plain-ASCII name, no common foreign food word.
        df["english"] = df.get("countries", pd.Series("", index=df.index)).str.contains(ENGLISH_MARKETS) \
            & df["name"].map(str.isascii) & ~df["name"].str.lower().str.contains(FOREIGN_NAME_WORDS)
        self.df = df.set_index("code", drop=False)  # every barcode, for lookup and search
        # Suggestions come from one row per product, in the snack groups only: the bare en:snacks tag also
        # covers flour, tofu and tinned vegetables. Supplements and near-zero-energy items are dropped too.
        snack = (df["group"].isin(SUGGESTION_GROUPS) | df["subgroup"].isin(SUGGESTION_SUBGROUPS)) & (df["energy_kcal"] >= 40) \
            & ~df["categories"].str.contains(NOT_SNACK_CATEGORIES)
        self.distinct = self.df[~self.df["duplicate"] & snack.to_numpy()]
        self.distinct = self.distinct.assign(lname=self.distinct["name"].str.lower())
        # How many barcodes carry this name: a rough "widely sold" signal (the data has no sales or scan counts).
        self.distinct["listings"] = self.distinct["lname"].map(self.df["name"].str.lower().value_counts()).fillna(1).astype(int)
        # Category tags on more than 3 % of suggestible products (en:snacks, en:sweet-snacks, ...) say little.
        tags = self.distinct["categories"].str.split(",").explode().value_counts()
        self.common_tags = set(tags[tags > 0.03 * len(self.distinct)].index)
        self.foods = pd.read_parquet(processed / "whole_foods.parquet")
        self.foods["lname"] = self.foods["name"].str.lower()

    # ---------- lookup ----------
    def get(self, code: str) -> pd.Series | None:
        return self.df.loc[code] if code in self.df.index else None

    def search(self, q: str, limit: int) -> pd.DataFrame:
        terms = q.lower().split()
        mask = np.ones(len(self.df), dtype=bool)
        for t in terms:
            mask &= self.df["search"].str.contains(t, regex=False).to_numpy()
        hits = self.df[mask]
        # shorter names first: "Oreo" before "Oreo thins mint limited edition"
        return hits.iloc[np.argsort(hits["name"].str.len().to_numpy(), kind="stable")].head(limit)

    # ---------- profile constraints (rules) ----------
    def constraint_mask(self, df: pd.DataFrame, diets: list[str], allergies: list[str]) -> pd.Series:
        m = pd.Series(True, index=df.index)
        if "Vegan" in diets:
            m &= df["vegan"]
        if "Vegetarian" in diets:
            m &= df["vegetarian"]
        if "Gluten-Free" in diets:
            m &= df["gluten_free"]
        if "Keto" in diets:
            m &= df["carbohydrates"] <= 10
        tags, words = allergen_tags(allergies)
        declared = df["allergens"] + "," + df["traces"]
        for t in tags:
            m &= ~declared.str.contains(t, regex=False)
        if words:  # ingredient text, name and English category tags, in one regex pass
            m &= ~df["allergy_text"].str.contains("|".join(map(re.escape, words)))
        return m

    def applied_rules(self, diets, allergies, craving="", activity="", mood="", goals=(), time_of_day=None) -> list[str]:
        rules = [f"Diet filter: {d}" for d in diets if d != "None"]
        if allergies:
            rules.append(f"Excluded products declaring or listing: {', '.join(allergies)} (allergen data is incomplete; check the label)")
        for word in CRAVINGS:
            if word in craving.lower():
                rules.append(f"Craving '{word}': matched by product category")
        if WORKOUT.search(activity.lower()) or "Gain Muscle" in goals:
            rules.append("Preferring higher protein (activity / goal)")
        if "Lose Weight" in goals:
            rules.append("Preferring lower energy density (goal)")
        if "Eat Healthier" in goals:
            rules.append("Only health grades A and B (goal)")
        if FOCUS.search(activity.lower()) or mood in {"Stressed", "Sad", "Tired"}:
            rules.append("Preferring lower sugar (activity / mood)")
        if time_of_day == "morning":
            rules.append("Morning: preferring higher fibre")
        if time_of_day == "evening":
            rules.append("Evening: preferring lighter snacks (lower energy density)")
        return rules

    # ---------- recommendation ----------
    def recommend(self, *, diets: list[str], allergies: list[str], goals: list[str], craving: str = "",
                  activity: str = "", mood: str = "", time_of_day: str | None = None, limit: int = 5,
                  seed: int = 0) -> pd.DataFrame:
        df = self.distinct[self.constraint_mask(self.distinct, diets, allergies)]
        df = df[df["name"].str.len() >= 4]  # a product called just "Bar" is no use as a suggestion
        df = df[~df["name"].str.contains(NOT_SNACK_NAMES)]
        if "Eat Healthier" in goals:  # only A and B grades, unless that leaves too few to choose from
            healthy = df[df["predicted_grade"].isin(["A", "B"])]
            df = healthy if len(healthy) >= limit else df
        c = craving.lower()
        patterns = [p for w, p in CRAVINGS.items() if w in c]
        free_words = [w for w in re.findall(r"[a-z]{4,}", c) if w not in CRAVINGS and w not in {"something", "anything"}]
        if patterns or free_words:
            narrowed = df[df["tags"].str.contains("|".join(patterns + free_words))]
            groups = {g for w, g in CRAVING_GROUPS.items() if w in c}
            if len(groups) == 1:
                narrowed = narrowed[narrowed["group"] == groups.pop()]
            for w, keep in CRAVING_NUTRIENTS.items():
                if w in c:
                    narrowed = narrowed[keep(narrowed)]
            df = narrowed if len(narrowed) >= limit else df  # never return nothing because of a craving word

        rank = 0.7 * df["health_score"] / 100 + 0.3 * preference(df, goals, activity, mood, time_of_day)

        pool = df.assign(rank=rank).sort_values("rank", ascending=False).drop_duplicates(subset="name")
        # English names whenever there are any: only English if enough, else every English one topped up.
        en = pool[pool["english"]].head(max(limit * 8, 40))
        if len(en) < limit:
            return pd.concat([en, pool[~pool["english"]].head(limit - len(en))])
        pool = en
        # Variety between requests: sample from the top of the ranking, weighted by rank.
        w = pool["rank"].to_numpy() ** 4
        idx = np.random.default_rng(seed).choice(len(pool), size=limit, replace=False, p=w / w.sum())
        return pool.iloc[np.sort(idx)]

    def discover(self, *, q: str = "", category: str = "", diets=(), allergies=(), sort: str = "best",
                 seed: int | None = None) -> pd.DataFrame:
        """Browse English-named snack products: search words, one category, profile filters, one sort order.
        sort="shuffle" orders randomly by seed (daily picks); every other order breaks ties by health score."""
        df = self.distinct[self.distinct["english"] & (self.distinct["name"].str.len() >= 4)]
        df = df[~df["name"].str.contains(NOT_SNACK_NAMES)]
        if category in CATEGORIES:
            df = df[df["subgroup"].isin(CATEGORIES[category])]
        for t in q.lower().split():
            df = df[df["search"].str.contains(t, regex=False)]
        df = df[self.constraint_mask(df, list(diets), list(allergies))]
        df = df.drop_duplicates(subset="lname")
        if sort == "shuffle":
            return df.sample(frac=1, random_state=seed or 0)
        col, asc = SORTS.get(sort, SORTS["best"])
        return df.dropna(subset=[col]).sort_values([col, "health_score"], ascending=[asc, False], kind="stable")

    def similar(self, row: pd.Series, pool: pd.DataFrame) -> pd.DataFrame:
        """Same sub-group, ranked by `match`: 10 per shared name word ("popcorn") plus 1 per shared specific
        category tag ("en:hazelnut-spreads"). Without any shared word or tag, the whole sub-group (match 0).
        Products with an unknown sub-group only get matches."""
        known = row["subgroup"] not in ("", "unknown")
        same = pool[pool["subgroup"] == row["subgroup"]] if known else pool
        words = [w for w in dict.fromkeys(re.findall(r"[a-z]{4,}", row["name"].lower())) if w not in GENERIC_NAME_WORDS]
        brand = set(re.findall(r"[a-z]+", row["brand"].lower()))
        words = [w for w in words if w not in brand] or words  # "Long Grove ... Peanut Butter Melts": match on what it is
        tags = [t for t in row["categories"].split(",") if t and t not in self.common_tags]
        res = [rf"\b{re.escape(w)}" for w in words]
        ters = [rf"(?:^|,){re.escape(t)}(?:,|$)" for t in tags]
        hit = pd.Series(False, index=same.index)
        if res:
            hit |= same["lname"].str.contains("|".join(res))
        if ters:
            hit |= same["categories"].str.contains("|".join(ters))
        close = same[hit]
        if close.empty:
            return same.assign(match=0) if known else same.iloc[:0].assign(match=0)
        match = sum(close["lname"].str.contains(r) * 10 for r in res) + sum(close["categories"].str.contains(r) for r in ters)
        return close.assign(match=match)

    def alternatives(self, row: pd.Series, diets, allergies, limit=3) -> pd.DataFrame:
        """Better-predicted similar products (rule over model output)."""
        d = self.distinct
        same = self.similar(row, d[d["health_score"] > row["health_score"] + 10])
        same = same[self.constraint_mask(same, diets, allergies) & (same["lname"] != row["name"].lower())]
        return same.sort_values(["english", "match", "health_score"], ascending=False).drop_duplicates(subset="lname").head(limit)

    def variations(self, row: pd.Series, diets, allergies, limit=3) -> pd.DataFrame:
        """Similar products (see similar) at least as good, nearest by nutrient profile."""
        d = self.distinct
        same = self.similar(row, d[(d["code"] != row["code"]) & (d["health_score"] >= row["health_score"] - 5)])
        same = same[self.constraint_mask(same, diets, allergies) & (same["lname"] != row["name"].lower())]
        if same.empty:
            return same
        scale = self.df[NUTRIENTS].std().replace(0, 1)
        d = ((same[NUTRIENTS].fillna(0) - row[NUTRIENTS].fillna(0).astype(float)) / scale).pow(2).sum(axis=1)
        return (same.assign(dist=d).sort_values(["english", "match", "dist"], ascending=[False, False, True])
                .drop_duplicates(subset="lname").head(limit))

    # ---------- pantry ----------
    def match_food(self, item: str) -> pd.Series | None:
        """Best USDA match: every word of the item must appear; words that open a comma segment
        ('Yogurt, Greek, plain') score highest; raw/plain foods win; candy, drinks, cereals lose."""
        words = [w[:-1] if w.endswith("s") and len(w) > 3 else w for w in re.findall(r"[a-z]+", item.lower())]
        if not words:
            return None
        cand = self.foods
        for w in words:
            cand = cand[cand["lname"].str.contains(rf"\b{re.escape(w)}(?:e?s)?\b")]  # "honey" must not match "honeydew"
        if cand.empty:
            return None
        segs = cand["lname"].str.split(",")
        seg = [segs.str[i].fillna("").str.strip() for i in (0, 1)]
        score = pd.Series(0.0, index=cand.index)
        for w in words:
            starts = rf"^{re.escape(w)}(?:e?s)?\b"  # whole word: "cheese" must not pick "Cheesefurter"
            score += seg[0].str.contains(starts) * 4 + seg[1].str.contains(starts) * 3
            score += (seg[0].isin([w, w + "s"]) | seg[1].isin([w, w + "s"])) * 1
        # The plain food itself ("Honey", "Strawberries, raw") beats everything that merely contains the word.
        phrase = " ".join(words)
        exact = seg[0].isin([phrase, phrase + "s", phrase + "es"])
        score += exact * 8
        score += cand["lname"].str.contains(r"\braw\b|\bplain\b|\bunsalted\b|\bfresh\b") * 2
        score -= cand["lname"].str.contains(PROCESSED_FORMS) * 3
        score += cand["lname"].str.contains(r"\bwhole\b(?! milk)") * 1  # whole egg, not "whole milk" yogurt
        plain_grain = seg[0].eq("cereals") & seg[1].str.contains(rf"^{re.escape(words[0])}")  # "Cereals, oats, ..." is the grain itself
        score -= (cand["category"].isin(PROCESSED_CATEGORIES) & ~exact & ~plain_grain) * 3
        score -= cand["lname"].str.len() / 100
        if score.max() < 1:  # only weak matches (e.g. "berries" -> a breakfast cereal): better to say we didn't recognise it
            return None
        return cand.loc[score.idxmax()]

    def pantry(self, items: list[str], allergies: list[str], limit: int = 5) -> tuple[list[dict], list[str]]:
        matched, unmatched = [], []
        tags, words = allergen_tags(allergies)
        # Only words wholly inside the allergy: "nut" (tree nuts or peanuts) is not blocked for a peanut allergy.
        blocked = [k for k, ts in ALLERGEN_TAGS.items() if set(ts) <= tags] + words
        for it in dict.fromkeys(i.strip() for i in items if i.strip()):
            food = self.match_food(it)
            if food is None:
                unmatched.append(it)
            elif not any(b in food["lname"] or b in it.lower() for b in blocked):
                matched.append((it, food))
        combos = [[m] for m in matched] + [list(c) for c in itertools.combinations(matched, 2)]
        if not combos:
            return [], unmatched
        # Equal-weight mix: per-100 g nutrition of the combination is the mean of the parts.
        nut = pd.DataFrame([{n: np.mean([f[n] for _, f in c]) for n in NUTRIENTS} for c in combos])
        p = self.model.proba(self.model.frame(nut))
        s = self.model.summarize(p)
        out = [{
            "name": " + ".join(it.title() for it, _ in c),
            "ingredients": [{"item": it, "matched_food": f["name"], "source": "USDA SR Legacy", "fdc_id": int(f["fdc_id"])} for it, f in c],
            "nutrients": {n: round(float(nut.iloc[i][n]), 2) for n in NUTRIENTS},
            "predicted_grade": str(s["grade"][i]),
            "health_score": int(s["score"][i]),
        } for i, c in enumerate(combos)]
        out.sort(key=lambda r: (-r["health_score"], -len(r["ingredients"])))
        return out[:limit], unmatched
