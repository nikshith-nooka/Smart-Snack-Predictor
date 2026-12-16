"""Smart Snack Predictor API. Run: uvicorn app.main:app  (from backend/)"""
import io
import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import httpx
import pandas as pd
import zxingcpp
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi import Path as Path_
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image

from app.catalogue import (CATEGORIES, CATEGORY_LABELS, COLLECTIONS, NUTRIENTS, PROCESSED, SORTS, Catalogue, allergy_conflicts,
                           ingredients_incomplete, swap_why)
from app import logs
from app.kitchen import RECIPES, Kitchen, seasonal_collection, tags_from_text
from app.models import MoodModel, NutriScoreModel, reason_text
from app.schemas import (MAX_AVOID, MAX_SEED, Allergy, CompareRequest, Diet, Goal, Item, MoodRequest, PantryRequest, PredictRequest,
                         Profile, RecommendRequest, SnackId, TasteSignals)
from app.security import CORS_ORIGINS, Guard, install_error_handlers, rate_limit
from app.taste import Signal, Taste
from app.vision import SNACKS, PhotoRecognizer

MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_IMAGE_PIXELS = 50_000_000  # a 48-megapixel phone photo fits; PIL refuses far larger files on its own
SCAN_FORMATS = {"JPEG", "MPO", "PNG", "WEBP", "GIF", "BMP"}  # MPO: some phones' JPEGs
MAX_PHOTO_BYTES = 2 * 1024 * 1024
# The product-photo proxy only ever fetches from Open Food Facts' image host, over HTTPS, without following redirects.
PHOTO_HOSTS = {"images.openfoodfacts.org"}
PHOTO_TYPES = {"image/jpeg": (".jpg", b"\xff\xd8\xff"), "image/png": (".png", b"\x89PNG\r\n\x1a\n"), "image/webp": (".webp", b"RIFF")}
# Connect covers the TLS handshake, which takes 3.5-6 s to Open Food Facts from some networks; 3 s cut every photo off.
PHOTO_CLIENT = httpx.Client(timeout=httpx.Timeout(6.0, connect=10.0), follow_redirects=False)
PHOTO_CACHE = Path(__file__).resolve().parents[1] / "data" / "photo_cache"  # gitignored, like all of data/
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
state: dict = {}
logs.setup()
log = logging.getLogger("snack")
NOT_READY = "The snack service has no data loaded yet. Please try again later."


@asynccontextmanager
async def lifespan(_: FastAPI):
    # SNACK_DATA_DIR points at another processed-data folder (the tests' small fixture catalogue, a container volume).
    data = Path(os.environ.get("SNACK_DATA_DIR") or PROCESSED)
    started = time.perf_counter()
    try:
        model = NutriScoreModel()
        cat = Catalogue(model, data)
        state.update(model=model, mood=MoodModel(), cat=cat, kitchen=Kitchen(model, cat, processed=data))
    except Exception:  # missing or unreadable data or model files: start anyway, report "degraded" and answer 503
        log.exception("Could not load the catalogue or models from %s. Build the data (README, Run it) or set "
                      "SNACK_DATA_DIR to a folder with snacks.parquet, whole_foods.parquet and dishes.parquet.", data)
        state.clear()
    else:
        log.info("Loaded %d products and %d whole foods in %.1f s", len(cat.df), len(cat.foods), time.perf_counter() - started)
    if os.environ.get("SNACK_WARM_VISION") == "1":  # load the photo recogniser in the background, not on the first scan
        threading.Thread(target=warm_recogniser, daemon=True).start()
    yield
    state.clear()


def ready(request: Request):
    """Every API route but /api/health answers 503 while the catalogue is not loaded, instead of crashing with a 500."""
    if "cat" not in state and request.url.path.startswith("/api/") and request.url.path != "/api/health":
        raise HTTPException(503, NOT_READY)


app = FastAPI(title="Smart Snack Predictor", lifespan=lifespan, dependencies=[Depends(ready)])
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])
app.add_middleware(Guard)  # added last, so it is outermost: headers and limits apply to CORS answers too
install_error_handlers(app)
if (RECIPES / "photos").exists():
    app.mount("/api/photos", StaticFiles(directory=RECIPES / "photos"), name="photos")


VISION_LOCK = threading.Lock()


