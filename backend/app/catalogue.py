"""Snack catalogue (Open Food Facts) and whole foods (USDA), with model predictions precomputed.

Everything in here except the model call is a documented rule, and results say which is which.
"""
import html
import itertools
import re
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import CountVectorizer

from app import taste as taste_mod
from app.models import NUTRIENT_LABELS, NutriScoreModel
from app.search import Matcher, Query, TextIndex, relevance
from app.taste import Taste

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
# A sweet craving only looks at sweet snacks, a salty one only at savoury snacks. The side comes from the display
# category (below), not Open Food Facts' group: OFF files animal crackers under salty appetizers, but they are sweet.
CRAVING_SIDES = {"sweet": "sweet", "chocolate": "sweet", "chewy": "sweet", "salty": "savoury", "savory": "savoury"}
SIDE_CATEGORIES = {"sweet": {"biscuits", "sweets", "chocolate", "pastries", "dried-fruit"}, "savoury": {"crisps", "nuts"}}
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
NOT_SNACK_NAMES = re.compile(r"\b(?:(?<!trail )(?<!nut )(?<!nuts )(?<!snack )(?<!party )mix|filling|jam|yogh?urts?(?![- ](?:covered|coated|raisins?|pretzels?|chips|bites|melts|drops))|tortillas?|frozen|ground|flour|flaked|slivered|sliced|blanched|powder|drinks?|shakes?|meal"
                             r"|spreads?|preserves?|marmalade|concentrate|(?<!spelt )(?:whole)?wheat (?:biscuits?|bisks?)|(?:almond|peanut|cashew|hazelnut|nut|seed|sunflower) butter(?! (?:cups?|filled|pretzels?|bars?|cookies?|crackers?|bites|balls)))\b", re.I)
# Name words too vague to make two products "the same kind of snack".
GENERIC_NAME_WORDS = {"with", "and", "the", "flavor", "flavored", "flavour", "flavoured", "organic", "natural", "original",
                      "classic", "mini", "minis", "snack", "snacks", "pack", "style", "free", "light", "family", "size",
                      "made", "real", "premium", "fine", "extra", "little", "value", "brand", "from", "pure", "gluten"}
# Discover categories -> the Open Food Facts sub-groups they start from ("homemade" is the recipe base, in app.kitchen).
# display_category() then moves products whose name or tags clearly say otherwise.
CATEGORIES = {"sweets": ["Sweets"], "chocolate": ["Chocolate products"], "biscuits": ["Biscuits and cakes"],
              "pastries": ["Pastries"], "nuts": ["Nuts"], "crisps": ["Appetizers", "Salty and fatty products"],
              "dried-fruit": ["Dried fruits", "Fruits"]}
CATEGORY_LABELS = {"homemade": "Homemade", "nuts": "Nuts & seeds", "dried-fruit": "Fruit & dried fruit", "crisps": "Crisps & savoury",
                   "biscuits": "Biscuits & cakes", "chocolate": "Chocolate", "sweets": "Sweets", "pastries": "Pastries"}
SUBGROUP_CATEGORY = {sg: c for c, sgs in CATEGORIES.items() for sg in sgs}
# Open Food Facts files plenty of savoury crackers and seaweed or edamame snacks under "Biscuits and cakes" (tagged
# sweet), and fruit purees under "Sweets". A name or tag that says savoury, without a sweet word, wins.
SAVOURY_NAME = (r"\b(?:crackers?|crisps|chips|pretzels?|popcorn|seaweed|nori|edamame|rice cakes?|crispbreads?|puffs|flatbreads?|breadsticks?"
                r"|oatcakes?|cheese straws|thins)\b")
SAVOURY_TAGS = r"en:(?:crackers-appetizers|salty-snacks|appetizers|chips-and-fries|crisps|popcorn|pretzels)\b"
SWEET_NAME = (r"\b(?:graham|animal|cookies?|chocolate|choc|cocoa|sweet|sugar(?:ed)?|honey|caramel|toffee|cinnamon|vanilla|fruit"
              r"|cake bites|cheesecake|cream|icing|iced|frosted|maple|strawberry|raspberry|blueberry|apple|lemon|candy|wafers?|fudge)\b")
