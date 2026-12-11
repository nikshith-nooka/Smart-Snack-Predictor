"""Smart Snack Predictor API. Run: uvicorn app.main:app  (from backend/)"""
import io
from contextlib import asynccontextmanager
from pathlib import Path

import pandas as pd
import zxingcpp
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi import Path as Path_
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError

from app.catalogue import NUTRIENTS, Catalogue, allergy_conflicts, ingredients_incomplete
from app.models import MoodModel, NutriScoreModel, reason_text
from app.schemas import CompareRequest, Diet, MoodRequest, PantryRequest, PredictRequest, Profile, RecommendRequest

MAX_IMAGE_BYTES = 8 * 1024 * 1024
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
state: dict = {}


@asynccontextmanager
async def lifespan(_: FastAPI):
    model = NutriScoreModel()
    state.update(model=model, mood=MoodModel(), cat=Catalogue(model))
    yield
    state.clear()


app = FastAPI(title="Smart Snack Predictor", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["GET", "POST"], allow_headers=["*"])


def nutrients_of(row: pd.Series) -> dict:
    return {n: None if pd.isna(row[n]) else round(float(row[n]), 2) for n in NUTRIENTS}


def summary(row: pd.Series) -> dict:
    """Compact product card."""
    grade = row["nutriscore_grade"]
    return {
        "code": row["code"], "name": row["name"], "brand": row["brand"], "image_url": row["image_url"] or None,
        "subgroup": row["subgroup"], "nutrients": nutrients_of(row),
        "serving_g": None if pd.isna(row["serving_g"]) else float(row["serving_g"]),
        "predicted_grade": row["predicted_grade"], "health_score": int(row["health_score"]),
        "official_grade": grade.upper() if isinstance(grade, str) else None,
    }


def card(row: pd.Series) -> dict:
    """Summary plus the model's full prediction and a one-line reason (for result lists)."""
    pred = state["model"].predict(nutrients_of(row))
    return {**summary(row), "prediction": pred, "reason": reason_text(pred)}


def detail(row: pd.Series, profile: Profile) -> dict:
    cat: Catalogue = state["cat"]
    diets, allergies = profile.dietaryPreferences, profile.allergies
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
        "source": "Open Food Facts",
    }


@app.get("/api/health")
def health():
    cat: Catalogue = state["cat"]
    return {"status": "ok", "model_version": state["model"].version, "mood_labels": state["mood"].labels,
            "products": len(cat.df), "whole_foods": len(cat.foods)}


@app.get("/api/snacks")
def search(q: str = Query(min_length=2, max_length=80), limit: int = Query(20, ge=1, le=50)):
    return [summary(r) for _, r in state["cat"].search(q, limit).iterrows()]


@app.get("/api/snacks/{code}")
def product(code: str = Path_(pattern=r"^\d{4,14}$"), diet: list[Diet] = Query([], max_length=5),
            allergy: list[str] = Query([], max_length=20)):
    row = state["cat"].get(code)
    if row is None:
        raise HTTPException(404, f"We don't have a product with barcode {code} yet.")
    return detail(row, Profile(dietaryPreferences=diet, allergies=allergy))


@app.post("/api/predict")
def predict(req: PredictRequest):
    pred = state["model"].predict(req.nutrients.model_dump())
    return {"name": req.name, "nutrients": req.nutrients.model_dump(), "prediction": pred, "reason": reason_text(pred)}


@app.post("/api/compare")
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


@app.post("/api/recommend")
def recommend(req: RecommendRequest):
    cat: Catalogue = state["cat"]
    p = req.profile
    rows = cat.recommend(diets=p.dietaryPreferences, allergies=p.allergies, goals=p.goals, craving=req.craving,
                         activity=req.activity, mood=req.mood or "", time_of_day=req.time_of_day, limit=req.limit,
                         seed=req.seed)
    return {
        "items": [card(r) for _, r in rows.iterrows()],
        "rules_applied": cat.applied_rules(p.dietaryPreferences, p.allergies, req.craving, req.activity, req.mood or "",
                                           p.goals, req.time_of_day),
        "ranking": "70% model health score + 30% rule-based preferences",
    }


@app.post("/api/scan")
async def scan(image: UploadFile = File(...)):
    data = await image.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "That photo is too large. Please use one under 8 MB.")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(415, "We couldn't open that file. Please choose a photo.")
    codes = list(dict.fromkeys(r.text for r in zxingcpp.read_barcodes(img) if r.text.isdigit()))
    if not codes:
        raise HTTPException(422, "We couldn't find a barcode in that photo. Try a sharper, closer shot, or type the number below.")
    cat: Catalogue = state["cat"]
    return {"barcodes": codes, "products": [card(cat.get(c)) for c in codes if cat.get(c) is not None]}


@app.post("/api/pantry")
def pantry(req: PantryRequest):
    items, unmatched = state["cat"].pantry(req.items, req.profile.allergies)
    for it in items:
        it["prediction"] = state["model"].predict(it["nutrients"])
        it["reason"] = reason_text(it["prediction"])
    return {"items": items, "unmatched": unmatched,
            "note": "Combined nutrition assumes equal weights of each ingredient. Grades come from a model trained on packaged snacks."}


@app.post("/api/mood")
def mood(req: MoodRequest):
    m = state["mood"].predict(req.text)
    p = req.profile
    rows = state["cat"].recommend(diets=p.dietaryPreferences, allergies=p.allergies, goals=p.goals,
                                  mood=m["mood"], limit=1, seed=req.seed)
    return {**m, "suggestion": card(rows.iloc[0]) if len(rows) else None,
            "rules_applied": state["cat"].applied_rules(p.dietaryPreferences, p.allergies, mood=m["mood"], goals=p.goals)}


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