def recogniser() -> PhotoRecognizer | None:
    """Loaded on first use (a few seconds) or at startup with SNACK_WARM_VISION=1; None without the weights or with
    SNACK_VISION=off (scans then read barcodes only, and say so)."""
    with VISION_LOCK:  # a scan arriving during the background warm-up waits for it instead of loading twice
        if "vision" not in state:
            on = os.environ.get("SNACK_VISION", "").strip().lower() != "off"
            state["vision"] = PhotoRecognizer() if on and PhotoRecognizer.available() else None
        return state["vision"]


def warm_recogniser():
    rec = recogniser()
    if rec is not None:
        rec.predict(Image.new("RGB", (224, 224), "white"))  # first inference is slower than the rest


def taste_of(t: TasteSignals) -> Taste:
    """Snack ids from the browser -> signals with the name, brand and category we know for each. Unknown ids are skipped."""
    cat: Catalogue = state["cat"]
    k: Kitchen = state["kitchen"]
    out = []
    for kind in ("saved", "logged", "viewed", "dismissed"):
        for sid in getattr(t, kind):
            if sid in k.recipes.index:
                r = k.recipes.loc[sid]
                out.append(Signal(kind, sid, r["name"], "", "homemade"))
            elif sid in k.foods.index:
                out.append(Signal(kind, sid, k.foods.loc[sid, "name"]))
            elif (r := cat.get(sid)) is not None:
                out.append(Signal(kind, sid, r["name"], r["brand"], r["category"]))
    return Taste(out)


def nutrients_of(row: pd.Series) -> dict:
    return {n: None if pd.isna(row[n]) else round(float(row[n]), 2) for n in NUTRIENTS}


def summary(row: pd.Series) -> dict:
    """Compact product card."""
    grade = row["nutriscore_grade"]
    return {
        "code": row["code"], "name": row["name"], "brand": row["brand"],
        # Served through /api/product-photo so the browser never calls Open Food Facts itself.
        "image_url": f"/api/product-photo/{row['code']}" if photo_url_ok(row["image_url"]) else None,
        "subgroup": row["subgroup"], "category": row["category"] or None, "nutrients": nutrients_of(row),
        "serving_g": None if pd.isna(row["serving_g"]) else float(row["serving_g"]),
        "predicted_grade": row["predicted_grade"], "health_score": int(row["health_score"]),
        "official_grade": grade.upper() if isinstance(grade, str) else None,
    }


def card(row: pd.Series) -> dict:
    """Summary plus the model's full prediction and a one-line reason (for result lists)."""
    pred = state["model"].predict(nutrients_of(row))
    return {**summary(row), "prediction": pred, "reason": reason_text(pred)}


def detail(row: pd.Series, diets: list[str], allergies: list[str]) -> dict:
    cat: Catalogue = state["cat"]
    return {
        **card(row),
        "ingredients": row["ingredients"],
        "ingredients_incomplete": ingredients_incomplete(row, allergies),
        # Ticks only for what the pack's label says (not OFF's guess from the ingredients).
        "diet": {"vegan": bool(row["vegan_label"]), "vegetarian": bool(row["vegetarian_label"]),
                 "gluten_free": bool(row["gluten_free"])},
        "allergens_declared": [t.split(":", 1)[-1] for t in row["allergens"].split(",") if t],
        "allergy_conflicts": allergy_conflicts(row, allergies),
        "alternatives": [summary(r) for _, r in cat.alternatives(row, diets, allergies).iterrows()],
        "variations": [summary(r) for _, r in cat.variations(row, diets, allergies).iterrows()],
        "swaps": product_swaps(row, diets, allergies),
        "source": "Open Food Facts",
    }


def product_swaps(row: pd.Series, diets: list[str], allergies: list[str]) -> list[dict]:
    """Healthier swaps (Catalogue.swaps), each with its reason in numbers from the catalogue (swap_why)."""
    cat: Catalogue = state["cat"]
    mine = nutrients_of(row)
    return [{**summary(r), "kind": "product", "why": swap_why(mine, row["predicted_grade"], nutrients_of(r), r["predicted_grade"])}
            for _, r in cat.swaps(row, diets, allergies).iterrows()]


@app.get("/api/health")
def health():
    """Liveness and what is loaded. No settings, paths or library versions. 503 "degraded" without the data."""
    if "cat" not in state:
        return JSONResponse({"status": "degraded", "detail": NOT_READY}, 503)
    cat: Catalogue = state["cat"]
    return {"status": "ok", "products": len(cat.df), "whole_foods": len(cat.foods)}