FRUIT_NAME = r"\b(?:apple ?sauce|pear sauce|fruit sauce|compotes?|fruit pur[ée]es?|fruit cups?|fruit pouch(?:es)?)\b"
# Products whose only tag is "en:snacks" have no OFF group at all; their name decides, or they stay out of Discover
# and suggestions. Meat snacks, bars, gels and drinks have no Discover category.
SNACK_ONLY_SKIP = r"\b(?:bars?|jerky|beef|turkey|pork|chicken|salmon|tuna|meat|sausages?|gels?|drinks?|shakes?|powders?|cereals?|granola)\b"
SNACK_ONLY_RULES = [
    ("chocolate", r"\b(?:chocolate|choc|cocoa|fudge)\b"),
    ("sweets", r"\b(?:cand(?:y|ies)|gumm(?:y|ies)|lollipops?|marshmallows?|toffees?|caramels|licorice|liquorice|jelly beans|mints)\b"),
    ("biscuits", r"\b(?:cookies?|biscuits?|wafers?|graham|animal crackers)\b"),
    ("dried-fruit", r"\b(?:raisins?|prunes?|sultanas?|freeze[- ]dried|apricots?|dates|figs?|craisins|apple ?sauce|squeezables?)\b"
                    r"|\bdried (?:\w+ )?(?:fruits?|apples?|mangos?|mangoes|cherries|cranberries|blueberries|bananas?|pineapples?|plums"
                    r"|peaches|pears|strawberries|berries|kiwis?|papayas?|jackfruit|coconut)\b"
                    r"|\b(?:apple|banana|mango|strawberry|pineapple|fruit)s? (?:chips|crisps|slices|rings|pieces)\b"),
    ("crisps", r"\b(?:crackers?|crisps|chips|pretzels?|popcorn|pop corn|seaweed|rice cakes?|puffs|crispbreads?|pork rinds)\b"),
    ("nuts", r"\b(?:almonds?|cashews?|peanuts?|pistachios?|macadamias?|walnuts?|pecans?|hazelnuts?|nuts|trail mix|seeds|pepitas)\b"),
]
FRUIT_TAGS = r"en:(?:compotes|applesauces|fruit-purees|dried-fruits)\b"
SWEETS_IN_SAVOURY = r"\b(?:cand(?:y|ies)|gumm(?:y|ies)|lollipops?|marshmallows?)\b"
BISCUITS_IN_SAVOURY = r"\b(?:cookies?|animal crackers|graham crackers?|wafers?)\b"
# Discover sort orders: (column, ascending). "widely_sold" = barcodes listed under the same name in Open Food Facts.
SORTS = {"best": ("health_score", False), "protein": ("proteins", False), "fibre": ("fiber", False),
         "less_sugar": ("sugars", True), "fewer_calories": ("energy_kcal", True), "widely_sold": ("listings", False),
         "for_you": ("health_score", False),  # plus the person's taste, when they sent any
         "relevance": ("health_score", False)}  # with search words: how well they match, blended with the grade
