"""Build the homemade-snack recipe base and the USDA dish table.

Inputs (backend/data/raw/): myplate/pages/*.html and myplate/photos/* (ml.download_recipes),
usda_sr_legacy.zip and usda_fndds.zip (ml.download).

Outputs:
  backend/recipes/recipes.json      committed; snack recipes, each with USDA's required attribution
  backend/recipes/photos/<id>.jpg   committed; the recipe's own photo, resized
  data/processed/dishes.parquet     USDA FNDDS foods "as eaten" (pizza, popcorn, hummus, ...), per 100 g

Per-100 g nutrition: MyPlate gives nutrition per serving but no serving weight, so each ingredient line
is parsed (amount, unit), matched to a USDA food, and weighed with USDA portion weights. The same
matches give an independent calorie estimate; recipes whose estimate is far from MyPlate's published
calories are dropped as unreliable (see DATASET.md).

Usage: python -m ml.build_recipes            (from backend/)
"""
import html
import json
import re
import zipfile
from fractions import Fraction
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image
from sklearn.feature_extraction.text import TfidfVectorizer

BACKEND = Path(__file__).resolve().parents[1]
RAW = BACKEND / "data" / "raw"
PROCESSED = BACKEND / "data" / "processed"
OUT = BACKEND / "recipes"
NUTRIENTS = ["energy_kcal", "fat", "saturated_fat", "carbohydrates", "sugars", "fiber", "proteins", "salt"]
SR_IDS = {1008: "energy_kcal", 1004: "fat", 1258: "saturated_fat", 1005: "carbohydrates", 2000: "sugars",
          1079: "fiber", 1003: "proteins", 1093: "sodium_mg"}
FNDDS_NBR = {208: "energy_kcal", 204: "fat", 606: "saturated_fat", 205: "carbohydrates", 269: "sugars",
             291: "fiber", 203: "proteins", 307: "sodium_mg"}
SR_FVL = {"Fruits and Fruit Juices", "Vegetables and Vegetable Products", "Legumes and Legume Products"}

# A homemade *snack*: these words in the name, or a light (<= 300 kcal) serving that is not a main dish.
SNACK_WORDS = re.compile(r"\b(?:snacks?|dip|salsa|hummus|smoothie|shake|parfait|popcorn|trail mix|granola|bars?|bites?|"
                         r"balls?|muffins?|chips|crackers?|kabobs?|skewers?|wraps?|roll-ups?|quesadilla|pinwheels?|"
                         r"toast|cookies?|bread|pudding|yogurt|fruit|apple|banana|berry|berries|frozen|pops?|popsicle|"
                         r"nachos|spread|guacamole|deviled|edamame|nuts?|seeds|energy|crunch|crisps?|sticks?|mix|"
                         r"salad|cups?|boats?|ants on a log|pizza|sandwich|smores|oat|pancakes?|waffles?|bruschetta)\b", re.I)
MAIN_WORDS = re.compile(r"\b(?:chicken|beef|pork|turkey|fish|salmon|tuna|shrimp|catfish|tilapia|casserole|stew|chili|"
                        r"lasagna|soup|meatloaf|meatballs|roast|pot pie|spaghetti|rice|jambalaya|gumbo|ham|sausage|"
                        r"lamb|steak|burger|enchiladas?|stir[- ]fry|fajitas?|pasta|noodles?|macaroni|dressing|sauce|"
                        r"marinade|gravy|stuffing|broth|vinaigrette|seasoning|rub)\b", re.I)

UNIT_ML = {"cup": 240, "c": 240, "tablespoon": 15, "tbsp": 15, "tbs": 15, "teaspoon": 5, "tsp": 5, "quart": 946,
           "pint": 473, "liter": 1000, "milliliter": 1, "ml": 1, "fluid ounce": 29.6, "fl oz": 29.6, "gallon": 3785}
UNIT_G = {"ounce": 28.35, "oz": 28.35, "pound": 453.6, "lb": 453.6, "gram": 1, "g": 1, "kilogram": 1000, "kg": 1000}
COUNT_UNITS = ["slice", "clove", "stalk", "sprig", "piece", "leaf", "leaves", "head", "bunch", "ear", "link", "strip",
               "medium", "large", "small", "whole", "package", "packet", "envelope", "container", "bag", "jar", "can",
               "bottle", "box", "carton", "tortilla", "pinch", "dash"]