@app.get("/api/lookup", dependencies=[Depends(rate_limit("search"))])
def lookup(q: str = Query(min_length=2, max_length=120), diet: list[Diet] = Query([], max_length=5),
           allergy: list[Item] = Query([], max_length=MAX_AVOID)):
    """Any snack by name (or recipe id): recipes, then the catalogue, then USDA foods."""
    k: Kitchen = state["kitchen"]
    hit = k.resolve(q)
    if hit is None:
        raise HTTPException(404, f"We couldn't find a snack that matches \"{q}\". Try a simpler name, like \"apple\" or \"popcorn\".")
    row, kind = hit["row"], hit["kind"]
    out = detail(row, diet, allergy) if kind == "product" \
        else k.detail(row, kind, diet, allergy)
    exact = hit["score"] >= 0.95 or q.strip().lower() == str(row["name"]).lower()
    return {**out, "kind": kind, "match": {"query": q, "name": row["name"], "score": round(hit["score"], 3), "exact": exact}}


@app.get("/api/snacks", dependencies=[Depends(rate_limit("search"))])
def search(q: str = Query(min_length=2, max_length=80), limit: int = Query(20, ge=1, le=50)):
    return [summary(r) for _, r in state["cat"].search(q, limit).iterrows()]


@app.get("/api/snacks/{code}", dependencies=[Depends(rate_limit("search"))])
def product(code: str = Path_(pattern=r"^\d{4,14}$"), diet: list[Diet] = Query([], max_length=5),
            allergy: list[Item] = Query([], max_length=MAX_AVOID)):
    row = state["cat"].get(code)
    if row is None:
        raise HTTPException(404, f"We don't have a product with barcode {code} yet.")
    return detail(row, diet, allergy)


def collection_info(cid: str, month: int) -> dict | None:
    if cid == "seasonal":
        season, rule, _ = seasonal_collection(month)
        return {"id": cid, "title": "Seasonal homemade", "rule": rule, "kind": "homemade", "season": season}
    if cid in COLLECTIONS:
        title, rule = COLLECTIONS[cid]
        return {"id": cid, "title": title, "rule": rule, "kind": "packaged"}
    return None


@app.get("/api/collections", dependencies=[Depends(rate_limit("search"))])
def collections(month: int = Query(0, ge=0, le=12)):
    """Rule-based collections, each with its rule in words and how many snacks it holds (before your own filters).
    month (1-12) picks the season for Seasonal homemade; 0 means this month on the server."""
    cat: Catalogue = state["cat"]
    k: Kitchen = state["kitchen"]
    month = month or datetime.now().month
    out = []
    for cid in [*COLLECTIONS, "seasonal"]:
        info = collection_info(cid, month)
        n = len(k.discover(collection=cid, month=month)) if cid == "seasonal" else len(cat.discover(collection=cid))
        out.append({**info, "count": n})
    return out