# Diversity between picks (log-weight units, see Catalogue.diverse): a second snack from the same brand or
# category, or sharing a name word ("almond"), has to rank clearly higher to make it in; the same snack under
# another barcode never does. 1.5 means about 45 % higher rank (rank^4 odds).
BRAND_PENALTY, CATEGORY_PENALTY, WORD_PENALTY = 2.0, 1.5, 1.0
SHORTLIST = 3000  # best-ranked rows given the full columns; plenty for the pool picks are drawn from
POOL = 150  # picks are drawn from this many best-ranked names: wide enough that diversity has other kinds to choose
# Discover "For you": the first SPREAD_ROWS rows (4 pages) are reordered so that each row differs from the
# SPREAD_WINDOW rows placed just before it (Catalogue.spread). Brand and name-word penalties as for picks, and the
# same snack under another name ("Almonds", "Natural Almonds") costs SAME_SNACK_PENALTY. No category penalty here:
# a taste for nuts should still show nuts, just not ten kinds of almonds in a row.
SPREAD_ROWS, SPREAD_WINDOW, SAME_SNACK_PENALTY = 96, 4, 4.0
# Collections: fixed rules over real catalogue values, shown in the app word for word.
COLLECTIONS = {
    "high-protein-a": ("High protein, grade A",
                       'Protein gives at least 20 % of the calories (the EU rule for a "high protein" claim), and the health grade is A.'),
    "under-100-kcal": ("Under 100 kcal",
                       "Under 100 kcal in one serving, worked out from the serving size on the pack and its calories per 100 g. "
                       "Products that list no serving size are left out."),
    "vegan-nut-free": ("Vegan & nut-free",
                       "Labelled vegan on the pack, and no peanuts or tree nuts declared or named in the ingredients, name or "
                       "category tags. Allergen data is incomplete, so check the label."),
    "lunchbox": ("Lunchbox friendly",
                 "No peanuts or tree nuts (the same check as Vegan & nut-free), health grade A or B, and a pack serving of 50 g or less."),
}
# Healthier swaps: nutrients where less is better and where more is better, and the smallest change worth saying.
SWAP_LESS = [("sugars", "sugar", "g"), ("saturated_fat", "saturated fat", "g"), ("salt", "salt", "g"), ("energy_kcal", "calories", "kcal")]
SWAP_MORE = [("fiber", "fibre", "g"), ("proteins", "protein", "g")]
SWAP_MIN_CHANGE = 0.10  # 10 % of the original value
SWAP_LABELS = {k: label for k, label, _ in SWAP_LESS + SWAP_MORE}
WORKOUT = re.compile(r"workout|gym|exercise|run|training|sport|lift|cardio|swim|cycling|hike|yoga")
FOCUS = re.compile(r"study|work|exam|focus|office|meeting|coding|reading")


def display_category(df: pd.DataFrame) -> pd.Series:
    """Discover category per product (a CATEGORIES key, or "" for none): the OFF sub-group, corrected by
    name words and category tags. Deterministic rules, first match wins:
      1. a fruit puree, compote or apple sauce is fruit;
      2. a product in a sweet group whose name or tags say savoury, with no sweet word, is crisps & savoury;
      3. sweets or cookies filed in a savoury group go to sweets or biscuits;
      4. otherwise the OFF sub-group decides;
      5. a product tagged only "en:snacks" (no sub-group) is placed by its name, SNACK_ONLY_RULES in order
         (chocolate, sweets, biscuits, fruit, crisps, nuts), unless it is a bar, a meat snack or a drink; crisps
         with a sweet word (caramel corn) are sweets."""
    name, tags = df["name"].str.lower(), df["categories"]
    out = df["subgroup"].map(SUBGROUP_CATEGORY).fillna("")
    snack_only = tags.str.strip(",").eq("en:snacks") & out.eq("") & ~name.str.contains(SNACK_ONLY_SKIP)
    for cat, rx in reversed(SNACK_ONLY_RULES):  # reversed so the first rule in the list wins
        out = out.mask(snack_only & name.str.contains(rx), cat)
    out = out.mask(snack_only & out.eq("crisps") & name.str.contains(SWEET_NAME + r"|\bcaramel\w*|cracker jack"), "sweets")  # caramel corn
    sweet_group = out.isin(["biscuits", "sweets", "pastries"])
    savoury = sweet_group & ~snack_only & (name.str.contains(SAVOURY_NAME) | tags.str.contains(SAVOURY_TAGS)) & ~name.str.contains(SWEET_NAME)
    out = out.mask(savoury, "crisps")
    in_savoury = out.eq("crisps") & ~savoury
    out = out.mask(in_savoury & name.str.contains(BISCUITS_IN_SAVOURY), "biscuits")
    out = out.mask(in_savoury & name.str.contains(SWEETS_IN_SAVOURY), "sweets")
    fruit = (name.str.contains(FRUIT_NAME) | tags.str.contains(FRUIT_TAGS)) & ~name.str.contains(r"\bchoc|cocoa|yogh?urt|muffins?\b|cakes?\b|cookies?\b|bars?\b|breads?\b|loaf")
    return out.mask(fruit, "dried-fruit")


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