FRACTIONS = {"½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4", "⅛": "1/8"}
DROP_WORDS = r"\b(?:chopped|diced|sliced|minced|fresh|frozen|canned|drained|rinsed|peeled|cored|shredded|grated|cooked|" \
             r"uncooked|low-fat|lowfat|fat-free|nonfat|reduced-fat|reduced-sodium|low-sodium|no-salt-added|unsalted|" \
             r"lightly|finely|thinly|coarsely|cut|into|pieces|cubes|cubed|halved|quartered|optional|divided|plus|more|" \
             r"for|serving|to|taste|about|or|and|of|the|a|an|large|medium|small|ripe|whole|packed|softened|melted|" \
             r"beaten|thawed|crushed|ground|plain|prepared|mixed|assorted|your|choice|favorite|any|each|boneless|skinless|sifted|seedless|miniature|instant|quick|cooking|old|fashioned|uncooked|non|fat|vanilla)\b"


def text(fragment: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def amount(s: str) -> tuple[float | None, str]:
    """'1 1/2 cups milk' -> (1.5, 'cups milk'). Ranges ('2-3') take the first number."""
    for k, v in FRACTIONS.items():
        s = s.replace(k, " " + v)
    m = re.match(r"\s*((?:\d+\s+)?\d+/\d+|\d+(?:\.\d+)?)(?:\s*(?:-|to)\s*(?:\d+/\d+|\d+(?:\.\d+)?))?\s*(.*)", s)
    if not m:
        return None, s.strip()
    return float(sum(Fraction(p) for p in m.group(1).split())), m.group(2)


# ---------- USDA reference (SR Legacy + FNDDS) ----------

def read_zip(path: Path, name: str, **kw) -> pd.DataFrame:
    with zipfile.ZipFile(path) as z:
        member = next(p for p in z.namelist() if p.endswith("/" + name))
        return pd.read_csv(z.open(member), low_memory=False, **kw)


def usda_reference() -> tuple[pd.DataFrame, pd.DataFrame]:
    """(foods, portions). foods: fdc_id, name, category, source, fvl, NUTRIENTS (per 100 g)."""
    sr_zip, fn_zip = RAW / "usda_sr_legacy.zip", RAW / "usda_fndds.zip"
    # SR Legacy
    food, cats = read_zip(sr_zip, "food.csv"), read_zip(sr_zip, "food_category.csv")
    fn = read_zip(sr_zip, "food_nutrient.csv")
    fn = fn[fn["nutrient_id"].isin(SR_IDS)]
    wide = fn.pivot_table(index="fdc_id", columns="nutrient_id", values="amount", aggfunc="first").rename(columns=SR_IDS)
    food = food.merge(cats[["id", "description"]].rename(columns={"id": "food_category_id", "description": "category"}),
                      on="food_category_id")
    sr = food[["fdc_id", "description", "category"]].merge(wide.reset_index(), on="fdc_id")
    sr["source"], sr["fvl"] = "USDA SR Legacy", np.where(sr["category"].isin(SR_FVL), 100.0, 0.0)
    units = read_zip(sr_zip, "measure_unit.csv").set_index("id")["name"]
    sp = read_zip(sr_zip, "food_portion.csv")
    sp["desc"] = (sp["amount"].fillna(1).astype(str) + " " + sp["measure_unit_id"].map(units).fillna("").replace("undetermined", "")
                  + " " + sp["modifier"].fillna("").astype(str)).str.lower()
    # FNDDS
    ffood, wweia = read_zip(fn_zip, "food.csv"), read_zip(fn_zip, "wweia_food_category.csv")
    ffn = read_zip(fn_zip, "food_nutrient.csv")
    ffn["nbr"] = ffn["nutrient_id"].map(FNDDS_NBR)  # this release stores the nutrient number (208 = energy) here
    ffn = ffn.dropna(subset=["nbr"])
    fwide = ffn.pivot_table(index="fdc_id", columns="nbr", values="amount", aggfunc="first")
    ffood = ffood.merge(wweia.rename(columns={"wweia_food_category": "food_category_id",
                                              "wweia_food_category_description": "category"}), on="food_category_id", how="left")
    fd = ffood[["fdc_id", "description", "category", "food_category_id"]].merge(fwide.reset_index(), on="fdc_id")
    cat_id = fd.pop("food_category_id")
    # WWEIA 6002-6489: fruit and vegetables; 2802: beans, peas, legumes. Mixed dishes: unknown (NaN).
    fd["fvl"] = np.where(cat_id.between(6002, 6489) | (cat_id == 2802), 100.0, np.nan)
    fd["source"] = "USDA FNDDS 2021-2023"
    fp = read_zip(fn_zip, "food_portion.csv")
    fp["desc"] = fp["portion_description"].fillna("").str.lower()
    foods = pd.concat([sr, fd], ignore_index=True).rename(columns={"description": "name"})
    foods["salt"] = foods.pop("sodium_mg") * 2.5 / 1000
    portions = pd.concat([sp[["fdc_id", "desc", "gram_weight"]], fp[["fdc_id", "desc", "gram_weight"]]])
    portions = portions[portions["gram_weight"] > 0]
    portions["desc"] = portions["desc"].str.replace(r"\s+", " ", regex=True).str.strip()
    return foods, portions


# Plain words that TF-IDF alone matches to the wrong food ("flour" -> potato flour).
SYNONYMS = {
    "flour": "wheat flour, white, all-purpose, enriched, bleached", "all-purpose flour": "wheat flour, white, all-purpose, enriched, bleached",
    "whole wheat flour": "wheat flour, whole-grain (includes foods for usda's food distribution program)", "sugar": "sugars, granulated", "white sugar": "sugars, granulated",
    "brown sugar": "sugars, brown", "egg": "egg, whole, raw, fresh", "egg white": "egg, white, raw, fresh",
    "cinnamon": "spices, cinnamon, ground", "vanilla": "vanilla extract", "vanilla extract": "vanilla extract",
    "oat": "oats (includes foods for usda's food distribution program)", "oatmeal": "oats (includes foods for usda's food distribution program)", "rolled oat": "oats (includes foods for usda's food distribution program)", "milk": "milk, reduced fat, fluid, 2% milkfat, with added vitamin a and vitamin d",
    "lettuce": "lettuce, iceberg (includes crisphead types), raw", "honey": "honey", "margarine": "margarine, regular, 80% fat, composite, stick, with salt",
    "butter": "butter, salted", "corn": "corn, sweet, yellow, canned, whole kernel, drained solids", "baking powder": "leavening agents, baking powder, double-acting, sodium aluminum sulfate",
    "baking soda": "leavening agents, baking soda", "cream of tartar": "leavening agents, cream of tartar", "lemon juice": "lemon juice, raw",
    "lime juice": "lime juice, raw", "water": "water, bottled, generic", "salt": "salt, table", "pepper": "spices, pepper, black",
    "black pepper": "spices, pepper, black", "peanut butter": "peanut butter, smooth style, without salt",
    "yogurt": "yogurt, plain, low fat", "greek yogurt": "yogurt, greek, plain, lowfat",
    "applesauce": "applesauce, canned, unsweetened, with added ascorbic acid",
    "raisin": "raisins, dark, seedless (includes foods for usda's food distribution program)", "banana": "bananas, raw",
    "apple": "apples, raw, with skin (includes foods for usda's food distribution program)", "vegetable oil": "oil, vegetable, soybean, refined",
    "oil": "oil, vegetable, soybean, refined", "olive oil": "oil, olive, salad or cooking", "canola oil": "oil, canola",
    "cherry tomato": "tomatoes, red, ripe, raw, year round average", "tomato": "tomatoes, red, ripe, raw, year round average",
    "tart apple": "apples, raw, with skin (includes foods for usda's food distribution program)",
    "green pepper": "peppers, sweet, green, raw", "red pepper": "peppers, sweet, red, raw", "bell pepper": "peppers, sweet, red, raw",
    "dried cranberry": "cranberries, dried, sweetened (includes foods for usda's food distribution program)", "spinach": "spinach, raw", "grape tomato": "tomatoes, red, ripe, raw, year round average", "ice cube": "water, bottled, generic", "ice": "water, bottled, generic", "avocado": "avocados, raw, all commercial varieties", "carrot": "carrots, raw", "celery": "celery, raw",
    "onion": "onions, raw", "garlic": "garlic, raw", "cucumber": "cucumber, with peel, raw", "broccoli": "broccoli, raw",
    "vinaigrette dressing": "salad dressing, italian dressing, commercial, regular", "chicken breast": "chicken, broilers or fryers, breast, meat only, cooked, roasted",
    "strawberry": "strawberries, raw", "blueberry": "blueberries, raw", "grape": "grapes, red or green (european type, such as thompson seedless), raw",
    "orange juice": "orange juice, raw (includes foods for usda's food distribution program)", "nonfat dry milk": "milk, dry, nonfat, regular, without added vitamin a and vitamin d",
    "dry milk powder": "milk, dry, nonfat, regular, without added vitamin a and vitamin d", "pecan": "nuts, pecans", "walnut": "nuts, walnuts, english",
    "almond": "nuts, almonds", "peanut": "peanuts, all types, dry-roasted, without salt",
}
AVOID = {"Fast Foods", "Restaurant Foods", "Meals, Entrees, and Side Dishes", "Baby Foods", "American Indian/Alaska Native Foods"}


class Matcher:
    """Ingredient line -> USDA food. SR Legacy first (raw ingredients, with portion weights), FNDDS when
    SR has nothing close. TF-IDF over names, plus: the food's leading words must appear in the line."""

    def __init__(self, foods: pd.DataFrame, portions: pd.DataFrame):
        self.foods = foods.dropna(subset=["energy_kcal"]).reset_index(drop=True)
        self.foods["fdc_id"] = self.foods["fdc_id"].astype(int)
        self.vec = TfidfVectorizer(token_pattern=r"[a-z]+", preprocessor=self.norm, sublinear_tf=True)
        self.X = self.vec.fit_transform(self.foods["name"])
        self.head = self.foods["name"].str.lower().str.split(",").str[0].map(self.norm).to_numpy()
        self.bonus = (self.foods["name"].str.contains(r"\braw\b|\bplain\b|\bfresh\b", case=False) * 0.05
                      - self.foods["name"].str.len() / 2000
                      - self.foods["category"].isin(AVOID) * 0.3
                      - self.foods["source"].str.contains("FNDDS") * 0.1).to_numpy()
        self.portions = {k: g for k, g in portions.assign(fdc_id=portions["fdc_id"].astype(int)).groupby("fdc_id")}
        self.exact = {n.lower(): i for i, n in enumerate(self.foods["name"])}

    @staticmethod
    def norm(s: str) -> str:
        words = re.findall(r"[a-z]+", s.lower())
        out = []
        for w in words:
            if len(w) > 4 and w.endswith("ies"):
                w = w[:-3] + "y"
            elif len(w) > 3 and w.endswith("es") and w[-3] in "sxh" or (len(w) > 4 and w.endswith("oes")):
                w = w[:-2]
            elif len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
                w = w[:-1]
            out.append(w)
        return " ".join(out)

    def match(self, ingredient: str) -> tuple[pd.Series | None, float]:
        key = ingredient.lower().strip()
        if key in self.exact:
            return self.foods.iloc[self.exact[key]], 1.0
        q = " ".join(re.sub(DROP_WORDS, " ", self.norm(ingredient)).split())
        if not q:
            return None, 0.0
        if q in SYNONYMS and SYNONYMS[q] in self.exact:
            return self.foods.iloc[self.exact[SYNONYMS[q]]], 1.0
        qw = set(q.split())
        sims = (self.X @ self.vec.transform([q]).T).toarray().ravel()
        head_in = np.array([bool(h) and set(h.split()) <= qw for h in self.head])
        sims = sims + self.bonus + head_in * 0.25 + (self.head == q) * 0.2
        i = int(sims.argmax())
        return self.foods.iloc[i], float(sims[i])

    def grams(self, food: pd.Series, qty: float | None, rest: str) -> float | None:
        """Weight of one ingredient line, or None if it cannot be estimated."""
        qty = 1.0 if qty is None else qty
        r = rest.lower()
        paren = re.search(r"\((\d+(?:\.\d+)?)\s*-?\s*(ounce|oz|gram|g|pound|lb)s?\b", r)
        if paren:  # "1 can (15 ounces) black beans"
            return qty * float(paren.group(1)) * UNIT_G[paren.group(2)]
        unit = re.match(r"(fluid ounces?|fl\.? oz|[a-z]+)\.?", r)
        word = unit.group(1).replace("fl. oz", "fl oz") if unit else ""
        word = word if word in ("fluid ounce", "fl oz") else re.sub(r"(?<=[a-z]{3})(es|s)$", "", word) if word not in UNIT_ML and word not in UNIT_G else word
        if word in ("tomato", "potato"):
            word = word
        ports = self.portions.get(int(food["fdc_id"]))
        if word in UNIT_G:
            return qty * UNIT_G[word]
        if word in UNIT_ML or word.rstrip("s") in UNIT_ML:
            ml = qty * UNIT_ML.get(word, UNIT_ML.get(word.rstrip("s")))
            if ports is not None:
                for rx, per in ((r"^1(\.0)? cups?\b", 240), (r"^1(\.0)? (tbsp|tablespoons?)\b", 15), (r"^1(\.0)? (tsp|teaspoons?)\b", 5),
                                (r"^1(\.0)? (fl oz|fluid ounce)", 29.6)):
                    hit = ports[ports["desc"].str.contains(rx)]
                    if len(hit):
                        return ml / per * float(hit["gram_weight"].iloc[0])
            return ml  # water-like density
        if word in ("pinch", "dash"):
            return qty * 0.4
        if ports is not None and len(ports):
            keys = ([word] if word in COUNT_UNITS else []) + ["medium", "large", "small", "whole", "slice", "piece", "each", "fruit", "item"]
            for key in keys:
                hit = ports[ports["desc"].str.contains(rf"^1(?:\.0)? (?:\w+ )?{key}\b", regex=True)]
                if len(hit):
                    return qty * float(hit["gram_weight"].iloc[0])
            other = ports[~ports["desc"].str.contains(r"cup|tbsp|tablespoon|tsp|teaspoon|\boz\b|ounce|quantity not specified|lb|pound|gram|inch")]
            if len(other):
                return qty * float(other["gram_weight"].iloc[0])
        return None


# ---------- MyPlate pages ----------

def parse(page: str) -> dict | None:
    m = re.search(r'<script type="application/ld\+json">(.*?)</script>', page, re.S)
    if not m:
        return None
    graph = json.loads(m.group(1)).get("@graph", [])
    rec = next((g for g in graph if g.get("@type") == "Recipe"), None)
    if not rec:
        return None
    ing = re.search(r'field--name-field-(?:mp-)?ingredients.*?<ul[^>]*>(.*?)</ul>', page, re.S)
    steps = re.search(r'field--name-field-instructions.*?<div class="field__item">(.*?)</div>', page, re.S)
    src = re.search(r'field--name-field-source.*?<span class="field__item">(.*?)</span>\s*</span>', page, re.S)
    makes = re.search(r"Makes:</span>\s*<span[^>]*>(.*?)</span>", page, re.S)
    desc = re.search(r'mp-recipe-full__description">(.*?)</div>', page, re.S)
    if not ing or not steps:
        return None
    lines = []
    for li in re.findall(r"<li[^>]*>(.*?)</li>", ing.group(1), re.S):
        note = re.search(r'<span class="notes">(.*?)</span>', li, re.S)
        main = text(re.sub(r'<span class="notes">.*?</span>', "", li, flags=re.S))
        if main:
            lines.append({"text": main, "note": text(note.group(1)) if note else ""})
    instr = [text(s) for s in re.findall(r"<li[^>]*>(.*?)</li>", steps.group(1), re.S)] or \
            [text(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", steps.group(1), re.S)]
    instr = [s for s in instr if s and not re.match(r"wash (your )?hands", s, re.I)]
    servings = re.search(r"(\d+(?:\.\d+)?)", text(makes.group(1))) if makes else None
    n = dict(rec.get("nutrition") or {})
    # Older pages put only calories in the structured data; the rest is in the nutrition table (rounded).
    for cls, key in (("total_calories", "calories"), ("total_fat", "fatContent"), ("saturated_fat", "saturatedFatContent"),
                     ("sodium", "sodiumContent"), ("carbohydrates", "carbohydrateContent"), ("dietary_fiber", "fiberContent"),
                     ("total_sugars", "sugarContent"), ("protein", "proteinContent")):
        cell = re.search(rf'class="np_row[^"]*\b{cls}\b[^"]*"[^>]*>\s*<td>[^<]*</td>\s*<td>\s*([\d.]+)', page)
        if key not in n and cell:
            n[key] = cell.group(1)
    if "calories" not in n:
        return None
    num = lambda k: float(re.match(r"[\d.]+", n[k]).group()) if n.get(k) and re.match(r"[\d.]+", n[k]) else None
    size = n.get("servingSize") or ""
    size = size[0] if isinstance(size, list) else size  # sometimes ["1 slice", "1/12 of recipe"]
    size = "" if re.fullmatch(r"[\d.\s]*", size) else text(size)  # a bare "1" says nothing
    count = float(servings.group(1)) if servings else None
    return {
        "name": html.unescape(rec["name"]).strip(), "description": text(desc.group(1)) if desc else "",
        "servings": int(count) if count and count.is_integer() else count, "serving_size": size,
        "ingredients": lines, "instructions": instr, "source": text(src.group(1)) if src else "",
        "per_serving": {"energy_kcal": num("calories"), "fat": num("fatContent"), "saturated_fat": num("saturatedFatContent"),
                        "carbohydrates": num("carbohydrateContent"), "sugars": num("sugarContent"),
                        "fiber": num("fiberContent"), "proteins": num("proteinContent"),
                        "salt": None if num("sodiumContent") is None else num("sodiumContent") * 2.5 / 1000},
    }


SKIP_LINE = re.compile(r"cooking spray|nonstick spray|to taste|as needed|optional|for garnish|toppings?\b", re.I)


def weigh(rec: dict, matcher: Matcher) -> dict | None:
    """Serving weight, an independent calorie estimate, and fruit/veg/legume share from the ingredient lines.
    Like MyPlate's own calculation: the first of several choices, the smaller of a range; lines without an
    amount (seasoning "to taste", sprays, optional toppings) are not counted."""
    total = kcal = fvl_g = 0.0
    matched = []
    for line in rec["ingredients"]:
        qty, rest = amount(line["text"])
        if qty is None or SKIP_LINE.search(line["text"]):
            continue
        name = re.sub(r"\(.*?\)", " ", rest).lower()
        name = re.sub(r"^(?:fluid ounces?|fl\.? oz|[a-z]+\.?)\s+(?:of\s+)?", lambda m: "" if re.sub(r"(es|s)$", "", m.group(0).split()[0].rstrip(".")) in
                      list(UNIT_ML) + list(UNIT_G) + COUNT_UNITS + ["cup", "tablespoon", "teaspoon", "ounce", "pound", "gram"] else m.group(0), name)
        name = re.sub(r"\b([\w-]+) or [\w-]+\b", r"\1", name)  # "low-fat or fat-free milk": the first choice
        name = re.split(r",|;", name)[0]
        food, score = matcher.match(name)
        if food is None or score < 0.25:
            return None
        g = matcher.grams(food, qty, rest)
        if g is None:
            return None
        total += g
        kcal += g * float(food["energy_kcal"]) / 100
        fvl_g += g * (food["fvl"] if pd.notna(food["fvl"]) else 0) / 100
        matched.append({"line": line["text"], "usda": food["name"], "fdc_id": int(food["fdc_id"]), "grams": round(g, 1)})
    if not total or not rec["servings"]:
        return None
    return {"serving_g": total / rec["servings"], "kcal_estimate": kcal / rec["servings"],
            "fvl": min(100.0, 100 * fvl_g / total), "matches": matched}


def photo(slug: str) -> str | None:
    src = next((p for p in (RAW / "myplate" / "photos").glob(f"{slug}.*")), None)
    if src is None:
        return None
    try:
        im = Image.open(src).convert("RGB")
    except OSError:
        return None
    im.thumbnail((640, 640))
    (OUT / "photos").mkdir(parents=True, exist_ok=True)
    im.save(OUT / "photos" / f"{slug}.jpg", quality=80, optimize=True)
    return f"{slug}.jpg"


# Indian snacks (and a few simple combinations): no public-domain composition table covers them, so each is estimated from a typical
# ingredient mix (grams per ~100 g of finished snack, frying oil as absorbed). Our own approximations.
INDIAN = {
    "samosa": [("wheat flour, white, all-purpose, unenriched", 30), ("potatoes, boiled, cooked without skin, flesh, without salt", 35),
               ("oil, vegetable, soybean, refined", 15), ("peas, green, frozen, cooked, boiled, drained, without salt", 10), ("onions, raw", 5), ("salt, table", 1)],
    "pakora": [("chickpea flour (besan)", 30), ("onions, raw", 35), ("oil, vegetable, soybean, refined", 15), ("water, tap, drinking", 15), ("salt, table", 1)],
    "onion bhaji": [("chickpea flour (besan)", 25), ("onions, raw", 50), ("oil, vegetable, soybean, refined", 15), ("salt, table", 1)],
    "bhel puri": [("rice, puffed", 40), ("potatoes, boiled, cooked without skin, flesh, without salt", 20), ("onions, raw", 10),
                  ("tomatoes, red, ripe, raw, year round average", 10), ("chickpea flour (besan)", 5), ("oil, vegetable, soybean, refined", 3),
                  ("tamarinds, raw", 5), ("sugars, granulated", 5), ("peanuts, all types, dry-roasted, without salt", 5)],
    "pani puri": [("wheat flour, white, all-purpose, unenriched", 20), ("oil, vegetable, soybean, refined", 8),
                  ("potatoes, boiled, cooked without skin, flesh, without salt", 20), ("chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt", 15),
                  ("water, tap, drinking", 30), ("tamarinds, raw", 3), ("sugars, granulated", 3)],
    "dhokla": [("chickpea flour (besan)", 35), ("yogurt, plain, whole milk", 15), ("water, tap, drinking", 40), ("oil, vegetable, soybean, refined", 4),
               ("sugars, granulated", 2), ("salt, table", 1)],
    "idli": [("rice, white, long-grain, regular, raw, unenriched", 25), ("mungo beans, mature seeds, raw", 10), ("water, tap, drinking", 65)],
    "dosa": [("rice, white, long-grain, regular, raw, unenriched", 25), ("mungo beans, mature seeds, raw", 8), ("water, tap, drinking", 55),
             ("oil, vegetable, soybean, refined", 5)],
    "vada": [("mungo beans, mature seeds, raw", 45), ("water, tap, drinking", 30), ("oil, vegetable, soybean, refined", 20), ("onions, raw", 5)],
    "vada pav": [("rolls, dinner, plain, commercially prepared (includes brown-and-serve)", 45), ("potatoes, boiled, cooked without skin, flesh, without salt", 30),
                 ("chickpea flour (besan)", 8), ("oil, vegetable, soybean, refined", 10)],
    "kachori": [("wheat flour, white, all-purpose, unenriched", 35), ("oil, vegetable, soybean, refined", 22), ("mung beans, mature seeds, raw", 20),
                ("water, tap, drinking", 20)],
    "murukku": [("rice flour, white, unenriched", 50), ("chickpea flour (besan)", 15), ("oil, vegetable, soybean, refined", 30), ("seeds, sesame seeds, whole, dried", 3)],
    "namkeen mix": [("chickpea flour (besan)", 35), ("oil, vegetable, soybean, refined", 30), ("peanuts, all types, dry-roasted, without salt", 20),
                    ("rice, puffed", 10), ("salt, table", 2)],
    "poha": [("rice, white, long-grain, regular, raw, unenriched", 30), ("water, tap, drinking", 45), ("oil, vegetable, soybean, refined", 6), ("onions, raw", 10),
             ("peanuts, all types, dry-roasted, without salt", 5), ("potatoes, boiled, cooked without skin, flesh, without salt", 5)],
    "upma": [("semolina, enriched", 30), ("water, tap, drinking", 55), ("oil, vegetable, soybean, refined", 6), ("onions, raw", 6),
             ("peas, green, frozen, cooked, boiled, drained, without salt", 3)],
    "jalebi": [("wheat flour, white, all-purpose, unenriched", 25), ("sugars, granulated", 45), ("oil, vegetable, soybean, refined", 20), ("water, tap, drinking", 10)],
    "gulab jamun": [("milk, dry, whole, without added vitamin d", 25), ("wheat flour, white, all-purpose, unenriched", 5), ("sugars, granulated", 40),
                    ("water, tap, drinking", 15), ("butter oil, anhydrous", 15)],
    "ladoo": [("chickpea flour (besan)", 40), ("sugars, granulated", 30), ("butter oil, anhydrous", 30)],
    "chole bhature": [("chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt", 35), ("onions, raw", 8),
                      ("tomatoes, red, ripe, raw, year round average", 8), ("oil, vegetable, soybean, refined", 12),
                      ("wheat flour, white, all-purpose, unenriched", 25), ("water, tap, drinking", 12)],
    "pav bhaji": [("vegetables, mixed, frozen, cooked, boiled, drained, without salt", 40), ("potatoes, boiled, cooked without skin, flesh, without salt", 20),
                  ("butter, salted", 8), ("rolls, dinner, plain, commercially prepared (includes brown-and-serve)", 30), ("tomatoes, red, ripe, raw, year round average", 10)],
    "aloo tikki": [("potatoes, boiled, cooked without skin, flesh, without salt", 70), ("oil, vegetable, soybean, refined", 10),
                   ("peas, green, frozen, cooked, boiled, drained, without salt", 10), ("bread crumbs, dry, grated, plain", 8)],
    "masala chai": [("beverages, tea, black, brewed, prepared with tap water", 50), ("milk, whole, 3.25% milkfat, with added vitamin d", 40), ("sugars, granulated", 7)],
    "lassi": [("yogurt, plain, whole milk", 60), ("water, tap, drinking", 25), ("sugars, granulated", 10)],
    "roasted makhana": [("seeds, lotus seeds, dried", 90), ("oil, vegetable, soybean, refined", 8), ("salt, table", 1)],
    # Simple combinations with no single USDA entry.
    "caprese salad": [("tomatoes, red, ripe, raw, year round average", 60), ("cheese, mozzarella, whole milk", 30), ("oil, olive, salad or cooking", 8)],
    "veggie sticks with ranch dip": [("carrots, raw", 40), ("celery, raw", 30), ("salad dressing, ranch dressing, regular", 30)],
    "toast with peanut butter": [("bread, whole-wheat, commercially prepared, toasted", 60), ("peanut butter, smooth style, without salt", 40)],
    "avocado toast": [("bread, whole-wheat, commercially prepared, toasted", 55), ("avocados, raw, all commercial varieties", 45)],
    "apple slices with peanut butter": [("apples, raw, with skin (includes foods for usda's food distribution program)", 80),
                                        ("peanut butter, smooth style, without salt", 20)],
    "hummus with veggie sticks": [("hummus, commercial", 40), ("carrots, raw", 30), ("celery, raw", 15), ("cucumber, with peel, raw", 15)],
    "greek yogurt with berries": [("yogurt, greek, plain, lowfat", 70), ("blueberries, raw", 15), ("strawberries, raw", 15)],
    "paneer tikka": [("cheese, queso fresco", 70), ("peppers, sweet, green, raw", 10), ("onions, raw", 10), ("yogurt, plain, whole milk", 7),
                     ("oil, vegetable, soybean, refined", 3)],
}


def indian_estimates(matcher: Matcher) -> list[dict]:
    out = []
    for name, parts in INDIAN.items():
        total = sum(g for _, g in parts)
        per100 = dict.fromkeys(NUTRIENTS, 0.0)
        fvl, used = 0.0, []
        for query, g in parts:
            food, _ = matcher.match(query)
            used.append({"ingredient": query.split(",")[0].split(" (")[0].lower(), "usda": food["name"], "fdc_id": int(food["fdc_id"]), "grams": g})
            for n in NUTRIENTS:
                per100[n] += (0 if pd.isna(food[n]) else float(food[n])) * g / total
            fvl += (food["fvl"] if pd.notna(food["fvl"]) else 0) * g / total
        out.append({"id": "estimate-" + name.replace(" ", "-"), "name": name.title(),
                    "ingredients": list(dict.fromkeys(u["ingredient"] for u in used if u["ingredient"] not in ("water", "salt"))),
                    "per_100g": {k: round(v, 2) for k, v in per100.items()}, "fruits_veg_legumes": round(fvl, 1),
                    "usda_matches": used,
                    "source": "Estimated from a typical ingredient mix using USDA FoodData Central values"})
    return out


def main() -> None:
    foods, portions = usda_reference()
    dishes = foods[foods["source"].str.startswith("USDA FNDDS")].drop(columns=["source"]).rename(columns={"fvl": "fruits_veg_legumes"})
    PROCESSED.mkdir(parents=True, exist_ok=True)
    dishes.reset_index(drop=True).to_parquet(PROCESSED / "dishes.parquet", index=False)
    print(f"dishes (FNDDS): {len(dishes):,}")

    matcher = Matcher(foods, portions)
    OUT.mkdir(parents=True, exist_ok=True)
    est = indian_estimates(matcher)
    (OUT / "estimates.json").write_text(json.dumps(est, indent=1))
    print(f"typical-ingredient estimates: {len(est)}")
    pages = sorted((RAW / "myplate" / "pages").glob("*.html"))
    counts = {"pages": len(pages), "parsed": 0, "snack": 0, "weighed": 0, "kept": 0, "with_photo": 0}
    errors, out = [], []
    for p in pages:
        rec = parse(p.read_text(errors="ignore"))
        if rec is None:
            continue
        counts["parsed"] += 1
        kcal = rec["per_serving"]["energy_kcal"]
        snack = SNACK_WORDS.search(rec["name"]) and not MAIN_WORDS.search(rec["name"]) and kcal is not None and kcal <= 400
        if not snack or any(v is None for k, v in rec["per_serving"].items() if k != "fiber"):
            continue
        counts["snack"] += 1
        w = weigh(rec, matcher)
        if w is None:
            continue
        counts["weighed"] += 1
        err = w["kcal_estimate"] / kcal - 1 if kcal else 0
        per100 = {k: None if v is None else round(v * 100 / w["serving_g"], 2) for k, v in rec["per_serving"].items()}
        plausible = per100["energy_kcal"] <= 900 and per100["fat"] + per100["carbohydrates"] + per100["proteins"] <= 100
        # The ingredient-based estimate must land within 40 % of MyPlate's calories (or 40 kcal for light snacks).
        if not plausible or (abs(err) > 0.4 and abs(w["kcal_estimate"] - kcal) > 40):
            continue
        errors.append(err)
        counts["kept"] += 1
        img = photo(p.stem)
        counts["with_photo"] += bool(img)
        out.append({
            "id": p.stem, "name": rec["name"], "description": rec["description"],
            "servings": rec["servings"], "serving_size": rec["serving_size"], "serving_g": round(w["serving_g"]),
            "ingredients": [i["text"] + (f" {i['note']}" if i["note"] else "") for i in rec["ingredients"]],
            "instructions": rec["instructions"],
            "per_serving": rec["per_serving"], "per_100g": per100, "fruits_veg_legumes": round(w["fvl"], 1),
            "photo": img, "source": rec["source"] or "USDA MyPlate Kitchen",
            "url": f"https://www.myplate.gov/recipes/{p.stem}",
            "usda_matches": w["matches"],
        })
    OUT.mkdir(parents=True, exist_ok=True)
    if out:
        (OUT / "recipes.json").write_text(json.dumps(out, indent=1, ensure_ascii=False))
    else:  # no MyPlate pages downloaded (fresh clone): keep the committed recipe base instead of wiping it
        print("no recipe pages found; kept the existing recipes/recipes.json")
    e = np.abs(errors)
    print(json.dumps(counts))
    if len(e):
        print(f"calorie check, ingredient estimate vs MyPlate: median |error| {np.median(e):.1%}, 90th pct {np.percentile(e, 90):.1%}")


if __name__ == "__main__":
    main()