@app.get("/api/discover", dependencies=[Depends(rate_limit("search"))])
def discover(q: str = Query("", max_length=80), category: str = Query("", max_length=20),
             sort: str = Query("best", pattern="^(best|protein|fibre|less_sugar|fewer_calories|widely_sold|shuffle|for_you|relevance)$"),
             diet: list[Diet] = Query([], max_length=5), allergy: list[Item] = Query([], max_length=MAX_AVOID),
             limit: int = Query(24, ge=1, le=48), offset: int = Query(0, ge=0, le=10_000), seed: int = Query(0, ge=0, le=MAX_SEED),
             collection: str = Query("", max_length=30), month: int = Query(0, ge=0, le=12),
             saved: list[SnackId] = Query([], max_length=50), logged: list[SnackId] = Query([], max_length=50),
             viewed: list[SnackId] = Query([], max_length=50), dismissed: list[SnackId] = Query([], max_length=50)):
    """Browse snacks: packaged products by category or collection, or homemade recipes (category=homemade).
    q understands typos, synonyms and "without X" (see app.search); sort=relevance blends the match with the grade.
    sort=for_you also takes the person's taste signals (saved, logged, viewed, dismissed snack ids)."""
    if category and category != "homemade" and category not in CATEGORIES:
        raise HTTPException(422, "Unknown category")
    month = month or datetime.now().month
    info = collection_info(collection, month) if collection else None
    if collection and info is None:
        raise HTTPException(422, "Unknown collection")
    k: Kitchen = state["kitchen"]
    taste = taste_of(TasteSignals(saved=saved, logged=logged, viewed=viewed, dismissed=dismissed)) if sort == "for_you" else None
    if category == "homemade" or (info and info["kind"] == "homemade"):
        df = k.discover(q=q, diets=diet, allergies=allergy, sort=sort, seed=seed, taste=taste, collection=collection, month=month)
        page = df.iloc[offset:offset + limit]
        items = [{**k.summary(r, "recipe"), "personal_reason": taste.reason(r["name"], "", "homemade", CATEGORY_LABELS) if taste else None}
                 for _, r in page.iterrows()]
    else:
        cat: Catalogue = state["cat"]
        df = cat.discover(q=q, category=category, diets=diet, allergies=allergy, sort=sort, seed=seed, taste=taste, collection=collection)
        items = [{**summary(r), "kind": "product", "listings": int(r["listings"]), "personal_reason": cat.reason(r, taste)}
                 for _, r in df.iloc[offset:offset + limit].iterrows()]
    return {"items": items, "total": len(df), "categories": ["homemade", *CATEGORIES], "sorts": [*SORTS, "shuffle"],
            "search": df.attrs.get("search"), "collection": info}


@app.get("/api/swaps/{snack_id}", dependencies=[Depends(rate_limit("search"))])
def swaps(snack_id: SnackId, diet: list[Diet] = Query([], max_length=5), allergy: list[Item] = Query([], max_length=MAX_AVOID)):
    """Healthier swaps for one snack (a barcode, recipe, estimate or USDA food id), each explained with catalogue values."""
    k: Kitchen = state["kitchen"]
    if (row := state["cat"].get(snack_id)) is not None:
        return {"name": row["name"], "grade": row["predicted_grade"], "swaps": product_swaps(row, diet, allergy)}
    for df in (k.recipes, k.foods):
        if snack_id in df.index:
            row = df.loc[snack_id]
            return {"name": row["name"], "grade": row["predicted_grade"], "swaps": k.swap_cards(row, row["predicted_grade"], diet, allergy)}
    raise HTTPException(404, "We don't know that snack.")


@app.post("/api/taste")
def taste_summary(t: TasteSignals):
    """What the app has learned from these signals: liked categories, brands and words, and what to show less of."""
    return taste_of(t).summary(CATEGORY_LABELS)


def photo_url_ok(url) -> bool:
    """An Open Food Facts image URL: https, an allowed host, no port, no user name or password."""
    try:
        u = urlsplit(str(url))
        return u.scheme == "https" and u.hostname in PHOTO_HOSTS and u.port is None and not u.username and not u.password
    except ValueError:
        return False


def fetch_photo(url: str) -> tuple[bytes, str] | None:
    """The image at url, or None unless it is a 200 from an allowed host (redirects are not followed), a JPEG, PNG or
    WebP by both its Content-Type and its first bytes, and at most MAX_PHOTO_BYTES. Read in chunks, so a huge or
    endless answer is cut off at the cap. Network errors and timeouts raise httpx.HTTPError."""
    with PHOTO_CLIENT.stream("GET", url) as r:
        ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
        if r.status_code != 200 or ctype not in PHOTO_TYPES or not photo_url_ok(r.url):
            return None
        if int(r.headers.get("content-length") or 0) > MAX_PHOTO_BYTES:
            return None
        data = bytearray()
        for chunk in r.iter_bytes():
            data += chunk
            if len(data) > MAX_PHOTO_BYTES:
                return None
    magic = PHOTO_TYPES[ctype][1]
    if not data.startswith(magic) or (ctype == "image/webp" and data[8:12] != b"WEBP"):
        return None
    return bytes(data), ctype