def _num(v, unit: str) -> str:
    """Grams with enough precision that a small amount doesn't read as 0 (0.04, <0.01); calories whole."""
    if unit == "kcal" or v >= 10:
        return str(int(round(v)))
    if 0 < v < 0.005:
        return "<0.01"
    return f"{v:.2f}".rstrip("0").rstrip(".") if v < 1 else f"{v:.1f}".rstrip("0").rstrip(".")


def swap_why(this: dict, this_grade: str, swap: dict, swap_grade: str) -> dict:
    """Why `swap` is a healthier pick than `this`, from their own per-100 g values: the two grades, then at most
    the 2 biggest differences of 10 % or more (less sugar, saturated fat, salt, calories; more fibre, protein).
    A value missing on either side is named in `missing`, never guessed."""
    facts, missing = [], []
    for key, label, unit in SWAP_LESS + SWAP_MORE:
        x, y = this.get(key), swap.get(key)
        if x is None or y is None or pd.isna(x) or pd.isna(y):
            missing.append({"nutrient": key, "label": label, "on": "both" if x is None and y is None else "this" if x is None else "swap"})
            continue
        less = (key, label, unit) in SWAP_LESS
        better = (x - y) if less else (y - x)
        if better <= 0 or (x > 0 and better / x < SWAP_MIN_CHANGE):
            continue
        if less and y == 0:
            change, short = 100, f"no {label}"
        elif x > 0:
            change = round(100 * better / x)
            short = f"{change}% {('fewer' if unit == 'kcal' else 'less') if less else 'more'} {label}"
        else:  # nothing at all on this side: a percentage would be meaningless
            change = 100
            short = f"{_num(y, unit)} {unit} {label} instead of none"
        facts.append({"nutrient": key, "label": label, "unit": unit, "this": round(float(x), 2), "swap": round(float(y), 2),
                      "change": change, "text": short})
    facts = sorted(facts, key=lambda f: -f["change"])[:2]
    # "Per 100 g" leads, so it reads as covering every number after it and not as a per-pack claim.
    text = f"Grade {swap_grade} vs {this_grade}. "
    text += f"Per 100 g: {' and '.join(f['text'] for f in facts)}" if facts else "Per 100 g, no single nutrient differs by 10% or more"
    return {"grade": swap_grade, "vs_grade": this_grade, "facts": facts, "missing": missing, "text": text}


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
        df["category"] = display_category(df)
        df["english"] = df.get("countries", pd.Series("", index=df.index)).str.contains(ENGLISH_MARKETS) \
            & df["name"].map(str.isascii) & ~df["name"].str.lower().str.contains(FOREIGN_NAME_WORDS)
        self.df = df.set_index("code", drop=False)  # every barcode, for lookup and search
        # Suggestions come from one row per product, in the snack groups only: the bare en:snacks tag also
        # covers flour, tofu and tinned vegetables, so those rows need a name that says what they are.
        # Supplements and near-zero-energy items are dropped too.
        # Products tagged only en:snacks join when their name gives them a category (display_category, rule 5).
        snack_only = df["subgroup"].eq("unknown") & df["categories"].str.strip(",").eq("en:snacks") & df["category"].ne("")
        snack = (df["group"].isin(SUGGESTION_GROUPS) | df["subgroup"].isin(SUGGESTION_SUBGROUPS) | snack_only) & (df["energy_kcal"] >= 40) \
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

        # Indexes built once so a request with an avoid list or a taste does no full-text scan.
        d = self.distinct
        d["pos"] = np.arange(len(d))  # row number in self.distinct; every pool below is a slice of it
        self.allergy_index = TextIndex(d["allergy_text"])
        self.declared = TextIndex(d["allergens"] + "," + d["traces"])
        self.diet_cols = {c: d[c].to_numpy(dtype=bool) for c in ("vegan", "vegetarian", "gluten_free")}
        self.carbs = d["carbohydrates"].to_numpy(dtype=float)
        self.codes = d["code"].to_numpy()
        # Name words, brands and categories as matrices and codes, for scoring taste over every row at once.
        self.name_vec = CountVectorizer(token_pattern=r"[a-z]{4,}", binary=True, dtype=np.float32)
        self.name_X = self.name_vec.fit_transform(d["lname"]).tocsr()
        self.name_stems = pd.Series(self.name_vec.get_feature_names_out()).map(taste_mod.stem)
        self.brand_codes, brands = pd.factorize(d["brand"].map(taste_mod.brand_key))
        self.brand_at = {b: i for i, b in enumerate(brands)}
        self.cat_codes, cats = pd.factorize(d["category"])
        self.cat_at = {c: i for i, c in enumerate(cats)}
        # Suggestion and browsing pools: fixed rules, so filtered once here, not per request.
        ok_name = (d["name"].str.len() >= 4) & ~d["name"].str.contains(NOT_SNACK_NAMES)
        self.pickable = ok_name.to_numpy()
        self.browse = d[ok_name & d["english"]]
        self.matcher = Matcher(self.browse["lname"], self.browse["brand"], self.browse["ingredients"])
        self.browse = self.browse.assign(bpos=np.arange(len(self.browse)))  # row number in the matcher's indexes
        nut_free = self.allowed([], ["Peanuts", "Tree nuts"])
        serving_kcal = (d["serving_g"] * d["energy_kcal"] / 100).to_numpy(dtype=float)
        with np.errstate(invalid="ignore"):
            self.collections = {  # per row of self.distinct
                "high-protein-a": ((4 * d["proteins"] >= 0.2 * d["energy_kcal"]) & d["predicted_grade"].eq("A")).to_numpy(),
                "under-100-kcal": serving_kcal < 100,
                "vegan-nut-free": d["vegan_label"].to_numpy(dtype=bool) & nut_free,
                "lunchbox": nut_free & d["predicted_grade"].isin(["A", "B"]).to_numpy() & (d["serving_g"] <= 50).to_numpy(),
            }
        self.num = d[["pos", "health_score", "proteins", "energy_kcal", "sugars", "fiber", "salt"]]
        self.craving_cols = d[["pos", "health_score", "proteins", "energy_kcal", "sugars", "fiber", "salt", "tags", "category", "name"]]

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
    def allowed(self, diets: list[str], allergies: list[str]) -> np.ndarray:
        """Per row of self.distinct: passes the diet labels and declares, lists or names nothing avoided."""
        m = np.ones(len(self.distinct), dtype=bool)
        for diet, col in (("Vegan", "vegan"), ("Vegetarian", "vegetarian"), ("Gluten-Free", "gluten_free")):
            if diet in diets:
                m &= self.diet_cols[col]
        if "Keto" in diets:
            m &= self.carbs <= 10
        tags, words = allergen_tags(allergies)
        for t in tags:
            m &= ~self.declared.contains(t)
        for w in words:  # ingredient text, name and English category tags
            m &= ~self.allergy_index.contains(w)
        return m

    def constraint_mask(self, df: pd.DataFrame, diets: list[str], allergies: list[str]) -> pd.Series:
        """allowed() for any slice of self.distinct."""
        return pd.Series(self.allowed(diets, allergies)[df["pos"].to_numpy()], index=df.index)

    def constraint_mask_scan(self, df: pd.DataFrame, diets: list[str], allergies: list[str]) -> pd.Series:
        """The same rules by scanning each row's text: the reference the indexes are tested against."""
        m = pd.Series(True, index=df.index)
        for diet, col in (("Vegan", "vegan"), ("Vegetarian", "vegetarian"), ("Gluten-Free", "gluten_free")):
            if diet in diets:
                m &= df[col]
        if "Keto" in diets:
            m &= df["carbohydrates"] <= 10
        tags, words = allergen_tags(allergies)
        declared = df["allergens"] + "," + df["traces"]
        for t in tags:
            m &= ~declared.str.contains(t, regex=False)
        if words:
            m &= ~df["allergy_text"].str.contains("|".join(map(re.escape, words)))
        return m

    # ---------- taste ----------
    def taste_raw(self, taste: Taste, pos: np.ndarray) -> np.ndarray:
        """Taste.raw() for rows of self.distinct, from the word matrix and brand/category codes."""
        w = self.name_stems.map(lambda t: taste.weights.get(("word", t), 0.0)).to_numpy(dtype=np.float32)
        raw = self.name_X[pos] @ w if w.any() else np.zeros(len(pos))
        for (kind, key), v in taste.weights.items():
            if kind == "brand" and key in self.brand_at:
                raw = raw + v * (self.brand_codes[pos] == self.brand_at[key])
            elif kind == "cat" and key in self.cat_at:
                raw = raw + v * (self.cat_codes[pos] == self.cat_at[key])
        return np.asarray(raw, dtype=float)

    def reason(self, row: pd.Series, taste: Taste | None) -> str | None:
        return taste.reason(row["name"], row["brand"], row["category"], CATEGORY_LABELS) if taste else None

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
                  seed: int = 0, taste: Taste | None = None, diversity: bool = True) -> pd.DataFrame:
        d = self.distinct
        ok = self.allowed(diets, allergies) & self.pickable  # a product called just "Bar" is no use as a suggestion
        if taste and taste.dismissed:  # "not for me" never comes back
            ok &= ~np.isin(self.codes, list(taste.dismissed))
        if "Eat Healthier" in goals:  # only A and B grades, unless that leaves too few to choose from
            healthy = ok & d["predicted_grade"].isin(["A", "B"]).to_numpy()
            ok = healthy if healthy.sum() >= limit else ok
        # Rank on the numeric columns only; text columns are copied for the few rows that make the shortlist.
        c = craving.lower()
        patterns = [p for w, p in CRAVINGS.items() if w in c]
        free_words = [w for w in re.findall(r"[a-z]{4,}", c) if w not in CRAVINGS and w not in {"something", "anything"}]
        df = (self.craving_cols if patterns or free_words else self.num)[ok]
        if patterns or free_words:
            narrowed = df[df["tags"].str.contains("|".join(patterns + free_words))]
            sides = {g for w, g in CRAVING_SIDES.items() if w in c}
            if len(sides) == 1:
                narrowed = narrowed[narrowed["category"].isin(SIDE_CATEGORIES[sides.pop()])]
            for w, keep in CRAVING_NUTRIENTS.items():
                if w in c:
                    narrowed = narrowed[keep(narrowed)]
            df = narrowed if len(narrowed) >= limit else df  # never return nothing because of a craving word

        rank = 0.7 * df["health_score"] / 100 + 0.3 * preference(df, goals, activity, mood, time_of_day)
        if taste:  # reorders within what the rules allow; never more than WEIGHT either way
            rank = rank + Taste.bonus(self.taste_raw(taste, df["pos"].to_numpy()))

        order = np.argsort(-rank.to_numpy(), kind="stable")
        top = d.iloc[df["pos"].to_numpy()[order[:SHORTLIST]]].assign(rank=rank.to_numpy()[order[:SHORTLIST]])
        pool = top.drop_duplicates(subset="name")
        # English names whenever there are any: only English if enough, else every English one topped up.
        en = pool[pool["english"]].head(POOL)
        if len(en) < POOL and len(order) > SHORTLIST:  # rare: too few English names near the top
            pool = d.iloc[df["pos"].to_numpy()[order]].assign(rank=rank.to_numpy()[order]).drop_duplicates(subset="name")
            en = pool[pool["english"]].head(POOL)
        if len(en) < limit:
            return pd.concat([en, pool[~pool["english"]].head(limit - len(en))])
        return self.diverse(en, limit, seed, diversity)

    @staticmethod
    def diverse(pool: pd.DataFrame, limit: int, seed: int, penalties: bool = True) -> pd.DataFrame:
        """Pick `limit` rows, each with probability growing as rank^4, without repeats (Gumbel top-k: same odds as
        weighted sampling without replacement), then MMR-style: every pick lowers the odds of the rest that share
        its brand or category, and rules out the same snack under another barcode (same name words)."""
        rng = np.random.default_rng(seed)
        key = 4 * np.log(pool["rank"].clip(lower=1e-9).to_numpy()) + rng.gumbel(size=len(pool))
        ws = [frozenset(taste_mod.words(n, b)) for n, b in zip(pool["name"], pool["brand"])]
        same = [w or n.lower() for w, n in zip(ws, pool["name"])]
        brand = pool["brand"].map(taste_mod.brand_key).to_numpy()
        cat = pool["category"].to_numpy() if "category" in pool else np.full(len(pool), "")
        chosen: list[int] = []
        for _ in range(min(limit, len(pool))):
            i = int(np.argmax(key))
            chosen.append(i)
            key[i] = -np.inf
            if penalties:
                key[[j for j, n in enumerate(same) if n == same[i]]] = -np.inf
                key -= BRAND_PENALTY * ((brand == brand[i]) & (brand != "")) + CATEGORY_PENALTY * ((cat == cat[i]) & (cat != "")) \
                    + WORD_PENALTY * np.array([len(w & ws[i]) for w in ws])
        return pool.iloc[np.sort(chosen)]

    def discover(self, *, q: str = "", category: str = "", diets=(), allergies=(), sort: str = "best",
                 seed: int | None = None, taste: Taste | None = None, collection: str = "", diversity: bool = True,
                 query: Query | None = None) -> pd.DataFrame:
        """Browse English-named snack products: search words, one category or collection, profile filters, one sort.
        sort="shuffle" orders randomly by seed (daily picks); "for_you" adds the person's taste to the health score,
        leaves out what they marked "not for me" and spreads out the first pages (see spread); "relevance" blends
        how well the search words match with the grade; every other order breaks ties by health score.
        What the search understood (typo fixes, synonyms, words left out) is in the result's attrs["search"]."""
        from app.search import parse
        query = query or parse(q)
        df = self.browse
        if category in CATEGORIES:
            df = df[df["category"] == category]
        if collection in self.collections:
            df = df[self.collections[collection][df["pos"].to_numpy()]]
        match, notes = self.matcher.match(query.terms)
        if query.terms:
            m = match[df["bpos"].to_numpy()]
            df = df[m > 0].assign(match=m[m > 0])
        df = df[self.allowed(list(dict.fromkeys([*diets, *query.diets])), [*allergies, *query.without])[df["pos"].to_numpy()]]
        df = df.drop_duplicates(subset="lname")
        notes = {**notes, "corrected": {**query.corrected, **notes["corrected"]}, "terms": query.terms, "without": query.without,
                 "diets": query.diets}
        if sort == "shuffle":
            out = df.sample(frac=1, random_state=seed or 0)
        elif sort == "for_you" and taste:
            df = df[~df["code"].isin(taste.dismissed)]
            score = 0.7 * df["health_score"] / 100 + Taste.bonus(self.taste_raw(taste, df["pos"].to_numpy()))
            out = df.assign(for_you=score).sort_values(["for_you", "health_score"], ascending=False, kind="stable")
            out = self.spread(out, "for_you") if diversity else out
        elif sort == "relevance" and query.terms:
            score = relevance(df["match"].to_numpy(), df["health_score"].to_numpy())
            out = df.assign(relevance=score, nlen=df["name"].str.len()).sort_values(
                ["relevance", "nlen"], ascending=[False, True], kind="stable").drop(columns="nlen")
        else:
            col, asc = SORTS.get(sort, SORTS["best"])
            out = df.dropna(subset=[col]).sort_values([col, "health_score"], ascending=[asc, False], kind="stable")
        out.attrs["search"] = notes
        return out

    @staticmethod
    def spread(df: pd.DataFrame, score: str, n: int = SPREAD_ROWS, window: int = SPREAD_WINDOW) -> pd.DataFrame:
        """Reorder the first n rows so that neighbours differ, MMR-style like picks but deterministic (pages stay put):
        each next row is the best one by 4 x log(score) minus the brand, shared-name-word and same-snack penalties
        against the `window` rows placed just before it. Rows after the first n keep their order."""
        head = df.iloc[:n]
        if len(head) < 3:
            return df
        base = 4 * np.log(head[score].clip(lower=1e-9).to_numpy(dtype=float))
        ws = [frozenset(taste_mod.words(nm)) for nm in head["name"]]  # brand words kept: brand "ALMONDS" must not hide "Almonds"
        brand = head["brand"].map(taste_mod.brand_key).to_numpy() if "brand" in head else np.full(len(head), "")
        same_brand = (brand[:, None] == brand[None, :]) & (brand != "")[:, None]
        shared = np.array([[len(a & b) for b in ws] for a in ws], dtype=float)
        same = np.array([[bool(a) and a == b for b in ws] for a in ws])
        pen = BRAND_PENALTY * same_brand + WORD_PENALTY * shared + SAME_SNACK_PENALTY * same
        left, order = list(range(len(head))), []
        for _ in range(len(head)):
            recent = order[-window:]
            key = base[left] - (pen[np.ix_(left, recent)].sum(axis=1) if recent else 0)
            order.append(left.pop(int(np.argmax(key))))
        return pd.concat([head.iloc[order], df.iloc[n:]])

    def similar(self, row: pd.Series, pool: pd.DataFrame, by: str = "subgroup") -> pd.DataFrame:
        """Same sub-group (or `by` column), ranked by `match`: 10 per shared name word ("popcorn") plus 1 per shared specific
        category tag ("en:hazelnut-spreads"). Without any shared word or tag, the whole sub-group (match 0).
        Products with an unknown sub-group only get matches."""
        known = row[by] not in ("", "unknown")
        same = pool[pool[by] == row[by]] if known else pool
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

    def swaps(self, row: pd.Series, diets, allergies, limit: int = 3) -> pd.DataFrame:
        """Healthier swaps: English-named snacks in the same Discover category with a strictly better grade that pass
        the person's diet and avoid list; the closest kind first (shared name words and tags, see similar), then the
        closest nutrition per 100 g. Empty when the snack has no category or already has the best grade."""
        cat = row.get("category") or ""
        if not cat:
            return self.browse.iloc[:0]
        b = self.browse
        pool = b[(b["category"] == cat) & (b["predicted_grade"] < row["predicted_grade"]) & (b["lname"] != row["name"].lower())]
        pool = pool[self.constraint_mask(pool, diets, allergies)]
        if pool.empty:
            return pool
        same = self.similar(row, pool, by="category")
        scale = self.df[NUTRIENTS].std().replace(0, 1)
        dist = ((same[NUTRIENTS].fillna(0) - row[NUTRIENTS].fillna(0).astype(float)) / scale).pow(2).sum(axis=1)
        return (same.assign(dist=dist).sort_values(["match", "dist"], ascending=[False, True], kind="stable")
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