@app.get("/api/product-photo/{code}", dependencies=[Depends(rate_limit("photo"))])
def product_photo(code: str = Path_(pattern=r"^\d{4,14}$")):
    """The product's Open Food Facts front photo (CC BY-SA), fetched once and kept on disk."""
    row = state["cat"].get(code)
    url = str(row["image_url"]) if row is not None else ""
    if not photo_url_ok(url):
        raise HTTPException(404, "No photo for this product")
    cache = {"Cache-Control": "public, max-age=604800"}
    for ctype, (ext, _) in PHOTO_TYPES.items():
        if (cached := PHOTO_CACHE / f"{code}{ext}").exists():
            return FileResponse(cached, media_type=ctype, headers=cache)
    if time.monotonic() < state.get("photo_host_down_until", 0):
        raise HTTPException(404, "Photo unavailable right now")
    try:
        got = fetch_photo(url)
    except httpx.HTTPError:
        # ponytail: one global back-off; a dead photo host shouldn't tie up a worker per card.
        state["photo_host_down_until"] = time.monotonic() + 60
        raise HTTPException(404, "Photo unavailable right now")
    if got is None:
        raise HTTPException(404, "Photo unavailable right now")
    data, ctype = got
    PHOTO_CACHE.mkdir(parents=True, exist_ok=True)
    (PHOTO_CACHE / f"{code}{PHOTO_TYPES[ctype][0]}").write_bytes(data)
    return Response(data, media_type=ctype, headers=cache)


@app.post("/api/predict")
def predict(req: PredictRequest):
    pred = state["model"].predict(req.nutrients.model_dump())
    return {"name": req.name, "nutrients": req.nutrients.model_dump(), "prediction": pred, "reason": reason_text(pred)}


@app.post("/api/compare", dependencies=[Depends(rate_limit("search"))])
def compare(req: CompareRequest):
    out = []
    for item in req.items:
        if item.code:
            row = state["cat"].get(item.code)
            if row is None:
                raise HTTPException(404, f"We don't have a product with barcode {item.code} yet.")
            name, nutrients = row["name"], nutrients_of(row)
        else:
            name, nutrients = item.name or "Custom snack", item.nutrients.model_dump()
        pred = state["model"].predict(nutrients)
        out.append({"code": item.code, "name": name, "nutrients": nutrients, "prediction": pred, "reason": reason_text(pred)})
    best = max(range(len(out)), key=lambda i: out[i]["prediction"]["score"])
    return {"items": out, "best_index": best}


def mixed(p: Profile, craving="", activity="", mood="", time_of_day=None, limit=5, seed=0, taste: Taste | None = None) -> list[dict]:
    """Homemade ideas (pantry recipes first) and catalogue products, like the original 5 mixed ideas.
    Up to 2 of 5 are recipes (more only when the pantry covers them); for a single pick, a pantry recipe
    wins, otherwise it alternates between a recipe and a product by seed. With a taste, each item says
    which of the person's own signals lifted it, if any did."""
    cat: Catalogue = state["cat"]
    k: Kitchen = state["kitchen"]
    home = k.suggest(diets=p.dietaryPreferences, allergies=p.avoid, goals=p.goals, pantry=p.pantryItems,
                     craving=craving, activity=activity, mood=mood, time_of_day=time_of_day, limit=max(1, limit), seed=seed,
                     taste=taste)
    full = int(home["full"].sum()) if "full" in home else 0
    n_home = min(len(home), max(full, (limit * 2) // 5 if limit > 1 else (1 if full or seed % 2 == 0 else 0)))
    items = [{**k.card(r, "recipe"), "uses": list(r["uses"]) if isinstance(r.get("uses"), list) else [],
              "personal_reason": taste.reason(r["name"], "", "homemade", CATEGORY_LABELS) if taste else None}
             for _, r in home.head(n_home).iterrows()]
    rows = cat.recommend(diets=p.dietaryPreferences, allergies=p.avoid, goals=p.goals, craving=craving,
                         activity=activity, mood=mood, time_of_day=time_of_day, limit=limit - len(items), seed=seed, taste=taste) \
        if limit > len(items) else pd.DataFrame()
    return items + [{**card(r), "kind": "product", "personal_reason": cat.reason(r, taste)} for _, r in rows.iterrows()]


@app.get("/api/picks", dependencies=[Depends(rate_limit("search"))])
def picks(diet: list[Diet] = Query([], max_length=5), allergy: list[Allergy] = Query([], max_length=20),
          exclude: list[Item] = Query([], max_length=30), goal: list[Goal] = Query([], max_length=4),
          pantry: list[Item] = Query([], max_length=30), time_of_day: Literal["morning", "afternoon", "evening"] | None = None,
          limit: int = Query(5, ge=1, le=20), seed: int = Query(0, ge=0, le=MAX_SEED),
          saved: list[SnackId] = Query([], max_length=50), logged: list[SnackId] = Query([], max_length=50),
          viewed: list[SnackId] = Query([], max_length=50), dismissed: list[SnackId] = Query([], max_length=50)):
    """Today's picks for Home: the same answer as POST /api/recommend, as a GET so the browser can keep the last one
    for offline use. generated_at lets the app say when an answer is an older, saved copy."""
    req = RecommendRequest(profile=Profile(dietaryPreferences=diet, allergies=allergy, exclusions=exclude, goals=goal, pantryItems=pantry),
                           time_of_day=time_of_day, limit=limit, seed=seed,
                           taste=TasteSignals(saved=saved, logged=logged, viewed=viewed, dismissed=dismissed))
    return {**recommend(req), "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


@app.post("/api/recommend", dependencies=[Depends(rate_limit("search"))])
def recommend(req: RecommendRequest):
    cat: Catalogue = state["cat"]
    p = req.profile
    taste = taste_of(req.taste)
    rules = cat.applied_rules(p.dietaryPreferences, p.allergies, req.craving, req.activity, req.mood or "", p.goals, req.time_of_day)
    if p.exclusions:
        rules.append(f"Leaving out anything listing: {', '.join(p.exclusions)}")
    rules.append("Homemade ideas from USDA MyPlate Kitchen recipes" + (", using your pantry first" if p.pantryItems else ""))
    if taste:
        rules.append("Within these rules, nudged towards what you saved, logged or looked at, and away from what you marked not for me")
    rules.append("No two picks are the same snack, and a second pick from the same brand or category needs a clearly better rank")
    return {
        "items": mixed(p, req.craving, req.activity, req.mood or "", req.time_of_day, req.limit, req.seed, taste or None),
        "rules_applied": rules,
        "ranking": "70% model health score + 30% rule-based preferences" + (", plus at most 0.1 for your taste" if taste else ""),
    }


def conflicts(row: pd.Series, kind: str, allergies: list[str]) -> list[str]:
    """Allergy words this snack hits (same rules as the detail page), for result cards."""
    if not allergies:
        return []
    if kind == "product":
        return allergy_conflicts(row, allergies)
    if kind == "food":
        return allergy_conflicts({"allergens": tags_from_text(row["name"]), "traces": "", "ingredients": row["name"],
                                  "name": row["name"], "categories": ""}, allergies)
    return allergy_conflicts({"allergens": row["allergens"], "traces": "", "ingredients": row["ingredients_text"],
                              "name": row["name"], "categories": ""}, allergies)


@app.post("/api/scan", dependencies=[Depends(rate_limit("scan"))])
def scan(image: UploadFile = File(...), allergy: list[Item] = Form([], max_length=MAX_AVOID)):
    """Barcode first (product lookup); otherwise the on-device photo recogniser names the snack.
    Every card carries allergy_conflicts for the allergies sent with the photo. A plain def, so decoding, barcode
    reading and the recogniser (seconds on its first load) run in the thread pool, not on the event loop that
    every other request needs."""
    if not (image.content_type or "").startswith("image/"):
        raise HTTPException(415, "We couldn't open that file. Please choose a photo.")
    data = image.file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "That photo is too large. Please use one under 8 MB.")
    try:
        img = Image.open(io.BytesIO(data))
        if img.format not in SCAN_FORMATS:
            raise HTTPException(415, "We couldn't open that file. Please choose a JPG, PNG or WebP photo.")
        if img.width * img.height > MAX_IMAGE_PIXELS:
            raise HTTPException(413, "That photo has too many pixels. Please use a smaller one.")
        img.load()
    except Image.DecompressionBombError:
        raise HTTPException(413, "That photo has too many pixels. Please use a smaller one.")
    except HTTPException:
        raise
    except Exception:  # Pillow's decoders raise SyntaxError, ValueError and others on a damaged file, not only OSError
        raise HTTPException(415, "We couldn't open that file. Please choose a photo.")
    codes = list(dict.fromkeys(r.text for r in zxingcpp.read_barcodes(img) if r.text.isdigit()))
    cat: Catalogue = state["cat"]
    products = [{**card(cat.get(c)), "allergy_conflicts": conflicts(cat.get(c), "product", allergy)}
                for c in codes if cat.get(c) is not None]
    if products:
        return {"barcodes": codes, "products": products, "recognition": None, "snack": None}
    rec = recogniser()
    if rec is None:
        if codes:
            raise HTTPException(404, f"We read barcode {', '.join(codes)}, but we don't have that product yet.")
        raise HTTPException(422, "We couldn't find a barcode in that photo, and naming a snack from a photo isn't available "
                                 "on this server. Try a sharper, closer shot of the barcode, or type the number below.")
    r = rec.predict(img)
    k: Kitchen = state["kitchen"]

    def snack_for(label: str) -> dict | None:
        q = SNACKS.get(label)
        hit = k.resolve(q, sources=("food",)) if q else k.resolve(label)
        if hit is None:
            return None
        row, kind = hit["row"], hit["kind"]
        c = {**card(row), "kind": "product"} if kind == "product" else k.card(row, kind)
        return {**c, "name": label.capitalize(), "matched_name": row["name"], "allergy_conflicts": conflicts(row, kind, allergy)}

    guesses = [{**g, "snack": snack_for(g["label"]) if g["label"] in SNACKS else None} for g in r["guesses"]]
    return {"barcodes": codes, "products": [], "recognition": {**r, "guesses": guesses},
            "snack": guesses[0]["snack"] if r["sure"] else None}


@app.post("/api/pantry", dependencies=[Depends(rate_limit("search"))])
def pantry(req: PantryRequest):
    """Recipes the pantry covers (staples like salt, oil and spices assumed), then simple pairings."""
    k: Kitchen = state["kitchen"]
    p = req.profile
    recipes = k.pantry_recipes(req.items, p.dietaryPreferences, p.avoid)
    out = [{**k.detail(r, "recipe", p.dietaryPreferences, p.avoid), "kind": "recipe", "uses": list(r["uses"])}
           for _, r in recipes.iterrows()]
    items, unmatched = state["cat"].pantry(req.items, p.avoid)
    for it in items[:max(0, 5 - len(out))]:
        it["prediction"] = state["model"].predict(it["nutrients"])
        it["reason"] = reason_text(it["prediction"])
        it["kind"] = "pairing"
        out.append(it)
    return {"items": out, "unmatched": unmatched,
            "note": "Recipes are from USDA MyPlate Kitchen and assume you have salt, oil, water and spices. "
                    "Pairs are equal weights of each ingredient."}


MOOD_WHY = {"Happy": "Keeps the good mood going:", "Energetic": "Fuel that keeps up with you:",
            "Calm": "A light pick for a calm moment:", "Neutral": "A simple everyday pick:",
            "Stressed": "Something steady for a stressful day:", "Sad": "A kind pick for a low day:",
            "Tired": "Steady energy for a tired day:"}


@app.post("/api/mood", dependencies=[Depends(rate_limit("search"))])
def mood(req: MoodRequest):
    m = state["mood"].predict(req.text)
    p = req.profile
    healthy = lambda i: i["prediction"]["grade"] in "AB"  # the original only ever suggested a Healthy snack here
    items = [i for i in mixed(p, mood=m["mood"], limit=1, seed=req.seed) if healthy(i)] \
        or [i for i in mixed(p, mood=m["mood"], limit=5, seed=req.seed) if healthy(i)][:1]
    if items:  # ...and explained the pick in terms of the mood
        why = items[0]["reason"]
        items[0]["reason"] = f'{MOOD_WHY[m["mood"]]} {why[:1].lower()}{why[1:]}.' if why else MOOD_WHY[m["mood"]].rstrip(":") + "."
    return {**m, "suggestion": items[0] if items else None,
            "rules_applied": state["cat"].applied_rules(p.dietaryPreferences, p.allergies, mood=m["mood"], goals=p.goals)
            + ([f"Leaving out anything listing: {', '.join(p.exclusions)}"] if p.exclusions else [])}


if FRONTEND_DIST.exists():  # production: serve the built frontend from the same origin
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        """Static files from dist/, and index.html for client-side routes like /dashboard."""
        if path.startswith("api/"):
            raise HTTPException(404, "Unknown API route")
        f = (FRONTEND_DIST / path).resolve()
        inside = FRONTEND_DIST.resolve() in f.parents
        return FileResponse(f if path and inside and f.is_file() else FRONTEND_DIST / "index.html")
